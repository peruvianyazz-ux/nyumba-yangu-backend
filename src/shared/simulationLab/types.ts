export type SimulationRuleKey =
  | 'SIM_DEFAULT_RUNS_DESKTOP'
  | 'SIM_MAX_RUNS_MOBILE'
  | 'SIM_DEFAULT_HORIZON_DAYS'
  | 'SIM_VAT_EFFECTIVE_BPS'
  | 'SIM_CORP_TAX_EFFECTIVE_BPS'
  | 'SIM_EMPLOYER_STATUTORY_BPS'
  | 'SIM_PRICE_ELASTICITY_BPS'
  | 'SIM_HOLDING_COST_ANNUAL_BPS'
  | 'SIM_MIN_CASH_FLOOR_MINOR';

export type SimulationRuleUnit = 'count' | 'days' | 'bps' | 'minor';

export interface SimulationLabRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: SimulationRuleKey;
  value_int: number;
  unit: SimulationRuleUnit;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  note: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SimulationPolicyBundle {
  default_runs_desktop: number;
  max_runs_mobile: number;
  default_horizon_days: number;
  vat_effective_bps: number;
  corp_tax_effective_bps: number;
  employer_statutory_bps: number;
  price_elasticity_bps: number;
  holding_cost_annual_bps: number;
  min_cash_floor_minor: number;
  unverified_rule_keys: SimulationRuleKey[];
}

export interface DigitalTwinBranchNode {
  branch_id: string;
  name: string;
  daily_revenue_minor: number;
  fixed_opex_monthly_minor: number;
  staff_count: number;
}

export interface DigitalTwinInventory {
  sku_count: number;
  stock_on_hand_units: number;
  stock_value_minor: number;
  avg_unit_price_minor: number;
  avg_unit_cost_minor: number;
  avg_gross_margin_bps: number;
  daily_demand_units_mean: number;
  daily_demand_cv_bps: number;
  reorder_point_units: number;
  safety_stock_units: number;
  holding_cost_annual_bps: number;
  shrinkage_bps: number;
}

export interface DigitalTwinStaff {
  headcount: number;
  monthly_payroll_minor: number;
  employer_statutory_bps: number;
  productivity_orders_per_staff_day: number;
  overtime_cost_per_hour_minor: number;
  sales_commission_bps: number;
}

export interface DigitalTwinEquipment {
  asset_count: number;
  total_nbv_minor: number;
  monthly_depreciation_minor: number;
  vehicles_count: number;
  monthly_vehicle_opex_minor: number;
  maintenance_monthly_minor: number;
  equipment_uptime_bps: number;
}

export interface DigitalTwinBranches {
  branch_count: number;
  monthly_rent_utilities_minor: number;
  fixed_opex_monthly_minor: number;
  active_branches: DigitalTwinBranchNode[];
}

export interface DigitalTwinSuppliers {
  supplier_count: number;
  top_supplier_share_bps: number;
  mean_lead_time_days: number;
  lead_time_stddev_days: number;
  supplier_payment_terms_days: number;
  ap_balance_minor: number;
  cost_volatility_bps: number;
}

export interface DigitalTwinCustomers {
  active_customer_count: number;
  daily_transactions_mean: number;
  avg_basket_minor: number;
  credit_sales_share_bps: number;
  ar_dso_days: number;
  ar_balance_minor: number;
  bad_debt_bps: number;
  repeat_rate_bps: number;
}

export type TwinCapacityBottleneck = 'staff' | 'inventory' | 'equipment' | 'space' | 'none';

export interface DigitalTwinCapacity {
  max_daily_orders: number;
  max_storage_units: number;
  max_delivery_trips_per_day: number;
  utilization_bps: number;
  capacity_bottleneck: TwinCapacityBottleneck;
}

export interface BusinessDigitalTwin {
  business_id: string;
  branch_id: string;
  name: string;
  as_of_date: string;
  currency: string;
  horizon_days: number;
  opening_cash_minor: number;
  vat_effective_bps: number;
  corp_tax_effective_bps: number;
  min_cash_floor_minor: number;
  inventory: DigitalTwinInventory;
  staff: DigitalTwinStaff;
  equipment: DigitalTwinEquipment;
  branches: DigitalTwinBranches;
  suppliers: DigitalTwinSuppliers;
  customers: DigitalTwinCustomers;
  capacity: DigitalTwinCapacity;
  source_metrics?: {
    observed_history_days: number;
    historical_daily_rev_mean_minor: number;
    historical_daily_rev_stddev_minor: number;
    historical_daily_opex_minor: number;
  };
}

export type WhatIfPresetId =
  | 'price_change'
  | 'supplier_cost_rise'
  | 'sales_fall'
  | 'new_branch'
  | 'new_hires'
  | 'new_vehicle'
  | 'discount_offer'
  | 'custom';

export interface WhatIfScenarioLevers {
  preset: WhatIfPresetId;
  /** Price adjustment in basis points (+1000 = +10%, -500 = -5%) */
  price_change_bps: number;
  /** Price elasticity override in bps (-8500 = -0.85 elasticity) */
  price_elasticity_bps: number;
  /** Supplier unit COGS change in bps (+1500 = +15% cost inflation) */
  supplier_cost_change_bps: number;
  /** Exogenous sales volume shock in bps (-2000 = -20% demand fall) */
  sales_volume_change_bps: number;
  /** Supplier lead-time delta in days (+4 = +4 days slower) */
  lead_time_delta_days: number;
  /** Operating expense change in bps (+500 = +5% opex increase) */
  opex_change_bps: number;
  /** Discount campaign offer */
  discount_offer: {
    enabled: boolean;
    discount_bps: number;
    volume_lift_bps: number;
    target_sales_share_bps: number;
  };
  /** New branch expansion */
  new_branch: {
    count_delta: number;
    capex_minor: number;
    monthly_rent_opex_minor: number;
    ramp_up_days: number;
    daily_sales_lift_bps: number;
    extra_staff_count: number;
    extra_capacity_orders_day: number;
  };
  /** New staff hires */
  new_hires: {
    count_delta: number;
    monthly_salary_per_staff_minor: number;
    productivity_lift_orders_day: number;
    ramp_up_days: number;
  };
  /** New vehicle acquisition */
  new_vehicle: {
    count_delta: number;
    capex_minor: number;
    monthly_fuel_maint_minor: number;
    financing_monthly_minor: number;
    delivery_trips_day_delta: number;
    sales_lift_bps: number;
  };
  /** Working capital & buffer tweaks */
  ar_dso_delta_days: number;
  ap_terms_delta_days: number;
  safety_stock_delta_bps: number;
}

export interface DistributionHistogramBin {
  label: string;
  min_minor: number;
  max_minor: number;
  count: number;
  is_negative: boolean;
}

export interface PercentileDistribution {
  mean_minor: number;
  std_dev_minor: number;
  min_minor: number;
  max_minor: number;
  p5_minor: number;
  p10_minor: number;
  p25_minor: number;
  p50_minor: number;
  p75_minor: number;
  p90_minor: number;
  p95_minor: number;
  histogram: DistributionHistogramBin[];
}

export interface BreakEvenMetrics {
  monthly_fixed_costs_minor: number;
  contribution_margin_bps: number;
  monthly_break_even_revenue_minor: number;
  daily_break_even_units: number;
  expected_days_to_break_even: number;
  margin_of_safety_bps: number;
}

export interface WorkingCapitalMetrics {
  projected_ar_minor: number;
  projected_inventory_minor: number;
  projected_ap_minor: number;
  net_working_capital_minor: number;
  working_capital_delta_minor: number;
  cash_conversion_cycle_days: number;
  inventory_holding_cost_minor: number;
}

export interface SimulationRiskMetrics {
  loss_probability_bps: number;
  cash_shortfall_probability_bps: number;
  var_95_profit_minor: number;
  cvar_95_profit_minor: number;
  var_95_cash_shortfall_minor: number;
  cvar_95_cash_shortfall_minor: number;
  avg_stockout_days: number;
  expected_lost_sales_minor: number;
  avg_capacity_utilization_bps: number;
}

export interface MonteCarloSimulationSummary {
  seed: number;
  requested_runs: number;
  effective_runs: number;
  capped_for_mobile: boolean;
  horizon_days: number;
  elapsed_ms: number;
  revenue_p50_minor: number;
  cogs_p50_minor: number;
  opex_p50_minor: number;
  capex_outflow_minor: number;
  profit_distribution: PercentileDistribution;
  ending_cash_distribution: PercentileDistribution;
  net_cash_flow_distribution: PercentileDistribution;
  min_cash_trough_p10_minor: number;
  min_cash_trough_p50_minor: number;
  break_even: BreakEvenMetrics;
  working_capital: WorkingCapitalMetrics;
  risk: SimulationRiskMetrics;
}

export interface WhatIfScenarioDeltas {
  profit_p50_delta_minor: number;
  profit_p10_delta_minor: number;
  profit_p90_delta_minor: number;
  ending_cash_p50_delta_minor: number;
  ending_cash_p10_delta_minor: number;
  net_cash_flow_p50_delta_minor: number;
  break_even_revenue_delta_minor: number;
  break_even_days_delta: number;
  working_capital_delta_minor: number;
  ccc_days_delta: number;
  loss_prob_delta_bps: number;
  shortfall_prob_delta_bps: number;
  var_95_delta_minor: number;
  lost_sales_delta_minor: number;
}

export interface WhatIfSimulationResult {
  baseline_twin: BusinessDigitalTwin;
  scenario_twin: BusinessDigitalTwin;
  levers: WhatIfScenarioLevers;
  baseline: MonteCarloSimulationSummary;
  scenario: MonteCarloSimulationSummary;
  deltas: WhatIfScenarioDeltas;
}

export interface SavedSimulationScenarioRecord {
  id: string;
  business_id: string;
  branch_id: string;
  name: string;
  scenario_preset: WhatIfPresetId;
  notes: string | null;
  seed: number;
  run_count: number;
  horizon_days: number;
  levers: WhatIfScenarioLevers;
  twin_snapshot: BusinessDigitalTwin;
  baseline_summary: MonteCarloSimulationSummary;
  scenario_summary: MonteCarloSimulationSummary;
  delta_summary: WhatIfScenarioDeltas;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface SimulationLabDatasetResponse {
  twin: BusinessDigitalTwin;
  has_saved_twin: boolean;
  rules: SimulationLabRuleRecord[];
  policy: SimulationPolicyBundle;
  branches: Array<{ id: string; code: string; name: string; is_default: boolean }>;
  scenarios: SavedSimulationScenarioRecord[];
}

export type MonteCarloWorkerRequest =
  | {
      id: string;
      type: 'RUN_MONTE_CARLO';
      twin: BusinessDigitalTwin;
      options?: {
        seed?: number;
        runs?: number;
        isMobile?: boolean;
        maxMobileRuns?: number;
      };
    }
  | {
      id: string;
      type: 'RUN_WHAT_IF_COMPARISON';
      twin: BusinessDigitalTwin;
      levers: WhatIfScenarioLevers;
      options?: {
        seed?: number;
        runs?: number;
        isMobile?: boolean;
        maxMobileRuns?: number;
      };
    };

export type MonteCarloWorkerResponse =
  | {
      id: string;
      type: 'RUN_MONTE_CARLO';
      ok: true;
      result: MonteCarloSimulationSummary;
    }
  | {
      id: string;
      type: 'RUN_WHAT_IF_COMPARISON';
      ok: true;
      result: WhatIfSimulationResult;
    }
  | {
      id: string;
      type: MonteCarloWorkerRequest['type'];
      ok: false;
      error: string;
    };
