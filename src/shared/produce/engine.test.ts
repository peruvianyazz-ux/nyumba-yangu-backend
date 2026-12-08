import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProduceIntakeJournalInput,
  buildProduceSettlementJournalInput,
  buildProduceWastageJournalInput,
  computeBatchCostMinor,
  computeMarketPriceComparison,
  computeVariableWeightPriceMinor,
  computeWastageLossMinor,
  evaluateBatchFreshness,
  parseBleWeightMeasurementBytes,
  parseWeightScaleFrame,
  PRODUCE_INVENTORY_ACCOUNT_CODE,
  PRODUCE_PAYABLES_ACCOUNT_CODE,
  PRODUCE_SHRINKAGE_ACCOUNT_CODE,
  resolveEffectiveProduceGrade,
  resolveEffectiveProduceRule,
} from './engine.ts';
import type { ProduceGradeRecord, ProducePolicyRuleRecord } from './types.ts';

test('parseWeightScaleFrame parses stable/unstable serial ASCII frames across units', () => {
  const stableKg = parseWeightScaleFrame('ST,GS,+  1.250kg');
  assert.deepEqual(stableKg, {
    grams: 1250,
    kg: 1.25,
    stable: true,
    unit: 'kg',
    raw: 'ST,GS,+  1.250kg',
  });

  const unstable = parseWeightScaleFrame('US,NT,  0.840 kg');
  assert.equal(unstable?.grams, 840);
  assert.equal(unstable?.stable, false);

  const grams = parseWeightScaleFrame('450 g');
  assert.equal(grams?.grams, 450);
  assert.equal(grams?.kg, 0.45);
  assert.equal(grams?.unit, 'g');

  assert.equal(parseWeightScaleFrame('NO_WEIGHT'), null);
});

test('parseBleWeightMeasurementBytes decodes GATT 0x2A9D SI & Imperial packets', () => {
  // Flags=0x00 (SI), value = 300 -> 300 * 0.005 = 1.500 kg = 1500 g
  const si = parseBleWeightMeasurementBytes(new Uint8Array([0x00, 0x2c, 0x01]));
  assert.equal(si?.grams, 1500);
  assert.equal(si?.kg, 1.5);
  assert.equal(si?.unit, 'kg');

  // Flags=0x01 (Imperial), value = 200 -> 2.00 lb = 907 g
  const imp = parseBleWeightMeasurementBytes(new Uint8Array([0x01, 0xc8, 0x00]));
  assert.equal(imp?.grams, 907);
  assert.equal(imp?.unit, 'lb');
});

test('computeVariableWeightPriceMinor applies tare deduction and grade multiplier in integer minor units', () => {
  const res = computeVariableWeightPriceMinor({
    grossWeightGrams: 1550,
    tareGrams: 50,
    pricePerKgMinor: 12000, // KES 120/kg
    gradeMultiplierBps: 8000, // Grade 2 = 80% -> KES 96/kg
  });
  assert.equal(res.netGrams, 1500);
  assert.equal(res.netKg, 1.5);
  assert.equal(res.effectivePricePerKgMinor, 9600);
  assert.equal(res.lineTotalMinor, 14400); // KES 144.00
});

test('effective-dated produce rules & grades resolve strictly by date and branch override', () => {
  const rules: ProducePolicyRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'b1',
      branch_id: '*',
      rule_key: 'NEAR_EXPIRY_ALERT_DAYS',
      value_int: 2,
      value_text: null,
      unit: 'days',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      created_at: '2025-01-01',
      updated_at: '2025-01-01',
    },
    {
      id: 'r2',
      business_id: 'b1',
      branch_id: 'westlands',
      rule_key: 'NEAR_EXPIRY_ALERT_DAYS',
      value_int: 1,
      value_text: null,
      unit: 'days',
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    },
  ];

  const mainRes = resolveEffectiveProduceRule(rules, {
    business_id: 'b1',
    branch_id: 'main',
    rule_key: 'NEAR_EXPIRY_ALERT_DAYS',
    as_of_date: '2026-03-01',
  });
  assert.equal(mainRes?.value_int, 2);

  const branchRes = resolveEffectiveProduceRule(rules, {
    business_id: 'b1',
    branch_id: 'westlands',
    rule_key: 'NEAR_EXPIRY_ALERT_DAYS',
    as_of_date: '2026-03-01',
  });
  assert.equal(branchRes?.value_int, 1);

  const grades: ProduceGradeRecord[] = [
    {
      id: 'g1',
      business_id: 'b1',
      grade_code: 'GRADE_2',
      label: 'Value',
      price_multiplier_bps: 8000,
      shelf_life_days: 3,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      created_at: '2025-01-01',
      updated_at: '2025-01-01',
    },
  ];
  assert.equal(
    resolveEffectiveProduceGrade(grades, {
      business_id: 'b1',
      grade_code: 'GRADE_2',
      as_of_date: '2026-03-01',
    })?.price_multiplier_bps,
    8000
  );
});

test('evaluateBatchFreshness classifies FRESH, NEAR_EXPIRY, EXPIRED, and EXHAUSTED correctly', () => {
  const base = {
    id: 'bat_1',
    batch_no: 'PRB-001',
    sku_id: 'tomatoes',
    item_name: 'Tomatoes',
    grade_code: 'GRADE_1',
    remaining_grams: 10000,
    harvest_date: '2026-05-01',
    expiry_date: '2026-05-06',
  };

  assert.equal(
    evaluateBatchFreshness({ batch: base, as_of_date: '2026-05-02', near_expiry_days: 2 })
      .freshness_status,
    'FRESH'
  );
  const near = evaluateBatchFreshness({
    batch: base,
    as_of_date: '2026-05-05',
    near_expiry_days: 2,
    near_expiry_markdown_bps: 3000,
  });
  assert.equal(near.freshness_status, 'NEAR_EXPIRY');
  assert.equal(near.days_remaining, 1);
  assert.equal(near.recommended_markdown_bps, 3000);

  assert.equal(
    evaluateBatchFreshness({ batch: base, as_of_date: '2026-05-07', near_expiry_days: 2 })
      .freshness_status,
    'EXPIRED'
  );
  assert.equal(
    evaluateBatchFreshness({
      batch: { ...base, remaining_grams: 0 },
      as_of_date: '2026-05-02',
      near_expiry_days: 2,
    }).freshness_status,
    'EXHAUSTED'
  );
});

test('farm intake, wastage (account 5105), and supplier settlement journals balance in integer minor units', () => {
  const cost = computeBatchCostMinor({
    netWeightGrams: 50000,
    costPerKgMinor: 6000,
    transportCostMinor: 45000,
  });
  assert.equal(cost.totalCostMinor, 345000);

  const intakeJ = buildProduceIntakeJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2026-05-01',
    batchId: 'bat_1',
    batchNo: 'PRB-01',
    itemName: 'Tomatoes',
    farmerName: 'Kiambu Farm',
    totalCostMinor: cost.totalCostMinor,
    paymentMode: 'CREDIT',
  });
  assert.equal(intakeJ.lines[0].account_code, PRODUCE_INVENTORY_ACCOUNT_CODE);
  assert.equal(intakeJ.lines[0].debit_minor, 345000);
  assert.equal(intakeJ.lines[1].account_code, PRODUCE_PAYABLES_ACCOUNT_CODE);
  assert.equal(intakeJ.lines[1].credit_minor, 345000);

  const lossMinor = computeWastageLossMinor({
    weightGrams: 2500,
    unitCostPerKgMinor: cost.effectiveLandedCostPerKgMinor,
  });
  const wastageJ = buildProduceWastageJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2026-05-03',
    wastageId: 'wst_1',
    itemName: 'Tomatoes',
    reasonCode: 'SPOILAGE',
    lossValueMinor: lossMinor,
  });
  assert.equal(wastageJ.lines[0].account_code, PRODUCE_SHRINKAGE_ACCOUNT_CODE); // 5105
  assert.equal(wastageJ.lines[0].debit_minor, lossMinor);
  assert.equal(wastageJ.lines[1].account_code, PRODUCE_INVENTORY_ACCOUNT_CODE);
  assert.equal(wastageJ.lines[1].credit_minor, lossMinor);

  const settleJ = buildProduceSettlementJournalInput({
    businessId: 'biz_1',
    branchId: 'main',
    entryDate: '2026-05-04',
    settlementId: 'pset_1',
    settlementNo: 'PSET-01',
    farmerName: 'Kiambu Farm',
    paymentMethod: 'mpesa',
    grossAmountMinor: 345000,
    deductionMinor: 15000,
  });
  assert.equal(settleJ.lines[0].account_code, PRODUCE_PAYABLES_ACCOUNT_CODE);
  assert.equal(settleJ.lines[0].debit_minor, 345000);
  assert.equal(settleJ.lines[1].account_code, '1020');
  assert.equal(settleJ.lines[1].credit_minor, 330000);
  assert.equal(settleJ.lines[2].account_code, '4110');
  assert.equal(settleJ.lines[2].credit_minor, 15000);
});

test('computeMarketPriceComparison computes variance bps and market position', () => {
  const cmp = computeMarketPriceComparison({
    ourPricePerKgMinor: 11000,
    marketPriceMinor: 25000,
    qty: 2, // KES 125/kg market
  });
  assert.equal(cmp.normalizedMarketPerUnitMinor, 12500);
  assert.equal(cmp.varianceMinor, -1500);
  assert.equal(cmp.varianceBps, -1200);
  assert.equal(cmp.position, 'BELOW_MARKET');
});
