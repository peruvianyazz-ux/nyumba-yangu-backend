import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  Filter,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import { ApiHttpError } from '../../lib/api.ts';
import { FraudWorkerClient } from '../../fraud/client.ts';
import {
  fetchFraudEvidencePack,
  fetchFraudInputs,
  getFraudAlertDetail,
  getFraudRules,
  listFraudAlerts,
  recordFraudScanRun,
  updateFraudAlertStatus,
  upsertFraudRule,
} from '../../lib/fraudApi.ts';
import {
  exportFraudEvidencePackExcel,
  exportFraudEvidencePackJson,
  exportFraudEvidencePackPdf,
} from '../../lib/fraudExports.ts';
import type { StaffActorHeadersInput } from '../../lib/v2Fetch.ts';
import {
  FRAUD_DETECTOR_LABELS,
  FRAUD_RULE_DEFAULTS,
  buildAuditEvidencePack,
  buildDefaultSeedFraudRules,
  resolveFraudThresholdPolicy,
  runAllFraudDetectors,
} from '../../shared/fraud/detectors.ts';
import type {
  FraudAlertRecord,
  FraudAlertStatus,
  FraudDatasetInput,
  FraudDetectorKey,
  FraudDetectorRuleRecord,
  FraudEvidenceRecord,
  FraudRuleKey,
  FraudScanRunRecord,
  FraudSeverity,
  FraudThresholdPolicy,
} from '../../shared/fraud/types.ts';
import type { VendorSale } from '../../shared/types.ts';
import {
  AboutNumberTrigger,
  AboutThisNumberDrawer,
} from '../modelGovernance/AboutThisNumberDrawer.tsx';
import { useGovernedFigures } from '../modelGovernance/useGovernedFigures.ts';
import type {
  AboutThisNumberPayload,
  UpsertFigureProvenanceInput,
} from '../../shared/modelGovernance/types.ts';

interface FraudAnomalyConsoleProps {
  sessionToken?: string | null;
  businessUid: string;
  shopName: string;
  sales?: VendorSale[];
  actorUid?: string;
  staffHeaders?: StaffActorHeadersInput;
  isReadOnlyRole?: boolean;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

const SEVERITY_BADGES: Record<FraudSeverity, string> = {
  CRITICAL: 'bg-red-100 text-red-900 border-red-300',
  HIGH: 'bg-orange-100 text-orange-900 border-orange-300',
  MEDIUM: 'bg-amber-100 text-amber-900 border-amber-300',
  LOW: 'bg-sky-100 text-sky-900 border-sky-300',
};

const STATUS_BADGES: Record<FraudAlertStatus, string> = {
  open: 'bg-red-50 text-red-800 border-red-200',
  reviewed: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  confirmed: 'bg-amber-100 text-amber-950 border-amber-300',
  dismissed: 'bg-slate-100 text-slate-600 border-slate-200',
};

function fmtKesMinor(minor: number): string {
  const kes = Number(minor || 0) / 100;
  return `KES ${kes.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatRuleValue(valueInt: number, unit: string): string {
  if (unit === 'bps') return `${(valueInt / 100).toFixed(2)}% (${valueInt} bps)`;
  if (unit === 'x100') return `${(valueInt / 100).toFixed(2)}σ`;
  if (unit === 'minor') return fmtKesMinor(valueInt);
  if (unit === 'hour') return `${String(valueInt).padStart(2, '0')}:00 EAT`;
  if (unit === 'days') return `${valueInt} day(s)`;
  return `${valueInt}`;
}

function buildLocalPreviewDataset(
  businessUid: string,
  sales: VendorSale[],
  lookbackDays: number
): FraudDatasetInput {
  const today = new Date().toISOString().slice(0, 10);
  const cutoff = new Date(Date.now() - lookbackDays * 86_400_000).toISOString().slice(0, 10);
  const mappedSales = sales
    .filter((s) => (s.date || today) >= cutoff)
    .slice(0, 250)
    .map((s) => {
      const totalMinor = Math.round(Number(s.total || 0) * 100);
      const discMinor = Math.round(Number(s.discount_amount || 0) * 100);
      const profitMinor = Math.round(Number(s.profit || 0) * 100);
      return {
        id: s.id,
        branch_id: 'main',
        receipt_no: s.receipt_no || s.id,
        sale_date: s.date || today,
        created_at: s.created_at || `${s.date || today}T12:00:00Z`,
        rcpt_ty_cd: s.rcpt_ty_cd || 'S',
        rfd_rsn_cd: s.rfd_rsn_cd || null,
        credit_note_of_receipt_id: s.credit_note_of_receipt_id || null,
        payment_method: s.payment_method || 'cash',
        discount_amount_minor: discMinor,
        total_minor: totalMinor,
        profit_minor: profitMinor,
        cashier_id: s.cashier_id || 'owner',
        cashier_name: s.cashier_name || 'Main Cashier',
        note: s.note || null,
      };
    });

  return {
    business_id: businessUid,
    branch_id: '__consolidated__',
    as_of_date: today,
    lookback_days: lookbackDays,
    timezone_offset_minutes: 180,
    sales: mappedSales,
    pos_audit_events: [],
    shifts: [],
    stock_adjustments: [],
    supplier_invoices: [],
    suppliers: [],
    journals: [],
    expenses: [],
    sku_daily_metrics: [],
  };
}

export const FraudAnomalyConsole: React.FC<FraudAnomalyConsoleProps> = ({
  sessionToken,
  businessUid,
  shopName,
  sales = [],
  actorUid,
  staffHeaders,
  isReadOnlyRole = false,
  onNotify,
}) => {
  const workerRef = useRef<FraudWorkerClient | null>(null);
  const [subTab, setSubTab] = useState<'inbox' | 'rules'>('inbox');
  const [workerOffline, setWorkerOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  // Scope & filters
  const [branchFilter, setBranchFilter] = useState<string>('__consolidated__');
  const [lookbackDays, setLookbackDays] = useState<number>(30);
  const [statusFilter, setStatusFilter] = useState<FraudAlertStatus | ''>('');
  const [severityFilter, setSeverityFilter] = useState<FraudSeverity | ''>('');
  const [detectorFilter, setDetectorFilter] = useState<FraudDetectorKey | ''>('');

  // Data state
  const [alerts, setAlerts] = useState<FraudAlertRecord[]>([]);
  const [countsByStatus, setCountsByStatus] = useState<Record<FraudAlertStatus, number>>({
    open: 0,
    reviewed: 0,
    dismissed: 0,
    confirmed: 0,
  });
  const [openExposureMinor, setOpenExposureMinor] = useState(0);
  const [recentRuns, setRecentRuns] = useState<FraudScanRunRecord[]>([]);
  const [rules, setRules] = useState<FraudDetectorRuleRecord[]>([]);
  const [policy, setPolicy] = useState<FraudThresholdPolicy | null>(null);

  // Selected alert detail
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(null);
  const [selectedAlert, setSelectedAlert] = useState<FraudAlertRecord | null>(null);
  const [selectedEvidence, setSelectedEvidence] = useState<FraudEvidenceRecord[]>([]);
  const [localEvidenceByAlert, setLocalEvidenceByAlert] = useState<
    Record<string, FraudEvidenceRecord[]>
  >({});
  const [resolutionNote, setResolutionNote] = useState('');

  // Rule editing state
  const [editingRuleKey, setEditingRuleKey] = useState<FraudRuleKey | null>(null);
  const [editValueInt, setEditValueInt] = useState('0');
  const [editBranch, setEditBranch] = useState('*');
  const [editEffectiveFrom, setEditEffectiveFrom] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [editVerified, setEditVerified] = useState(false);
  const [editNote, setEditNote] = useState('');

  useEffect(() => {
    const client = new FraudWorkerClient();
    workerRef.current = client;
    return () => {
      client.dispose();
      workerRef.current = null;
    };
  }, []);

  const loadInboxAndRules = useCallback(async () => {
    if (!businessUid) return;
    setLoading(true);
    setError('');
    try {
      const [inboxRes, rulesRes] = await Promise.all([
        listFraudAlerts(sessionToken, {
          branch_id: branchFilter === '__consolidated__' ? undefined : branchFilter,
          status: statusFilter,
          severity: severityFilter,
          detector_key: detectorFilter,
          limit: 80,
          staffHeaders,
        }),
        getFraudRules(sessionToken, {
          branch_id: branchFilter,
          staffHeaders,
        }),
      ]);
      setWorkerOffline(false);
      setAlerts(inboxRes.alerts || []);
      setCountsByStatus(
        inboxRes.counts_by_status || { open: 0, reviewed: 0, dismissed: 0, confirmed: 0 }
      );
      setOpenExposureMinor(Number(inboxRes.open_exposure_minor || 0));
      setRecentRuns(inboxRes.recent_runs || []);
      setRules(rulesRes.rules || []);
      setPolicy(rulesRes.policy || null);

      const firstId = (inboxRes.alerts || [])[0]?.id || null;
      setSelectedAlertId((prev) =>
        prev && (inboxRes.alerts || []).some((a) => a.id === prev) ? prev : firstId
      );
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 501) {
        setWorkerOffline(true);
        const seedRules = buildDefaultSeedFraudRules(businessUid, actorUid || businessUid);
        const resolvedPolicy = resolveFraudThresholdPolicy(seedRules, {
          business_id: businessUid,
          branch_id: 'main',
        });
        setRules(seedRules);
        setPolicy(resolvedPolicy);
        const previewDataset = buildLocalPreviewDataset(businessUid, sales, lookbackDays);
        const previewScan = runAllFraudDetectors(previewDataset, seedRules);
        const nowIso = new Date().toISOString();
        const evMap: Record<string, FraudEvidenceRecord[]> = {};
        const mappedAlerts: FraudAlertRecord[] = previewScan.alerts.map((a, idx) => {
          const alertId = `preview_fa_${idx + 1}`;
          evMap[alertId] = a.evidence.map((ev, eIdx) => ({
            id: `${alertId}_ev_${eIdx + 1}`,
            alert_id: alertId,
            business_id: businessUid,
            branch_id: ev.branch_id,
            evidence_type: ev.evidence_type,
            record_id: ev.record_id,
            record_ref: ev.record_ref || null,
            occurred_at: ev.occurred_at,
            actor_id: ev.actor_id || null,
            actor_name: ev.actor_name || null,
            amount_minor: ev.amount_minor,
            detail_json: JSON.stringify(ev.detail || {}),
            created_at: nowIso,
          }));
          return {
            id: alertId,
            business_id: businessUid,
            branch_id: a.branch_id,
            detector_key: a.detector_key,
            fingerprint: a.fingerprint,
            severity: a.severity,
            risk_score: a.risk_score,
            title: a.title,
            summary: a.summary,
            subject_type: a.subject_type,
            subject_id: a.subject_id,
            subject_label: a.subject_label,
            exposure_minor: a.exposure_minor,
            metric_value: a.metric_value,
            threshold_value: a.threshold_value,
            status: 'open',
            detected_at: nowIso,
            window_start: a.window_start,
            window_end: a.window_end,
            evidence_count: a.evidence.length,
            created_at: nowIso,
            updated_at: nowIso,
          };
        });
        setLocalEvidenceByAlert(evMap);
        setAlerts(mappedAlerts);
        setCountsByStatus({
          open: mappedAlerts.length,
          reviewed: 0,
          dismissed: 0,
          confirmed: 0,
        });
        setOpenExposureMinor(
          mappedAlerts.reduce((s, a) => s + Math.max(0, a.exposure_minor), 0)
        );
        setSelectedAlertId(mappedAlerts[0]?.id || null);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load fraud detection inbox.');
      }
    } finally {
      setLoading(false);
    }
  }, [
    actorUid,
    branchFilter,
    businessUid,
    detectorFilter,
    lookbackDays,
    sales,
    sessionToken,
    severityFilter,
    staffHeaders,
    statusFilter,
  ]);

  useEffect(() => {
    void loadInboxAndRules();
  }, [loadInboxAndRules]);

  // Load selected alert evidence rows
  useEffect(() => {
    if (!selectedAlertId) {
      setSelectedAlert(null);
      setSelectedEvidence([]);
      return;
    }
    const found = alerts.find((a) => a.id === selectedAlertId) || null;
    setSelectedAlert(found);
    setResolutionNote(found?.resolution_note || '');

    if (workerOffline) {
      setSelectedEvidence(localEvidenceByAlert[selectedAlertId] || []);
      return;
    }

    let cancelled = false;
    void getFraudAlertDetail(selectedAlertId, sessionToken, staffHeaders)
      .then((res) => {
        if (cancelled) return;
        setSelectedAlert(res.alert);
        setSelectedEvidence(res.evidence || []);
        setResolutionNote(res.alert?.resolution_note || '');
      })
      .catch(() => {
        if (!cancelled) setSelectedEvidence([]);
      });
    return () => {
      cancelled = true;
    };
  }, [alerts, localEvidenceByAlert, selectedAlertId, sessionToken, staffHeaders, workerOffline]);

  const handleRunAnomalyScan = async () => {
    setScanning(true);
    setError('');
    try {
      if (workerOffline) {
        const currentRules =
          rules.length > 0
            ? rules
            : buildDefaultSeedFraudRules(businessUid, actorUid || businessUid);
        const dataset = buildLocalPreviewDataset(businessUid, sales, lookbackDays);
        const client = workerRef.current || new FraudWorkerClient();
        const scan = await client.runScan(dataset, currentRules);
        onNotify?.(
          `Local preview scan finished: ${scan.summary.total_alerts} alert(s) detected.`,
          'ok'
        );
        await loadInboxAndRules();
        return;
      }

      const inputsRes = await fetchFraudInputs(sessionToken, {
        branch_id: branchFilter,
        lookback_days: lookbackDays,
        tz_offset: 180,
        staffHeaders,
      });

      const client = workerRef.current || new FraudWorkerClient();
      const scanResult = await client.runScan(inputsRes.dataset, inputsRes.rules);

      const saved = await recordFraudScanRun(
        {
          branch_id: scanResult.branch_id,
          as_of_date: scanResult.as_of_date,
          lookback_days: scanResult.lookback_days,
          alerts: scanResult.alerts,
          summary: scanResult.summary,
        },
        sessionToken,
        staffHeaders
      );

      onNotify?.(
        `Anomaly scan complete: ${saved.run.alerts_detected} alert(s) evaluated across 9 detectors.`,
        'ok'
      );
      await loadInboxAndRules();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Fraud & anomaly scan failed.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setScanning(false);
    }
  };

  const handleTransitionStatus = async (
    alert: FraudAlertRecord,
    nextStatus: FraudAlertStatus
  ) => {
    if (isReadOnlyRole) return;
    if (workerOffline) {
      const nowIso = new Date().toISOString();
      setAlerts((prev) =>
        prev.map((a) =>
          a.id === alert.id
            ? {
                ...a,
                status: nextStatus,
                resolution_note: resolutionNote.trim() || a.resolution_note || null,
                reviewed_by: nextStatus === 'open' ? null : actorUid || 'preview_user',
                reviewed_at: nextStatus === 'open' ? null : nowIso,
                updated_at: nowIso,
              }
            : a
        )
      );
      onNotify?.(`Preview alert marked ${nextStatus}.`, 'ok');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const res = await updateFraudAlertStatus(
        alert.id,
        {
          status: nextStatus,
          resolution_note: resolutionNote.trim() || undefined,
        },
        sessionToken,
        staffHeaders
      );
      setSelectedAlert(res.alert);
      onNotify?.(`Alert marked ${nextStatus}.`, 'ok');
      await loadInboxAndRules();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update alert status.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleExportEvidencePack = async (
    format: 'pdf' | 'xlsx' | 'json',
    singleAlertId?: string
  ) => {
    setExporting(true);
    try {
      let pack;
      if (workerOffline) {
        const targetAlerts = singleAlertId
          ? alerts.filter((a) => a.id === singleAlertId)
          : alerts;
        const resolvedPolicy =
          policy ||
          resolveFraudThresholdPolicy(
            rules.length > 0 ? rules : buildDefaultSeedFraudRules(businessUid),
            { business_id: businessUid, branch_id: 'main' }
          );
        pack = buildAuditEvidencePack({
          businessId: businessUid,
          branchId: branchFilter,
          exportedBy: actorUid || businessUid,
          policy: resolvedPolicy,
          alerts: targetAlerts.map((a) => ({
            alert: a,
            evidence: localEvidenceByAlert[a.id] || [],
          })),
        });
      } else {
        const res = await fetchFraudEvidencePack(sessionToken, {
          alert_id: singleAlertId,
          branch_id: singleAlertId ? undefined : branchFilter,
          status: singleAlertId ? undefined : statusFilter,
          staffHeaders,
        });
        pack = res.pack;
      }

      if (format === 'json') {
        exportFraudEvidencePackJson(pack, shopName);
      } else if (format === 'xlsx') {
        exportFraudEvidencePackExcel(pack, shopName);
      } else {
        exportFraudEvidencePackPdf(pack, shopName);
      }
      onNotify?.(`Exported ${format.toUpperCase()} Audit Evidence Pack (${pack.alert_count} alert(s)).`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to export audit evidence pack.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setExporting(false);
    }
  };

  const startEditRule = (ruleKey: FraudRuleKey) => {
    const existing = rules.find((r) => r.rule_key === ruleKey && r.active === 1);
    const meta = FRAUD_RULE_DEFAULTS.find((d) => d.key === ruleKey);
    setEditingRuleKey(ruleKey);
    setEditValueInt(String(existing?.value_int ?? meta?.valueInt ?? 0));
    setEditBranch(existing?.branch_id || '*');
    setEditEffectiveFrom((existing?.effective_from || new Date().toISOString().slice(0, 10)).slice(0, 10));
    setEditVerified(existing?.verification_status === 'VERIFIED');
    setEditNote(existing?.note || meta?.note || '');
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRuleKey || isReadOnlyRole) return;
    const val = Math.max(0, Math.round(Number(editValueInt || 0)));
    if (workerOffline) {
      onNotify?.('Connect Cloudflare Worker D1 to save detector thresholds.', 'err');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await upsertFraudRule(
        {
          rule_key: editingRuleKey,
          value_int: val,
          branch_id: editBranch.trim() || '*',
          effective_from: editEffectiveFrom,
          verification_status: editVerified ? 'VERIFIED' : 'NEEDS_VERIFICATION',
          note: editNote.trim() || null,
        },
        sessionToken,
        staffHeaders
      );
      setEditingRuleKey(null);
      onNotify?.(`Updated threshold rule ${editingRuleKey}.`, 'ok');
      await loadInboxAndRules();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save detector threshold.';
      setError(msg);
      onNotify?.(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  const unverifiedCount = policy?.unverified_rule_keys.length ?? 0;

  const visibleAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (statusFilter && a.status !== statusFilter) return false;
      if (severityFilter && a.severity !== severityFilter) return false;
      if (detectorFilter && a.detector_key !== detectorFilter) return false;
      return true;
    });
  }, [alerts, detectorFilter, severityFilter, statusFilter]);

  const calcDate = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const windowStart = useMemo(
    () => new Date(Date.now() - lookbackDays * 86_400_000).toISOString().slice(0, 10),
    [lookbackDays]
  );

  const governedFigures = useMemo<UpsertFigureProvenanceInput[]>(() => {
    const sources = ['sales', 'pos_audit_events', 'pos_shifts', 'stock_adjustments', 'supplier_invoices', 'erp_journals'];
    const limitations = [
      `Evaluated across ${lookbackDays}-day lookback window; statistical z-score detectors calibrate as history grows.`,
      unverifiedCount > 0
        ? `${unverifiedCount} fraud detector threshold(s) remain NEEDS_VERIFICATION.`
        : 'All fraud detector thresholds verified.',
    ];
    const items: UpsertFigureProvenanceInput[] = [
      {
        figure_key: `fraud_open_alerts_${branchFilter}`,
        figure_label: 'Open Fraud & Anomaly Alerts',
        domain: 'fraud',
        branch_id: branchFilter || '__consolidated__',
        point_value_text: `${countsByStatus.open} open alerts`,
        unit: 'count',
        data_provenance: { sources, lookback_days: lookbackDays },
        model_id: 'fraud_statistical_detectors_v1',
        model_version: 'fraud_detectors_v1',
        baseline_model_id: 'static_threshold_alert_baseline',
        calculation_date: calcDate,
        training_window_start: windowStart,
        training_window_end: calcDate,
        validation_metrics: {
          confirmed: countsByStatus.confirmed,
          reviewed: countsByStatus.reviewed,
          dismissed: countsByStatus.dismissed,
        },
        known_limitations: limitations,
        inputs: [
          { name: 'Lookback Window', value_text: `${lookbackDays} days`, role: 'window' },
          { name: 'Branch Scope', value_text: branchFilter, role: 'scope' },
        ],
      },
      {
        figure_key: `fraud_open_exposure_${branchFilter}`,
        figure_label: 'Open Fraud Exposure at Risk',
        domain: 'fraud',
        branch_id: branchFilter || '__consolidated__',
        point_value_text: fmtKesMinor(openExposureMinor),
        point_value_minor: openExposureMinor,
        unit: 'KES',
        data_provenance: { sources, lookback_days: lookbackDays },
        model_id: 'fraud_statistical_detectors_v1',
        model_version: 'fraud_detectors_v1',
        baseline_model_id: 'static_threshold_alert_baseline',
        calculation_date: calcDate,
        training_window_start: windowStart,
        training_window_end: calcDate,
        validation_metrics: { open_alerts: countsByStatus.open },
        known_limitations: limitations,
        inputs: [
          { name: 'Open Alerts', value_text: String(countsByStatus.open), role: 'count' },
        ],
      },
    ];
    if (selectedAlert) {
      items.push({
        figure_key: `fraud_alert_score_${selectedAlert.id}`,
        figure_label: `${selectedAlert.title} (Risk Score)`,
        domain: 'fraud',
        branch_id: selectedAlert.branch_id || '__consolidated__',
        point_value_text: `${selectedAlert.risk_score}/100 (${selectedAlert.severity})`,
        point_value_minor: selectedAlert.exposure_minor,
        unit: 'score_100',
        data_provenance: {
          sources: [selectedAlert.detector_key, 'fraud_evidence'],
          window: `${selectedAlert.window_start}..${selectedAlert.window_end}`,
        },
        model_id: selectedAlert.detector_key,
        model_version: 'fraud_detectors_v1',
        baseline_model_id: 'static_threshold_alert_baseline',
        calculation_date: selectedAlert.detected_at.slice(0, 10),
        training_window_start: selectedAlert.window_start,
        training_window_end: selectedAlert.window_end,
        validation_metrics: {
          observed_metric: selectedAlert.metric_value,
          threshold_value: selectedAlert.threshold_value,
          evidence_count: selectedAlert.evidence_count,
        },
        known_limitations: limitations,
        inputs: [
          { name: 'Subject', value_text: selectedAlert.subject_label, role: 'subject' },
          { name: 'Observed vs Threshold', value_text: `${selectedAlert.metric_value} vs ${selectedAlert.threshold_value}`, role: 'signal' },
          { name: 'Financial Exposure', value_text: fmtKesMinor(selectedAlert.exposure_minor), role: 'exposure' },
        ],
      });
    }
    return items;
  }, [branchFilter, calcDate, countsByStatus, lookbackDays, openExposureMinor, selectedAlert, unverifiedCount, windowStart]);

  const normalizedStaffHeaders = useMemo(
    () =>
      staffHeaders
        ? {
            staffId: staffHeaders.staffId ?? undefined,
            staffRole: staffHeaders.staffRole ?? undefined,
          }
        : undefined,
    [staffHeaders]
  );

  const { openAbout, drawerProps } = useGovernedFigures(
    { sessionToken, businessUid, staffHeaders: normalizedStaffHeaders, isReadOnlyRole, onNotify },
    governedFigures
  );

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-700 shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                Fraud &amp; Anomaly Detection Inbox
              </h2>
              <p className="text-xs text-[#64748B]">
                Pure Web Worker detectors across POS voids/refunds, discounts, shift cash variance,
                stock adjustments, duplicate suppliers &amp; bills, backdated journals, after-hours
                activity, round-number clustering, and SKU margin drops.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <MazeSelect
              aria-label="Fraud scan lookback window"
              value={lookbackDays}
              onChange={(e) => setLookbackDays(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white font-semibold text-slate-700"
            >
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
              <option value={60}>Last 60 days</option>
              <option value={90}>Last 90 days</option>
            </MazeSelect>

            <input
              type="text"
              aria-label="Branch scope filter"
              placeholder="__consolidated__ or branch"
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value || '__consolidated__')}
              className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white font-mono text-slate-700"
            />

            <button
              type="button"
              onClick={() => void loadInboxAndRules()}
              disabled={loading || scanning}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <Allow need="reports.view"><button
              type="button"
              onClick={() => void handleRunAnomalyScan()}
              disabled={scanning || isReadOnlyRole}
              className="px-3.5 py-1.5 rounded-lg bg-[#0F5132] hover:bg-[#0B3E26] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Play className={`w-3.5 h-3.5 ${scanning ? 'animate-pulse' : ''}`} />
              {scanning ? 'Scanning…' : 'Run Anomaly Scan'}
            </button></Allow>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between gap-1">
              <p className="text-[11px] text-slate-500 font-semibold">Open Alerts</p>
              <AboutNumberTrigger
                compact
                onClick={() => {
                  const fig = governedFigures.find((g) => g.figure_key === `fraud_open_alerts_${branchFilter}`);
                  if (fig) openAbout(fig as AboutThisNumberPayload);
                }}
              />
            </div>
            <p className="text-xl font-mono font-bold text-red-700 tabular-nums mt-0.5">
              {countsByStatus.open}
            </p>
            <p className="text-[11px] text-slate-500">Ranked by risk score &amp; exposure</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between gap-1">
              <p className="text-[11px] text-slate-500 font-semibold">Open Exposure at Risk</p>
              <AboutNumberTrigger
                compact
                onClick={() => {
                  const fig = governedFigures.find((g) => g.figure_key === `fraud_open_exposure_${branchFilter}`);
                  if (fig) openAbout(fig as AboutThisNumberPayload);
                }}
              />
            </div>
            <p className="text-xl font-mono font-bold text-slate-900 tabular-nums mt-0.5">
              {fmtKesMinor(openExposureMinor)}
            </p>
            <p className="text-[11px] text-slate-500">Across unacknowledged alerts</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-[11px] text-slate-500 font-semibold">Audit Triage Progress</p>
            <p className="text-xl font-mono font-bold text-slate-900 tabular-nums mt-0.5">
              {countsByStatus.reviewed + countsByStatus.confirmed + countsByStatus.dismissed}
            </p>
            <p className="text-[11px] text-slate-500">
              {countsByStatus.confirmed} confirmed · {countsByStatus.reviewed} reviewed ·{' '}
              {countsByStatus.dismissed} dismissed
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-[11px] text-slate-500 font-semibold">Detector Thresholds</p>
            <p className="text-xl font-mono font-bold text-amber-700 tabular-nums mt-0.5">
              {unverifiedCount > 0 ? `${unverifiedCount} NEEDS_VERIFICATION` : 'All Verified'}
            </p>
            <button
              type="button"
              onClick={() => setSubTab('rules')}
              className="text-[11px] font-semibold text-[#0F5132] hover:underline"
            >
              Adjust thresholds →
            </button>
          </div>
        </div>

        {workerOffline && (
          <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Local preview mode (Cloudflare Worker D1 offline). Scanning loaded POS sales with
              default NEEDS_VERIFICATION thresholds; evidence pack export works locally.
            </span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 font-medium">
            {error}
          </div>
        )}

        {/* Sub-Tabs & Bulk Evidence Export */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab('inbox')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                subTab === 'inbox'
                  ? 'bg-[#0F5132] text-white border-[#0F5132]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Ranked Alert Inbox ({visibleAlerts.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('rules')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border inline-flex items-center gap-1.5 ${
                subTab === 'rules'
                  ? 'bg-[#0F5132] text-white border-[#0F5132]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Adjustable Thresholds ({FRAUD_RULE_DEFAULTS.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-500 mr-1">
              Export Evidence Pack:
            </span>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportEvidencePack('pdf')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <FileText className="w-3.5 h-3.5 text-red-600" />
              PDF
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportEvidencePack('xlsx')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              Excel
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportEvidencePack('json')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
            >
              <FileJson className="w-3.5 h-3.5 text-indigo-600" />
              JSON
            </button>
          </div>
        </div>
      </section>

      {/* INBOX VIEW */}
      {subTab === 'inbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Ranked Alert List + Filters */}
          <div className="lg:col-span-5 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3 h-fit">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['', 'open', 'reviewed', 'confirmed', 'dismissed'] as const).map((st) => (
                <button
                  key={st || 'all'}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                    statusFilter === st
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {st ? st.toUpperCase() : 'ALL'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <MazeSelect
                  aria-label="Filter by severity"
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value as FraudSeverity | '')}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                >
                  <option value="">All Severities</option>
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="LOW">LOW</option>
                </MazeSelect>
              </div>
              <MazeSelect
                aria-label="Filter by detector"
                value={detectorFilter}
                onChange={(e) => setDetectorFilter(e.target.value as FraudDetectorKey | '')}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="">All 9 Detectors</option>
                {(Object.keys(FRAUD_DETECTOR_LABELS) as FraudDetectorKey[]).map((key) => (
                  <option key={key} value={key}>
                    {FRAUD_DETECTOR_LABELS[key]}
                  </option>
                ))}
              </MazeSelect>
            </div>

            {visibleAlerts.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-500 space-y-2">
                <ShieldCheck className="w-6 h-6 text-emerald-600 mx-auto" />
                <p className="font-semibold text-slate-700">No matching alerts in inbox</p>
                <p>
                  Run an anomaly scan to evaluate recent sales, shifts, stock adjustments,
                  suppliers, journals, and SKU margins.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
                {visibleAlerts.map((alert) => {
                  const isSelected = alert.id === selectedAlertId;
                  return (
                    <button
                      key={alert.id}
                      type="button"
                      onClick={() => setSelectedAlertId(alert.id)}
                      className={`w-full text-left p-3 rounded-xl border transition-colors space-y-1.5 ${
                        isSelected
                          ? 'border-[#0F5132] bg-emerald-50/40 ring-1 ring-[#0F5132]'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded border ${SEVERITY_BADGES[alert.severity]}`}
                          >
                            {alert.severity} · {alert.risk_score}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase ${STATUS_BADGES[alert.status]}`}
                          >
                            {alert.status}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono font-bold text-slate-800 tabular-nums">
                          {fmtKesMinor(alert.exposure_minor)}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-slate-900 line-clamp-1">{alert.title}</p>
                      <p className="text-[11px] text-slate-600 line-clamp-2">{alert.summary}</p>
                      <div className="flex items-center justify-between text-[10px] text-slate-500">
                        <span>{FRAUD_DETECTOR_LABELS[alert.detector_key] || alert.detector_key}</span>
                        <span>
                          Branch: {alert.branch_id} · {alert.evidence_count} evidence
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Selected Alert Detail, Resolution Workflow & Evidence Rows */}
          <div className="lg:col-span-7 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
            {!selectedAlert ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Select an alert from the ranked inbox to inspect supporting evidence rows and
                export an audit evidence pack.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border ${SEVERITY_BADGES[selectedAlert.severity]}`}
                      >
                        {selectedAlert.severity} (Risk {selectedAlert.risk_score}/100)
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border uppercase ${STATUS_BADGES[selectedAlert.status]}`}
                      >
                        {selectedAlert.status}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">
                        {selectedAlert.id}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">{selectedAlert.title}</h3>
                    <p className="text-xs text-slate-600">{selectedAlert.summary}</p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <AboutNumberTrigger
                      compact
                      onClick={() => {
                        const fig = governedFigures.find((g) => g.figure_key === `fraud_alert_score_${selectedAlert.id}`);
                        if (fig) openAbout(fig as AboutThisNumberPayload);
                      }}
                    />
                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void handleExportEvidencePack('pdf', selectedAlert.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Alert PDF
                    </button>
                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void handleExportEvidencePack('json', selectedAlert.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                    >
                      JSON
                    </button>
                  </div>
                </div>

                {/* Alert Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                    <p className="text-[10px] text-slate-500 font-semibold">Subject</p>
                    <p className="font-bold text-slate-900 truncate">
                      {selectedAlert.subject_label}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                    <p className="text-[10px] text-slate-500 font-semibold">Financial Exposure</p>
                    <p className="font-mono font-bold text-slate-900 tabular-nums">
                      {fmtKesMinor(selectedAlert.exposure_minor)}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                    <p className="text-[10px] text-slate-500 font-semibold">Observed vs Rule</p>
                    <p className="font-mono font-bold text-slate-900 tabular-nums">
                      {selectedAlert.metric_value} vs {selectedAlert.threshold_value}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                    <p className="text-[10px] text-slate-500 font-semibold">Window</p>
                    <p className="font-mono text-[11px] font-semibold text-slate-800">
                      {selectedAlert.window_start} → {selectedAlert.window_end}
                    </p>
                  </div>
                </div>

                {/* Audit Triage Actions */}
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Audit Investigation &amp; Status
                    </span>
                    {selectedAlert.reviewed_by && (
                      <span className="text-[11px] text-slate-600">
                        Last updated by <span className="font-semibold">{selectedAlert.reviewed_by}</span>{' '}
                        at {(selectedAlert.reviewed_at || '').slice(0, 16).replace('T', ' ')}
                      </span>
                    )}
                  </div>
                  {!isReadOnlyRole && (
                    <>
                      <input
                        type="text"
                        placeholder="Audit investigation note (e.g. Verified signed Z-report or escalated void spike)..."
                        value={resolutionNote}
                        onChange={(e) => setResolutionNote(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                      />
                      <div className="flex flex-wrap gap-2">
                        <Allow need="reports.view"><button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleTransitionStatus(selectedAlert, 'reviewed')}
                          className="px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Mark Reviewed
                        </button></Allow>
                        <Allow need="reports.view"><button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleTransitionStatus(selectedAlert, 'confirmed')}
                          className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Confirm Incident
                        </button></Allow>
                        <Allow need="reports.view"><button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleTransitionStatus(selectedAlert, 'dismissed')}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Dismiss
                        </button></Allow>
                        {selectedAlert.status !== 'open' && (
                          <Allow need="reports.view"><button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleTransitionStatus(selectedAlert, 'open')}
                            className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Reopen
                          </button></Allow>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Supporting Evidence Rows */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-900">
                      Supporting Evidence Rows ({selectedEvidence.length})
                    </h4>
                    <span className="text-[11px] text-slate-500">
                      Immutable record references linked to this alert
                    </span>
                  </div>
                  <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-80">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                          <th className="py-2 px-3">Occurred</th>
                          <th className="py-2 px-3">Source / Ref</th>
                          <th className="py-2 px-3">Actor</th>
                          <th className="py-2 px-3 text-right">Amount</th>
                          <th className="py-2 px-3">Evidence Detail</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedEvidence.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-5 text-center text-slate-500">
                              No evidence rows linked.
                            </td>
                          </tr>
                        ) : (
                          selectedEvidence.map((ev) => {
                            let detailSummary = ev.detail_json;
                            try {
                              const parsed = JSON.parse(ev.detail_json) as Record<string, unknown>;
                              detailSummary = Object.entries(parsed)
                                .slice(0, 4)
                                .map(([k, v]) => `${k}: ${String(v)}`)
                                .join(' · ');
                            } catch {
                              // keep raw
                            }
                            return (
                              <tr key={ev.id} className="hover:bg-slate-50/80">
                                <td className="py-2 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                                  {ev.occurred_at.slice(0, 16).replace('T', ' ')}
                                </td>
                                <td className="py-2 px-3">
                                  <div className="font-semibold text-slate-800">{ev.evidence_type}</div>
                                  <div className="font-mono text-[10px] text-slate-500">
                                    {ev.record_ref || ev.record_id}
                                  </div>
                                </td>
                                <td className="py-2 px-3 text-slate-700">
                                  {ev.actor_name || ev.actor_id || '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                  {fmtKesMinor(ev.amount_minor)}
                                </td>
                                <td className="py-2 px-3 text-[11px] text-slate-600 max-w-xs truncate">
                                  {detailSummary}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* THRESHOLD RULES TAB */}
      {subTab === 'rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Effective-Dated Fraud &amp; Anomaly Thresholds
                </h3>
                <p className="text-xs text-slate-500">
                  All statistical and rule-based thresholds are database-driven. Verify seeded
                  defaults to match your branch risk appetite.
                </p>
              </div>
              {recentRuns.length > 0 && (
                <span className="text-[11px] text-slate-500 font-mono">
                  Last scan: {recentRuns[0].created_at.slice(0, 16).replace('T', ' ')}
                </span>
              )}
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                    <th className="py-2 px-3">Threshold Rule</th>
                    <th className="py-2 px-3">Value</th>
                    <th className="py-2 px-3">Effective From</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {FRAUD_RULE_DEFAULTS.map((def) => {
                    const row = rules.find((r) => r.rule_key === def.key && r.active === 1);
                    const valInt = row?.value_int ?? def.valueInt;
                    const verified = row?.verification_status === 'VERIFIED';
                    return (
                      <tr key={def.key} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900">{def.label}</div>
                          <div className="font-mono text-[10px] text-slate-500">{def.key}</div>
                          <div className="text-[11px] text-slate-500">{row?.note || def.note}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {formatRuleValue(valInt, def.unit)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                          {row?.effective_from || '2025-01-01'} ({row?.branch_id || '*'})
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                              verified
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-50 border border-amber-200 text-amber-800'
                            }`}
                          >
                            {verified ? 'VERIFIED' : 'NEEDS_VERIFICATION'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {!isReadOnlyRole && (
                            <Allow need="branches.manage"><button
                              type="button"
                              onClick={() => startEditRule(def.key)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 text-[11px] font-bold text-slate-700"
                            >
                              Adjust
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

          <Allow need="branches.manage"><form
            onSubmit={handleSaveRule}
            className="lg:col-span-4 rounded-[8px] border border-[#E2E8F0] bg-slate-50/70 p-4 space-y-3 h-fit"
          >
            <h3 className="text-xs font-bold text-slate-900">
              {editingRuleKey ? `Adjust ${editingRuleKey}` : 'Select a threshold row to adjust'}
            </h3>
            {!editingRuleKey ? (
              <p className="text-xs text-slate-500">
                Click <strong>Adjust</strong> on any rule in the table to customize the threshold
                value, branch scope, or effective date and mark it VERIFIED.
              </p>
            ) : (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Integer Value ({FRAUD_RULE_DEFAULTS.find((d) => d.key === editingRuleKey)?.unit})
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={editValueInt}
                    onChange={(e) => setEditValueInt(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono bg-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Branch (* = all)
                    </label>
                    <input
                      type="text"
                      value={editBranch}
                      onChange={(e) => setEditBranch(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Effective From
                    </label>
                    <input
                      type="date"
                      value={editEffectiveFrom}
                      onChange={(e) => setEditEffectiveFrom(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Audit Rationale / Note
                  </label>
                  <input
                    type="text"
                    value={editNote}
                    onChange={(e) => setEditNote(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={editVerified}
                    onChange={(e) => setEditVerified(e.target.checked)}
                  />
                  Mark threshold as VERIFIED
                </label>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3E26] text-white text-xs font-bold disabled:opacity-50"
                  >
                    {saving ? 'Saving…' : 'Save Threshold'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingRuleKey(null)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </form></Allow>
        </div>
      )}
      <AboutThisNumberDrawer {...drawerProps} />
    </div>
  );
};
