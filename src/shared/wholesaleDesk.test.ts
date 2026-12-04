import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateWholesaleQuote,
  parseMinOrderQty,
  parseTierBreaks,
  parseUnitsPerCase,
  summarizeVanDispatches,
  summarizeWholesaleExposure,
} from './wholesaleDesk.ts';
import type { VendorSale } from './types.ts';

test('parseUnitsPerCase, parseMinOrderQty, and parseTierBreaks parse Kenyan wholesale carton specs', () => {
  assert.equal(parseUnitsPerCase('12 x 2kg'), 12);
  assert.equal(parseUnitsPerCase('24x500ml crates'), 24);
  assert.equal(parseUnitsPerCase('40 bags'), 40);
  assert.equal(parseUnitsPerCase(''), 1);

  assert.equal(parseMinOrderQty('MOQ 5 Cartons'), 5);
  assert.equal(parseMinOrderQty('3 Bales'), 3);
  assert.equal(parseMinOrderQty(undefined), 1);

  const tiers = parseTierBreaks('10+ cases -3% · 25+ cases -5% · 50+ pallet -8%');
  assert.equal(tiers.length, 4);
  assert.equal(tiers[0].minCases, 1);
  assert.equal(tiers[1].discountPct, 3);
  assert.equal(tiers[2].discountPct, 5);
  assert.equal(tiers[3].discountPct, 8);
});

test('calculateWholesaleQuote checks MOQ, applies volume discount, and computes duka unit cost + VAT', () => {
  const belowMoq = calculateWholesaleQuote({
    baseCasePrice: 2400,
    costPerCase: 2100,
    qtyCases: 3,
    unitsPerCaseStr: '12 x 2kg',
    minOrderQtyStr: '5 Cartons',
    tierBreaksStr: '10+ cases -3% · 25+ cases -5% · 50+ pallet -8%',
    taxTyCd: 'B',
  });
  assert.equal(belowMoq.moq, 5);
  assert.equal(belowMoq.moqMet, false);
  assert.equal(belowMoq.discountPct, 0);
  assert.equal(belowMoq.dukaUnitEquivalentPrice, 200);
  assert.equal(belowMoq.totalRetailUnits, 36);

  const tier25 = calculateWholesaleQuote({
    baseCasePrice: 2400,
    costPerCase: 2000,
    qtyCases: 25,
    unitsPerCaseStr: '12 x 2kg',
    minOrderQtyStr: '5 Cartons',
    tierBreaksStr: '10+ cases -3% · 25+ cases -5% · 50+ pallet -8%',
    taxTyCd: 'B',
  });
  assert.equal(tier25.moqMet, true);
  assert.equal(tier25.discountPct, 5);
  assert.equal(tier25.discountedCasePrice, 2280);
  assert.equal(tier25.totalRevenue, 57000);
  assert.equal(tier25.grossProfit, 7000);
  assert.equal(tier25.dukaUnitEquivalentPrice, 190);
  assert.equal(tier25.vatRatePct, 16);
});

test('summarizeVanDispatches and summarizeWholesaleExposure track route returns and pending EFT holds', () => {
  const vanSummary = summarizeVanDispatches([
    {
      id: 'v1',
      date: '2026-12-03',
      route: 'Thika – Makongeni',
      vehicle_plate: 'KDK 412J',
      rep_name: 'Kamau',
      sku_id: 's1',
      sku_name: 'Maize Meal Bale (12 x 2kg)',
      cases_loaded: 40,
      cases_sold: 32,
      unit_price: 2200,
      status: 'en_route',
    },
    {
      id: 'v2',
      date: '2026-12-03',
      route: 'Kitengela – Athi River',
      vehicle_plate: 'KDL 801B',
      rep_name: 'Otieno',
      sku_id: 's1',
      sku_name: 'Maize Meal Bale (12 x 2kg)',
      cases_loaded: 20,
      cases_sold: 20,
      unit_price: 2200,
      status: 'reconciled',
    },
  ]);
  assert.equal(vanSummary.routeCount, 2);
  assert.equal(vanSummary.openRoutesCount, 1);
  assert.equal(vanSummary.reconciledRoutesCount, 1);
  assert.equal(vanSummary.totalLoadedCases, 60);
  assert.equal(vanSummary.totalSoldCases, 52);
  assert.equal(vanSummary.totalReturnCases, 8);
  assert.equal(vanSummary.soldRevenueValue, 114400);

  const sales: VendorSale[] = [
    {
      id: 'sale1',
      sku_id: 's1',
      sku_name: 'Maize Meal Bale',
      qty: 20,
      unit_price: 2200,
      cost_price: 1950,
      total: 44000,
      profit: 5000,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'bank_transfer',
      settlement_status: 'pending_clearance',
    },
    {
      id: 'sale2',
      sku_id: 's1',
      sku_name: 'Sugar Sack 50kg',
      qty: 5,
      unit_price: 6800,
      cost_price: 6200,
      total: 34000,
      profit: 3000,
      channel: 'pos',
      date: '2026-12-03',
      payment_method: 'credit',
      paid: false,
      credit_paid_amount: 10000,
    },
  ];
  const exposure = summarizeWholesaleExposure(sales);
  assert.equal(exposure.pendingBankClearanceCount, 1);
  assert.equal(exposure.pendingBankClearanceTotal, 44000);
  assert.equal(exposure.creditOutstandingCount, 1);
  assert.equal(exposure.creditOutstandingTotal, 24000);
});
