import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildScienceDraftPoPlans,
  computeInventoryScience,
  normalCdf,
  normalInvCdf,
  resolveInventorySciencePolicyBundle,
} from './engine.ts';
import type {
  InventoryScienceDatasetPayload,
  InventoryScienceRuleRecord,
} from './types.ts';

function makeRules(overrides: Partial<Record<string, { value: number; effective_from: string }>> = {}): InventoryScienceRuleRecord[] {
  const base: Array<[string, number, 'minor' | 'bps' | 'days' | 'count']> = [
    ['ORDERING_COST_MINOR', 50000, 'minor'],
    ['ANNUAL_CARRYING_COST_BPS', 2400, 'bps'],
    ['TARGET_SERVICE_LEVEL_BPS', 9500, 'bps'],
    ['DEAD_STOCK_DAYS', 90, 'days'],
    ['EXPIRY_WARNING_DAYS', 30, 'days'],
    ['EXCESS_COVER_DAYS', 60, 'days'],
    ['DEFAULT_LEAD_TIME_DAYS', 7, 'days'],
    ['ANALYSIS_WINDOW_DAYS', 30, 'days'],
    ['MIN_SAMPLE_DAYS', 7, 'count'],
  ];
  return base.map(([key, defVal, unit], idx) => {
    const ov = overrides[key];
    return {
      id: `r_${idx}`,
      business_id: 'biz_1',
      branch_id: '*',
      rule_key: key as InventoryScienceRuleRecord['rule_key'],
      value_int: ov ? ov.value : defVal,
      unit,
      effective_from: ov ? ov.effective_from : '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'test',
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    };
  });
}

test('normal CDF and inverse CDF stay accurate around 95% service level', () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(normalCdf(1.64485) - 0.95) < 0.001);
  assert.ok(Math.abs(normalInvCdf(0.95) - 1.64485) < 0.002);
});

test('effective-dated science policy prefers branch-specific and most recent active rule', () => {
  const rules = makeRules();
  rules.push({
    id: 'r_branch',
    business_id: 'biz_1',
    branch_id: 'branch_westlands',
    rule_key: 'TARGET_SERVICE_LEVEL_BPS',
    value_int: 9900,
    unit: 'bps',
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'VERIFIED',
    active: 1,
    note: 'Westlands high service target',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });

  const policy = resolveInventorySciencePolicyBundle(rules, {
    business_id: 'biz_1',
    branch_id: 'branch_westlands',
    as_of_date: '2026-03-01',
  });
  assert.equal(policy.target_service_level_bps, 9900);
  assert.ok(!policy.unverified_rule_keys.includes('TARGET_SERVICE_LEVEL_BPS'));
  assert.ok(policy.unverified_rule_keys.includes('ORDERING_COST_MINOR'));
});

test('computes all 12 metrics, formats sample-backed stockout message, and suppresses probabilities when data is insufficient', () => {
  const rules = makeRules();
  const policy = resolveInventorySciencePolicyBundle(rules, {
    business_id: 'biz_1',
    branch_id: 'main',
    as_of_date: '2026-03-30',
  });

  // Build 30 days of demand for SKU A (steady ~5 units/day with variance), 0 demand for SKU B, and slow/old stock for SKU C
  const dailyDemand = [];
  for (let d = 1; d <= 30; d++) {
    const dayStr = `2026-03-${String(d).padStart(2, '0')}`;
    const qty = d % 2 === 0 ? 7 : 3; // mean = 5.0/day, sample stddev ≈ 2.03
    dailyDemand.push({
      sku_id: 'sku_fast',
      business_date: dayStr,
      qty_sold: qty,
      qty_returned: 0,
      qty_restocked: 0,
      qty_adjusted: 0,
      cogs_minor: qty * 10000,
      revenue_minor: qty * 14000,
      tx_count: 2,
    });
  }
  // SKU B: only 1 observation -> insufficient sample!
  dailyDemand.push({
    sku_id: 'sku_new',
    business_date: '2026-03-29',
    qty_sold: 2,
    qty_returned: 0,
    qty_restocked: 0,
    qty_adjusted: 0,
    cogs_minor: 20000,
    revenue_minor: 26000,
    tx_count: 1,
  });

  const payload: InventoryScienceDatasetPayload = {
    business_id: 'biz_1',
    branch_id: 'main',
    warehouse_id: 'default',
    as_of_date: '2026-03-30',
    sample_start_date: '2026-03-01',
    sample_end_date: '2026-03-30',
    policy,
    skus: [
      {
        sku_id: 'sku_fast',
        sku_name: 'Maize Flour 2kg',
        category: 'Groceries',
        tax_ty_cd: 'B',
        qty_on_hand: 10,
        reserved_qty: 2,
        unit_cost_minor: 10000, // KES 100
        sell_price_minor: 14000,
        preferred_supplier_id: 'sup_1',
        preferred_supplier_name: 'Unga Millers',
        open_po_qty: 0,
      },
      {
        sku_id: 'sku_new',
        sku_name: 'New Specialty Tea',
        category: 'Beverages',
        tax_ty_cd: 'B',
        qty_on_hand: 5,
        reserved_qty: 0,
        unit_cost_minor: 25000,
        sell_price_minor: 35000,
        preferred_supplier_id: 'sup_1',
        preferred_supplier_name: 'Unga Millers',
        open_po_qty: 0,
      },
      {
        sku_id: 'sku_dead_exp',
        sku_name: 'Seasonal Yogurt 500ml',
        category: 'Dairy',
        tax_ty_cd: 'B',
        qty_on_hand: 40,
        reserved_qty: 0,
        unit_cost_minor: 15000,
        sell_price_minor: 20000,
        preferred_supplier_id: 'sup_1',
        preferred_supplier_name: 'Unga Millers',
        open_po_qty: 0,
      },
    ],
    daily_demand: dailyDemand,
    cost_layers: [
      {
        id: 'lyr_exp',
        sku_id: 'sku_dead_exp',
        batch_no: 'B-EXP-01',
        receipt_date: '2025-11-01',
        expiry_date: '2026-04-04', // 5 days from 2026-03-30
        remaining_qty: 40,
        remaining_value_minor: 600000,
        unit_cost_minor: 15000,
      },
    ],
    lead_time_samples: [
      {
        sku_id: 'sku_fast',
        supplier_id: 'sup_1',
        supplier_name: 'Unga Millers',
        po_date: '2026-03-01',
        received_date: '2026-03-06', // 5 days
        promised_date: '2026-03-06',
        qty_delivered: 50,
        qty_accepted: 50,
        qty_rejected: 0,
      },
      {
        sku_id: 'sku_fast',
        supplier_id: 'sup_1',
        supplier_name: 'Unga Millers',
        po_date: '2026-03-10',
        received_date: '2026-03-19', // 9 days
        promised_date: '2026-03-15',
        qty_delivered: 50,
        qty_accepted: 48,
        qty_rejected: 2,
      },
    ],
    stocktake_samples: [
      {
        sku_id: 'sku_fast',
        count_date: '2026-03-25',
        system_qty: 20,
        counted_qty: 18,
        variance_qty: -2,
        variance_minor: -20000,
        reason_code: 'SHRINKAGE',
      },
    ],
    adjustment_losses: [],
    supplier_scores: [
      {
        supplier_id: 'sup_1',
        supplier_name: 'Unga Millers',
        grn_count: 2,
        on_time_count: 1,
        total_delivered_qty: 100,
        total_accepted_qty: 98,
        delivery_score_bps: 5000,
        accuracy_score_bps: 9900,
        price_score_bps: 8000,
        composite_score_bps: 7615,
      },
    ],
    supplier_quotes: [],
    open_po_arrivals: [],
  };

  const result = computeInventoryScience(payload);
  assert.equal(result.metrics.length, 3);

  const fast = result.metrics.find((m) => m.sku_id === 'sku_fast')!;
  assert.equal(fast.sample_days, 30);
  assert.equal(fast.demand_observations, 30);
  assert.equal(fast.lead_time_observations, 2);
  assert.equal(fast.mean_daily_demand, 5);
  assert.equal(fast.mean_lead_time_days, 7);
  assert.ok(fast.lead_time_stddev_days > 2); // stddev([5, 9]) = 2.828
  assert.ok(fast.eoq > 200); // sqrt(2 * 1825 * 50000 / 2400) = sqrt(76041.6) ≈ 276
  assert.ok(fast.safety_stock > 20);
  assert.ok(fast.reorder_point > 55);
  assert.ok(fast.stockout_prob_bps !== null && fast.stockout_prob_bps >= 8000);
  assert.ok(fast.stockout_message !== null);
  assert.match(fast.stockout_message!, /chance of running out before the next order arrives/);
  assert.match(fast.stockout_message!, /n=30 days, 2026-03-01 to 2026-03-30/);
  assert.ok(fast.excess_prob_bps !== null && fast.excess_prob_bps < 500);
  assert.ok(fast.inventory_turnover !== null && fast.inventory_turnover > 10);
  assert.ok(fast.days_inventory_outstanding !== null && fast.days_inventory_outstanding < 36);
  assert.equal(fast.carrying_cost_annual_minor, 24000); // 10 * 10000 * 24% = 24000 minor
  assert.equal(fast.shrinkage_qty, 2);
  assert.equal(fast.shrinkage_loss_minor, 20000);
  assert.ok(fast.shrinkage_rate_bps !== null && fast.shrinkage_rate_bps > 0);
  assert.equal(fast.supplier_reliability_bps, 7615);
  assert.equal(fast.recommendation_action, 'REORDER');
  assert.ok(fast.suggested_order_qty > 0);

  // Insufficient data SKU MUST NOT fabricate stockout probabilities or messages
  const skuNew = result.metrics.find((m) => m.sku_id === 'sku_new')!;
  assert.equal(skuNew.stockout_prob_bps, null);
  assert.equal(skuNew.excess_prob_bps, null);
  assert.equal(skuNew.stockout_message, null);
  assert.equal(skuNew.recommendation_action, 'INSUFFICIENT_DATA');

  // Expiring + idle SKU detects both dead stock & expiry risk in minor units
  const deadExp = result.metrics.find((m) => m.sku_id === 'sku_dead_exp')!;
  assert.equal(deadExp.dead_stock_risk_tier, 'CRITICAL');
  assert.equal(deadExp.dead_stock_value_minor, 600000);
  assert.equal(deadExp.expiry_risk_tier, 'CRITICAL');
  assert.equal(deadExp.expiry_at_risk_qty, 40);
  assert.equal(deadExp.expiry_at_risk_value_minor, 600000);
  assert.equal(deadExp.earliest_expiry_date, '2026-04-04');

  // Draft PO plan generation preserves DRAFT authority separation
  const plans = buildScienceDraftPoPlans({
    metrics: result.metrics,
    branch_id: 'main',
    warehouse_id: 'default',
    as_of_date: '2026-03-30',
  });
  assert.equal(plans.length, 1);
  assert.equal(plans[0].source_mode, 'REORDER_DRAFT');
  assert.equal(plans[0].initial_status, 'DRAFT');
  assert.equal(plans[0].requires_human_approval, true);
  assert.equal(plans[0].lines[0].sku_id, 'sku_fast');
});
