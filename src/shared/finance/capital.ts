// Pure Capital Budgeting & Investment Appraisal Engine (zero I/O; safe in browser & tests).
// All monetary values are integer minor units (e.g. cents); rates use basis points (100 bps = 1%).

export interface CapmInput {
  riskFreeRateBps: number;
  betaMilli: number; // e.g. 1200 => beta 1.200
  equityMarketRiskPremiumBps: number;
  countryRiskPremiumBps?: number;
  smallCapPremiumBps?: number;
}

export interface CapmResult {
  costOfEquityBps: number;
  costOfEquityRate: number;
  equityRiskContributionBps: number;
}

export interface WaccInput {
  equityValueMinor: number;
  debtValueMinor: number;
  costOfEquityBps: number;
  preTaxCostOfDebtBps: number;
  taxRateBps: number; // Effective-dated corporate tax rate from DB rules
}

export interface WaccResult {
  totalCapitalMinor: number;
  equityWeightBps: number;
  debtWeightBps: number;
  afterTaxCostOfDebtBps: number;
  waccBps: number;
  waccRate: number;
}

export interface CashFlowScheduleRow {
  period: number;
  cashFlowMinor: number;
  discountedCashFlowMinor: number;
  cumulativeCashFlowMinor: number;
  cumulativeDiscountedCashFlowMinor: number;
}

export interface IrrResult {
  irrRate: number | null;
  irrBps: number | null;
  converged: boolean;
  multipleIrrWarning: boolean;
  reason?: string;
}

export interface MirrResult {
  mirrRate: number | null;
  mirrBps: number | null;
  pvNegativeMinor: number;
  fvPositiveMinor: number;
  reason?: string;
}

export interface CapitalProjectInput {
  id: string;
  code: string;
  name: string;
  currency?: string;
  /** Period 1..N net operating cash flows in integer minor units (positive or negative). */
  periodicCashFlowsMinor: number[];
  /** Period 0 initial outlay as positive integer minor units (negated internally as CF_0). */
  initialOutlayMinor: number;
  /** Optional terminal salvage/working capital recovery added to final period cash flow. */
  salvageValueMinor?: number;
  discountRateBps: number;
  financeRateBps?: number;
  reinvestRateBps?: number;
}

export interface CapitalAppraisalResult {
  id: string;
  code: string;
  name: string;
  currency: string;
  discountRateBps: number;
  cashFlowSeriesMinor: number[]; // [CF_0, CF_1, ..., CF_n]
  npvMinor: number;
  npvExactMajor: number;
  irr: IrrResult;
  mirr: MirrResult;
  paybackPeriods: number | null;
  discountedPaybackPeriods: number | null;
  profitabilityIndex: number | null;
  profitabilityIndexBps: number | null;
  equivalentAnnualAnnuityMinor: number | null;
  pvInflowsMinor: number;
  schedule: CashFlowScheduleRow[];
}

export type SensitivityVariable =
  | 'DISCOUNT_RATE_BPS'
  | 'INFLOWS_PCT'
  | 'OUTFLOWS_PCT'
  | 'INITIAL_OUTLAY_PCT'
  | 'SALVAGE_PCT';

export interface SensitivityPoint {
  deltaBps: number; // e.g. -2000 = -20%, +1000 = +10%, or absolute bps shift for discount rate
  npvMinor: number;
  irrBps: number | null;
  profitabilityIndex: number | null;
}

export interface SensitivityRow {
  variable: SensitivityVariable;
  label: string;
  points: SensitivityPoint[];
  switchingDeltaBps: number | null;
  npvSwingMinor: number;
}

export interface TwoWaySensitivityMatrix {
  discountRatesBps: number[];
  cashFlowShiftsBps: number[];
  cellsNpvMinor: number[][]; // [cashFlowShiftIdx][discountRateIdx]
}

export interface ScenarioDefinition {
  name: string;
  probabilityBps: number; // e.g. 5000 = 50%
  cashFlowMultiplierBps?: number; // 10000 = 1.00x
  initialOutlayMultiplierBps?: number; // 10000 = 1.00x
  discountRateBpsOverride?: number;
}

export interface ScenarioEvaluationItem {
  name: string;
  probabilityBps: number;
  npvMinor: number;
  irrBps: number | null;
  mirrBps: number | null;
  paybackPeriods: number | null;
  discountedPaybackPeriods: number | null;
  profitabilityIndex: number | null;
}

export interface ScenarioAnalysisResult {
  items: ScenarioEvaluationItem[];
  totalProbabilityBps: number;
  expectedNpvMinor: number;
  stdDevNpvMinor: number;
  coefficientOfVariation: number | null;
}

export interface ProjectComparisonResult {
  projects: CapitalAppraisalResult[];
  rankingByNpv: string[];
  rankingByPi: string[];
  rankingByEaa: string[];
  recommendedProjectId: string | null;
  crossoverRateBps: number | null;
}

export function majorToMinorInt(amountMajor: number): number {
  const n = Number(amountMajor);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Math.sign(n) * Number.EPSILON) * 100);
}

export function minorToMajorNumber(amountMinor: number): number {
  const n = Number(amountMinor);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n) / 100;
}

export function bpsToRate(bps: number): number {
  const n = Number(bps);
  if (!Number.isFinite(n)) return 0;
  return n / 10_000;
}

export function rateToBps(rate: number): number {
  const n = Number(rate);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10_000);
}

export function buildCashFlowSeriesMinor(input: CapitalProjectInput): number[] {
  const cf0 = -Math.abs(Math.trunc(Number(input.initialOutlayMinor || 0)));
  const salvage = Math.trunc(Number(input.salvageValueMinor || 0));
  const periodic = (input.periodicCashFlowsMinor || []).map((v) =>
    Math.trunc(Number(v || 0))
  );
  if (periodic.length === 0) {
    return [cf0];
  }
  const lastIdx = periodic.length - 1;
  periodic[lastIdx] = periodic[lastIdx] + salvage;
  return [cf0, ...periodic];
}

export function calculateNpvFromSeries(
  cashFlowSeriesMinor: readonly number[],
  discountRateDecimal: number
): number {
  if (cashFlowSeriesMinor.length === 0) return 0;
  if (discountRateDecimal <= -1) return Number.NaN;
  let npv = 0;
  for (let t = 0; t < cashFlowSeriesMinor.length; t += 1) {
    const cf = Number(cashFlowSeriesMinor[t] || 0);
    npv += cf / Math.pow(1 + discountRateDecimal, t);
  }
  return npv;
}

export function calculateNpvMinor(
  cashFlowSeriesMinor: readonly number[],
  discountRateBps: number
): number {
  const npv = calculateNpvFromSeries(cashFlowSeriesMinor, bpsToRate(discountRateBps));
  if (!Number.isFinite(npv)) return 0;
  return Math.round(npv);
}

function countSignChanges(series: readonly number[]): number {
  let changes = 0;
  let lastSign = 0;
  for (const raw of series) {
    const sign = raw > 0 ? 1 : raw < 0 ? -1 : 0;
    if (sign === 0) continue;
    if (lastSign !== 0 && sign !== lastSign) {
      changes += 1;
    }
    lastSign = sign;
  }
  return changes;
}

export function calculateIrrBps(cashFlowSeriesMinor: readonly number[]): IrrResult {
  if (cashFlowSeriesMinor.length < 2) {
    return {
      irrRate: null,
      irrBps: null,
      converged: false,
      multipleIrrWarning: false,
      reason: 'Need at least two periods for IRR.',
    };
  }
  const hasPos = cashFlowSeriesMinor.some((v) => v > 0);
  const hasNeg = cashFlowSeriesMinor.some((v) => v < 0);
  if (!hasPos || !hasNeg) {
    return {
      irrRate: null,
      irrBps: null,
      converged: false,
      multipleIrrWarning: false,
      reason: 'Cash flows must contain both inflows and outflows.',
    };
  }

  const signChanges = countSignChanges(cashFlowSeriesMinor);
  const multipleIrrWarning = signChanges > 1;

  const evalNpv = (r: number) => calculateNpvFromSeries(cashFlowSeriesMinor, r);
  const evalDeriv = (r: number) => {
    let d = 0;
    for (let t = 1; t < cashFlowSeriesMinor.length; t += 1) {
      const cf = Number(cashFlowSeriesMinor[t] || 0);
      d -= (t * cf) / Math.pow(1 + r, t + 1);
    }
    return d;
  };

  // Bracket scan across [-0.95, 10.0] to find a root sign flip cleanly
  const probes = [
    -0.95, -0.75, -0.5, -0.25, -0.1, 0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 0.75, 1.0, 1.5, 2.5, 5.0,
    10.0,
  ];
  let lo = Number.NaN;
  let hi = Number.NaN;
  let fLo = Number.NaN;
  for (let i = 0; i < probes.length - 1; i += 1) {
    const a = probes[i];
    const b = probes[i + 1];
    const fa = evalNpv(a);
    const fb = evalNpv(b);
    if (Math.abs(fa) < 1e-6) {
      return {
        irrRate: a,
        irrBps: rateToBps(a),
        converged: true,
        multipleIrrWarning,
      };
    }
    if (fa * fb <= 0) {
      lo = a;
      hi = b;
      fLo = fa;
      break;
    }
  }

  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    return {
      irrRate: null,
      irrBps: null,
      converged: false,
      multipleIrrWarning,
      reason: 'No real IRR found in [-95%, +1000%] range.',
    };
  }

  // Hybrid Newton-Raphson + Bisection
  let guess = (lo + hi) / 2;
  for (let iter = 0; iter < 80; iter += 1) {
    const f = evalNpv(guess);
    if (Math.abs(f) < 1e-4 || Math.abs(hi - lo) < 1e-8) {
      return {
        irrRate: guess,
        irrBps: rateToBps(guess),
        converged: true,
        multipleIrrWarning,
      };
    }
    if (fLo * f <= 0) {
      hi = guess;
    } else {
      lo = guess;
      fLo = f;
    }
    const df = evalDeriv(guess);
    const newton = Math.abs(df) > 1e-9 ? guess - f / df : Number.NaN;
    if (Number.isFinite(newton) && newton > lo && newton < hi) {
      guess = newton;
    } else {
      guess = (lo + hi) / 2;
    }
  }

  return {
    irrRate: guess,
    irrBps: rateToBps(guess),
    converged: true,
    multipleIrrWarning,
  };
}

export function calculateMirrBps(
  cashFlowSeriesMinor: readonly number[],
  financeRateBps: number,
  reinvestRateBps: number
): MirrResult {
  const n = cashFlowSeriesMinor.length - 1;
  if (n < 1) {
    return {
      mirrRate: null,
      mirrBps: null,
      pvNegativeMinor: 0,
      fvPositiveMinor: 0,
      reason: 'Need at least one operating period after period 0.',
    };
  }

  const rFin = bpsToRate(financeRateBps);
  const rReinv = bpsToRate(reinvestRateBps);
  if (rFin <= -1 || rReinv <= -1) {
    return {
      mirrRate: null,
      mirrBps: null,
      pvNegativeMinor: 0,
      fvPositiveMinor: 0,
      reason: 'Rates must exceed -100%.',
    };
  }

  let pvNeg = 0;
  let fvPos = 0;
  for (let t = 0; t <= n; t += 1) {
    const cf = Number(cashFlowSeriesMinor[t] || 0);
    if (cf < 0) {
      pvNeg += Math.abs(cf) / Math.pow(1 + rFin, t);
    } else if (cf > 0) {
      fvPos += cf * Math.pow(1 + rReinv, n - t);
    }
  }

  if (pvNeg <= 0 || fvPos <= 0) {
    return {
      mirrRate: null,
      mirrBps: null,
      pvNegativeMinor: Math.round(pvNeg),
      fvPositiveMinor: Math.round(fvPos),
      reason: 'MIRR requires both positive inflows and negative outflows.',
    };
  }

  const mirrRate = Math.pow(fvPos / pvNeg, 1 / n) - 1;
  return {
    mirrRate,
    mirrBps: rateToBps(mirrRate),
    pvNegativeMinor: Math.round(pvNeg),
    fvPositiveMinor: Math.round(fvPos),
  };
}

export function calculatePaybackPeriod(cashFlowSeriesMinor: readonly number[]): number | null {
  if (cashFlowSeriesMinor.length === 0) return null;
  let cumulative = Number(cashFlowSeriesMinor[0] || 0);
  if (cumulative >= 0) return 0;

  for (let t = 1; t < cashFlowSeriesMinor.length; t += 1) {
    const prevCum = cumulative;
    const cf = Number(cashFlowSeriesMinor[t] || 0);
    cumulative += cf;
    if (cumulative >= 0 && cf > 0) {
      const fraction = Math.abs(prevCum) / cf;
      return Math.round(((t - 1) + fraction) * 100) / 100;
    }
  }
  return null;
}

export function calculateDiscountedPaybackPeriod(
  cashFlowSeriesMinor: readonly number[],
  discountRateBps: number
): number | null {
  if (cashFlowSeriesMinor.length === 0) return null;
  const r = bpsToRate(discountRateBps);
  if (r <= -1) return null;

  let cumulative = Number(cashFlowSeriesMinor[0] || 0);
  if (cumulative >= 0) return 0;

  for (let t = 1; t < cashFlowSeriesMinor.length; t += 1) {
    const prevCum = cumulative;
    const discCf = Number(cashFlowSeriesMinor[t] || 0) / Math.pow(1 + r, t);
    cumulative += discCf;
    if (cumulative >= 0 && discCf > 0) {
      const fraction = Math.abs(prevCum) / discCf;
      return Math.round(((t - 1) + fraction) * 100) / 100;
    }
  }
  return null;
}

export function calculateProfitabilityIndex(
  cashFlowSeriesMinor: readonly number[],
  discountRateBps: number
): { pi: number | null; piBps: number | null; pvInflowsMinor: number } {
  if (cashFlowSeriesMinor.length < 2) {
    return { pi: null, piBps: null, pvInflowsMinor: 0 };
  }
  const initialOutlay = Math.abs(Math.min(0, Number(cashFlowSeriesMinor[0] || 0)));
  if (initialOutlay <= 0) {
    return { pi: null, piBps: null, pvInflowsMinor: 0 };
  }
  const r = bpsToRate(discountRateBps);
  let pvInflows = 0;
  for (let t = 1; t < cashFlowSeriesMinor.length; t += 1) {
    pvInflows += Number(cashFlowSeriesMinor[t] || 0) / Math.pow(1 + r, t);
  }
  const pi = pvInflows / initialOutlay;
  return {
    pi: Math.round(pi * 10_000) / 10_000,
    piBps: Math.round(pi * 10_000),
    pvInflowsMinor: Math.round(pvInflows),
  };
}

export function calculateEquivalentAnnualAnnuityMinor(
  npvMinor: number,
  periods: number,
  discountRateBps: number
): number | null {
  if (periods <= 0) return null;
  const r = bpsToRate(discountRateBps);
  if (Math.abs(r) < 1e-9) {
    return Math.round(npvMinor / periods);
  }
  const factor = (1 - Math.pow(1 + r, -periods)) / r;
  if (Math.abs(factor) < 1e-9) return null;
  return Math.round(npvMinor / factor);
}

export function calculateCapmCostOfEquityBps(input: CapmInput): CapmResult {
  const rf = Math.trunc(Number(input.riskFreeRateBps || 0));
  const beta = Number(input.betaMilli || 0) / 1000;
  const erp = Math.trunc(Number(input.equityMarketRiskPremiumBps || 0));
  const crp = Math.trunc(Number(input.countryRiskPremiumBps || 0));
  const scrp = Math.trunc(Number(input.smallCapPremiumBps || 0));
  const equityRiskContributionBps = Math.round(beta * erp);
  const costOfEquityBps = rf + equityRiskContributionBps + crp + scrp;
  return {
    costOfEquityBps,
    costOfEquityRate: bpsToRate(costOfEquityBps),
    equityRiskContributionBps,
  };
}

export function calculateWaccBps(input: WaccInput): WaccResult {
  const equity = Math.max(0, Math.trunc(Number(input.equityValueMinor || 0)));
  const debt = Math.max(0, Math.trunc(Number(input.debtValueMinor || 0)));
  const total = equity + debt;
  const ke = Math.trunc(Number(input.costOfEquityBps || 0));
  const kdPre = Math.trunc(Number(input.preTaxCostOfDebtBps || 0));
  const taxRate = bpsToRate(Math.max(0, Math.min(10_000, Number(input.taxRateBps || 0))));
  const afterTaxKdBps = Math.round(kdPre * (1 - taxRate));

  if (total <= 0) {
    return {
      totalCapitalMinor: 0,
      equityWeightBps: 10_000,
      debtWeightBps: 0,
      afterTaxCostOfDebtBps: afterTaxKdBps,
      waccBps: ke,
      waccRate: bpsToRate(ke),
    };
  }

  const equityWeight = equity / total;
  const debtWeight = debt / total;
  const waccBps = Math.round(equityWeight * ke + debtWeight * afterTaxKdBps);
  return {
    totalCapitalMinor: total,
    equityWeightBps: Math.round(equityWeight * 10_000),
    debtWeightBps: Math.round(debtWeight * 10_000),
    afterTaxCostOfDebtBps: afterTaxKdBps,
    waccBps,
    waccRate: bpsToRate(waccBps),
  };
}

export function evaluateCapitalProject(input: CapitalProjectInput): CapitalAppraisalResult {
  const series = buildCashFlowSeriesMinor(input);
  const discountRateBps = Math.trunc(Number(input.discountRateBps || 0));
  const financeRateBps = Math.trunc(
    Number(input.financeRateBps !== undefined ? input.financeRateBps : discountRateBps)
  );
  const reinvestRateBps = Math.trunc(
    Number(input.reinvestRateBps !== undefined ? input.reinvestRateBps : discountRateBps)
  );

  const r = bpsToRate(discountRateBps);
  const schedule: CashFlowScheduleRow[] = [];
  let cum = 0;
  let cumDisc = 0;
  let npvExactMinor = 0;

  for (let t = 0; t < series.length; t += 1) {
    const cf = series[t];
    const disc = r <= -1 ? 0 : cf / Math.pow(1 + r, t);
    npvExactMinor += disc;
    cum += cf;
    cumDisc += Math.round(disc);
    schedule.push({
      period: t,
      cashFlowMinor: cf,
      discountedCashFlowMinor: Math.round(disc),
      cumulativeCashFlowMinor: cum,
      cumulativeDiscountedCashFlowMinor: cumDisc,
    });
  }

  const npvMinor = Math.round(npvExactMinor);
  const irr = calculateIrrBps(series);
  const mirr = calculateMirrBps(series, financeRateBps, reinvestRateBps);
  const paybackPeriods = calculatePaybackPeriod(series);
  const discountedPaybackPeriods = calculateDiscountedPaybackPeriod(series, discountRateBps);
  const piObj = calculateProfitabilityIndex(series, discountRateBps);
  const eaa = calculateEquivalentAnnualAnnuityMinor(
    npvMinor,
    Math.max(1, series.length - 1),
    discountRateBps
  );

  return {
    id: input.id,
    code: input.code,
    name: input.name,
    currency: (input.currency || 'KES').toUpperCase(),
    discountRateBps,
    cashFlowSeriesMinor: series,
    npvMinor,
    npvExactMajor: Math.round(npvExactMinor) / 100,
    irr,
    mirr,
    paybackPeriods,
    discountedPaybackPeriods,
    profitabilityIndex: piObj.pi,
    profitabilityIndexBps: piObj.piBps,
    equivalentAnnualAnnuityMinor: eaa,
    pvInflowsMinor: piObj.pvInflowsMinor,
    schedule,
  };
}

function solveLinearSwitchingDeltaBps(
  baseNpv: number,
  sensitivityPer10000Bps: number
): number | null {
  if (Math.abs(sensitivityPer10000Bps) < 1e-6) return null;
  // baseNpv + (delta / 10000) * sensitivity = 0  =>  delta = -baseNpv * 10000 / sensitivity
  return Math.round((-baseNpv * 10_000) / sensitivityPer10000Bps);
}

export function runSensitivityAnalysis(
  input: CapitalProjectInput,
  deltasBps: readonly number[] = [-2000, -1000, -500, 0, 500, 1000, 2000]
): {
  tornado: SensitivityRow[];
  twoWayMatrix: TwoWaySensitivityMatrix;
} {
  const baseEval = evaluateCapitalProject(input);

  const buildVariant = (variable: SensitivityVariable, deltaBps: number): CapitalProjectInput => {
    const mult = 1 + deltaBps / 10_000;
    const basePeriodic = input.periodicCashFlowsMinor || [];
    if (variable === 'DISCOUNT_RATE_BPS') {
      return {
        ...input,
        discountRateBps: Math.max(-9500, input.discountRateBps + deltaBps),
      };
    }
    if (variable === 'INITIAL_OUTLAY_PCT') {
      return {
        ...input,
        initialOutlayMinor: Math.max(0, Math.round(input.initialOutlayMinor * mult)),
      };
    }
    if (variable === 'SALVAGE_PCT') {
      return {
        ...input,
        salvageValueMinor: Math.round((input.salvageValueMinor || 0) * mult),
      };
    }
    if (variable === 'INFLOWS_PCT') {
      return {
        ...input,
        periodicCashFlowsMinor: basePeriodic.map((cf) => (cf > 0 ? Math.round(cf * mult) : cf)),
      };
    }
    // OUTFLOWS_PCT (negative periodic cash flows)
    return {
      ...input,
      periodicCashFlowsMinor: basePeriodic.map((cf) => (cf < 0 ? Math.round(cf * mult) : cf)),
    };
  };

  const variables: Array<{ variable: SensitivityVariable; label: string }> = [
    { variable: 'INFLOWS_PCT', label: 'Operating Cash Inflows (%)' },
    { variable: 'INITIAL_OUTLAY_PCT', label: 'Initial Capex Outlay (%)' },
    { variable: 'DISCOUNT_RATE_BPS', label: 'Discount Rate (bps shift)' },
    { variable: 'OUTFLOWS_PCT', label: 'Operating Cash Outflows (%)' },
    { variable: 'SALVAGE_PCT', label: 'Terminal Salvage Value (%)' },
  ];

  const tornado: SensitivityRow[] = variables.map(({ variable, label }) => {
    const points: SensitivityPoint[] = deltasBps.map((deltaBps) => {
      const ev = evaluateCapitalProject(buildVariant(variable, deltaBps));
      return {
        deltaBps,
        npvMinor: ev.npvMinor,
        irrBps: ev.irr.irrBps,
        profitabilityIndex: ev.profitabilityIndex,
      };
    });
    const npvs = points.map((p) => p.npvMinor);
    const swing = npvs.length > 0 ? Math.max(...npvs) - Math.min(...npvs) : 0;

    let switchingDeltaBps: number | null = null;
    if (variable === 'DISCOUNT_RATE_BPS') {
      if (baseEval.irr.irrBps !== null) {
        switchingDeltaBps = baseEval.irr.irrBps - input.discountRateBps;
      }
    } else {
      const up = evaluateCapitalProject(buildVariant(variable, 10_000));
      switchingDeltaBps = solveLinearSwitchingDeltaBps(
        baseEval.npvMinor,
        up.npvMinor - baseEval.npvMinor
      );
    }

    return {
      variable,
      label,
      points,
      switchingDeltaBps,
      npvSwingMinor: swing,
    };
  });

  tornado.sort((a, b) => b.npvSwingMinor - a.npvSwingMinor);

  const discountRatesBps = [-400, -200, 0, 200, 400].map((shift) =>
    Math.max(0, input.discountRateBps + shift)
  );
  const cashFlowShiftsBps = [-2000, -1000, 0, 1000, 2000];
  const cellsNpvMinor = cashFlowShiftsBps.map((cfShift) => {
    const mult = 1 + cfShift / 10_000;
    const shiftedFlows = (input.periodicCashFlowsMinor || []).map((cf) => Math.round(cf * mult));
    return discountRatesBps.map((dr) =>
      evaluateCapitalProject({
        ...input,
        periodicCashFlowsMinor: shiftedFlows,
        discountRateBps: dr,
      }).npvMinor
    );
  });

  return {
    tornado,
    twoWayMatrix: {
      discountRatesBps,
      cashFlowShiftsBps,
      cellsNpvMinor,
    },
  };
}

export function runScenarioAnalysis(
  input: CapitalProjectInput,
  scenarios: readonly ScenarioDefinition[]
): ScenarioAnalysisResult {
  const list =
    scenarios.length > 0
      ? scenarios
      : [
          {
            name: 'Base Case',
            probabilityBps: 5000,
            cashFlowMultiplierBps: 10_000,
            initialOutlayMultiplierBps: 10_000,
          },
          {
            name: 'Best Case',
            probabilityBps: 2500,
            cashFlowMultiplierBps: 12_000,
            initialOutlayMultiplierBps: 9500,
          },
          {
            name: 'Worst Case',
            probabilityBps: 2500,
            cashFlowMultiplierBps: 7500,
            initialOutlayMultiplierBps: 11_000,
          },
        ];

  const items: ScenarioEvaluationItem[] = list.map((sc) => {
    const cfMult = (sc.cashFlowMultiplierBps ?? 10_000) / 10_000;
    const capexMult = (sc.initialOutlayMultiplierBps ?? 10_000) / 10_000;
    const ev = evaluateCapitalProject({
      ...input,
      initialOutlayMinor: Math.max(0, Math.round(input.initialOutlayMinor * capexMult)),
      periodicCashFlowsMinor: (input.periodicCashFlowsMinor || []).map((cf) =>
        Math.round(cf * cfMult)
      ),
      discountRateBps:
        sc.discountRateBpsOverride !== undefined
          ? sc.discountRateBpsOverride
          : input.discountRateBps,
    });
    return {
      name: sc.name,
      probabilityBps: Math.max(0, Math.trunc(sc.probabilityBps)),
      npvMinor: ev.npvMinor,
      irrBps: ev.irr.irrBps,
      mirrBps: ev.mirr.mirrBps,
      paybackPeriods: ev.paybackPeriods,
      discountedPaybackPeriods: ev.discountedPaybackPeriods,
      profitabilityIndex: ev.profitabilityIndex,
    };
  });

  const totalProb = items.reduce((s, x) => s + x.probabilityBps, 0);
  const norm = totalProb > 0 ? totalProb : 1;
  const expectedNpv = items.reduce((s, x) => s + (x.npvMinor * x.probabilityBps) / norm, 0);
  const variance = items.reduce(
    (s, x) => s + (Math.pow(x.npvMinor - expectedNpv, 2) * x.probabilityBps) / norm,
    0
  );
  const stdDev = Math.sqrt(Math.max(0, variance));
  const cv = Math.abs(expectedNpv) > 1 ? Math.round((stdDev / Math.abs(expectedNpv)) * 10_000) / 10_000 : null;

  return {
    items,
    totalProbabilityBps: totalProb,
    expectedNpvMinor: Math.round(expectedNpv),
    stdDevNpvMinor: Math.round(stdDev),
    coefficientOfVariation: cv,
  };
}

export function calculateCrossoverRateBps(
  projectA: CapitalProjectInput,
  projectB: CapitalProjectInput
): number | null {
  const sA = buildCashFlowSeriesMinor(projectA);
  const sB = buildCashFlowSeriesMinor(projectB);
  const maxLen = Math.max(sA.length, sB.length);
  const diffSeries: number[] = [];
  for (let i = 0; i < maxLen; i += 1) {
    diffSeries.push((sA[i] || 0) - (sB[i] || 0));
  }
  const irr = calculateIrrBps(diffSeries);
  return irr.irrBps;
}

export function compareCapitalProjects(
  inputs: readonly CapitalProjectInput[]
): ProjectComparisonResult {
  const evaluated = inputs.map((p) => evaluateCapitalProject(p));
  const byNpv = [...evaluated].sort((a, b) => b.npvMinor - a.npvMinor).map((p) => p.id);
  const byPi = [...evaluated]
    .sort((a, b) => (b.profitabilityIndex ?? -999) - (a.profitabilityIndex ?? -999))
    .map((p) => p.id);
  const byEaa = [...evaluated]
    .sort(
      (a, b) =>
        (b.equivalentAnnualAnnuityMinor ?? -9e15) - (a.equivalentAnnualAnnuityMinor ?? -9e15)
    )
    .map((p) => p.id);

  let crossoverRateBps: number | null = null;
  if (inputs.length >= 2) {
    const first = inputs.find((p) => p.id === byNpv[0]) || inputs[0];
    const second = inputs.find((p) => p.id === byNpv[1]) || inputs[1];
    crossoverRateBps = calculateCrossoverRateBps(first, second);
  }

  return {
    projects: evaluated,
    rankingByNpv: byNpv,
    rankingByPi: byPi,
    rankingByEaa: byEaa,
    recommendedProjectId: byEaa[0] ?? byNpv[0] ?? null,
    crossoverRateBps,
  };
}
