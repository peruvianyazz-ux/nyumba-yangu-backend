export type ModelDomain =
  | 'forecast'
  | 'risk'
  | 'business_health'
  | 'cash_flow'
  | 'inventory_science'
  | 'fraud'
  | 'pricing'
  | 'simulation'
  | 'erp';

export type ModelGovernanceRuleKey =
  | 'MAX_WAPE_DEGRADATION_BPS'
  | 'MAX_MAPE_DEGRADATION_BPS'
  | 'MAX_WAPE_ABSOLUTE_BPS'
  | 'MIN_COVERAGE80_BPS'
  | 'MIN_BACKTEST_SAMPLES'
  | 'BACKTEST_LOOKBACK_DAYS'
  | 'AUTO_FALLBACK_ENABLED';

export type ModelGovernanceRuleUnit = 'bps' | 'count' | 'days' | 'flag';

export type ActiveModelMode = 'LIVE' | 'BASELINE_FALLBACK';

export type DegradationStatus =
  | 'HEALTHY'
  | 'DEGRADING'
  | 'FALLEN_BACK'
  | 'INSUFFICIENT_DATA';

export interface ModelGovernanceRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: ModelGovernanceRuleKey;
  value_int: number;
  unit: ModelGovernanceRuleUnit;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ModelGovernancePolicyBundle {
  max_wape_degradation_bps: number;
  max_mape_degradation_bps: number;
  max_wape_absolute_bps: number;
  min_coverage80_bps: number;
  min_backtest_samples: number;
  backtest_lookback_days: number;
  auto_fallback_enabled: boolean;
  unverified_rule_keys: ModelGovernanceRuleKey[];
}

export interface DataProvenanceSummary {
  sources: string[];
  sample_count?: number;
  date_range?: string;
  completeness_bps?: number;
  lineage_note?: string;
  granularity?: string;
  [key: string]: unknown;
}

export interface FigureInputItem {
  name: string;
  value_text: string;
  source?: string;
  role?: string;
}

export interface ModelGovernanceProfileRecord {
  id: string;
  business_id: string;
  domain: ModelDomain;
  model_id: string;
  model_version: string;
  display_name: string;
  baseline_model_id: string;
  active_model_mode: ActiveModelMode;
  degradation_status: DegradationStatus;
  training_window_start: string;
  training_window_end: string;
  data_provenance: DataProvenanceSummary;
  validation_metrics: Record<string, unknown>;
  known_limitations: string[];
  last_backtest_at: string | null;
  last_backtest_run_id: string | null;
  fallback_reason: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AnalyticFigureOverrideRecord {
  id: string;
  business_id: string;
  branch_id: string;
  figure_id: string | null;
  figure_key: string;
  domain: ModelDomain;
  figure_label: string;
  original_value_text: string;
  override_value_text: string;
  override_value_minor: number | null;
  reason: string;
  model_id: string | null;
  model_version: string | null;
  status: 'ACTIVE' | 'REVERTED';
  overridden_by: string;
  overridden_at: string;
  reverted_by: string | null;
  reverted_at: string | null;
  revert_reason: string | null;
  idempotency_key: string;
  created_at: string;
}

export interface AnalyticFigureProvenanceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  domain: ModelDomain;
  figure_key: string;
  figure_label: string;
  point_value_text: string;
  point_value_minor: number | null;
  unit: string;
  ci_lower_text: string | null;
  ci_upper_text: string | null;
  confidence_level_bps: number | null;
  data_provenance: DataProvenanceSummary;
  model_id: string;
  model_version: string;
  baseline_model_id: string;
  calculation_date: string;
  training_window_start: string;
  training_window_end: string;
  validation_metrics: Record<string, unknown>;
  known_limitations: string[];
  inputs: FigureInputItem[];
  active_override_id: string | null;
  active_override?: AnalyticFigureOverrideRecord | null;
  idempotency_key: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ModelBacktestRunRecord {
  id: string;
  business_id: string;
  branch_id: string;
  domain: ModelDomain;
  model_id: string;
  model_version: string;
  baseline_model_id: string;
  eval_period_ym: string;
  window_start: string;
  window_end: string;
  sample_count: number;
  live_wape_bps: number | null;
  live_mape_bps: number | null;
  baseline_wape_bps: number | null;
  baseline_mape_bps: number | null;
  coverage80_bps: number | null;
  degradation_bps: number | null;
  status: DegradationStatus;
  auto_fallback_triggered: boolean;
  fallback_reason: string | null;
  metrics_detail: Record<string, unknown>;
  triggered_by: string;
  idempotency_key: string;
  created_at: string;
}

export interface AboutThisNumberPayload {
  figure_key: string;
  figure_label: string;
  domain: ModelDomain;
  branch_id: string;
  point_value_text: string;
  point_value_minor?: number | null;
  unit: string;
  ci_lower_text?: string | null;
  ci_upper_text?: string | null;
  confidence_level_bps?: number | null;
  data_provenance: DataProvenanceSummary;
  model_id: string;
  model_version: string;
  baseline_model_id: string;
  active_model_mode?: ActiveModelMode;
  degradation_status?: DegradationStatus;
  fallback_reason?: string | null;
  calculation_date: string;
  training_window_start: string;
  training_window_end: string;
  validation_metrics: Record<string, unknown>;
  known_limitations: string[];
  inputs: FigureInputItem[];
  active_override?: AnalyticFigureOverrideRecord | null;
  override_history?: AnalyticFigureOverrideRecord[];
}

export interface UpsertFigureProvenanceInput {
  branch_id?: string;
  domain: ModelDomain;
  figure_key: string;
  figure_label: string;
  point_value_text: string;
  point_value_minor?: number | null;
  unit?: string;
  ci_lower_text?: string | null;
  ci_upper_text?: string | null;
  confidence_level_bps?: number | null;
  data_provenance: DataProvenanceSummary;
  model_id: string;
  model_version: string;
  baseline_model_id: string;
  calculation_date: string;
  training_window_start: string;
  training_window_end: string;
  validation_metrics: Record<string, unknown>;
  known_limitations: string[];
  inputs: FigureInputItem[];
}

export interface BacktestSamplePair {
  entity_type: string;
  entity_id: string;
  branch_id: string;
  forecast_date: string;
  p10: number;
  p50: number;
  p90: number;
  actual: number;
  baseline_pred: number;
}

export interface BacktestEvaluationResult {
  sample_count: number;
  live_wape_bps: number | null;
  live_mape_bps: number | null;
  baseline_wape_bps: number | null;
  baseline_mape_bps: number | null;
  coverage80_bps: number | null;
  degradation_bps: number | null;
  status: DegradationStatus;
  auto_fallback_triggered: boolean;
  fallback_reason: string | null;
  breached_checks: string[];
}
