import type {
  BusinessDigitalTwin,
  SimulationLabRuleRecord,
  SimulationPolicyBundle,
  SimulationRuleKey,
  WhatIfPresetId,
  WhatIfScenarioLevers,
} from './types.ts';

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function resolveEffectiveRuleValue(
  rules: readonly SimulationLabRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: SimulationRuleKey;
    as_of_date: string;
    fallback: number;
  }
): { value: number; verified: boolean } {
  const matching = rules
    .filter(
      (r) =>
        r.active === 1 &&
        r.business_id === opts.business_id &&
        r.rule_key === opts.rule_key &&
        (r.branch_id === opts.branch_id || r.branch_id === '*') &&
        r.effective_from <= opts.as_of_date &&
        (!r.effective_to || r.effective_to >= opts.as_of_date)
    )
    .sort((a, b) => {
      const aBranchRank = a.branch_id === opts.branch_id ? 1 : 0;
      const bBranchRank = b.branch_id === opts.branch_id ? 1 : 0;
      if (aBranchRank !== bBranchRank) return bBranchRank - aBranchRank;
      if (a.effective_from !== b.effective_from) {
        return b.effective_from.localeCompare(a.effective_from);
      }
      return b.updated_at.localeCompare(a.updated_at);
    });

  if (matching.length === 0) {
    return { value: opts.fallback, verified: false };
  }
  const top = matching[0];
  return {
    value: Math.round(Number(top.value_int ?? opts.fallback)),
    verified: top.verification_status === 'VERIFIED',
  };
}

export function resolveSimulationPolicyBundle(
  rules: readonly SimulationLabRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    as_of_date: string;
  }
): SimulationPolicyBundle {
  const unverified: SimulationRuleKey[] = [];
  const pick = (key: SimulationRuleKey, fallback: number): number => {
    const res = resolveEffectiveRuleValue(rules, {
      business_id: opts.business_id,
      branch_id: opts.branch_id,
      rule_key: key,
      as_of_date: opts.as_of_date,
      fallback,
    });
    if (!res.verified) unverified.push(key);
    return res.value;
  };

  return {
    default_runs_desktop: clampInt(pick('SIM_DEFAULT_RUNS_DESKTOP', 5000), 100, 20000),
    max_runs_mobile: clampInt(pick('SIM_MAX_RUNS_MOBILE', 1500), 100, 5000),
    default_horizon_days: clampInt(pick('SIM_DEFAULT_HORIZON_DAYS', 90), 7, 365),
    vat_effective_bps: clampInt(pick('SIM_VAT_EFFECTIVE_BPS', 0), 0, 5000),
    corp_tax_effective_bps: clampInt(pick('SIM_CORP_TAX_EFFECTIVE_BPS', 0), 0, 5000),
    employer_statutory_bps: clampInt(pick('SIM_EMPLOYER_STATUTORY_BPS', 0), 0, 4000),
    price_elasticity_bps: clampInt(pick('SIM_PRICE_ELASTICITY_BPS', -8500), -30000, 0),
    holding_cost_annual_bps: clampInt(pick('SIM_HOLDING_COST_ANNUAL_BPS', 2400), 0, 10000),
    min_cash_floor_minor: Math.round(pick('SIM_MIN_CASH_FLOOR_MINOR', 0)),
    unverified_rule_keys: unverified,
  };
}

export function createDefaultWhatIfLevers(
  preset: WhatIfPresetId = 'custom',
  policyElasticityBps = -8500
): WhatIfScenarioLevers {
  const base: WhatIfScenarioLevers = {
    preset,
    price_change_bps: 0,
    price_elasticity_bps: policyElasticityBps,
    supplier_cost_change_bps: 0,
    sales_volume_change_bps: 0,
    lead_time_delta_days: 0,
    opex_change_bps: 0,
    discount_offer: {
      enabled: false,
      discount_bps: 0,
      volume_lift_bps: 0,
      target_sales_share_bps: 10000,
    },
    new_branch: {
      count_delta: 0,
      capex_minor: 0,
      monthly_rent_opex_minor: 0,
      ramp_up_days: 30,
      daily_sales_lift_bps: 0,
      extra_staff_count: 0,
      extra_capacity_orders_day: 0,
    },
    new_hires: {
      count_delta: 0,
      monthly_salary_per_staff_minor: 2500000, // KES 25,000
      productivity_lift_orders_day: 12,
      ramp_up_days: 14,
    },
    new_vehicle: {
      count_delta: 0,
      capex_minor: 0,
      monthly_fuel_maint_minor: 0,
      financing_monthly_minor: 0,
      delivery_trips_day_delta: 0,
      sales_lift_bps: 0,
    },
    ar_dso_delta_days: 0,
    ap_terms_delta_days: 0,
    safety_stock_delta_bps: 0,
  };

  switch (preset) {
    case 'price_change':
      return { ...base, price_change_bps: 1000 }; // +10% price
    case 'supplier_cost_rise':
      return { ...base, supplier_cost_change_bps: 1500, lead_time_delta_days: 3 }; // +15% cost, +3d lead
    case 'sales_fall':
      return { ...base, sales_volume_change_bps: -2500 }; // -25% demand fall
    case 'new_branch':
      return {
        ...base,
        new_branch: {
          count_delta: 1,
          capex_minor: 85000000, // KES 850,000 setup
          monthly_rent_opex_minor: 6500000, // KES 65,000/mo
          ramp_up_days: 30,
          daily_sales_lift_bps: 4500, // +45% sales once ramped
          extra_staff_count: 3,
          extra_capacity_orders_day: 60,
        },
      };
    case 'new_hires':
      return {
        ...base,
        new_hires: {
          count_delta: 2,
          monthly_salary_per_staff_minor: 3000000, // KES 30,000/mo each
          productivity_lift_orders_day: 15,
          ramp_up_days: 14,
        },
      };
    case 'new_vehicle':
      return {
        ...base,
        new_vehicle: {
          count_delta: 1,
          capex_minor: 180000000, // KES 1,800,000 vehicle
          monthly_fuel_maint_minor: 4500000, // KES 45,000/mo
          financing_monthly_minor: 0,
          delivery_trips_day_delta: 8,
          sales_lift_bps: 1800, // +18% delivery-driven sales
        },
      };
    case 'discount_offer':
      return {
        ...base,
        discount_offer: {
          enabled: true,
          discount_bps: 1200, // 12% promo discount
          volume_lift_bps: 2800, // +28% volume lift
          target_sales_share_bps: 6000, // 60% of sales on promo
        },
      };
    case 'custom':
    default:
      return base;
  }
}

export const WHAT_IF_PRESET_CATALOG: ReadonlyArray<{
  id: WhatIfPresetId;
  label: string;
  description: string;
}> = [
  { id: 'price_change', label: 'Price Change', description: 'Test +10% or custom price shift with demand elasticity' },
  { id: 'supplier_cost_rise', label: 'Supplier Cost Rise', description: 'Model +15% COGS inflation & lead-time delays' },
  { id: 'sales_fall', label: 'Sales Fall', description: 'Stress-test -25% demand downturn on cash & break-even' },
  { id: 'new_branch', label: 'New Branch', description: 'Model branch capex, rent, ramp-up, extra staff & sales lift' },
  { id: 'new_hires', label: 'New Hires', description: 'Add staff payroll, statutory on-costs & order throughput' },
  { id: 'new_vehicle', label: 'New Vehicle', description: 'Acquire delivery fleet asset, fuel/maint & delivery reach' },
  { id: 'discount_offer', label: 'Discount Offer', description: 'Promotional discount vs volume lift & margin squeeze' },
  { id: 'custom', label: 'Custom Mix', description: 'Combine multiple digital-twin & pricing levers freely' },
];

export function createFallbackDigitalTwin(opts: {
  business_id: string;
  branch_id?: string;
  name?: string;
  as_of_date?: string;
  currency?: string;
  policy?: SimulationPolicyBundle;
}): BusinessDigitalTwin {
  const asOf = opts.as_of_date || new Date().toISOString().slice(0, 10);
  const policy = opts.policy;
  return {
    business_id: opts.business_id,
    branch_id: opts.branch_id || '__consolidated__',
    name: opts.name || 'Business Digital Twin',
    as_of_date: asOf,
    currency: opts.currency || 'KES',
    horizon_days: policy?.default_horizon_days ?? 90,
    opening_cash_minor: 50000000, // KES 500,000
    vat_effective_bps: policy?.vat_effective_bps ?? 0,
    corp_tax_effective_bps: policy?.corp_tax_effective_bps ?? 0,
    min_cash_floor_minor: policy?.min_cash_floor_minor ?? 0,
    inventory: {
      sku_count: 120,
      stock_on_hand_units: 1800,
      stock_value_minor: 144000000, // KES 1,440,000
      avg_unit_price_minor: 115000, // KES 1,150
      avg_unit_cost_minor: 80000, // KES 800
      avg_gross_margin_bps: 3043,
      daily_demand_units_mean: 45,
      daily_demand_cv_bps: 2200,
      reorder_point_units: 420,
      safety_stock_units: 180,
      holding_cost_annual_bps: policy?.holding_cost_annual_bps ?? 2400,
      shrinkage_bps: 150,
    },
    staff: {
      headcount: 4,
      monthly_payroll_minor: 12000000, // KES 120,000
      employer_statutory_bps: policy?.employer_statutory_bps ?? 0,
      productivity_orders_per_staff_day: 18,
      overtime_cost_per_hour_minor: 40000, // KES 400
      sales_commission_bps: 100, // 1%
    },
    equipment: {
      asset_count: 6,
      total_nbv_minor: 95000000,
      monthly_depreciation_minor: 2500000,
      vehicles_count: 1,
      monthly_vehicle_opex_minor: 3500000,
      maintenance_monthly_minor: 1200000,
      equipment_uptime_bps: 9600,
    },
    branches: {
      branch_count: 1,
      monthly_rent_utilities_minor: 7500000,
      fixed_opex_monthly_minor: 4500000,
      active_branches: [
        {
          branch_id: 'main',
          name: 'Main Branch',
          daily_revenue_minor: 5175000,
          fixed_opex_monthly_minor: 12000000,
          staff_count: 4,
        },
      ],
    },
    suppliers: {
      supplier_count: 8,
      top_supplier_share_bps: 3800,
      mean_lead_time_days: 7,
      lead_time_stddev_days: 2.5,
      supplier_payment_terms_days: 21,
      ap_balance_minor: 35000000,
      cost_volatility_bps: 750,
    },
    customers: {
      active_customer_count: 320,
      daily_transactions_mean: 38,
      avg_basket_minor: 136000,
      credit_sales_share_bps: 1500,
      ar_dso_days: 18,
      ar_balance_minor: 22000000,
      bad_debt_bps: 200,
      repeat_rate_bps: 6400,
    },
    capacity: {
      max_daily_orders: 72,
      max_storage_units: 3500,
      max_delivery_trips_per_day: 10,
      utilization_bps: 5278,
      capacity_bottleneck: 'none',
    },
  };
}
