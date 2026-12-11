import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_FORECAST_MODELS,
  addDaysIso,
  computeMape,
  computeWape,
  correctStockoutDemand,
  extractKenyanCalendarFeatures,
  forecastWithAutoSelection,
  generateGranularSalesForecasts,
  rollingOriginBacktest,
  runForecastModel,
  type DailyDemandObservation,
} from './forecast.ts';
import type { ForecastCalendarRuleRecord } from '../shared/analytics/types.ts';

function buildDateSeries(startDate: string, days: number, gen: (i: number, date: string) => number) {
  const out: Array<{ date: string; value: number }> = [];
  for (let i = 0; i < days; i += 1) {
    const dt = addDaysIso(startDate, i);
    out.push({ date: dt, value: gen(i, dt) });
  }
  return out;
}

test('all 7 forecasting models produce monotonic day, week, and month prediction intervals', () => {
  const series = buildDateSeries('2026-10-01', 28, (i) => {
    const dow = i % 7;
    return 25 + i * 0.6 + (dow === 5 || dow === 6 ? 12 : 0);
  });

  for (const model of ALL_FORECAST_MODELS) {
    const res = runForecastModel(model, series, 30, { isMonetary: false, allowNegative: false });
    assert.equal(res.model, model);
    assert.equal(res.dailyForecasts.length, 30);
    assert.ok(res.weeklyForecasts.length >= 4);
    assert.ok(res.monthlyForecasts.length >= 1);

    for (const d of res.dailyForecasts) {
      assert.ok(d.p10 >= 0, `${model} daily p10 >= 0`);
      assert.ok(d.p10 <= d.p50, `${model} daily p10 <= p50`);
      assert.ok(d.p50 <= d.p90, `${model} daily p50 <= p90`);
    }
    for (const w of res.weeklyForecasts) {
      assert.equal(w.granularity, 'week');
      assert.ok(w.p10 <= w.p50 && w.p50 <= w.p90, `${model} weekly intervals ordered`);
    }
    for (const m of res.monthlyForecasts) {
      assert.equal(m.granularity, 'month');
      assert.ok(m.p10 <= m.p50 && m.p50 <= m.p90, `${model} monthly intervals ordered`);
    }
  }
});

test('Kenyan calendar features and linear regression capture holiday, school term, and month-end effects', () => {
  const calendarRules: ForecastCalendarRuleRecord[] = [
    {
      id: 'rule_term_1',
      business_id: 'biz_demo',
      branch_id: 'all',
      event_type: 'school_term',
      name: 'School Term Window (Test)',
      effective_from: '2026-10-05',
      effective_to: '2026-10-20',
      weight: 1,
      verification_status: 'NEEDS_VERIFICATION',
      active: true,
    },
  ];

  // Oct 20 is Mashujaa Day (public holiday) + inside effective-dated school term
  const featHoliday = extractKenyanCalendarFeatures('2026-10-20', { calendarRules });
  assert.equal(featHoliday.isPublicHoliday, 1);
  assert.equal(featHoliday.isSchoolTerm, 1);
  assert.equal(featHoliday.isMonthEnd, 0);

  // Oct 28 is outside school term, inside month-end pay window (>= 25)
  const featMonthEnd = extractKenyanCalendarFeatures('2026-10-28', { calendarRules });
  assert.equal(featMonthEnd.isPublicHoliday, 0);
  assert.equal(featMonthEnd.isSchoolTerm, 0);
  assert.equal(featMonthEnd.isMonthEnd, 1);

  // Train regression on synthetic demand with strong school-term + month-end signals
  const series = buildDateSeries('2026-10-01', 42, (_, dt) => {
    const f = extractKenyanCalendarFeatures(dt, { calendarRules });
    const weekendBoost = f.dayOfWeek === 5 || f.dayOfWeek === 6 ? 15 : 0;
    return 30 + weekendBoost + f.isSchoolTerm * 20 + f.isMonthEnd * 25 + f.isPublicHoliday * 18;
  });

  const reg = runForecastModel('linear_regression', series, 14, { calendarRules });
  assert.ok(Number(reg.params.coefSchoolTerm) > 10);
  assert.ok(Number(reg.params.coefMonthEnd) > 10);
  assert.ok(Number(reg.params.coefHoliday) > 5);
});

test('stockout correction estimates true demand on partial and full stockout days', () => {
  const obs: DailyDemandObservation[] = [];
  for (let i = 0; i < 14; i += 1) {
    const dt = addDaysIso('2026-10-01', i);
    if (i === 5 || i === 9) {
      obs.push({ date: dt, value: 0, isStockoutDay: true, closingStockQty: 0 });
    } else if (i === 11) {
      obs.push({ date: dt, value: 12, stockoutHours: 12 });
    } else {
      obs.push({ date: dt, value: 24, inStock: true });
    }
  }

  const corrected = correctStockoutDemand(obs, { enabled: true });
  assert.equal(corrected.stockoutDaysDetected, 3);
  assert.equal(corrected.stockoutDaysCorrected, 3);
  assert.ok(corrected.series[5].value > 18);
  assert.ok(corrected.series[9].value > 18);
  assert.ok(corrected.series[11].value > 12);
  assert.ok(corrected.totalCorrected > corrected.totalObserved);
  for (const pt of corrected.series) {
    assert.ok(pt.value >= pt.observedValue);
  }
});

test('MAPE, WAPE, rolling-origin backtesting, and automatic model selection pick accurate winners', () => {
  assert.equal(computeMape([100, 200], [110, 180]), 0.1);
  assert.equal(computeWape([100, 200], [110, 180]), 30 / 300);

  // Clean linear upward trend -> double exponential smoothing or linear regression should crush naive/SMA
  const trendObs: DailyDemandObservation[] = Array.from({ length: 35 }, (_, idx) => ({
    date: addDaysIso('2026-10-01', idx),
    value: 20 + idx * 3,
  }));

  const trendAuto = forecastWithAutoSelection(
    trendObs,
    { horizonDays: 7, selectionMetric: 'wape' }
  );
  assert.ok(
    trendAuto.selectedModel === 'double_exponential_smoothing' ||
      trendAuto.selectedModel === 'linear_regression' ||
      trendAuto.selectedModel === 'holt_winters',
    `Expected trend-aware model, got ${trendAuto.selectedModel}`
  );
  assert.ok(trendAuto.backtestMetrics.wape < 0.1);
  assert.ok(trendAuto.candidateMetrics.length >= 5);

  const btCheck = rollingOriginBacktest(
    'double_exponential_smoothing',
    Array.from({ length: 28 }, (_, i) => ({ date: addDaysIso('2026-10-01', i), value: 20 + i * 3 }))
  );
  assert.ok(btCheck.originsEvaluated >= 1);
  assert.ok(btCheck.points >= 7);
});

test('generateGranularSalesForecasts emits SKU, category, branch, and business intervals across day/week/month', () => {
  const skuRows = [];
  const categoryRows = [];
  for (let i = 0; i < 21; i += 1) {
    const dt = addDaysIso('2026-11-01', i);
    const qty = 10 + (i % 5);
    const rev = qty * 25000;
    skuRows.push({
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: dt,
      sku_id: 'sku_milk_500ml',
      sku_name: 'Milk 500ml',
      category: 'Dairy',
      qty_sold: qty,
      qty_returned: 0,
      qty_restocked: i === 0 ? 50 : 0,
      qty_adjusted: 0,
      revenue_minor: rev,
      cogs_minor: qty * 19000,
      discount_minor: 0,
      tax_minor: 0,
      gross_profit_minor: qty * 6000,
      tx_count: 5,
      updated_at: `${dt}T18:00:00Z`,
    });
    categoryRows.push({
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: dt,
      category: 'Dairy',
      qty_sold: qty,
      qty_returned: 0,
      qty_restocked: i === 0 ? 50 : 0,
      qty_adjusted: 0,
      revenue_minor: rev,
      cogs_minor: qty * 19000,
      discount_minor: 0,
      tax_minor: 0,
      gross_profit_minor: qty * 6000,
      tx_count: 5,
      updated_at: `${dt}T18:00:00Z`,
    });
  }

  const suite = generateGranularSalesForecasts({
    skuRows,
    categoryRows,
    stockLevels: [{ sku_id: 'sku_milk_500ml', branch_id: 'main', qty_on_hand: 0 }],
    horizonDays: 30,
  });

  const entityTypes = new Set(suite.forecasts.map((f) => f.entity_type));
  assert.deepEqual(entityTypes, new Set(['sku', 'category', 'branch', 'business']));

  const granularities = new Set(suite.forecasts.map((f) => f.granularity));
  assert.deepEqual(granularities, new Set(['day', 'week', 'month']));

  for (const row of suite.forecasts) {
    assert.ok(row.p10 >= 0);
    assert.ok(row.p10 <= row.p50 && row.p50 <= row.p90);
    if (row.is_monetary) {
      assert.ok(Number.isInteger(row.p10), 'monetary p10 must be integer minor units');
      assert.ok(Number.isInteger(row.p50), 'monetary p50 must be integer minor units');
      assert.ok(Number.isInteger(row.p90), 'monetary p90 must be integer minor units');
    }
  }

  const skuSummary = suite.series_summaries.find((s) => s.entity_type === 'sku');
  assert.ok(skuSummary);
  assert.ok(skuSummary.stockout_days_corrected >= 1);
});
