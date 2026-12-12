import type {
  BreakEvenMetrics,
  BusinessDigitalTwin,
  DistributionHistogramBin,
  MonteCarloSimulationSummary,
  PercentileDistribution,
  SimulationRiskMetrics,
  WhatIfScenarioDeltas,
  WhatIfScenarioLevers,
  WhatIfSimulationResult,
  WorkingCapitalMetrics,
} from '../shared/simulationLab/types.ts';

export const DEFAULT_MONTE_CARLO_RUNS = 5000;
export const DEFAULT_MOBILE_MAX_RUNS = 1500;
export const MIN_MONTE_CARLO_RUNS = 50;
export const MAX_DESKTOP_MONTE_CARLO_RUNS = 20000;

/**
 * Detects mobile/constrained environments (Capacitor Android, mobile UA, narrow touch screen)
 * when `isMobile` is not explicitly provided.
 */
export function detectMobileSimulationContext(): boolean {
  if (typeof window === 'undefined' && typeof navigator === 'undefined') {
    return false;
  }
  try {
    const win = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : null;
    const cap = win?.Capacitor as
      | { getPlatform?: () => string; isNativePlatform?: () => boolean }
      | undefined;
    if (cap?.getPlatform?.() === 'android' || cap?.getPlatform?.() === 'ios' || cap?.isNativePlatform?.()) {
      return true;
    }
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
      return true;
    }
    if (
      typeof window !== 'undefined' &&
      window.innerWidth > 0 &&
      window.innerWidth <= 768 &&
      typeof navigator !== 'undefined' &&
      (navigator.maxTouchPoints ?? 0) > 0
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function resolveSimulationRunCount(
  requestedRuns?: number,
  opts?: {
    isMobile?: boolean;
    maxMobileRuns?: number;
  }
): {
  requestedRuns: number;
  effectiveRuns: number;
  cappedForMobile: boolean;
} {
  const req = Math.max(
    MIN_MONTE_CARLO_RUNS,
    Math.min(
      MAX_DESKTOP_MONTE_CARLO_RUNS,
      Math.round(Number(requestedRuns ?? DEFAULT_MONTE_CARLO_RUNS))
    )
  );
  const isMobile = opts?.isMobile ?? detectMobileSimulationContext();
  const mobileCap = Math.max(
    MIN_MONTE_CARLO_RUNS,
    Math.min(5000, Math.round(Number(opts?.maxMobileRuns ?? DEFAULT_MOBILE_MAX_RUNS)))
  );
  if (isMobile && req > mobileCap) {
    return {
      requestedRuns: req,
      effectiveRuns: mobileCap,
      cappedForMobile: true,
    };
  }
  return {
    requestedRuns: req,
    effectiveRuns: req,
    cappedForMobile: false,
  };
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) for reproducible Monte Carlo draws across runs and devices.
 */
export function createSeededRng(seed: number): () => number {
  let state = (Math.trunc(seed) >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Stateful Box-Muller standard normal generator with spare caching for fast 5,000-trial runs.
 */
function createNormalSampler(rand: () => number): () => number {
  let hasSpare = false;
  let spare = 0;
  return () => {
    if (hasSpare) {
      hasSpare = false;
      return spare;
    }
    const u1 = Math.max(1e-9, rand());
    const u2 = rand();
    const mag = Math.sqrt(-2 * Math.log(u1));
    const angle = 2 * Math.PI * u2;
    spare = mag * Math.sin(angle);
    hasSpare = true;
    return mag * Math.cos(angle);
  };
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

function quantileFromSorted(sorted: Float64Array, q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0];
  const pos = clamp(q, 0, 1) * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function summarizeDistribution(values: Float64Array, binCount = 12): PercentileDistribution {
  const n = values.length;
  if (n === 0) {
    return {
      mean_minor: 0,
      std_dev_minor: 0,
      min_minor: 0,
      max_minor: 0,
      p5_minor: 0,
      p10_minor: 0,
      p25_minor: 0,
      p50_minor: 0,
      p75_minor: 0,
      p90_minor: 0,
      p95_minor: 0,
      histogram: [],
    };
  }

  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += values[i];
  const mean = sum / n;

  let sqDiff = 0;
  for (let i = 0; i < n; i += 1) {
    const d = values[i] - mean;
    sqDiff += d * d;
  }
  const stdDev = Math.sqrt(Math.max(0, sqDiff / Math.max(1, n - 1)));

  const sorted = new Float64Array(values);
  sorted.sort();

  const minVal = Math.round(sorted[0]);
  const maxVal = Math.round(sorted[n - 1]);
  const span = Math.max(100, maxVal - minVal);
  const step = Math.max(1, Math.ceil(span / binCount));

  const counts = new Int32Array(binCount);
  for (let i = 0; i < n; i += 1) {
    const rawIdx = Math.floor((sorted[i] - minVal) / step);
    const idx = rawIdx < 0 ? 0 : rawIdx >= binCount ? binCount - 1 : rawIdx;
    counts[idx] += 1;
  }

  const histogram: DistributionHistogramBin[] = [];
  for (let b = 0; b < binCount; b += 1) {
    const bMin = minVal + b * step;
    const bMax = b === binCount - 1 ? maxVal : minVal + (b + 1) * step - 1;
    histogram.push({
      label: `${Math.round(bMin / 100).toLocaleString('en-KE')}`,
      min_minor: bMin,
      max_minor: bMax,
      count: counts[b],
      is_negative: bMax < 0,
    });
  }

  return {
    mean_minor: Math.round(mean),
    std_dev_minor: Math.round(stdDev),
    min_minor: minVal,
    max_minor: maxVal,
    p5_minor: Math.round(quantileFromSorted(sorted, 0.05)),
    p10_minor: Math.round(quantileFromSorted(sorted, 0.1)),
    p25_minor: Math.round(quantileFromSorted(sorted, 0.25)),
    p50_minor: Math.round(quantileFromSorted(sorted, 0.5)),
    p75_minor: Math.round(quantileFromSorted(sorted, 0.75)),
    p90_minor: Math.round(quantileFromSorted(sorted, 0.9)),
    p95_minor: Math.round(quantileFromSorted(sorted, 0.95)),
    histogram,
  };
}

function cloneDigitalTwin(twin: BusinessDigitalTwin): BusinessDigitalTwin {
  return {
    ...twin,
    inventory: { ...twin.inventory },
    staff: { ...twin.staff },
    equipment: { ...twin.equipment },
    branches: {
      ...twin.branches,
      active_branches: twin.branches.active_branches.map((b) => ({ ...b })),
    },
    suppliers: { ...twin.suppliers },
    customers: { ...twin.customers },
    capacity: { ...twin.capacity },
    source_metrics: twin.source_metrics ? { ...twin.source_metrics } : undefined,
  };
}

/**
 * Applies a What-If scenario's levers directly onto a copy of the BusinessDigitalTwin object,
 * returning the modified twin plus upfront capex & ramp schedule parameters for simulation.
 */
export function applyScenarioToDigitalTwin(
  baseTwin: BusinessDigitalTwin,
  levers: WhatIfScenarioLevers
): {
  scenarioTwin: BusinessDigitalTwin;
  upfrontCapexMinor: number;
  rampUpDays: number;
  rampBaseDemandRatio: number;
} {
  const twin = cloneDigitalTwin(baseTwin);

  // 1. Price & Discount changes
  const priceMult = Math.max(0.25, 1 + (levers.price_change_bps || 0) / 10000);
  const promoEnabled = Boolean(levers.discount_offer?.enabled && levers.discount_offer.discount_bps > 0);
  const promoShare = promoEnabled
    ? clamp((levers.discount_offer.target_sales_share_bps || 0) / 10000, 0, 1)
    : 0;
  const promoDiscRate = promoEnabled
    ? clamp((levers.discount_offer.discount_bps || 0) / 10000, 0, 0.85)
    : 0;
  const effectivePriceMult = priceMult * (1 - promoShare * promoDiscRate);
  twin.inventory.avg_unit_price_minor = Math.max(
    100,
    Math.round(baseTwin.inventory.avg_unit_price_minor * effectivePriceMult)
  );

  // Price elasticity response to price_change_bps
  const elasticity = (levers.price_elasticity_bps ?? -8500) / 10000; // e.g., -0.85
  const priceDeltaFrac = (levers.price_change_bps || 0) / 10000;
  const elasticityDemandMult = Math.max(0.2, 1 + priceDeltaFrac * elasticity);

  // Promo lift
  const promoLiftMult = promoEnabled
    ? 1 + Math.max(-0.5, (levers.discount_offer.volume_lift_bps || 0) / 10000) * promoShare
    : 1;

  // 2. Supplier cost & lead time changes
  const costMult = Math.max(0.3, 1 + (levers.supplier_cost_change_bps || 0) / 10000);
  twin.inventory.avg_unit_cost_minor = Math.max(
    50,
    Math.round(baseTwin.inventory.avg_unit_cost_minor * costMult)
  );
  twin.inventory.avg_gross_margin_bps =
    twin.inventory.avg_unit_price_minor > 0
      ? Math.round(
          ((twin.inventory.avg_unit_price_minor - twin.inventory.avg_unit_cost_minor) * 10000) /
            twin.inventory.avg_unit_price_minor
        )
      : 0;
  twin.suppliers.mean_lead_time_days = clamp(
    baseTwin.suppliers.mean_lead_time_days + (levers.lead_time_delta_days || 0),
    1,
    60
  );
  twin.suppliers.supplier_payment_terms_days = clamp(
    baseTwin.suppliers.supplier_payment_terms_days + (levers.ap_terms_delta_days || 0),
    0,
    120
  );

  // 3. Safety stock / inventory buffer adjustment
  const bufferMult = Math.max(0.2, 1 + (levers.safety_stock_delta_bps || 0) / 10000);
  twin.inventory.safety_stock_units = Math.max(
    0,
    Math.round(baseTwin.inventory.safety_stock_units * bufferMult)
  );
  twin.inventory.reorder_point_units = Math.max(
    twin.inventory.safety_stock_units,
    Math.round(baseTwin.inventory.reorder_point_units * bufferMult)
  );

  // 4. New Branch expansion
  const branchDelta = Math.max(0, Math.round(levers.new_branch?.count_delta || 0));
  const branchCapex = branchDelta > 0 ? Math.max(0, Math.round(levers.new_branch.capex_minor || 0)) * branchDelta : 0;
  const branchRentMonthly =
    branchDelta > 0 ? Math.max(0, Math.round(levers.new_branch.monthly_rent_opex_minor || 0)) * branchDelta : 0;
  const branchStaff = branchDelta > 0 ? Math.max(0, Math.round(levers.new_branch.extra_staff_count || 0)) * branchDelta : 0;
  const branchCapOrders =
    branchDelta > 0 ? Math.max(0, Math.round(levers.new_branch.extra_capacity_orders_day || 0)) * branchDelta : 0;
  const branchSalesLiftFrac =
    branchDelta > 0 ? Math.max(0, (levers.new_branch.daily_sales_lift_bps || 0) / 10000) : 0;

  if (branchDelta > 0) {
    twin.branches.branch_count += branchDelta;
    twin.branches.monthly_rent_utilities_minor += branchRentMonthly;
    twin.capacity.max_storage_units = Math.round(twin.capacity.max_storage_units * (1 + 0.6 * branchDelta));
    for (let i = 1; i <= branchDelta; i += 1) {
      twin.branches.active_branches.push({
        branch_id: `sim_branch_${twin.branches.branch_count - branchDelta + i}`,
        name: `Planned Branch #${twin.branches.branch_count - branchDelta + i}`,
        daily_revenue_minor: Math.round(
          baseTwin.inventory.daily_demand_units_mean *
            baseTwin.inventory.avg_unit_price_minor *
            (branchSalesLiftFrac / Math.max(1, branchDelta))
        ),
        fixed_opex_monthly_minor: Math.round(branchRentMonthly / branchDelta),
        staff_count: Math.round(branchStaff / branchDelta),
      });
    }
  }

  // 5. New Hires (direct + branch staff)
  const directHires = Math.max(0, Math.round(levers.new_hires?.count_delta || 0));
  const avgCurrentSalary =
    baseTwin.staff.headcount > 0
      ? Math.round(baseTwin.staff.monthly_payroll_minor / baseTwin.staff.headcount)
      : 2500000;
  const hireSalary = Math.max(0, Math.round(levers.new_hires?.monthly_salary_per_staff_minor || avgCurrentSalary));
  const hirePayrollAdd = (directHires + branchStaff) * hireSalary;
  twin.staff.headcount += directHires + branchStaff;
  twin.staff.monthly_payroll_minor += hirePayrollAdd;
  const hireOrderCapAdd =
    directHires * Math.max(0, Math.round(levers.new_hires?.productivity_lift_orders_day || 0));

  // 6. New Vehicle acquisition
  const vehDelta = Math.max(0, Math.round(levers.new_vehicle?.count_delta || 0));
  const vehCapex = vehDelta > 0 ? Math.max(0, Math.round(levers.new_vehicle.capex_minor || 0)) * vehDelta : 0;
  const vehFuelMonthly =
    vehDelta > 0 ? Math.max(0, Math.round(levers.new_vehicle.monthly_fuel_maint_minor || 0)) * vehDelta : 0;
  const vehFinancingMonthly =
    vehDelta > 0 ? Math.max(0, Math.round(levers.new_vehicle.financing_monthly_minor || 0)) * vehDelta : 0;
  const vehTripsAdd =
    vehDelta > 0 ? Math.max(0, Math.round(levers.new_vehicle.delivery_trips_day_delta || 0)) * vehDelta : 0;
  const vehSalesLiftFrac =
    vehDelta > 0 ? Math.max(0, (levers.new_vehicle.sales_lift_bps || 0) / 10000) : 0;

  if (vehDelta > 0) {
    twin.equipment.asset_count += vehDelta;
    twin.equipment.vehicles_count += vehDelta;
    twin.equipment.total_nbv_minor += vehCapex;
    // Standard 5-year (60 month) straight-line depreciation impact for added vehicle asset
    twin.equipment.monthly_depreciation_minor += Math.round(vehCapex / 60);
    twin.equipment.monthly_vehicle_opex_minor += vehFuelMonthly;
    twin.branches.fixed_opex_monthly_minor += vehFinancingMonthly;
    twin.capacity.max_delivery_trips_per_day += vehTripsAdd;
  }

  // 7. Operating expense multiplier
  const opexMult = Math.max(0.3, 1 + (levers.opex_change_bps || 0) / 10000);
  if (opexMult !== 1) {
    twin.branches.monthly_rent_utilities_minor = Math.round(
      twin.branches.monthly_rent_utilities_minor * opexMult
    );
    twin.branches.fixed_opex_monthly_minor = Math.round(
      twin.branches.fixed_opex_monthly_minor * opexMult
    );
    twin.equipment.maintenance_monthly_minor = Math.round(
      twin.equipment.maintenance_monthly_minor * opexMult
    );
  }

  // 8. Demand volume & AR terms
  const exoVolumeMult = Math.max(0.1, 1 + (levers.sales_volume_change_bps || 0) / 10000);
  const preExpansionDemand =
    baseTwin.inventory.daily_demand_units_mean *
    elasticityDemandMult *
    promoLiftMult *
    exoVolumeMult;
  const fullExpansionDemand = preExpansionDemand * (1 + branchSalesLiftFrac + vehSalesLiftFrac);

  twin.inventory.daily_demand_units_mean = Math.max(0.1, Math.round(fullExpansionDemand * 100) / 100);
  const unitScaleRatio =
    baseTwin.inventory.daily_demand_units_mean > 0
      ? twin.inventory.daily_demand_units_mean / baseTwin.inventory.daily_demand_units_mean
      : 1;
  twin.customers.daily_transactions_mean = Math.max(
    0.1,
    Math.round(baseTwin.customers.daily_transactions_mean * unitScaleRatio * 100) / 100
  );
  twin.customers.avg_basket_minor = Math.max(
    100,
    Math.round(baseTwin.customers.avg_basket_minor * effectivePriceMult)
  );
  twin.customers.ar_dso_days = clamp(
    baseTwin.customers.ar_dso_days + (levers.ar_dso_delta_days || 0),
    0,
    120
  );

  // 9. Capacity recalculation
  const staffCapacity = Math.max(
    1,
    Math.round(twin.staff.headcount * twin.staff.productivity_orders_per_staff_day)
  );
  const newMaxOrders = Math.max(
    1,
    baseTwin.capacity.max_daily_orders + branchCapOrders + hireOrderCapAdd + vehTripsAdd * 3
  );
  const effectiveOrderCeiling = Math.min(
    newMaxOrders,
    Math.max(staffCapacity, newMaxOrders)
  );
  twin.capacity.max_daily_orders = effectiveOrderCeiling;

  const utilBps =
    effectiveOrderCeiling > 0
      ? Math.min(15000, Math.round((twin.customers.daily_transactions_mean * 10000) / effectiveOrderCeiling))
      : 10000;
  twin.capacity.utilization_bps = utilBps;
  if (twin.inventory.stock_on_hand_units < twin.inventory.daily_demand_units_mean * 3) {
    twin.capacity.capacity_bottleneck = 'inventory';
  } else if (twin.customers.daily_transactions_mean > staffCapacity) {
    twin.capacity.capacity_bottleneck = 'staff';
  } else if (utilBps >= 9200) {
    twin.capacity.capacity_bottleneck = 'space';
  } else {
    twin.capacity.capacity_bottleneck = 'none';
  }

  const rampUpDays = Math.max(
    branchDelta > 0 ? Math.max(0, Math.round(levers.new_branch.ramp_up_days || 0)) : 0,
    directHires > 0 ? Math.max(0, Math.round(levers.new_hires.ramp_up_days || 0)) : 0
  );
  const rampBaseDemandRatio =
    fullExpansionDemand > 0 ? clamp(preExpansionDemand / fullExpansionDemand, 0.25, 1) : 1;

  return {
    scenarioTwin: twin,
    upfrontCapexMinor: branchCapex + vehCapex,
    rampUpDays,
    rampBaseDemandRatio,
  };
}

export interface RunMonteCarloOptions {
  seed?: number;
  runs?: number;
  isMobile?: boolean;
  maxMobileRuns?: number;
  upfrontCapexMinor?: number;
  rampUpDays?: number;
  rampBaseDemandRatio?: number;
}

/**
 * Executes seeded Monte Carlo simulations over sales, supplier lead times, COGS,
 * operating expenses, working capital timing, and capacity constraints.
 * Default: 5,000 runs (automatically capped for mobile devices).
 */
export function runMonteCarloSimulation(
  twin: BusinessDigitalTwin,
  opts?: RunMonteCarloOptions
): MonteCarloSimulationSummary {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const seed = Math.trunc(Number(opts?.seed ?? 20260401)) || 20260401;
  const runPlan = resolveSimulationRunCount(opts?.runs, {
    isMobile: opts?.isMobile,
    maxMobileRuns: opts?.maxMobileRuns,
  });
  const R = runPlan.effectiveRuns;
  const H = clamp(Math.round(twin.horizon_days || 90), 7, 365);

  const upfrontCapexMinor = Math.max(0, Math.round(opts?.upfrontCapexMinor ?? 0));
  const rampUpDays = Math.max(0, Math.round(opts?.rampUpDays ?? 0));
  const rampBaseRatio = clamp(opts?.rampBaseDemandRatio ?? 1, 0.2, 1);

  const rand = createSeededRng(seed);
  const randn = createNormalSampler(rand);

  // Precompute static twin parameters outside loop
  const meanDailyUnits = Math.max(0.1, twin.inventory.daily_demand_units_mean);
  const dailyDemandCv = clamp(twin.inventory.daily_demand_cv_bps / 10000, 0.03, 0.95);
  const meanDailyTx = Math.max(0.1, twin.customers.daily_transactions_mean);
  const unitsPerOrder = meanDailyUnits / meanDailyTx;
  const unitPriceMinor = Math.max(100, twin.inventory.avg_unit_price_minor);
  const unitCostMinor = Math.max(10, twin.inventory.avg_unit_cost_minor);
  const costVolatility = clamp(twin.suppliers.cost_volatility_bps / 10000, 0.01, 0.45);
  const meanLeadDays = clamp(twin.suppliers.mean_lead_time_days, 1, 60);
  const leadStdDays = clamp(twin.suppliers.lead_time_stddev_days, 0.25, 25);

  const vatRate = clamp(twin.vat_effective_bps / 10000, 0, 0.45);
  const corpTaxRate = clamp(twin.corp_tax_effective_bps / 10000, 0, 0.45);
  const statutoryPayrollMult = 1 + clamp(twin.staff.employer_statutory_bps / 10000, 0, 0.45);
  const commissionRate = clamp(twin.staff.sales_commission_bps / 10000, 0, 0.35);
  const shrinkageDailyRate = clamp(twin.inventory.shrinkage_bps / 10000, 0, 0.25) / 365;
  const holdingDailyRate = clamp(twin.inventory.holding_cost_annual_bps / 10000, 0, 0.8) / 365;

  const monthlyCashOpex =
    twin.staff.monthly_payroll_minor * statutoryPayrollMult +
    twin.branches.monthly_rent_utilities_minor +
    twin.branches.fixed_opex_monthly_minor +
    twin.equipment.monthly_vehicle_opex_minor +
    twin.equipment.maintenance_monthly_minor;
  const dailyCashOpexBase = monthlyCashOpex / 30;
  const dailyDepMinor = twin.equipment.monthly_depreciation_minor / 30;

  const creditShare = clamp(twin.customers.credit_sales_share_bps / 10000, 0, 1);
  const cashSaleShare = 1 - creditShare;
  const badDebtRate = clamp(twin.customers.bad_debt_bps / 10000, 0, 0.4);
  const arCollectionDailyFrac = 1 / Math.max(1, twin.customers.ar_dso_days || 1);
  const apPaymentDailyFrac = 1 / Math.max(1, twin.suppliers.supplier_payment_terms_days || 1);

  const staffMaxOrders = Math.max(
    1,
    twin.staff.headcount * twin.staff.productivity_orders_per_staff_day
  );
  const uptimeFactor = clamp(twin.equipment.equipment_uptime_bps / 10000, 0.4, 1);
  const hardOrderCapacity = Math.max(
    1,
    Math.min(twin.capacity.max_daily_orders, staffMaxOrders) * uptimeFactor
  );
  const maxStorageUnits = Math.max(twin.inventory.stock_on_hand_units, twin.capacity.max_storage_units || 10000);
  const reorderPoint = Math.max(0, twin.inventory.reorder_point_units);
  const targetOrderQty = Math.max(
    meanDailyUnits * (meanLeadDays + 7),
    twin.inventory.safety_stock_units + meanDailyUnits * 7
  );

  // Preallocate result buffers
  const profits = new Float64Array(R);
  const endingCashes = new Float64Array(R);
  const netCashFlows = new Float64Array(R);
  const minCashTroughs = new Float64Array(R);
  const revenues = new Float64Array(R);
  const cogses = new Float64Array(R);
  const opexes = new Float64Array(R);

  let totalStockoutDays = 0;
  let totalLostSalesMinor = 0;
  let totalUtilRatio = 0;
  let totalEndingAr = 0;
  let totalEndingInvMinor = 0;
  let totalEndingAp = 0;
  let totalHoldingCost = 0;
  let lossCount = 0;
  let shortfallCount = 0;

  // Fixed ring buffer for in-transit POs per run (max 16 open POs)
  const poArriveDay = new Int32Array(16);
  const poQty = new Float64Array(16);
  const poActive = new Uint8Array(16);

  for (let r = 0; r < R; r += 1) {
    // Run-level systemic draws
    const macroDemandMult = clamp(Math.exp(randn() * (dailyDemandCv * 0.45)), 0.55, 1.65);
    const runCostMult = clamp(Math.exp(randn() * costVolatility), 0.75, 1.45);
    const runOpexMult = clamp(1 + randn() * 0.06, 0.82, 1.25);
    const runUptimeShock = rand() > uptimeFactor ? 0.82 : 1.0;

    const sampledUnitCost = unitCostMinor * runCostMult;
    let cash = twin.opening_cash_minor - upfrontCapexMinor;
    let minCash = cash;
    let arBal = twin.customers.ar_balance_minor;
    let apBal = twin.suppliers.ap_balance_minor;
    let onHand = Math.max(0, twin.inventory.stock_on_hand_units);
    let onOrder = 0;
    poActive.fill(0);

    let runRev = 0;
    let runCogs = 0;
    let runOpex = 0;
    let runHolding = 0;
    let runStockouts = 0;
    let runLostMinor = 0;
    let runUtilSum = 0;

    for (let d = 1; d <= H; d += 1) {
      // 1. Receive supplier deliveries arriving today
      for (let slot = 0; slot < 16; slot += 1) {
        if (poActive[slot] === 1 && poArriveDay[slot] <= d) {
          onHand += poQty[slot];
          onOrder = Math.max(0, onOrder - poQty[slot]);
          poActive[slot] = 0;
        }
      }

      // 2. Ramp-up & Kenyan retail week/month-end rhythm
      const rampFactor =
        rampUpDays > 0 && d <= rampUpDays
          ? rampBaseRatio + (1 - rampBaseRatio) * (d / rampUpDays)
          : 1;
      const dom = ((d - 1) % 30) + 1;
      const dow = (d - 1) % 7;
      const calMult = (dow >= 4 ? 1.07 : 0.97) * (dom >= 25 || dom <= 3 ? 1.12 : 0.96);

      // 3. Stochastic daily demand
      const dailyNoise = clamp(1 + randn() * dailyDemandCv, 0.15, 2.5);
      const rawDemandUnits = meanDailyUnits * macroDemandMult * rampFactor * calMult * dailyNoise;
      const rawOrders = rawDemandUnits / Math.max(0.05, unitsPerOrder);

      // 4. Capacity constraint (staff, equipment uptime, delivery & space ceiling)
      const capToday = hardOrderCapacity * runUptimeShock;
      const fulfilledOrderRatio = rawOrders > capToday ? capToday / rawOrders : 1;
      const capacityConstrainedUnits = rawDemandUnits * fulfilledOrderRatio;
      const capLostUnits = Math.max(0, rawDemandUnits - capacityConstrainedUnits);
      runUtilSum += Math.min(1.5, rawOrders / Math.max(1, capToday));

      // 5. Inventory availability & stockout check
      let soldUnits = capacityConstrainedUnits;
      let stockLostUnits = 0;
      if (soldUnits > onHand) {
        stockLostUnits = soldUnits - onHand;
        soldUnits = onHand;
        runStockouts += 1;
      }
      onHand = Math.max(0, onHand - soldUnits);
      onHand = Math.max(0, onHand * (1 - shrinkageDailyRate));
      runLostMinor += (capLostUnits + stockLostUnits) * unitPriceMinor;

      // 6. Replenishment trigger with stochastic supplier lead time
      if (onHand + onOrder <= reorderPoint) {
        let freeSlot = -1;
        for (let slot = 0; slot < 16; slot += 1) {
          if (poActive[slot] === 0) {
            freeSlot = slot;
            break;
          }
        }
        if (freeSlot !== -1) {
          const room = Math.max(0, maxStorageUnits - (onHand + onOrder));
          const orderQty = Math.min(room, targetOrderQty);
          if (orderQty > 0) {
            const leadDays = clamp(
              Math.round(meanLeadDays + randn() * leadStdDays),
              1,
              60
            );
            poActive[freeSlot] = 1;
            poArriveDay[freeSlot] = d + leadDays;
            poQty[freeSlot] = orderQty;
            onOrder += orderQty;
            apBal += orderQty * sampledUnitCost;
          }
        }
      }

      // 7. Revenue, COGS, Commissions, Opex, Working Capital cash settlement
      const grossSales = soldUnits * unitPriceMinor;
      const netSales = vatRate > 0 ? grossSales / (1 + vatRate) : grossSales;
      const cogs = soldUnits * sampledUnitCost;
      const commission = grossSales * commissionRate;
      const overtimeCost =
        rawOrders > capToday * 0.88
          ? Math.min(4, (rawOrders - capToday * 0.88) * 0.15) * twin.staff.overtime_cost_per_hour_minor
          : 0;
      const cashOpexToday =
        dailyCashOpexBase * runOpexMult * (1 + randn() * 0.04) + commission + overtimeCost;
      const holdingToday = onHand * sampledUnitCost * holdingDailyRate;

      runRev += netSales;
      runCogs += cogs;
      runOpex += cashOpexToday + dailyDepMinor;
      runHolding += holdingToday;

      // Cash collections (cash sales + AR collections) & AP outflows + cash opex
      const cashSalesToday = grossSales * cashSaleShare;
      const newCreditSales = grossSales * creditShare;
      arBal += newCreditSales;
      const collectedAr = arBal * arCollectionDailyFrac * (1 - badDebtRate);
      arBal = Math.max(0, arBal - arBal * arCollectionDailyFrac);

      const paidAp = apBal * apPaymentDailyFrac;
      apBal = Math.max(0, apBal - paidAp);

      cash += cashSalesToday + collectedAr - paidAp - cashOpexToday;
      if (cash < minCash) minCash = cash;
    }

    const preTaxProfit = runRev - runCogs - runOpex;
    const taxCharge = preTaxProfit > 0 ? preTaxProfit * corpTaxRate : 0;
    const netProfit = preTaxProfit - taxCharge;
    const netCashFlow = cash - twin.opening_cash_minor;

    profits[r] = netProfit;
    endingCashes[r] = cash;
    netCashFlows[r] = netCashFlow;
    minCashTroughs[r] = minCash;
    revenues[r] = runRev;
    cogses[r] = runCogs;
    opexes[r] = runOpex;

    if (netProfit < 0) lossCount += 1;
    if (minCash < twin.min_cash_floor_minor) shortfallCount += 1;

    totalStockoutDays += runStockouts;
    totalLostSalesMinor += runLostMinor;
    totalUtilRatio += runUtilSum / H;
    totalEndingAr += arBal;
    totalEndingInvMinor += onHand * sampledUnitCost;
    totalEndingAp += apBal;
    totalHoldingCost += runHolding;
  }

  const profitDist = summarizeDistribution(profits);
  const cashDist = summarizeDistribution(endingCashes);
  const netCashDist = summarizeDistribution(netCashFlows);
  const troughSorted = new Float64Array(minCashTroughs);
  troughSorted.sort();
  const revSorted = new Float64Array(revenues);
  revSorted.sort();
  const cogsSorted = new Float64Array(cogses);
  cogsSorted.sort();
  const opexSorted = new Float64Array(opexes);
  opexSorted.sort();

  // VaR 95% & CVaR 95% on Profit Losses & Cash Shortfall
  const profitLosses = new Float64Array(R);
  const cashShortfalls = new Float64Array(R);
  for (let i = 0; i < R; i += 1) {
    profitLosses[i] = Math.max(0, -profits[i]);
    cashShortfalls[i] = Math.max(0, twin.min_cash_floor_minor - minCashTroughs[i]);
  }
  profitLosses.sort();
  cashShortfalls.sort();

  const tailIdx = Math.min(R - 1, Math.max(0, Math.floor(0.95 * (R - 1))));
  const var95Profit = Math.round(profitLosses[tailIdx]);
  let cvarSumP = 0;
  for (let i = tailIdx; i < R; i += 1) cvarSumP += profitLosses[i];
  const cvar95Profit = Math.max(var95Profit, Math.round(cvarSumP / Math.max(1, R - tailIdx)));

  const var95Cash = Math.round(cashShortfalls[tailIdx]);
  let cvarSumC = 0;
  for (let i = tailIdx; i < R; i += 1) cvarSumC += cashShortfalls[i];
  const cvar95Cash = Math.max(var95Cash, Math.round(cvarSumC / Math.max(1, R - tailIdx)));

  // Break-even metrics
  const monthlyFixedCostsMinor = Math.round(
    twin.staff.monthly_payroll_minor * statutoryPayrollMult +
      twin.branches.monthly_rent_utilities_minor +
      twin.branches.fixed_opex_monthly_minor +
      twin.equipment.monthly_vehicle_opex_minor +
      twin.equipment.maintenance_monthly_minor +
      twin.equipment.monthly_depreciation_minor
  );
  const p50Rev = Math.round(quantileFromSorted(revSorted, 0.5));
  const p50Cogs = Math.round(quantileFromSorted(cogsSorted, 0.5));
  const p50Opex = Math.round(quantileFromSorted(opexSorted, 0.5));
  const variableCommissionCost = p50Rev * commissionRate;
  const contribMarginRatio =
    p50Rev > 0
      ? clamp((p50Rev - p50Cogs - variableCommissionCost) / p50Rev, 0.01, 0.99)
      : clamp((unitPriceMinor - unitCostMinor) / Math.max(1, unitPriceMinor), 0.01, 0.99);
  const contribMarginBps = Math.round(contribMarginRatio * 10000);
  const monthlyBreakEvenRev = Math.round(monthlyFixedCostsMinor / contribMarginRatio);
  const dailyBreakEvenUnits =
    unitPriceMinor > 0
      ? Math.round((monthlyBreakEvenRev / 30 / unitPriceMinor) * 100) / 100
      : 0;
  const p50DailyRev = p50Rev / H;
  const expectedDaysToBreakEven =
    p50DailyRev * contribMarginRatio > 1
      ? Math.round(((monthlyFixedCostsMinor * (H / 30) + upfrontCapexMinor) / (p50DailyRev * contribMarginRatio)) * 10) / 10
      : 999;
  const annualizedHorizonRev = p50Rev * (30 / H);
  const marginOfSafetyBps =
    annualizedHorizonRev > 0
      ? Math.round(((annualizedHorizonRev - monthlyBreakEvenRev) * 10000) / annualizedHorizonRev)
      : -10000;

  const breakEven: BreakEvenMetrics = {
    monthly_fixed_costs_minor: monthlyFixedCostsMinor,
    contribution_margin_bps: contribMarginBps,
    monthly_break_even_revenue_minor: monthlyBreakEvenRev,
    daily_break_even_units: dailyBreakEvenUnits,
    expected_days_to_break_even: expectedDaysToBreakEven,
    margin_of_safety_bps: marginOfSafetyBps,
  };

  // Working capital metrics
  const avgEndAr = Math.round(totalEndingAr / R);
  const avgEndInv = Math.round(totalEndingInvMinor / R);
  const avgEndAp = Math.round(totalEndingAp / R);
  const startNwc =
    twin.customers.ar_balance_minor +
    twin.inventory.stock_value_minor -
    twin.suppliers.ap_balance_minor;
  const endNwc = avgEndAr + avgEndInv - avgEndAp;
  const avgDailyCogs = p50Cogs / H;
  const dioDays = avgDailyCogs > 1 ? avgEndInv / avgDailyCogs : 0;
  const cccDays = Math.round((dioDays + twin.customers.ar_dso_days - twin.suppliers.supplier_payment_terms_days) * 10) / 10;

  const workingCapital: WorkingCapitalMetrics = {
    projected_ar_minor: avgEndAr,
    projected_inventory_minor: avgEndInv,
    projected_ap_minor: avgEndAp,
    net_working_capital_minor: endNwc,
    working_capital_delta_minor: endNwc - startNwc,
    cash_conversion_cycle_days: cccDays,
    inventory_holding_cost_minor: Math.round(totalHoldingCost / R),
  };

  const risk: SimulationRiskMetrics = {
    loss_probability_bps: Math.round((lossCount * 10000) / R),
    cash_shortfall_probability_bps: Math.round((shortfallCount * 10000) / R),
    var_95_profit_minor: var95Profit,
    cvar_95_profit_minor: cvar95Profit,
    var_95_cash_shortfall_minor: var95Cash,
    cvar_95_cash_shortfall_minor: cvar95Cash,
    avg_stockout_days: Math.round((totalStockoutDays / R) * 10) / 10,
    expected_lost_sales_minor: Math.round(totalLostSalesMinor / R),
    avg_capacity_utilization_bps: Math.round((totalUtilRatio / R) * 10000),
  };

  const elapsedMs = Math.max(
    1,
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
  );

  return {
    seed,
    requested_runs: runPlan.requestedRuns,
    effective_runs: R,
    capped_for_mobile: runPlan.cappedForMobile,
    horizon_days: H,
    elapsed_ms: elapsedMs,
    revenue_p50_minor: p50Rev,
    cogs_p50_minor: p50Cogs,
    opex_p50_minor: p50Opex,
    capex_outflow_minor: upfrontCapexMinor,
    profit_distribution: profitDist,
    ending_cash_distribution: cashDist,
    net_cash_flow_distribution: netCashDist,
    min_cash_trough_p10_minor: Math.round(quantileFromSorted(troughSorted, 0.1)),
    min_cash_trough_p50_minor: Math.round(quantileFromSorted(troughSorted, 0.5)),
    break_even: breakEven,
    working_capital: workingCapital,
    risk,
  };
}

/**
 * Runs paired-seed Monte Carlo simulations for the Baseline Digital Twin and the
 * Scenario-Modified Digital Twin so comparisons isolate structural what-if impact.
 */
export function runWhatIfComparison(
  baseTwin: BusinessDigitalTwin,
  levers: WhatIfScenarioLevers,
  opts?: {
    seed?: number;
    runs?: number;
    isMobile?: boolean;
    maxMobileRuns?: number;
  }
): WhatIfSimulationResult {
  const seed = Math.trunc(Number(opts?.seed ?? 20260401)) || 20260401;
  const baseline = runMonteCarloSimulation(baseTwin, {
    seed,
    runs: opts?.runs,
    isMobile: opts?.isMobile,
    maxMobileRuns: opts?.maxMobileRuns,
  });

  const { scenarioTwin, upfrontCapexMinor, rampUpDays, rampBaseDemandRatio } =
    applyScenarioToDigitalTwin(baseTwin, levers);

  const scenario = runMonteCarloSimulation(scenarioTwin, {
    seed,
    runs: opts?.runs,
    isMobile: opts?.isMobile,
    maxMobileRuns: opts?.maxMobileRuns,
    upfrontCapexMinor,
    rampUpDays,
    rampBaseDemandRatio,
  });

  const deltas: WhatIfScenarioDeltas = {
    profit_p50_delta_minor:
      scenario.profit_distribution.p50_minor - baseline.profit_distribution.p50_minor,
    profit_p10_delta_minor:
      scenario.profit_distribution.p10_minor - baseline.profit_distribution.p10_minor,
    profit_p90_delta_minor:
      scenario.profit_distribution.p90_minor - baseline.profit_distribution.p90_minor,
    ending_cash_p50_delta_minor:
      scenario.ending_cash_distribution.p50_minor - baseline.ending_cash_distribution.p50_minor,
    ending_cash_p10_delta_minor:
      scenario.ending_cash_distribution.p10_minor - baseline.ending_cash_distribution.p10_minor,
    net_cash_flow_p50_delta_minor:
      scenario.net_cash_flow_distribution.p50_minor - baseline.net_cash_flow_distribution.p50_minor,
    break_even_revenue_delta_minor:
      scenario.break_even.monthly_break_even_revenue_minor -
      baseline.break_even.monthly_break_even_revenue_minor,
    break_even_days_delta:
      Math.round(
        (scenario.break_even.expected_days_to_break_even -
          baseline.break_even.expected_days_to_break_even) *
          10
      ) / 10,
    working_capital_delta_minor:
      scenario.working_capital.net_working_capital_minor -
      baseline.working_capital.net_working_capital_minor,
    ccc_days_delta:
      Math.round(
        (scenario.working_capital.cash_conversion_cycle_days -
          baseline.working_capital.cash_conversion_cycle_days) *
          10
      ) / 10,
    loss_prob_delta_bps:
      scenario.risk.loss_probability_bps - baseline.risk.loss_probability_bps,
    shortfall_prob_delta_bps:
      scenario.risk.cash_shortfall_probability_bps -
      baseline.risk.cash_shortfall_probability_bps,
    var_95_delta_minor:
      scenario.risk.var_95_profit_minor - baseline.risk.var_95_profit_minor,
    lost_sales_delta_minor:
      scenario.risk.expected_lost_sales_minor - baseline.risk.expected_lost_sales_minor,
  };

  return {
    baseline_twin: cloneDigitalTwin(baseTwin),
    scenario_twin: scenarioTwin,
    levers,
    baseline,
    scenario,
    deltas,
  };
}
