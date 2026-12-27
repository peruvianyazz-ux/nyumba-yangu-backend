import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Eye,
  FileText,
  Flag,
  Lock,
  RefreshCw,
  Save,
  ShieldCheck,
  Sliders,
  Unlock,
  X,
} from 'lucide-react';
import { businessHealthApi } from '../../lib/businessHealthApi.ts';
import {
  reportingApi,
  type JournalFullDetailResponse,
  type ReportingDrilldownRow,
} from '../../lib/reportingApi.ts';
import { BUSINESS_VERTICALS } from '../../shared/businessVerticals.ts';
import {
  computeBusinessHealthAssessment,
  fmtBpsPct,
  fmtMinorCurrency,
  HEALTH_RULE_UNITS,
} from '../../shared/businessHealth/engine.ts';
import {
  MINIMUM_BENCHMARK_COHORT,
  type BenchmarkComparisonResponse,
  type BenchmarkConsentRecord,
  type BenchmarkMetricDistribution,
  type BusinessHealthAssessment,
  type HealthChallengeRecord,
  type HealthChallengeType,
  type HealthDatasetPayload,
  type HealthIndicatorEvaluation,
  type HealthPillarEvaluation,
  type HealthPillarKey,
  type HealthRuleKey,
  type HealthRuleRecord,
  type HealthSnapshotRecord,
  type TransactionEvidenceLink,
} from '../../shared/businessHealth/types.ts';
import { periodYmFromDate } from '../../shared/erpAccounting.ts';
import {
  AboutNumberTrigger,
  AboutThisNumberDrawer,
} from '../modelGovernance/AboutThisNumberDrawer.tsx';
import { useGovernedFigures } from '../modelGovernance/useGovernedFigures.ts';
import type {
  AboutThisNumberPayload,
  UpsertFigureProvenanceInput,
} from '../../shared/modelGovernance/types.ts';

interface BusinessHealthConsoleProps {
  sessionToken: string;
  shopName: string;
  periodYm: string;
  businessType?: string;
  county?: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type HealthSubTab = 'scorecard' | 'commentary' | 'challenges' | 'rules' | 'benchmarks';

const RULE_LABELS: Record<HealthRuleKey, string> = {
  WEIGHT_LIQUIDITY_BPS: 'Pillar Weight: Liquidity (bps)',
  WEIGHT_PROFITABILITY_BPS: 'Pillar Weight: Profitability (bps)',
  WEIGHT_SOLVENCY_BPS: 'Pillar Weight: Solvency (bps)',
  WEIGHT_EFFICIENCY_BPS: 'Pillar Weight: Efficiency (bps)',
  WEIGHT_INVENTORY_HEALTH_BPS: 'Pillar Weight: Inventory Health (bps)',
  WEIGHT_CUSTOMER_RETENTION_BPS: 'Pillar Weight: Customer Retention (bps)',
  WEIGHT_COMPLIANCE_BPS: 'Pillar Weight: Compliance (bps)',
  WEIGHT_CONTINUITY_BPS: 'Pillar Weight: Continuity (bps)',
  TARGET_CURRENT_RATIO_BPS: 'Target Current Ratio (bps, 15000 = 1.50x)',
  TARGET_QUICK_RATIO_BPS: 'Target Quick Ratio (bps, 10000 = 1.00x)',
  TARGET_CASH_BUFFER_DAYS: 'Target Cash Operating Buffer (days)',
  TARGET_GROSS_MARGIN_BPS: 'Target Gross Margin (bps, 2500 = 25%)',
  TARGET_NET_MARGIN_BPS: 'Target Net Operating Margin (bps, 1000 = 10%)',
  TARGET_MAX_DEBT_TO_EQUITY_BPS: 'Max Healthy Debt-to-Equity (bps, 20000 = 2.00x)',
  TARGET_MIN_EQUITY_RATIO_BPS: 'Target Minimum Equity Ratio (bps, 3500 = 35%)',
  TARGET_MAX_CCC_DAYS: 'Max Cash Conversion Cycle (days)',
  TARGET_ASSET_TURNOVER_X100: 'Target Asset Turnover (x100, 120 = 1.20x)',
  TARGET_INVENTORY_TURNOVER_X100: 'Target Inventory Turnover (x100, 600 = 6.00x)',
  TARGET_REPEAT_CUSTOMER_BPS: 'Target Repeat Customer Share (bps, 3500 = 35%)',
  TARGET_MAX_SYNC_AGE_HOURS: 'Max Device Sync Age (hours)',
};

function fmtScore100(bps: number | null): string {
  if (bps === null || bps === undefined) return 'N/A';
  return (bps / 100).toFixed(1);
}

function fmtBenchmarkMetric(
  val: number | null,
  unit: BenchmarkMetricDistribution['unit']
): string {
  if (val === null || val === undefined) return '—';
  if (unit === 'score_100') return `${(val / 100).toFixed(1)}/100`;
  if (unit === 'ratio_x') return `${(val / 10000).toFixed(2)}x`;
  return `${(val / 100).toFixed(2)}%`;
}

function statusPillClass(status: HealthPillarEvaluation['status']): string {
  if (status === 'STRONG') return 'bg-emerald-100 text-emerald-800';
  if (status === 'MODERATE') return 'bg-sky-100 text-sky-800';
  if (status === 'ATTENTION') return 'bg-amber-100 text-amber-800';
  if (status === 'CRITICAL') return 'bg-rose-100 text-rose-800';
  return 'bg-slate-100 text-slate-700';
}

export const BusinessHealthConsole: React.FC<BusinessHealthConsoleProps> = ({
  sessionToken,
  shopName,
  periodYm,
  businessType,
  county,
  isReadOnlyRole = false,
  onNotify,
}) => {
  const [selectedPeriodYm, setSelectedPeriodYm] = useState(
    periodYm || periodYmFromDate()
  );
  const [subTab, setSubTab] = useState<HealthSubTab>('scorecard');
  const [loading, setLoading] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [dataset, setDataset] = useState<HealthDatasetPayload | null>(null);
  const [rules, setRules] = useState<HealthRuleRecord[]>([]);
  const [snapshots, setSnapshots] = useState<HealthSnapshotRecord[]>([]);
  const [challenges, setChallenges] = useState<HealthChallengeRecord[]>([]);
  const [consent, setConsent] = useState<BenchmarkConsentRecord | null>(null);
  const [benchmark, setBenchmark] = useState<BenchmarkComparisonResponse | null>(null);

  // Challenge Modal state
  const [challengeTarget, setChallengeTarget] = useState<{
    pillar: HealthPillarKey;
    indicatorKey: string;
    indicatorLabel: string;
  } | null>(null);
  const [challengeType, setChallengeType] =
    useState<HealthChallengeType>('DATA_DISPUTE');
  const [challengeReason, setChallengeReason] = useState('');
  const [challengeProposed, setChallengeProposed] = useState('');
  const [challengeEvidenceRef, setChallengeEvidenceRef] = useState('');
  const [submittingChallenge, setSubmittingChallenge] = useState(false);

  // Rule Editor state
  const [ruleDraftValues, setRuleDraftValues] = useState<Record<string, string>>({});
  const [savingRuleKey, setSavingRuleKey] = useState<HealthRuleKey | null>(null);

  // Benchmark consent draft state
  const [consentVertical, setConsentVertical] = useState(businessType || 'Shopping');
  const [consentCounty, setConsentCounty] = useState(county || 'Nairobi');
  const [savingConsent, setSavingConsent] = useState(false);

  // Evidence Drilldown Drawer state
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [evidenceTitle, setEvidenceTitle] = useState('');
  const [evidenceLink, setEvidenceLink] = useState<TransactionEvidenceLink | null>(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [glRows, setGlRows] = useState<ReportingDrilldownRow[]>([]);
  const [journalDetails, setJournalDetails] = useState<JournalFullDetailResponse[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [inputsRes, snapsRes, chalRes, consentRes] = await Promise.all([
        businessHealthApi.getInputs(
          { period_ym: selectedPeriodYm },
          sessionToken
        ),
        businessHealthApi.listSnapshots('__consolidated__', sessionToken),
        businessHealthApi.listChallenges(sessionToken),
        businessHealthApi.getBenchmarkConsent(sessionToken),
      ]);

      setDataset(inputsRes.dataset);
      setRules(inputsRes.rules || []);
      setSnapshots(snapsRes.snapshots || []);
      setChallenges(chalRes.challenges || []);
      setConsent(consentRes.consent);

      const vNorm =
        consentRes.consent?.vertical_norm ||
        inputsRes.dataset.business_vertical ||
        businessType ||
        'Shopping';
      const cNorm =
        consentRes.consent?.county_norm ||
        inputsRes.dataset.county ||
        county ||
        'Unknown';
      setConsentVertical(vNorm);
      setConsentCounty(cNorm);

      const drafts: Record<string, string> = {};
      for (const key of Object.keys(HEALTH_RULE_UNITS) as HealthRuleKey[]) {
        drafts[key] = String(inputsRes.policy.values[key] ?? 0);
      }
      setRuleDraftValues(drafts);

      const benchRes = await businessHealthApi.getBenchmarks(
        {
          period_ym: selectedPeriodYm,
          vertical_norm: vNorm,
          county_norm: cNorm,
        },
        sessionToken
      );
      setBenchmark(benchRes);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load business health data.'
      );
    } finally {
      setLoading(false);
    }
  }, [sessionToken, selectedPeriodYm, businessType, county]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const assessment: BusinessHealthAssessment | null = useMemo(() => {
    if (!dataset) return null;
    return computeBusinessHealthAssessment(dataset, rules);
  }, [dataset, rules]);

  const calcDate = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const governedFigures = useMemo<UpsertFigureProvenanceInput[]>(() => {
    if (!assessment) return [];
    const baseSources = ['erp_journals', 'sales', 'inventory_science', 'health_rules', 'pos_shifts'];
    const items: UpsertFigureProvenanceInput[] = [
      {
        figure_key: `health_composite_${assessment.period_ym}`,
        figure_label: `Composite Business Health Score (${assessment.period_ym})`,
        domain: 'business_health',
        branch_id: '__consolidated__',
        point_value_text: `${fmtScore100(assessment.overall_score_bps)}/100 (Grade ${assessment.overall_grade})`,
        unit: 'score_100',
        data_provenance: {
          sources: baseSources,
          period_ym: assessment.period_ym,
          completeness_bps: assessment.data_completeness_bps,
        },
        model_id: 'business_health_8pillar_v1',
        model_version: 'health_8pillar_v1',
        baseline_model_id: 'equal_weight_health_baseline',
        calculation_date: calcDate,
        training_window_start: `${assessment.period_ym}-01`,
        training_window_end: calcDate,
        validation_metrics: {
          data_completeness_bps: assessment.data_completeness_bps,
          rules_verified: assessment.rules_verified,
        },
        known_limitations: [
          assessment.unverified_rule_keys.length > 0
            ? `${assessment.unverified_rule_keys.length} effective-dated health rule(s) remain NEEDS_VERIFICATION.`
            : 'All health scoring weights verified.',
          assessment.missing_data_summary.length > 0
            ? `Missing data gaps detected in ${assessment.missing_data_summary.length} pillar(s).`
            : 'No missing pillar inputs detected.',
        ],
        inputs: assessment.pillars.map((p) => ({
          name: p.label,
          value_text: `${fmtScore100(p.score_bps)}/100 (w=${fmtBpsPct(p.configured_weight_bps)})`,
          role: 'pillar_score',
        })),
      },
    ];
    for (const p of assessment.pillars) {
      items.push({
        figure_key: `health_pillar_${p.pillar}_${assessment.period_ym}`,
        figure_label: `${p.label} Score (${assessment.period_ym})`,
        domain: 'business_health',
        branch_id: '__consolidated__',
        point_value_text: `${fmtScore100(p.score_bps)}/100 (${p.status})`,
        unit: 'score_100',
        data_provenance: { sources: baseSources, period_ym: assessment.period_ym },
        model_id: 'business_health_8pillar_v1',
        model_version: 'health_8pillar_v1',
        baseline_model_id: 'equal_weight_health_baseline',
        calculation_date: calcDate,
        training_window_start: `${assessment.period_ym}-01`,
        training_window_end: calcDate,
        validation_metrics: {
          data_completeness_bps: p.data_completeness_bps,
          configured_weight_bps: p.configured_weight_bps,
        },
        known_limitations: p.missing_data.length > 0 ? p.missing_data : ['Deterministic formula evaluation over ledger and operational data.'],
        inputs: p.indicators.map((ind) => ({
          name: ind.label,
          value_text: `${ind.raw_metric_display} (${fmtScore100(ind.score_bps)}/100)`,
          role: 'indicator',
        })),
      });
    }
    return items;
  }, [assessment, calcDate]);

  const { openAbout, drawerProps } = useGovernedFigures(
    { sessionToken, isReadOnlyRole, onNotify },
    governedFigures
  );

  const handleSaveSnapshot = async () => {
    if (!assessment) return;
    setSavingSnapshot(true);
    try {
      await businessHealthApi.saveSnapshot(assessment, sessionToken);
      onNotify(
        consent?.opted_in
          ? 'Health snapshot saved and anonymised cohort metrics updated.'
          : 'Health snapshot saved.',
        'ok'
      );
      await loadAll();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not save health snapshot.',
        'err'
      );
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleOpenEvidence = async (
    title: string,
    link: TransactionEvidenceLink
  ) => {
    setEvidenceTitle(title);
    setEvidenceLink(link);
    setEvidenceOpen(true);
    setGlRows([]);
    setJournalDetails([]);

    if (link.link_type === 'gl_drilldown' && link.account_codes?.length) {
      setEvidenceLoading(true);
      try {
        const res = await reportingApi.getDrilldown(
          {
            account_codes: link.account_codes,
            from_period_ym: link.from_period_ym || selectedPeriodYm,
            to_period_ym: link.to_period_ym || selectedPeriodYm,
            cumulative: Boolean(link.cumulative),
            limit: 40,
          },
          sessionToken
        );
        setGlRows(res.rows || []);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Failed to load GL drilldown.',
          'err'
        );
      } finally {
        setEvidenceLoading(false);
      }
    } else if (link.link_type === 'journal' && link.journal_ids?.length) {
      setEvidenceLoading(true);
      try {
        const details = await Promise.all(
          link.journal_ids
            .slice(0, 5)
            .map((id) => reportingApi.getJournalDetail(id, sessionToken))
        );
        setJournalDetails(details);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Failed to load journal details.',
          'err'
        );
      } finally {
        setEvidenceLoading(false);
      }
    }
  };

  const handleInspectJournal = async (journalId: string) => {
    setEvidenceLoading(true);
    try {
      const detail = await reportingApi.getJournalDetail(journalId, sessionToken);
      setJournalDetails([detail]);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not load journal entry.',
        'err'
      );
    } finally {
      setEvidenceLoading(false);
    }
  };

  const handleSubmitChallenge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeTarget || !challengeReason.trim()) return;
    setSubmittingChallenge(true);
    try {
      await businessHealthApi.createChallenge(
        {
          branch_id: dataset?.branch_id || '__consolidated__',
          snapshot_id: snapshots[0]?.id || null,
          pillar_key: challengeTarget.pillar,
          indicator_key: challengeTarget.indicatorKey,
          challenge_type: challengeType,
          reason: challengeReason.trim(),
          proposed_value_text: challengeProposed.trim() || undefined,
          evidence_ref: challengeEvidenceRef.trim() || undefined,
        },
        sessionToken
      );
      onNotify('Score challenge logged for review.', 'ok');
      setChallengeTarget(null);
      setChallengeReason('');
      setChallengeProposed('');
      setChallengeEvidenceRef('');
      await loadAll();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to submit challenge.',
        'err'
      );
    } finally {
      setSubmittingChallenge(false);
    }
  };

  const handleResolveChallenge = async (
    id: string,
    status: 'RESOLVED' | 'DISMISSED'
  ) => {
    try {
      await businessHealthApi.resolveChallenge(
        id,
        {
          status,
          resolution_note:
            status === 'RESOLVED'
              ? 'Reviewed and verified against underlying ledger records.'
              : 'Reviewed; current automated calculation confirmed.',
        },
        sessionToken
      );
      onNotify(`Challenge marked ${status}.`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not update challenge.',
        'err'
      );
    }
  };

  const handleSaveRule = async (
    ruleKey: HealthRuleKey,
    verify: boolean
  ) => {
    if (isReadOnlyRole) return;
    const rawVal = Number(ruleDraftValues[ruleKey] ?? 0);
    if (!Number.isFinite(rawVal) || rawVal < 0) {
      onNotify('Rule value must be a non-negative integer.', 'err');
      return;
    }
    setSavingRuleKey(ruleKey);
    try {
      await businessHealthApi.upsertRule(
        {
          rule_key: ruleKey,
          value_int: Math.round(rawVal),
          verification_status: verify ? 'VERIFIED' : 'NEEDS_VERIFICATION',
        },
        sessionToken
      );
      onNotify(
        verify
          ? `Verified and saved ${ruleKey}.`
          : `Updated ${ruleKey}.`,
        'ok'
      );
      await loadAll();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to save rule.',
        'err'
      );
    } finally {
      setSavingRuleKey(null);
    }
  };

  const handleToggleConsent = async (optedIn: boolean) => {
    if (isReadOnlyRole) return;
    setSavingConsent(true);
    try {
      await businessHealthApi.updateBenchmarkConsent(
        {
          opted_in: optedIn,
          vertical_norm: consentVertical.trim() || 'Shopping',
          county_norm: consentCounty.trim() || 'Unknown',
        },
        sessionToken
      );
      onNotify(
        optedIn
          ? 'Opted in to anonymised industry & county benchmarking.'
          : 'Opted out — your anonymised benchmark contributions were removed.',
        'ok'
      );
      await loadAll();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to update benchmark consent.',
        'err'
      );
    } finally {
      setSavingConsent(false);
    }
  };

  const openChallengesCount = challenges.filter(
    (c) => c.status === 'OPEN' || c.status === 'UNDER_REVIEW'
  ).length;

  return (
    <div className="space-y-5">
      {/* Executive Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">
                Business Health Index, Management Commentary &amp; Benchmarks
              </h3>
              {assessment && (
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    assessment.rules_verified
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {assessment.rules_verified
                    ? 'Weights & Thresholds Verified'
                    : `${assessment.unverified_rule_keys.length} Rules Pending Verification`}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">
              {shopName} • Every indicator displays its exact formula, operands, effective-dated weight, and missing inputs so owners can audit or challenge any score.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-slate-600 inline-flex items-center gap-1.5">
              <span>Period:</span>
              <input
                type="month"
                value={selectedPeriodYm}
                onChange={(e) => setSelectedPeriodYm(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-mono"
              />
            </label>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {!isReadOnlyRole && assessment && (
              <Allow need="reports.view"><button
                type="button"
                onClick={() => void handleSaveSnapshot()}
                disabled={savingSnapshot}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSnapshot ? 'Saving...' : 'Save Snapshot'}
              </button></Allow>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        {assessment && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
                  Composite Health Score
                </div>
                <AboutNumberTrigger
                  compact
                  onClick={() => {
                    const first = governedFigures[0];
                    if (first) openAbout(first as AboutThisNumberPayload);
                  }}
                />
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-slate-900">
                  {fmtScore100(assessment.overall_score_bps)}
                </span>
                <span className="text-xs text-slate-500">/ 100</span>
                <span className="ml-auto px-2 py-0.5 rounded bg-slate-900 text-white text-xs font-bold">
                  Grade {assessment.overall_grade}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
                  Data Completeness
                </div>
                <AboutNumberTrigger
                  compact
                  onClick={() =>
                    openAbout({
                      figure_key: `health_completeness_${assessment.period_ym}`,
                      figure_label: `Health Data Completeness (${assessment.period_ym})`,
                      domain: 'business_health',
                      branch_id: '__consolidated__',
                      point_value_text: fmtBpsPct(assessment.data_completeness_bps),
                      unit: 'bps',
                      data_provenance: {
                        sources: ['erp_journals', 'sales', 'inventory_science', 'pos_shifts'],
                        period_ym: assessment.period_ym,
                      },
                      model_id: 'business_health_8pillar_v1',
                      model_version: 'health_8pillar_v1',
                      baseline_model_id: 'equal_weight_health_baseline',
                      calculation_date: calcDate,
                      training_window_start: `${assessment.period_ym}-01`,
                      training_window_end: calcDate,
                      validation_metrics: { pillars_with_gaps: assessment.missing_data_summary.length },
                      known_limitations:
                        assessment.missing_data_summary.length > 0
                          ? assessment.missing_data_summary.flatMap((m) =>
                              m.items.map((it) => `${m.pillar_label}: ${it}`)
                            )
                          : ['All expected tables populated.'],
                      inputs: assessment.pillars.map((p) => ({
                        name: p.label,
                        value_text: fmtBpsPct(p.data_completeness_bps),
                        role: 'completeness',
                      })),
                    })
                  }
                />
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-slate-900">
                  {fmtBpsPct(assessment.data_completeness_bps)}
                </span>
                <span className="text-[11px] text-slate-500 ml-auto">
                  {assessment.missing_data_summary.length} pillars w/ gaps
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
                Open Challenges
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-slate-900">
                  {openChallengesCount}
                </span>
                <span className="text-[11px] text-slate-500 ml-auto">
                  {challenges.length} total logged
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">
                Peer Benchmarking
              </div>
              <div className="mt-1 flex items-center gap-2">
                {consent?.opted_in ? (
                  <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1">
                    <Unlock className="w-3.5 h-3.5" />
                    Opted In ({consent.vertical_norm} • {consent.county_norm})
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-slate-600 inline-flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5" />
                    Opted Out (Private)
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5">
        {(
          [
            { id: 'scorecard', label: '8-Pillar Scorecard & Formulas', icon: BarChart3 },
            { id: 'commentary', label: 'Management Commentary', icon: FileText },
            { id: 'challenges', label: `Missing Data & Challenges (${openChallengesCount})`, icon: Flag },
            { id: 'rules', label: 'Weights & Effective Rules', icon: Sliders },
            { id: 'benchmarks', label: 'Anonymised Benchmarks', icon: ShieldCheck },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                subTab === t.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-800">
          {error}
        </div>
      ) : loading && !assessment ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
          Computing transparent 8-pillar health score and deterministic commentary...
        </div>
      ) : assessment ? (
        <>
          {/* 1. 8-PILLAR SCORECARD */}
          {subTab === 'scorecard' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {assessment.pillars.map((pillar) => (
                <div
                  key={pillar.pillar}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-900">
                          {pillar.label}
                        </h4>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${statusPillClass(
                            pillar.status
                          )}`}
                        >
                          {pillar.status}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">
                          Weight: {fmtBpsPct(pillar.configured_weight_bps)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {pillar.description}
                      </p>
                    </div>
                    <div className="text-right space-y-1">
                      <div className="text-xl font-bold font-mono text-slate-900">
                        {fmtScore100(pillar.score_bps)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {fmtBpsPct(pillar.data_completeness_bps)} data
                      </div>
                      <AboutNumberTrigger
                        compact
                        onClick={() => {
                          const match = governedFigures.find(
                            (g) => g.figure_key === `health_pillar_${pillar.pillar}_${assessment.period_ym}`
                          );
                          if (match) openAbout(match as AboutThisNumberPayload);
                        }}
                      />
                    </div>
                  </div>

                  {pillar.missing_data.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900 space-y-1">
                      <div className="font-semibold inline-flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Missing Data Notice
                      </div>
                      {pillar.missing_data.map((m, idx) => (
                        <div key={idx}>• {m}</div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {pillar.indicators.map((ind: HealthIndicatorEvaluation) => (
                      <div
                        key={ind.indicator_key}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-bold text-slate-900">
                              {ind.label}
                            </div>
                            <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                              Formula: {ind.formula}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-xs font-bold font-mono text-slate-900">
                              {ind.raw_metric_display}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Score: {fmtScore100(ind.score_bps)}/100 • Target:{' '}
                              {ind.target_display}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2 text-[11px] text-slate-700">
                          {ind.operands.map((op, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono"
                            >
                              {op.label}: {op.value_text}
                            </span>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] text-slate-500">
                              Sub-weight: {fmtBpsPct(ind.weight_within_pillar_bps)}
                            </span>
                            {ind.tx_links.slice(0, 2).map((lnk, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() =>
                                  void handleOpenEvidence(
                                    `${pillar.label} — ${ind.label}`,
                                    lnk
                                  )
                                }
                                className="px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[10px] font-semibold text-slate-700 inline-flex items-center gap-1"
                              >
                                <Eye className="w-3 h-3" />
                                {lnk.label}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <AboutNumberTrigger
                              compact
                              onClick={() =>
                                openAbout({
                                  figure_key: `health_ind_${ind.indicator_key}_${assessment.period_ym}`,
                                  figure_label: `${ind.label} (${assessment.period_ym})`,
                                  domain: 'business_health',
                                  branch_id: '__consolidated__',
                                  point_value_text: `${ind.raw_metric_display} (${fmtScore100(ind.score_bps)}/100)`,
                                  unit: 'score_100',
                                  data_provenance: {
                                    sources: ['erp_journals', 'sales', 'health_rules'],
                                    formula: ind.formula,
                                  },
                                  model_id: 'business_health_8pillar_v1',
                                  model_version: 'health_8pillar_v1',
                                  baseline_model_id: 'equal_weight_health_baseline',
                                  calculation_date: calcDate,
                                  training_window_start: `${assessment.period_ym}-01`,
                                  training_window_end: calcDate,
                                  validation_metrics: {
                                    target: ind.target_display,
                                    sub_weight_bps: ind.weight_within_pillar_bps,
                                  },
                                  known_limitations: [
                                    `Formula: ${ind.formula}`,
                                    'Scored against effective-dated target rules.',
                                  ],
                                  inputs: ind.operands.map((op) => ({
                                    name: op.label,
                                    value_text: op.value_text,
                                    role: 'operand',
                                  })),
                                })
                              }
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setChallengeTarget({
                                  pillar: pillar.pillar,
                                  indicatorKey: ind.indicator_key,
                                  indicatorLabel: ind.label,
                                })
                              }
                              className="px-2 py-0.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[10px] font-semibold text-amber-900 inline-flex items-center gap-1"
                            >
                              <Flag className="w-3 h-3" />
                              Challenge
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 2. DETERMINISTIC MANAGEMENT COMMENTARY */}
          {subTab === 'commentary' && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Deterministic Management Commentary ({assessment.period_ym})
                  </h4>
                  <p className="text-xs text-slate-500">
                    Generated strictly from deterministic templates citing verified figures and linked directly to supporting ledger journals and operational records.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {assessment.commentary.map((item) => (
                  <article
                    key={item.id}
                    className="rounded-lg border border-slate-200 p-4 space-y-2.5 bg-slate-50/50"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            item.severity === 'POSITIVE'
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.severity === 'CRITICAL'
                              ? 'bg-rose-100 text-rose-800'
                              : item.severity === 'WATCH'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {item.pillar} • {item.severity}
                        </span>
                        <h5 className="text-xs font-bold text-slate-900">
                          {item.headline}
                        </h5>
                      </div>
                    </div>

                    <p className="text-xs text-slate-700 leading-relaxed">
                      {item.narrative}
                    </p>

                    <div className="flex flex-wrap items-center gap-2">
                      {item.cited_figures.map((fig, idx) => (
                        <span
                          key={idx}
                          className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-mono text-slate-800"
                        >
                          {fig.label}: <strong>{fig.value_text}</strong>
                        </span>
                      ))}
                    </div>

                    {item.tx_links.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="text-[11px] text-slate-500">
                          Supporting Evidence:
                        </span>
                        {item.tx_links.map((lnk, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() =>
                              void handleOpenEvidence(item.headline, lnk)
                            }
                            className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800 inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            {lnk.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {/* 3. MISSING DATA & CHALLENGES */}
          {subTab === 'challenges' && (
            <div className="space-y-4">
              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <h4 className="text-sm font-bold text-slate-900">
                  Missing Data Disclosures ({assessment.missing_data_summary.length} pillars affected)
                </h4>
                {assessment.missing_data_summary.length === 0 ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 inline-flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    All 8 pillars have complete underlying inputs for {assessment.period_ym}.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {assessment.missing_data_summary.map((gap) => (
                      <div
                        key={gap.pillar}
                        className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-amber-950">
                            {gap.pillar_label}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setChallengeTarget({
                                pillar: gap.pillar,
                                indicatorKey: `${gap.pillar.toLowerCase()}_missing_data`,
                                indicatorLabel: `${gap.pillar_label} Missing Data`,
                              })
                            }
                            className="text-[10px] font-semibold underline text-amber-900"
                          >
                            Log Note / Challenge
                          </button>
                        </div>
                        {gap.items.map((txt, i) => (
                          <p key={i} className="text-[11px] text-amber-900">
                            • {txt}
                          </p>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <h4 className="text-sm font-bold text-slate-900">
                  Owner &amp; Auditor Score Challenges ({challenges.length})
                </h4>
                {challenges.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No score challenges logged yet. Click &ldquo;Challenge&rdquo; on any indicator in the 8-Pillar Scorecard to dispute data or missing inputs.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {challenges.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-start justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-semibold">
                              {c.pillar_key} • {c.indicator_key}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold">
                              {c.challenge_type}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                c.status === 'RESOLVED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : c.status === 'DISMISSED'
                                  ? 'bg-slate-200 text-slate-700'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {c.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-800">{c.reason}</p>
                          {c.proposed_value_text && (
                            <p className="text-[11px] text-slate-600">
                              Proposed value/note: {c.proposed_value_text}
                            </p>
                          )}
                          {c.resolution_note && (
                            <p className="text-[11px] text-emerald-700">
                              Resolution: {c.resolution_note}
                            </p>
                          )}
                        </div>
                        {!isReadOnlyRole &&
                          (c.status === 'OPEN' || c.status === 'UNDER_REVIEW') && (
                            <div className="flex items-center gap-1.5">
                              <Allow need="ledger.post"><button
                                type="button"
                                onClick={() =>
                                  void handleResolveChallenge(c.id, 'RESOLVED')
                                }
                                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                              >
                                Resolve
                              </button></Allow>
                              <Allow need="ledger.post"><button
                                type="button"
                                onClick={() =>
                                  void handleResolveChallenge(c.id, 'DISMISSED')
                                }
                                className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold"
                              >
                                Dismiss
                              </button></Allow>
                            </div>
                          )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* 4. EFFECTIVE-DATED WEIGHTS & RULES */}
          {subTab === 'rules' && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Effective-Dated Pillar Weights &amp; Scoring Thresholds
                </h4>
                <p className="text-xs text-slate-500">
                  All seeded weights and targets start marked NEEDS_VERIFICATION. Review and verify your business thresholds below.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Rule</th>
                      <th className="py-2 px-3 font-semibold">Unit</th>
                      <th className="py-2 px-3 font-semibold">Status</th>
                      <th className="py-2 px-3 font-semibold">Value</th>
                      {!isReadOnlyRole && (
                        <th className="py-2 pl-3 font-semibold text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(Object.keys(HEALTH_RULE_UNITS) as HealthRuleKey[]).map((key) => {
                      const activeRule = rules.find((r) => r.rule_key === key && r.active === 1);
                      const verified = activeRule?.verification_status === 'VERIFIED';
                      return (
                        <tr key={key}>
                          <td className="py-2 pr-3">
                            <div className="font-semibold text-slate-900">
                              {RULE_LABELS[key]}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500">
                              {key} • eff. {activeRule?.effective_from || '2025-01-01'}
                            </div>
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600">
                            {HEALTH_RULE_UNITS[key]}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                verified
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {verified ? 'VERIFIED' : 'NEEDS_VERIFICATION'}
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              min={0}
                              disabled={isReadOnlyRole}
                              value={ruleDraftValues[key] ?? ''}
                              onChange={(e) =>
                                setRuleDraftValues((prev) => ({
                                  ...prev,
                                  [key]: e.target.value,
                                }))
                              }
                              className="w-28 px-2 py-1 rounded border border-slate-200 font-mono text-xs bg-white"
                            />
                          </td>
                          {!isReadOnlyRole && (
                            <td className="py-2 pl-3 text-right space-x-1.5 whitespace-nowrap">
                              <Allow need="ledger.post"><button
                                type="button"
                                disabled={savingRuleKey === key}
                                onClick={() => void handleSaveRule(key, false)}
                                className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                              >
                                Save
                              </button></Allow>
                              <Allow need="ledger.post"><button
                                type="button"
                                disabled={savingRuleKey === key}
                                onClick={() => void handleSaveRule(key, true)}
                                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                              >
                                Save &amp; Verify
                              </button></Allow>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 5. ANONYMISED BENCHMARKS */}
          {subTab === 'benchmarks' && (
            <div className="space-y-4">
              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-slate-900">
                      Opt-In Consent for Anonymised Peer Benchmarking
                    </h4>
                    <p className="text-xs text-slate-600 max-w-2xl">
                      When you opt in, only anonymised period scores and ratios are shared into your vertical &amp; county cohort. Benchmarks appear strictly when at least{' '}
                      <strong>{MINIMUM_BENCHMARK_COHORT} businesses</strong> contribute, and no single business is ever exposed.
                    </p>
                  </div>
                  {!isReadOnlyRole && (
                    <Allow need="branches.manage"><button
                      type="button"
                      disabled={savingConsent}
                      onClick={() =>
                        void handleToggleConsent(!(consent?.opted_in ?? false))
                      }
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                        consent?.opted_in
                          ? 'border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      }`}
                    >
                      {consent?.opted_in ? (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          Revoke Opt-In &amp; Remove Data
                        </>
                      ) : (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          Opt In to Anonymised Benchmarks
                        </>
                      )}
                    </button></Allow>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="text-xs space-y-1">
                    <span className="font-semibold text-slate-700">
                      Business Vertical Cohort
                    </span>
                    <MazeSelect
                      disabled={isReadOnlyRole}
                      value={consentVertical}
                      onChange={(e) => setConsentVertical(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                    >
                      {BUSINESS_VERTICALS.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.shortLabel} ({v.id})
                        </option>
                      ))}
                      {!BUSINESS_VERTICALS.some((v) => v.id === consentVertical) && (
                        <option value={consentVertical}>{consentVertical}</option>
                      )}
                    </MazeSelect>
                  </label>
                  <label className="text-xs space-y-1">
                    <span className="font-semibold text-slate-700">
                      County Cohort
                    </span>
                    <input
                      type="text"
                      disabled={isReadOnlyRole}
                      value={consentCounty}
                      onChange={(e) => setConsentCounty(e.target.value)}
                      placeholder="e.g. Nairobi, Mombasa, Kiambu"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                    />
                  </label>
                </div>
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-900">
                    Vertical &amp; County Cohort Quartiles ({benchmark?.vertical_norm || consentVertical} • {benchmark?.county_norm || consentCounty} • {selectedPeriodYm})
                  </h4>
                  <span className="text-xs font-mono text-slate-600">
                    Contributors: {benchmark?.contributor_count ?? 0} / {MINIMUM_BENCHMARK_COHORT} min
                  </span>
                </div>

                {!benchmark || !benchmark.opted_in ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                    You are currently opted out. Opt in above and save a health snapshot to compare against anonymised peers when at least {MINIMUM_BENCHMARK_COHORT} businesses contribute.
                  </div>
                ) : !benchmark.eligible ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2.5">
                    <Lock className="w-4 h-4 mt-0.5 shrink-0" />
                    <div>
                      <div className="font-bold">Privacy Threshold Active ({benchmark.contributor_count} of {benchmark.min_cohort_required} required)</div>
                      <div className="mt-0.5">{benchmark.privacy_notice}</div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                      {benchmark.privacy_notice}
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2 pr-3 font-semibold">Metric</th>
                            <th className="py-2 px-3 font-semibold">Your Value</th>
                            <th className="py-2 px-3 font-semibold">25th Pct</th>
                            <th className="py-2 px-3 font-semibold">Median (50th)</th>
                            <th className="py-2 px-3 font-semibold">75th Pct</th>
                            <th className="py-2 pl-3 font-semibold">Cohort Band</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono">
                          {benchmark.distributions.map((dist) => (
                            <tr key={dist.metric_key}>
                              <td className="py-2 pr-3 font-sans font-semibold text-slate-900">
                                {dist.label}
                              </td>
                              <td className="py-2 px-3 font-bold text-slate-900">
                                {fmtBenchmarkMetric(dist.your_value, dist.unit)}
                              </td>
                              <td className="py-2 px-3 text-slate-600">
                                {fmtBenchmarkMetric(dist.p25, dist.unit)}
                              </td>
                              <td className="py-2 px-3 font-semibold text-slate-800">
                                {fmtBenchmarkMetric(dist.p50_median, dist.unit)}
                              </td>
                              <td className="py-2 px-3 text-slate-600">
                                {fmtBenchmarkMetric(dist.p75, dist.unit)}
                              </td>
                              <td className="py-2 pl-3 font-sans">
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-semibold">
                                  {dist.percentile_band}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
            </div>
          )}
        </>
      ) : null}

      {/* Challenge Modal */}
      {challengeTarget && (
        <div className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto p-4 sm:p-8">
          <Allow need="reports.view"><form
            onSubmit={handleSubmitChallenge}
            className="w-full max-w-2xl mx-auto my-auto rounded-2xl bg-white dark:bg-[#0A0A0A] border border-slate-200 dark:border-neutral-800 p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Challenge Indicator Score
                </h4>
                <p className="text-xs text-slate-500">
                  {challengeTarget.pillar} • {challengeTarget.indicatorLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setChallengeTarget(null)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="block text-xs space-y-1">
              <span className="font-semibold text-slate-700">Challenge Type</span>
              <MazeSelect
                value={challengeType}
                onChange={(e) =>
                  setChallengeType(e.target.value as HealthChallengeType)
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
              >
                <option value="DATA_DISPUTE">Data Dispute</option>
                <option value="MISSING_DATA">Missing Data Explanation</option>
                <option value="WEIGHT_CHALLENGE">Pillar Weight Challenge</option>
                <option value="CALCULATION_REVIEW">Calculation Review</option>
              </MazeSelect>
            </label>

            <label className="block text-xs space-y-1">
              <span className="font-semibold text-slate-700">
                Reason / Audit Note
              </span>
              <textarea
                required
                rows={3}
                value={challengeReason}
                onChange={(e) => setChallengeReason(e.target.value)}
                placeholder="Describe which figure or missing input looks inaccurate..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
              />
            </label>

            <label className="block text-xs space-y-1">
              <span className="font-semibold text-slate-700">
                Proposed Correction (optional)
              </span>
              <input
                type="text"
                value={challengeProposed}
                onChange={(e) => setChallengeProposed(e.target.value)}
                placeholder="e.g. Unposted M-Pesa deposit KES 45,000.00"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
              />
            </label>

            <label className="block text-xs space-y-1">
              <span className="font-semibold text-slate-700">
                Evidence / Document Ref (optional)
              </span>
              <input
                type="text"
                value={challengeEvidenceRef}
                onChange={(e) => setChallengeEvidenceRef(e.target.value)}
                placeholder="e.g. Receipt #RCP-1042 or Journal jrn_..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
              />
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setChallengeTarget(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingChallenge}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-60"
              >
                {submittingChallenge ? 'Submitting...' : 'Submit Challenge'}
              </button>
            </div>
          </form></Allow>
        </div>
      )}

      {/* Supporting Transaction Evidence Full-Screen View */}
      {evidenceOpen && evidenceLink && (
        <div className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col">
          <div className="w-full max-w-4xl mx-auto bg-white dark:bg-[#0A0A0A] h-full overflow-y-auto p-5 sm:p-8 space-y-4 border-x border-slate-200 dark:border-neutral-800">
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Transaction &amp; Ledger Evidence
                </h4>
                <p className="text-xs text-slate-500">
                  {evidenceTitle} • {evidenceLink.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEvidenceOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {evidenceLoading ? (
              <div className="py-8 text-center text-xs text-slate-500">
                Loading supporting ledger lines and source transactions...
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                {glRows.length > 0 && (
                  <div className="space-y-2">
                    <h5 className="font-bold text-slate-800">
                      Posted GL Journal Lines ({glRows.length})
                    </h5>
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-slate-50 border-b border-slate-200">
                          <tr>
                            <th className="p-2">Date</th>
                            <th className="p-2">Account</th>
                            <th className="p-2">Memo</th>
                            <th className="p-2 text-right">Debit</th>
                            <th className="p-2 text-right">Credit</th>
                            <th className="p-2">Journal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {glRows.map((row) => (
                            <tr key={row.line_id}>
                              <td className="p-2 font-mono">{row.entry_date}</td>
                              <td className="p-2">
                                <span className="font-mono font-semibold">
                                  {row.account_code}
                                </span>{' '}
                                {row.account_name || ''}
                              </td>
                              <td className="p-2 text-slate-600">
                                {row.line_memo || row.journal_memo || '—'}
                              </td>
                              <td className="p-2 text-right font-mono">
                                {row.debit_minor
                                  ? fmtMinorCurrency(
                                      row.debit_minor,
                                      dataset?.currency || 'KES'
                                    )
                                  : '—'}
                              </td>
                              <td className="p-2 text-right font-mono">
                                {row.credit_minor
                                  ? fmtMinorCurrency(
                                      row.credit_minor,
                                      dataset?.currency || 'KES'
                                    )
                                  : '—'}
                              </td>
                              <td className="p-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleInspectJournal(row.journal_id)
                                  }
                                  className="underline font-mono text-sky-700"
                                >
                                  {row.journal_id.slice(0, 12)}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {journalDetails.length > 0 && (
                  <div className="space-y-3">
                    <h5 className="font-bold text-slate-800">
                      Balanced Journal Detail ({journalDetails.length})
                    </h5>
                    {journalDetails.map((jd) => (
                      <div
                        key={jd.entry.id}
                        className="rounded-lg border border-slate-200 p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-slate-900">
                            {jd.entry.id} • {jd.entry.entry_date} ({jd.entry.source_type})
                          </span>
                          <span className="text-slate-600">{jd.entry.memo}</span>
                        </div>
                        <div className="space-y-1">
                          {jd.lines.map((l) => (
                            <div
                              key={l.id}
                              className="flex justify-between font-mono text-[11px] text-slate-700"
                            >
                              <span>
                                {l.account_code} {l.account_name || ''}
                              </span>
                              <span>
                                Dr{' '}
                                {fmtMinorCurrency(
                                  l.debit_minor,
                                  dataset?.currency || 'KES'
                                )}{' '}
                                | Cr{' '}
                                {fmtMinorCurrency(
                                  l.credit_minor,
                                  dataset?.currency || 'KES'
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {evidenceLink.link_type === 'ar_invoices' && dataset && (
                  <div className="space-y-2">
                    <h5 className="font-bold text-slate-800">
                      Customer Invoices &amp; Retention Snapshots
                    </h5>
                    {dataset.ar_invoices.slice(0, 15).map((inv) => (
                      <div
                        key={inv.id}
                        className="rounded border border-slate-200 p-2.5 flex justify-between"
                      >
                        <span>
                          <strong>{inv.invoice_no}</strong> • Due {inv.due_date} ({inv.status})
                        </span>
                        <span className="font-mono">
                          Bal: {fmtMinorCurrency(inv.balance_minor, dataset.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {evidenceLink.link_type === 'inventory' && dataset && (
                  <div className="space-y-2">
                    <h5 className="font-bold text-slate-800">
                      Inventory Stock &amp; Reorder Levels
                    </h5>
                    {dataset.inventory_skus.slice(0, 20).map((sku) => (
                      <div
                        key={sku.sku_id}
                        className="rounded border border-slate-200 p-2.5 flex justify-between"
                      >
                        <span>{sku.name}</span>
                        <span className="font-mono">
                          Qty {sku.qty} / Reorder {sku.reorder_level}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {evidenceLink.link_type === 'compliance' && dataset && (
                  <div className="space-y-2">
                    <h5 className="font-bold text-slate-800">
                      Compliance Packs &amp; eTIMS Records
                    </h5>
                    {dataset.compliance_packs.map((p) => (
                      <div
                        key={p.id}
                        className="rounded border border-slate-200 p-2.5 flex justify-between"
                      >
                        <span>
                          <strong>{p.pack_code}</strong> ({p.authority})
                        </span>
                        <span className="font-mono">
                          {p.applicability_status} • {p.licence_status}
                        </span>
                      </div>
                    ))}
                    {dataset.etims_queue.slice(0, 10).map((q) => (
                      <div
                        key={q.id}
                        className="rounded border border-slate-200 p-2.5 flex justify-between"
                      >
                        <span>
                          Invoice #{q.invc_no} ({q.receipt_id})
                        </span>
                        <span className="font-mono">{q.status}</span>
                      </div>
                    ))}
                  </div>
                )}

                {evidenceLink.link_type === 'continuity' && dataset && (
                  <div className="space-y-2">
                    <h5 className="font-bold text-slate-800">
                      Devices, Shifts &amp; Closed Periods
                    </h5>
                    {dataset.devices.map((d) => (
                      <div
                        key={d.device_id}
                        className="rounded border border-slate-200 p-2.5 flex justify-between"
                      >
                        <span>{d.label}</span>
                        <span className="font-mono">
                          Last sync: {d.last_sync_at || d.last_seen}
                        </span>
                      </div>
                    ))}
                    {dataset.shifts.slice(0, 10).map((s) => (
                      <div
                        key={s.id}
                        className="rounded border border-slate-200 p-2.5 flex justify-between"
                      >
                        <span>
                          {s.register_name} ({s.status})
                        </span>
                        <span className="font-mono">
                          Var:{' '}
                          {fmtMinorCurrency(
                            s.cash_variance_minor,
                            dataset.currency
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {glRows.length === 0 &&
                  journalDetails.length === 0 &&
                  evidenceLink.link_type === 'gl_drilldown' && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-slate-600">
                      No journal lines found for accounts{' '}
                      <span className="font-mono">
                        {evidenceLink.account_codes?.join(', ')}
                      </span>{' '}
                      through {evidenceLink.to_period_ym || selectedPeriodYm}.
                    </div>
                  )}
              </div>
            )}
          </div>
        </div>
      )}
      <AboutThisNumberDrawer {...drawerProps} />
    </div>
  );
};
