import { Allow } from '../Allow.tsx';
import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Grid,
  Layers,
  Lock,
  PackagePlus,
  RefreshCw,
  SlidersHorizontal,
  Tag,
  TrendingUp,
  Users,
  XCircle,
} from 'lucide-react';
import { AnalyticsWorkerClient } from '../../analytics/client.ts';
import type { ComplianceStaffHeaders } from '../../lib/complianceApi.ts';
import { pricingAnalyticsApi } from '../../lib/pricingAnalyticsApi.ts';
import {
  AboutNumberTrigger,
  AboutThisNumberDrawer,
} from '../modelGovernance/AboutThisNumberDrawer.tsx';
import { useGovernedFigures } from '../modelGovernance/useGovernedFigures.ts';
import type { UpsertFigureProvenanceInput } from '../../shared/modelGovernance/types.ts';
import type {
  AbcXyzCell,
  BundleSuggestion,
  ConfidenceLevel,
  CustomerAnalyticsProfile,
  CustomerSegment,
  DataUsedEvidence,
  MarginPriceSuggestion,
  PricingAnalyticsRuleKey,
  PricingAnalyticsRuleRecord,
  PricingCustomerAnalyticsSuite,
  PricingDecisionRecord,
  PricingSuggestionType,
  PromoEffectivenessItem,
  SkuBundleRecord,
} from '../../shared/pricingCustomerAnalytics/types.ts';

interface PricingCustomerAnalyticsPanelProps {
  sessionToken?: string | null;
  businessUid: string;
  branchId?: string;
  fromDate: string;
  toDate: string;
  actorRole?: string;
  staffHeaders?: ComplianceStaffHeaders;
  isReadOnlyRole?: boolean;
  isAdmin?: boolean;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

type InnerView = 'pricing' | 'promos_bundles' | 'customers' | 'abc_xyz' | 'rules_audit';

function fmtMinorKes(minor: number): string {
  const kes = (Number(minor) || 0) / 100;
  return `KES ${kes.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtBpsPct(bps: number): string {
  return `${((Number(bps) || 0) / 100).toFixed(1)}%`;
}

function confidenceBadgeClass(level: ConfidenceLevel): string {
  if (level === 'HIGH') return 'border-[#A7F3D0] bg-[#ECFDF5] text-[#0F5132]';
  if (level === 'MEDIUM') return 'border-amber-200 bg-amber-50 text-amber-800';
  return 'border-slate-200 bg-slate-100 text-slate-700';
}

function segmentBadgeClass(seg: CustomerSegment): string {
  switch (seg) {
    case 'CHAMPIONS':
      return 'border-[#A7F3D0] bg-[#ECFDF5] text-[#0F5132]';
    case 'LOYAL':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'POTENTIAL_LOYALIST':
      return 'border-sky-200 bg-sky-50 text-sky-800';
    case 'AT_RISK':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case 'HIBERNATING':
      return 'border-red-200 bg-red-50 text-red-800';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700';
  }
}

const MATRIX_CELLS: AbcXyzCell[] = ['AX', 'AY', 'AZ', 'BX', 'BY', 'BZ', 'CX', 'CY', 'CZ'];

export const PricingCustomerAnalyticsPanel: React.FC<PricingCustomerAnalyticsPanelProps> = ({
  sessionToken,
  businessUid,
  branchId,
  fromDate,
  toDate,
  actorRole = 'owner',
  staffHeaders,
  isReadOnlyRole = false,
  isAdmin = false,
  onNotify,
}) => {
  const [view, setView] = useState<InnerView>('pricing');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyDecisionId, setBusyDecisionId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [rules, setRules] = useState<PricingAnalyticsRuleRecord[]>([]);
  const [bundles, setBundles] = useState<SkuBundleRecord[]>([]);
  const [decisions, setDecisions] = useState<PricingDecisionRecord[]>([]);
  const [suite, setSuite] = useState<PricingCustomerAnalyticsSuite | null>(null);

  const [segmentFilter, setSegmentFilter] = useState<'ALL' | CustomerSegment>('ALL');
  const [matrixCellFilter, setMatrixCellFilter] = useState<'ALL' | AbcXyzCell>('ALL');

  // Rule editor state
  const [editRuleKey, setEditRuleKey] = useState<PricingAnalyticsRuleKey>('TARGET_MIN_GROSS_MARGIN_BPS');
  const [editRuleValue, setEditRuleValue] = useState<string>('1800');
  const [editRuleVerify, setEditRuleVerify] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>('VERIFIED');
  const [editRuleNote, setEditRuleNote] = useState<string>('');
  const [savingRule, setSavingRule] = useState(false);

  const workerRef = useRef<AnalyticsWorkerClient | null>(null);

  const normalizedRole = (actorRole || 'owner').toLowerCase();
  const canApplyDecisions =
    isAdmin ||
    (!isReadOnlyRole &&
      normalizedRole !== 'auditor' &&
      normalizedRole !== 'cashier');

  const canManageRules =
    isAdmin ||
    (!isReadOnlyRole &&
      (normalizedRole === 'owner' || normalizedRole === 'manager' || normalizedRole === 'admin'));

  const governedFigures = useMemo<UpsertFigureProvenanceInput[]>(() => {
    if (!suite) return [];
    const branchScope = branchId || '__consolidated__';
    return [
      {
        branch_id: branchScope,
        domain: 'pricing',
        figure_key: 'pricing_projected_cm_delta',
        figure_label: 'Projected Contribution Margin Delta (Price Suggestions)',
        point_value_text: fmtMinorKes(suite.summary.total_projected_contribution_delta_minor),
        point_value_minor: suite.summary.total_projected_contribution_delta_minor,
        unit: 'KES',
        data_provenance: {
          sources: ['daily_sku_branch_summary', 'pricing_analytics_rules', 'skus'],
          sample_count: suite.summary.skus_with_elasticity,
          date_range: `${fromDate}..${toDate}`,
        },
        model_id: 'log_log_ols_elasticity',
        model_version: 'v1',
        baseline_model_id: 'cost_plus_margin_floor',
        calculation_date: toDate,
        training_window_start: fromDate,
        training_window_end: toDate,
        validation_metrics: {
          skus_with_elasticity: suite.summary.skus_with_elasticity,
          actionable_suggestions: suite.summary.actionable_price_suggestions,
        },
        known_limitations: [
          'Only estimates price elasticity where historical price variation exceeds policy threshold.',
          'Requires human approval before updating catalogue prices.',
        ],
        inputs: [
          { name: 'SKUs With Elasticity', value_text: String(suite.summary.skus_with_elasticity), source: 'log_log_ols' },
          { name: 'Actionable Suggestions', value_text: String(suite.summary.actionable_price_suggestions), source: 'margin_guardrail' },
        ],
      },
      {
        branch_id: branchScope,
        domain: 'pricing',
        figure_key: 'customer_total_predicted_clv',
        figure_label: 'Total Predicted 12-Month Customer CLV',
        point_value_text: fmtMinorKes(suite.summary.total_predicted_clv_minor),
        point_value_minor: suite.summary.total_predicted_clv_minor,
        unit: 'KES',
        data_provenance: {
          sources: ['sales', 'customer_invoices', 'loyalty_accounts'],
          sample_count: suite.summary.customers_analyzed,
          date_range: `${fromDate}..${toDate}`,
        },
        model_id: 'rfm_clv_churn_scorer',
        model_version: 'v1',
        baseline_model_id: 'historical_12m_spend_avg',
        calculation_date: toDate,
        training_window_start: fromDate,
        training_window_end: toDate,
        validation_metrics: {
          customers_analyzed: suite.summary.customers_analyzed,
          avg_rebooking_prob_bps: suite.summary.avg_rebooking_prob_bps,
          at_risk_customers: suite.summary.at_risk_customers,
        },
        known_limitations: [
          'Anonymous walk-in POS receipts without phone/customer ID are excluded from CLV tracking.',
        ],
        inputs: [
          { name: 'Customers Tracked', value_text: String(suite.summary.customers_analyzed), source: 'sales' },
          { name: 'Avg Rebooking Prob', value_text: fmtBpsPct(suite.summary.avg_rebooking_prob_bps), source: 'rfm_scorer' },
        ],
      },
    ];
  }, [suite, branchId, fromDate, toDate]);

  const { openAbout, drawerProps } = useGovernedFigures(
    { sessionToken, businessUid, staffHeaders, isReadOnlyRole, onNotify },
    governedFigures
  );

  useEffect(() => {
    const client = new AnalyticsWorkerClient();
    workerRef.current = client;
    return () => {
      client.dispose();
      workerRef.current = null;
    };
  }, []);

  const loadData = useCallback(async () => {
    if (!businessUid || businessUid === '*') return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await pricingAnalyticsApi.getInputs(
        sessionToken,
        {
          business_id: businessUid,
          branch_id: branchId || undefined,
          from_date: fromDate,
          to_date: toDate,
        },
        staffHeaders
      );
      setRules(res.rules || []);
      setBundles(res.bundles || []);
      setDecisions(res.recent_decisions || []);

      const client = workerRef.current;
      if (client) {
        const computed = await client.runPricingCustomerAnalytics(res.dataset);
        setSuite(computed);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load pricing & customer analytics');
    } finally {
      setLoading(false);
    }
  }, [branchId, businessUid, fromDate, sessionToken, staffHeaders, toDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRefreshRollups = async () => {
    if (!businessUid || businessUid === '*') return;
    setRefreshing(true);
    try {
      const res = await pricingAnalyticsApi.refreshRollups(
        sessionToken,
        { business_id: businessUid, max_tx: 35 },
        staffHeaders
      );
      onNotify?.(
        `Synced ${res.pos_sales_processed} POS sales & ${res.commerce_orders_processed} commerce orders into price points, baskets & customer profiles.`,
        'ok'
      );
      await loadData();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Refresh failed', 'err');
    } finally {
      setRefreshing(false);
    }
  };

  const submitDecision = async (opts: {
    suggestionId: string;
    suggestionType: PricingSuggestionType;
    targetId: string;
    targetLabel: string;
    targetBranchId: string;
    actionTaken: 'APPLIED' | 'DISMISSED';
    previousValue: Record<string, unknown>;
    appliedValue: Record<string, unknown>;
    dataUsed: DataUsedEvidence;
    confidenceLevel: ConfidenceLevel;
    note?: string;
  }) => {
    if (!canApplyDecisions) return;
    setBusyDecisionId(opts.suggestionId);
    try {
      await pricingAnalyticsApi.recordHumanDecision(
        sessionToken,
        {
          business_id: businessUid,
          branch_id: opts.targetBranchId || branchId || 'main',
          suggestion_type: opts.suggestionType,
          target_id: opts.targetId,
          target_label: opts.targetLabel,
          action_taken: opts.actionTaken,
          previous_value: opts.previousValue,
          applied_value: opts.appliedValue,
          data_used: opts.dataUsed,
          confidence_level: opts.confidenceLevel,
          note: opts.note,
        },
        staffHeaders
      );
      onNotify?.(
        opts.actionTaken === 'APPLIED'
          ? `Applied '${opts.targetLabel}' with audit trail.`
          : `Dismissed suggestion for '${opts.targetLabel}'.`,
        'ok'
      );
      await loadData();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to record decision', 'err');
    } finally {
      setBusyDecisionId(null);
    }
  };

  const handleApplyPrice = (item: MarginPriceSuggestion) =>
    submitDecision({
      suggestionId: item.suggestion_id,
      suggestionType: 'PRICE_CHANGE',
      targetId: item.sku_id,
      targetLabel: item.sku_name,
      targetBranchId: item.branch_id,
      actionTaken: 'APPLIED',
      previousValue: { sell_price_minor: item.current_price_minor },
      appliedValue: {
        sell_price_minor: item.suggested_price_minor,
        reason_code: item.reason_code,
      },
      dataUsed: item.data_used,
      confidenceLevel: item.confidence_level,
      note: item.rationale,
    });

  const handleDismissSuggestion = (
    suggestionId: string,
    suggestionType: PricingSuggestionType,
    targetId: string,
    targetLabel: string,
    targetBranchId: string,
    dataUsed: DataUsedEvidence,
    confidenceLevel: ConfidenceLevel,
    rationale: string
  ) =>
    submitDecision({
      suggestionId,
      suggestionType,
      targetId,
      targetLabel,
      targetBranchId,
      actionTaken: 'DISMISSED',
      previousValue: {},
      appliedValue: {},
      dataUsed,
      confidenceLevel,
      note: rationale,
    });

  const handleCreateBundle = (b: BundleSuggestion) =>
    submitDecision({
      suggestionId: b.suggestion_id,
      suggestionType: 'BUNDLE_CREATE',
      targetId: `${b.sku_a_id}+${b.sku_b_id}`,
      targetLabel: `${b.sku_a_name} + ${b.sku_b_name}`,
      targetBranchId: b.branch_id,
      actionTaken: 'APPLIED',
      previousValue: { regular_total_minor: b.regular_total_minor },
      appliedValue: {
        sku_ids: [b.sku_a_id, b.sku_b_id],
        sku_names: [b.sku_a_name, b.sku_b_name],
        bundle_name: `${b.sku_a_name} + ${b.sku_b_name} Bundle`,
        regular_total_minor: b.regular_total_minor,
        bundle_price_minor: b.suggested_bundle_price_minor,
        discount_bps: b.suggested_discount_bps,
        estimated_margin_minor: b.estimated_margin_minor,
      },
      dataUsed: b.data_used,
      confidenceLevel: b.confidence_level,
      note: b.rationale,
    });

  const handleApplyPromoAction = (p: PromoEffectivenessItem) =>
    submitDecision({
      suggestionId: p.suggestion_id,
      suggestionType: 'PROMO_ADJUST',
      targetId: p.target_id,
      targetLabel: p.target_label,
      targetBranchId: branchId || 'main',
      actionTaken: 'APPLIED',
      previousValue: { promo_margin_bps: p.promo_margin_bps },
      appliedValue: {
        recommended_action: p.recommended_action,
        verdict: p.verdict,
      },
      dataUsed: p.data_used,
      confidenceLevel: p.confidence_level,
      note: p.rationale,
    });

  const handleApplyCustomerAction = (c: CustomerAnalyticsProfile) =>
    submitDecision({
      suggestionId: c.suggestion_id,
      suggestionType: 'CUSTOMER_ACTION',
      targetId: c.customer_key,
      targetLabel: c.customer_name,
      targetBranchId: c.branch_id,
      actionTaken: 'APPLIED',
      previousValue: { segment: c.segment, churn_probability_bps: c.churn_probability_bps },
      appliedValue: {
        recommended_action: c.recommended_action,
        rebooking_probability_bps: c.rebooking_probability_bps,
      },
      dataUsed: c.data_used,
      confidenceLevel: c.confidence_level,
      note: c.recommended_action,
    });

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRules) return;
    const valInt = Math.round(Number(editRuleValue));
    if (!Number.isFinite(valInt) || valInt < 0) {
      onNotify?.('Rule value must be a non-negative integer.', 'err');
      return;
    }
    setSavingRule(true);
    try {
      await pricingAnalyticsApi.upsertRule(
        sessionToken,
        {
          business_id: businessUid,
          branch_id: branchId || '*',
          rule_key: editRuleKey,
          value_int: valInt,
          effective_from: toDate,
          verification_status: editRuleVerify,
          note: editRuleNote.trim() || undefined,
        },
        staffHeaders
      );
      setEditRuleNote('');
      onNotify?.(`Updated ${editRuleKey} policy rule.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save rule', 'err');
    } finally {
      setSavingRule(false);
    }
  };

  const decidedKeys = useMemo(() => {
    const map = new Map<string, PricingDecisionRecord>();
    for (const d of decisions) {
      const k = `${d.suggestion_type}::${d.target_id}`;
      if (!map.has(k)) map.set(k, d);
    }
    return map;
  }, [decisions]);

  const filteredCustomers = useMemo(() => {
    const rows = suite?.customer_profiles || [];
    if (segmentFilter === 'ALL') return rows;
    return rows.filter((c) => c.segment === segmentFilter);
  }, [segmentFilter, suite]);

  const matrixBuckets = useMemo(() => {
    const map = new Map<AbcXyzCell, { count: number; revenue_minor: number }>();
    for (const cell of MATRIX_CELLS) map.set(cell, { count: 0, revenue_minor: 0 });
    for (const row of suite?.abc_xyz_matrix || []) {
      const cur = map.get(row.abc_xyz_cell)!;
      cur.count += 1;
      cur.revenue_minor += row.revenue_minor;
    }
    return map;
  }, [suite]);

  const filteredAbcXyz = useMemo(() => {
    const rows = suite?.abc_xyz_matrix || [];
    if (matrixCellFilter === 'ALL') return rows;
    return rows.filter((r) => r.abc_xyz_cell === matrixCellFilter);
  }, [matrixCellFilter, suite]);

  const unverifiedRuleCount = useMemo(
    () => rules.filter((r) => r.verification_status === 'NEEDS_VERIFICATION').length,
    [rules]
  );

  return (
    <div className="space-y-4">
      {/* Governance Notice & Controls */}
      <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-[#0F172A]">
              Pricing Intelligence, Basket Bundles, CLV &amp; ABC-XYZ Matrix
            </h4>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              Every suggestion displays the data used and confidence level, and is applied only by an authorized human decision.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!canApplyDecisions && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <Lock className="w-3 h-3" />
                Review-Only Role
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Recompute
            </button>
            {canApplyDecisions && (
              <Allow need="reports.view"><button
                type="button"
                onClick={() => void handleRefreshRollups()}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
              >
                <TrendingUp className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Syncing Sales...' : 'Sync Price Points & Baskets'}
              </button></Allow>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        {suite && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 tabular-nums pt-1">
            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
              <div className="text-[10px] font-semibold uppercase text-[#64748B]">
                Elasticity Coverage
              </div>
              <div className="text-base font-mono font-bold text-[#0F172A] mt-0.5">
                {suite.summary.skus_with_elasticity} SKUs
              </div>
              <div className="text-[10px] text-[#64748B]">
                {suite.summary.skus_insufficient_variation} insufficient price variation
              </div>
            </div>

            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
              <div className="flex items-center justify-between gap-1">
                <div className="text-[10px] font-semibold uppercase text-[#64748B]">
                  Price Suggestions
                </div>
                <AboutNumberTrigger
                  compact
                  onClick={() =>
                    openAbout({
                      figure_key: 'pricing_projected_cm_delta',
                      figure_label: 'Projected Contribution Margin Delta (Price Suggestions)',
                      domain: 'pricing',
                      branch_id: branchId || '__consolidated__',
                      point_value_text: fmtMinorKes(suite.summary.total_projected_contribution_delta_minor),
                      point_value_minor: suite.summary.total_projected_contribution_delta_minor,
                      unit: 'KES',
                      data_provenance: {
                        sources: ['daily_sku_branch_summary', 'pricing_analytics_rules', 'skus'],
                        sample_count: suite.summary.skus_with_elasticity,
                        date_range: `${fromDate}..${toDate}`,
                      },
                      model_id: 'log_log_ols_elasticity',
                      model_version: 'v1',
                      baseline_model_id: 'cost_plus_margin_floor',
                      calculation_date: toDate,
                      training_window_start: fromDate,
                      training_window_end: toDate,
                      validation_metrics: {
                        skus_with_elasticity: suite.summary.skus_with_elasticity,
                        actionable_suggestions: suite.summary.actionable_price_suggestions,
                      },
                      known_limitations: [
                        'Only estimates elasticity where historical price variation exceeds policy floor.',
                      ],
                      inputs: [
                        { name: 'SKUs With Elasticity', value_text: String(suite.summary.skus_with_elasticity) },
                        { name: 'Actionable SKUs', value_text: String(suite.summary.actionable_price_suggestions) },
                      ],
                    })
                  }
                />
              </div>
              <div className="text-base font-mono font-bold text-[#0F5132] mt-0.5">
                {suite.summary.actionable_price_suggestions} Actionable
              </div>
              <div className="text-[10px] font-mono text-[#64748B]">
                Est. Δ CM: {fmtMinorKes(suite.summary.total_projected_contribution_delta_minor)}
              </div>
            </div>

            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
              <div className="text-[10px] font-semibold uppercase text-[#64748B]">
                Promos &amp; Bundles
              </div>
              <div className="text-base font-mono font-bold text-[#0F172A] mt-0.5">
                {suite.summary.promo_evaluated_count} / {suite.summary.bundle_suggestions_count}
              </div>
              <div className="text-[10px] text-[#64748B]">
                {bundles.length} human-approved bundle(s)
              </div>
            </div>

            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
              <div className="flex items-center justify-between gap-1">
                <div className="text-[10px] font-semibold uppercase text-[#64748B]">
                  Customer CLV &amp; Rebook
                </div>
                <AboutNumberTrigger
                  compact
                  onClick={() =>
                    openAbout({
                      figure_key: 'customer_total_predicted_clv',
                      figure_label: 'Total Predicted 12-Month Customer CLV',
                      domain: 'pricing',
                      branch_id: branchId || '__consolidated__',
                      point_value_text: fmtMinorKes(suite.summary.total_predicted_clv_minor),
                      point_value_minor: suite.summary.total_predicted_clv_minor,
                      unit: 'KES',
                      data_provenance: {
                        sources: ['sales', 'customer_invoices', 'loyalty_accounts'],
                        sample_count: suite.summary.customers_analyzed,
                        date_range: `${fromDate}..${toDate}`,
                      },
                      model_id: 'rfm_clv_churn_scorer',
                      model_version: 'v1',
                      baseline_model_id: 'historical_12m_spend_avg',
                      calculation_date: toDate,
                      training_window_start: fromDate,
                      training_window_end: toDate,
                      validation_metrics: {
                        customers_analyzed: suite.summary.customers_analyzed,
                        avg_rebooking_prob_bps: suite.summary.avg_rebooking_prob_bps,
                      },
                      known_limitations: [
                        'Walk-in cash sales without customer profile identifiers are excluded.',
                      ],
                      inputs: [
                        { name: 'Customers Analyzed', value_text: String(suite.summary.customers_analyzed) },
                        { name: 'Avg Rebooking Prob', value_text: fmtBpsPct(suite.summary.avg_rebooking_prob_bps) },
                      ],
                    })
                  }
                />
              </div>
              <div className="text-base font-mono font-bold text-[#0F172A] mt-0.5">
                {fmtMinorKes(suite.summary.total_predicted_clv_minor)}
              </div>
              <div className="text-[10px] text-[#64748B]">
                {suite.summary.customers_analyzed} tracked · Avg rebook{' '}
                {fmtBpsPct(suite.summary.avg_rebooking_prob_bps)}
              </div>
            </div>

            <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
              <div className="text-[10px] font-semibold uppercase text-[#64748B]">
                ABC-XYZ &amp; At-Risk
              </div>
              <div className="text-base font-mono font-bold text-[#0F172A] mt-0.5">
                {suite.abc_xyz_matrix.length} SKUs
              </div>
              <div className="text-[10px] text-amber-800 font-medium">
                {suite.summary.at_risk_customers} at-risk/hibernating customers
              </div>
            </div>
          </div>
        )}

        {/* Inner View Navigation */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#F1F5F9]">
          {[
            { id: 'pricing' as const, label: 'Elasticity & Margin Pricing', icon: Tag },
            { id: 'promos_bundles' as const, label: 'Promotions & Basket Bundles', icon: PackagePlus },
            { id: 'customers' as const, label: 'Customer CLV, Segments & Churn', icon: Users },
            { id: 'abc_xyz' as const, label: 'ABC-XYZ Matrix', icon: Grid },
            {
              id: 'rules_audit' as const,
              label: `Policy Rules (${unverifiedRuleCount} Unverified) & Audit Log`,
              icon: SlidersHorizontal,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = view === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setView(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[7px] border text-xs font-semibold ${
                  active
                    ? 'bg-[#0F172A] border-[#0F172A] text-white'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-[8px] border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* VIEW 1: ELASTICITY & MARGIN PRICING SUGGESTIONS */}
      {view === 'pricing' && suite && (
        <div className="space-y-4">
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div>
              <h5 className="text-sm font-bold text-[#0F172A]">
                Margin &amp; Contribution Price Suggestions (Human-Applied Only)
              </h5>
              <p className="text-xs text-[#64748B]">
                Combines unit cost floor, gross margin target, and own-price elasticity where statistically identified.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-2 pr-2 font-semibold">SKU &amp; Reason</th>
                    <th className="py-2 pr-2 font-semibold text-right">Current → Suggested</th>
                    <th className="py-2 pr-2 font-semibold text-right">Cost / Margin</th>
                    <th className="py-2 pr-2 font-semibold text-right">Proj. Δ CM</th>
                    <th className="py-2 pr-2 font-semibold">Data Used</th>
                    <th className="py-2 pr-2 font-semibold">Confidence</th>
                    <th className="py-2 font-semibold text-right">Human Action</th>
                  </tr>
                </thead>
                <tbody>
                  {suite.price_suggestions.map((s) => {
                    const past = decidedKeys.get(`PRICE_CHANGE::${s.sku_id}`);
                    const isActionable = s.reason_code !== 'HOLD';
                    const busy = busyDecisionId === s.suggestion_id;
                    return (
                      <tr key={s.suggestion_id} className="border-b border-[#F1F5F9] align-top">
                        <td className="py-2.5 pr-2 max-w-[220px]">
                          <div className="font-semibold text-[#0F172A]">{s.sku_name}</div>
                          <div className="text-[10px] font-mono text-[#64748B]">
                            {s.reason_code} · {s.branch_id}
                          </div>
                          <div className="text-[11px] text-[#475569] mt-0.5">{s.rationale}</div>
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono whitespace-nowrap">
                          <div className="text-[#475569]">{fmtMinorKes(s.current_price_minor)}</div>
                          <div className="font-bold text-[#0F172A]">
                            → {fmtMinorKes(s.suggested_price_minor)}
                          </div>
                          <div
                            className={`text-[10px] font-semibold ${
                              s.price_change_bps > 0
                                ? 'text-[#0F5132]'
                                : s.price_change_bps < 0
                                  ? 'text-sky-700'
                                  : 'text-[#64748B]'
                            }`}
                          >
                            {s.price_change_bps >= 0 ? '+' : ''}
                            {fmtBpsPct(s.price_change_bps)}
                          </div>
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono whitespace-nowrap">
                          <div className="text-[#64748B]">Cost {fmtMinorKes(s.unit_cost_minor)}</div>
                          <div>
                            {fmtBpsPct(s.current_margin_bps)} →{' '}
                            <span className="font-semibold">{fmtBpsPct(s.suggested_margin_bps)}</span>
                          </div>
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono whitespace-nowrap font-bold">
                          <span
                            className={
                              s.projected_contribution_delta_minor >= 0
                                ? 'text-[#0F5132]'
                                : 'text-red-700'
                            }
                          >
                            {s.projected_contribution_delta_minor >= 0 ? '+' : ''}
                            {fmtMinorKes(s.projected_contribution_delta_minor)}
                          </span>
                        </td>
                        <td className="py-2.5 pr-2 max-w-[240px] text-[11px] text-[#475569]">
                          <div>{s.data_used.metrics_summary}</div>
                          <div className="text-[10px] font-mono text-[#94A3B8] mt-0.5">
                            n={s.data_used.sample_size} · {s.data_used.window_start}..{s.data_used.window_end}
                          </div>
                        </td>
                        <td className="py-2.5 pr-2 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${confidenceBadgeClass(
                              s.confidence_level
                            )}`}
                          >
                            {s.confidence_level}
                          </span>
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          {past && (
                            <div className="text-[10px] font-mono text-[#64748B] mb-1">
                              Last: {past.action_taken}
                            </div>
                          )}
                          {canApplyDecisions ? (
                            <div className="inline-flex items-center gap-1">
                              {isActionable && (
                                <Allow need="inventory.adjust|sales.create"><button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleApplyPrice(s)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[11px] font-semibold disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  {busy ? 'Saving...' : 'Apply Price'}
                                </button></Allow>
                              )}
                              <Allow need="inventory.adjust|sales.create"><button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleDismissSuggestion(
                                    s.suggestion_id,
                                    'PRICE_CHANGE',
                                    s.sku_id,
                                    s.sku_name,
                                    s.branch_id,
                                    s.data_used,
                                    s.confidence_level,
                                    s.rationale
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[#475569] text-[11px] font-semibold disabled:opacity-50"
                              >
                                <XCircle className="w-3 h-3" />
                                Dismiss
                              </button></Allow>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#94A3B8]">Locked</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {suite.price_suggestions.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-[#64748B]">
                        No SKU catalog or sales rollups found yet. Click Sync Price Points &amp; Baskets after posting sales.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div>
              <h5 className="text-sm font-bold text-[#0F172A]">
                Price Elasticity Estimates (Log-Log OLS Regression)
              </h5>
              <p className="text-xs text-[#64748B]">
                Estimated only where historical distinct prices and price spread meet policy thresholds.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-2 pr-2 font-semibold">SKU</th>
                    <th className="py-2 pr-2 font-semibold">Regime</th>
                    <th className="py-2 pr-2 font-semibold text-right">Elasticity (ε)</th>
                    <th className="py-2 pr-2 font-semibold text-right">R² / SE</th>
                    <th className="py-2 pr-2 font-semibold text-right">Price Range</th>
                    <th className="py-2 pr-2 font-semibold">Data Used</th>
                    <th className="py-2 font-semibold">Confidence</th>
                  </tr>
                </thead>
                <tbody>
                  {suite.elasticity_estimates.map((e) => (
                    <tr key={`${e.branch_id}::${e.sku_id}`} className="border-b border-[#F1F5F9]">
                      <td className="py-2 pr-2">
                        <div className="font-semibold text-[#0F172A]">{e.sku_name}</div>
                        <div className="text-[10px] font-mono text-[#64748B]">
                          {e.category} · {e.branch_id}
                        </div>
                      </td>
                      <td className="py-2 pr-2 font-mono text-[11px] font-semibold text-[#334155]">
                        {e.regime}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono font-bold text-[#0F172A]">
                        {e.elasticity !== null ? e.elasticity.toFixed(2) : '—'}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono text-[#475569]">
                        {e.r_squared !== null ? `R² ${e.r_squared.toFixed(2)}` : '—'}
                        {e.standard_error !== null ? ` · SE ${e.standard_error.toFixed(2)}` : ''}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono text-[#475569]">
                        {fmtMinorKes(e.min_price_minor)}–{fmtMinorKes(e.max_price_minor)}
                      </td>
                      <td className="py-2 pr-2 text-[11px] text-[#475569] max-w-[260px]">
                        {e.confidence_reason}
                      </td>
                      <td className="py-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${confidenceBadgeClass(
                            e.confidence_level
                          )}`}
                        >
                          {e.confidence_level}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: PROMOTIONS & BASKET BUNDLES */}
      {view === 'promos_bundles' && suite && (
        <div className="space-y-4">
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div>
              <h5 className="text-sm font-bold text-[#0F172A]">
                Promotion &amp; Discount Effectiveness
              </h5>
              <p className="text-xs text-[#64748B]">
                Compares discounted/promo daily velocity and gross margin against regular-price baselines.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-2 pr-2 font-semibold">SKU / Promo</th>
                    <th className="py-2 pr-2 font-semibold text-right">Daily Lift</th>
                    <th className="py-2 pr-2 font-semibold text-right">Promo vs Reg Margin</th>
                    <th className="py-2 pr-2 font-semibold text-right">Discount / Net Δ CM</th>
                    <th className="py-2 pr-2 font-semibold">Data Used</th>
                    <th className="py-2 pr-2 font-semibold">Confidence</th>
                    <th className="py-2 font-semibold text-right">Human Action</th>
                  </tr>
                </thead>
                <tbody>
                  {suite.promo_effectiveness.map((p) => (
                    <tr key={p.suggestion_id} className="border-b border-[#F1F5F9] align-top">
                      <td className="py-2 pr-2">
                        <div className="font-semibold text-[#0F172A]">{p.target_label}</div>
                        <div className="text-[10px] font-mono text-[#64748B]">
                          {p.verdict} → {p.recommended_action}
                        </div>
                        <div className="text-[11px] text-[#475569] mt-0.5">{p.rationale}</div>
                      </td>
                      <td className="py-2 pr-2 text-right font-mono font-semibold">
                        {p.volume_lift_bps >= 0 ? '+' : ''}
                        {fmtBpsPct(p.volume_lift_bps)}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono">
                        {fmtBpsPct(p.promo_margin_bps)} vs {fmtBpsPct(p.regular_margin_bps)}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono">
                        <div className="text-[#64748B]">Disc {fmtMinorKes(p.discount_cost_minor)}</div>
                        <div
                          className={`font-bold ${
                            p.net_contribution_delta_minor >= 0 ? 'text-[#0F5132]' : 'text-red-700'
                          }`}
                        >
                          {p.net_contribution_delta_minor >= 0 ? '+' : ''}
                          {fmtMinorKes(p.net_contribution_delta_minor)}
                        </div>
                      </td>
                      <td className="py-2 pr-2 text-[11px] text-[#475569] max-w-[230px]">
                        {p.data_used.metrics_summary}
                      </td>
                      <td className="py-2 pr-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${confidenceBadgeClass(
                            p.confidence_level
                          )}`}
                        >
                          {p.confidence_level}
                        </span>
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        {canApplyDecisions && (
                          <div className="inline-flex gap-1">
                            <Allow need="inventory.adjust|sales.create"><button
                              type="button"
                              disabled={busyDecisionId === p.suggestion_id}
                              onClick={() => void handleApplyPromoAction(p)}
                              className="px-2.5 py-1 rounded-[6px] bg-[#0F5132] text-white text-[11px] font-semibold disabled:opacity-50"
                            >
                              Acknowledge
                            </button></Allow>
                            <Allow need="inventory.adjust|sales.create"><button
                              type="button"
                              disabled={busyDecisionId === p.suggestion_id}
                              onClick={() =>
                                void handleDismissSuggestion(
                                  p.suggestion_id,
                                  'PROMO_ADJUST',
                                  p.target_id,
                                  p.target_label,
                                  branchId || 'main',
                                  p.data_used,
                                  p.confidence_level,
                                  p.rationale
                                )
                              }
                              className="px-2 py-1 rounded-[6px] border border-[#E2E8F0] text-[#475569] text-[11px] font-semibold"
                            >
                              Dismiss
                            </button></Allow>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {suite.promo_effectiveness.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-5 text-center text-[#64748B]">
                        No promotional or discounted transactions observed in this window.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div>
              <h5 className="text-sm font-bold text-[#0F172A]">
                Market-Basket Bundle Suggestions
              </h5>
              <p className="text-xs text-[#64748B]">
                High-lift co-occurring SKU pairs discovered from multi-item receipts. Only created when approved by a person.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-2 pr-2 font-semibold">Bundle Pair</th>
                    <th className="py-2 pr-2 font-semibold text-right">Support / Lift</th>
                    <th className="py-2 pr-2 font-semibold text-right">Bundle Price / Margin</th>
                    <th className="py-2 pr-2 font-semibold">Data Used</th>
                    <th className="py-2 pr-2 font-semibold">Confidence</th>
                    <th className="py-2 font-semibold text-right">Human Action</th>
                  </tr>
                </thead>
                <tbody>
                  {suite.bundle_suggestions.map((b) => (
                    <tr key={b.suggestion_id} className="border-b border-[#F1F5F9] align-top">
                      <td className="py-2 pr-2">
                        <div className="font-semibold text-[#0F172A]">
                          {b.sku_a_name} + {b.sku_b_name}
                        </div>
                        <div className="text-[11px] text-[#475569] mt-0.5">{b.rationale}</div>
                      </td>
                      <td className="py-2 pr-2 text-right font-mono whitespace-nowrap">
                        <div>{fmtBpsPct(b.support_bps)} support</div>
                        <div className="font-bold text-[#0F5132]">
                          {(b.lift_x100 / 100).toFixed(2)}x lift
                        </div>
                      </td>
                      <td className="py-2 pr-2 text-right font-mono whitespace-nowrap">
                        <div className="text-[#64748B] line-through">
                          {fmtMinorKes(b.regular_total_minor)}
                        </div>
                        <div className="font-bold text-[#0F172A]">
                          {fmtMinorKes(b.suggested_bundle_price_minor)} (-
                          {fmtBpsPct(b.suggested_discount_bps)})
                        </div>
                        <div className="text-[10px] text-[#0F5132]">
                          Est. GM {fmtBpsPct(b.estimated_margin_bps)}
                        </div>
                      </td>
                      <td className="py-2 pr-2 text-[11px] text-[#475569] max-w-[230px]">
                        {b.data_used.metrics_summary}
                      </td>
                      <td className="py-2 pr-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${confidenceBadgeClass(
                            b.confidence_level
                          )}`}
                        >
                          {b.confidence_level}
                        </span>
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        {canApplyDecisions && (
                          <div className="inline-flex gap-1">
                            <Allow need="inventory.adjust|sales.create"><button
                              type="button"
                              disabled={busyDecisionId === b.suggestion_id}
                              onClick={() => void handleCreateBundle(b)}
                              className="px-2.5 py-1 rounded-[6px] bg-[#0F5132] text-white text-[11px] font-semibold disabled:opacity-50"
                            >
                              Create Bundle
                            </button></Allow>
                            <Allow need="inventory.adjust|sales.create"><button
                              type="button"
                              disabled={busyDecisionId === b.suggestion_id}
                              onClick={() =>
                                void handleDismissSuggestion(
                                  b.suggestion_id,
                                  'BUNDLE_CREATE',
                                  `${b.sku_a_id}+${b.sku_b_id}`,
                                  `${b.sku_a_name} + ${b.sku_b_name}`,
                                  b.branch_id,
                                  b.data_used,
                                  b.confidence_level,
                                  b.rationale
                                )
                              }
                              className="px-2 py-1 rounded-[6px] border border-[#E2E8F0] text-[#475569] text-[11px] font-semibold"
                            >
                              Dismiss
                            </button></Allow>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {suite.bundle_suggestions.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-5 text-center text-[#64748B]">
                        No basket pairs meet the co-occurrence and lift threshold yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {bundles.length > 0 && (
              <div className="pt-3 border-t border-[#F1F5F9]">
                <h6 className="text-xs font-bold text-[#0F172A] mb-2">
                  Human-Approved Active Bundles ({bundles.length})
                </h6>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs tabular-nums">
                  {bundles.map((bnd) => (
                    <div
                      key={bnd.id}
                      className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5]/40 p-2.5"
                    >
                      <div className="font-semibold text-[#0F172A]">{bnd.bundle_name}</div>
                      <div className="text-[10px] font-mono text-[#0F5132] mt-0.5">
                        {bnd.bundle_code} · {fmtMinorKes(bnd.bundle_price_minor)} (reg{' '}
                        {fmtMinorKes(bnd.regular_total_minor)})
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: CUSTOMER CLV, SEGMENTATION, CHURN & REBOOKING */}
      {view === 'customers' && suite && (
        <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h5 className="text-sm font-bold text-[#0F172A]">
                Customer Lifetime Value, Segmentation, Churn &amp; Rebooking Probability
              </h5>
              <p className="text-xs text-[#64748B]">
                Tracks repeat cadence, contract renewals, overdue AR balances, and predicted 12-month margin CLV.
              </p>
            </div>
            <MazeSelect
              value={segmentFilter}
              onChange={(e) => setSegmentFilter(e.target.value as 'ALL' | CustomerSegment)}
              className="px-2.5 py-1.5 rounded-[7px] border border-[#CBD5E1] bg-white text-xs text-[#0F172A]"
            >
              <option value="ALL">All Segments ({suite.customer_profiles.length})</option>
              {(Object.keys(suite.summary.segment_counts) as CustomerSegment[]).map((seg) => (
                <option key={seg} value={seg}>
                  {seg} ({suite.summary.segment_counts[seg]})
                </option>
              ))}
            </MazeSelect>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                  <th className="py-2 pr-2 font-semibold">Customer</th>
                  <th className="py-2 pr-2 font-semibold">Segment</th>
                  <th className="py-2 pr-2 font-semibold text-right">Orders / Recency</th>
                  <th className="py-2 pr-2 font-semibold text-right">Predicted CLV</th>
                  <th className="py-2 pr-2 font-semibold text-right">Churn / Rebook</th>
                  <th className="py-2 pr-2 font-semibold">Data Used &amp; Next Action</th>
                  <th className="py-2 pr-2 font-semibold">Confidence</th>
                  <th className="py-2 font-semibold text-right">Human Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredCustomers.map((c) => (
                  <tr key={c.customer_key} className="border-b border-[#F1F5F9] align-top">
                    <td className="py-2 pr-2">
                      <div className="font-semibold text-[#0F172A]">{c.customer_name}</div>
                      <div className="text-[10px] font-mono text-[#64748B]">
                        {c.customer_phone || c.customer_key}
                      </div>
                    </td>
                    <td className="py-2 pr-2 whitespace-nowrap">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${segmentBadgeClass(
                          c.segment
                        )}`}
                      >
                        {c.segment}
                      </span>
                    </td>
                    <td className="py-2 pr-2 text-right font-mono whitespace-nowrap">
                      <div>
                        {c.order_count} orders ({c.rebook_count} rebooks)
                      </div>
                      <div className="text-[10px] text-[#64748B]">{c.recency_days}d ago</div>
                    </td>
                    <td className="py-2 pr-2 text-right font-mono font-bold text-[#0F172A] whitespace-nowrap">
                      <div>{fmtMinorKes(c.predicted_clv_minor)}</div>
                      <div className="text-[10px] font-normal text-[#64748B]">
                        AOV {fmtMinorKes(c.avg_order_value_minor)}
                      </div>
                    </td>
                    <td className="py-2 pr-2 text-right font-mono whitespace-nowrap">
                      <div
                        className={
                          c.churn_probability_bps >= 5000 ? 'text-red-700 font-bold' : 'text-[#475569]'
                        }
                      >
                        Churn {fmtBpsPct(c.churn_probability_bps)}
                      </div>
                      <div className="text-[#0F5132] font-semibold">
                        Rebook {fmtBpsPct(c.rebooking_probability_bps)}
                      </div>
                    </td>
                    <td className="py-2 pr-2 text-[11px] text-[#475569] max-w-[260px]">
                      <div className="font-medium text-[#0F172A]">{c.recommended_action}</div>
                      <div className="text-[10px] text-[#64748B] mt-0.5">
                        {c.data_used.metrics_summary}
                      </div>
                    </td>
                    <td className="py-2 pr-2">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${confidenceBadgeClass(
                          c.confidence_level
                        )}`}
                      >
                        {c.confidence_level}
                      </span>
                    </td>
                    <td className="py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <AboutNumberTrigger
                          compact
                          onClick={() =>
                            openAbout({
                              figure_key: `customer_clv_${c.customer_key}`,
                              figure_label: `${c.customer_name} — 12M Predicted CLV`,
                              domain: 'pricing',
                              branch_id: c.branch_id || branchId || '__consolidated__',
                              point_value_text: fmtMinorKes(c.predicted_clv_minor),
                              point_value_minor: c.predicted_clv_minor,
                              unit: 'KES',
                              data_provenance: {
                                sources: ['sales', 'customer_invoices', 'loyalty_accounts'],
                                sample_count: c.order_count,
                                date_range: `${c.data_used.window_start}..${c.data_used.window_end}`,
                                lineage_note: c.data_used.metrics_summary,
                              },
                              model_id: 'rfm_clv_churn_scorer',
                              model_version: 'v1',
                              baseline_model_id: 'historical_12m_spend_avg',
                              calculation_date: toDate,
                              training_window_start: c.data_used.window_start,
                              training_window_end: c.data_used.window_end,
                              validation_metrics: {
                                churn_probability_bps: c.churn_probability_bps,
                                rebooking_probability_bps: c.rebooking_probability_bps,
                              },
                              known_limitations: [
                                'Confidence depends on repeat customer order count.',
                              ],
                              inputs: [
                                { name: 'Orders', value_text: String(c.order_count), source: 'sales' },
                                { name: 'Recency', value_text: `${c.recency_days} days`, source: 'sales' },
                                { name: 'AOV', value_text: fmtMinorKes(c.avg_order_value_minor), source: 'sales' },
                              ],
                            })
                          }
                        />
                        {canApplyDecisions && (
                          <Allow need="inventory.adjust|sales.create"><button
                            type="button"
                            disabled={busyDecisionId === c.suggestion_id}
                            onClick={() => void handleApplyCustomerAction(c)}
                            className="px-2.5 py-1 rounded-[6px] bg-[#0F5132] text-white text-[11px] font-semibold disabled:opacity-50"
                          >
                            Log Action
                          </button></Allow>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredCustomers.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-[#64748B]">
                      No identified customers in this segment yet. Sync POS sales or commerce orders with customer profiles.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 4: ABC-XYZ 9-CELL MATRIX */}
      {view === 'abc_xyz' && suite && (
        <div className="space-y-4">
          <div className="rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h5 className="text-sm font-bold text-[#0F172A]">
                  ABC (Revenue Pareto) × XYZ (Demand Variability CV) Matrix
                </h5>
                <p className="text-xs text-[#64748B]">
                  Click any cell to filter SKUs by revenue importance and demand predictability.
                </p>
              </div>
              {matrixCellFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setMatrixCellFilter('ALL')}
                  className="px-2.5 py-1 rounded-[6px] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A]"
                >
                  Show All Cells
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2 tabular-nums">
              {MATRIX_CELLS.map((cell) => {
                const stats = matrixBuckets.get(cell)!;
                const active = matrixCellFilter === cell;
                return (
                  <button
                    key={cell}
                    type="button"
                    onClick={() => setMatrixCellFilter(active ? 'ALL' : cell)}
                    className={`rounded-[8px] border p-3 text-left transition-colors ${
                      active
                        ? 'border-[#0F5132] bg-[#ECFDF5]'
                        : 'border-[#E2E8F0] bg-[#F8FAFC] hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-mono font-bold text-[#0F172A]">{cell}</span>
                      <span className="text-xs font-mono font-semibold text-[#0F5132]">
                        {stats.count} SKU(s)
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[#64748B] mt-1">
                      {fmtMinorKes(stats.revenue_minor)}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="overflow-x-auto pt-2">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-2 pr-2 font-semibold">SKU</th>
                    <th className="py-2 pr-2 font-semibold">Cell</th>
                    <th className="py-2 pr-2 font-semibold text-right">Revenue (Share)</th>
                    <th className="py-2 pr-2 font-semibold text-right">CV / Mean Qty</th>
                    <th className="py-2 pr-2 font-semibold">Policy Guidance &amp; Data Used</th>
                    <th className="py-2 font-semibold">Confidence</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAbcXyz.map((row) => (
                    <tr key={`${row.branch_id}::${row.sku_id}`} className="border-b border-[#F1F5F9]">
                      <td className="py-2 pr-2">
                        <div className="font-semibold text-[#0F172A]">{row.sku_name}</div>
                        <div className="text-[10px] font-mono text-[#64748B]">
                          {row.category} · {row.branch_id}
                        </div>
                      </td>
                      <td className="py-2 pr-2">
                        <span className="inline-block px-2 py-0.5 rounded-[5px] border border-[#E2E8F0] bg-[#F8FAFC] font-mono text-[11px] font-bold text-[#0F172A]">
                          {row.abc_xyz_cell}
                        </span>
                      </td>
                      <td className="py-2 pr-2 text-right font-mono">
                        <div>{fmtMinorKes(row.revenue_minor)}</div>
                        <div className="text-[10px] text-[#64748B]">
                          {fmtBpsPct(row.revenue_share_bps)} (cum {fmtBpsPct(row.cumulative_share_bps)})
                        </div>
                      </td>
                      <td className="py-2 pr-2 text-right font-mono">
                        <div>CV {(row.cv_x100 / 100).toFixed(2)}</div>
                        <div className="text-[10px] text-[#64748B]">
                          μ {row.mean_period_qty} · {row.active_periods}/{row.total_periods}p
                        </div>
                      </td>
                      <td className="py-2 pr-2 text-[11px] text-[#475569] max-w-[280px]">
                        <div className="text-[#0F172A] font-medium">{row.policy_guidance}</div>
                        <div className="text-[10px] text-[#64748B] mt-0.5">
                          {row.data_used.metrics_summary}
                        </div>
                      </td>
                      <td className="py-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-[5px] border text-[10px] font-bold ${confidenceBadgeClass(
                            row.confidence_level
                          )}`}
                        >
                          {row.confidence_level}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filteredAbcXyz.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-[#64748B]">
                        No SKU sales summaries available in this date window.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 5: EFFECTIVE-DATED RULES & HUMAN DECISION AUDIT LOG */}
      {view === 'rules_audit' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div>
              <h5 className="text-sm font-bold text-[#0F172A]">
                Effective-Dated Pricing &amp; Analytics Policy Rules
              </h5>
              <p className="text-xs text-[#64748B]">
                Seeded rules start as NEEDS_VERIFICATION until verified for your business.
              </p>
            </div>

            {canManageRules && (
              <Allow need="branches.manage"><form onSubmit={handleSaveRule} className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <MazeSelect
                    value={editRuleKey}
                    onChange={(e) => setEditRuleKey(e.target.value as PricingAnalyticsRuleKey)}
                    className="rounded-[7px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono"
                  >
                    {rules.map((r) => (
                      <option key={r.rule_key} value={r.rule_key}>
                        {r.rule_key}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    min={0}
                    value={editRuleValue}
                    onChange={(e) => setEditRuleValue(e.target.value)}
                    placeholder="Integer value"
                    className="rounded-[7px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <MazeSelect
                    value={editRuleVerify}
                    onChange={(e) =>
                      setEditRuleVerify(e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION')
                    }
                    className="rounded-[7px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="VERIFIED">VERIFIED</option>
                    <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  </MazeSelect>
                  <button
                    type="submit"
                    disabled={savingRule}
                    className="rounded-[7px] bg-[#0F172A] text-white px-3 py-1.5 font-semibold disabled:opacity-50"
                  >
                    {savingRule ? 'Saving...' : 'Save Effective-Dated Rule'}
                  </button>
                </div>
              </form></Allow>
            )}

            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-1.5 pr-2 font-semibold">Rule</th>
                    <th className="py-1.5 pr-2 font-semibold text-right">Value</th>
                    <th className="py-1.5 pr-2 font-semibold">Effective</th>
                    <th className="py-1.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id} className="border-b border-[#F1F5F9]">
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-[#0F172A]">
                        {r.rule_key}
                      </td>
                      <td className="py-1.5 pr-2 text-right font-mono font-bold">
                        {r.value_int} {r.unit}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-[11px] text-[#64748B]">
                        {r.effective_from} ({r.branch_id})
                      </td>
                      <td className="py-1.5">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded-[4px] border text-[10px] font-bold ${
                            r.verification_status === 'VERIFIED'
                              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#0F5132]'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {r.verification_status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-[10px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-[#0F5132]" />
              <div>
                <h5 className="text-sm font-bold text-[#0F172A]">
                  Human Decision Audit Log ({decisions.length})
                </h5>
                <p className="text-xs text-[#64748B]">
                  Immutable trail of human-applied and dismissed suggestions with evidence &amp; confidence.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                    <th className="py-1.5 pr-2 font-semibold">Target</th>
                    <th className="py-1.5 pr-2 font-semibold">Decision</th>
                    <th className="py-1.5 pr-2 font-semibold">Confidence</th>
                    <th className="py-1.5 font-semibold">Actor &amp; Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {decisions.map((d) => (
                    <tr key={d.id} className="border-b border-[#F1F5F9]">
                      <td className="py-1.5 pr-2">
                        <div className="font-semibold text-[#0F172A]">{d.target_label}</div>
                        <div className="text-[10px] font-mono text-[#64748B]">
                          {d.suggestion_type}
                        </div>
                      </td>
                      <td className="py-1.5 pr-2">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded-[4px] border text-[10px] font-bold ${
                            d.action_taken === 'APPLIED'
                              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#0F5132]'
                              : 'border-slate-200 bg-slate-100 text-slate-700'
                          }`}
                        >
                          {d.action_taken}
                        </span>
                      </td>
                      <td className="py-1.5 pr-2">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded-[4px] border text-[10px] font-bold ${confidenceBadgeClass(
                            d.confidence_level
                          )}`}
                        >
                          {d.confidence_level}
                        </span>
                      </td>
                      <td className="py-1.5 font-mono text-[11px] text-[#64748B]">
                        {d.applied_by_name || d.applied_by_uid} ·{' '}
                        {d.created_at.slice(0, 16).replace('T', ' ')}
                      </td>
                    </tr>
                  ))}
                  {decisions.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-[#64748B]">
                        No human pricing or customer decisions recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      <AboutThisNumberDrawer {...drawerProps} />
    </div>
  );
};
