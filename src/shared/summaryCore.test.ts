import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStatement,
  dailyActivityForDate,
  nextDueDate,
  overdueSubscriptions,
  restockSuggestions,
  summarizeBusiness,
  summarizeHousehold,
} from './summaryCore.ts';
import { emptyHouseholdData } from './syncCore.ts';
import type { VendorRestockPurchase, VendorSale, VendorSku } from './types.ts';

test('nextDueDate computes Monthly and Yearly cycles cleanly', () => {
  assert.equal(nextDueDate('2026-11-05', 'Monthly'), '2026-12-05');
  assert.equal(nextDueDate('2026-11-05', 'Weekly'), '2026-11-12');
  assert.equal(nextDueDate('2026-11-05', 'Yearly'), '2027-11-05');
});

test('overdueSubscriptions and restockSuggestions float overdue subscriptions first', () => {
  const data = emptyHouseholdData();
  data.subscriptions = [
    {
      id: 'sub1',
      name: 'Safaricom Home Fiber',
      frequency: 'Monthly',
      price: 2999,
      paid_date: '2026-10-15',
      next_due: '2026-11-15',
      by: 'alice',
    },
    {
      id: 'sub2',
      name: 'Netflix',
      frequency: 'Monthly',
      price: 1100,
      paid_date: '2026-11-28',
      next_due: '2026-12-28',
      by: 'alice',
    },
  ];
  data.purchases = [
    {
      id: 'p1',
      product: 'White Maize Flour',
      bought: '2026-11-01',
      qty: 1,
      unit: 'unit(s)',
      unit_price: 220,
      store: 'Naivas',
      depleted: '2026-11-20',
      note: '',
      by: 'alice',
    },
  ];

  const today = new Date(2026, 10, 29); // 2026-11-29
  const subs = overdueSubscriptions(data, today);
  assert.equal(subs.length, 1);
  assert.equal(subs[0].overdue, true);
  assert.equal(subs[0].product, 'Safaricom Home Fiber');

  const suggestions = restockSuggestions(data, today);
  assert.equal(suggestions[0].kind, 'subscription');
  assert.equal(suggestions[0].overdue, true);
});

test('dailyActivityForDate, summarizeHousehold and buildStatement include subscriptions & done plans', () => {
  const data = emptyHouseholdData();
  data.purchases = [
    {
      id: 'p1',
      product: 'Cooking Oil',
      bought: '2026-11-29',
      qty: 1,
      unit: 'L',
      unit_price: 380,
      store: 'Quickmart',
      depleted: '',
      note: '',
      by: 'alice',
    },
  ];
  data.subscriptions = [
    {
      id: 's1',
      name: 'Showmax',
      frequency: 'Monthly',
      price: 650,
      paid_date: '2026-11-29',
      next_due: '2026-12-29',
      by: 'alice',
    },
  ];
  data.plans = [
    {
      id: 'pl1',
      title: 'Pay landlord',
      date: '2026-11-29',
      notes: 'M-Pesa receipt stored',
      done: true,
      by: 'alice',
    },
  ];

  const day = dailyActivityForDate(data, '2026-11-29');
  assert.equal(day.purchases.length, 1);
  assert.equal(day.subscriptionsPaid.length, 1);
  assert.equal(day.donePlans.length, 1);

  const summary = summarizeHousehold(data, new Date(2026, 10, 29));
  assert.equal(summary.subscriptions_paid_count, 1);
  assert.equal(summary.subscriptions_spent, 650);
  assert.equal(summary.total_spent, 1030);
  assert.equal(summary.plans_done_count, 1);

  const stmt = buildStatement(data, '2026-11-01', '2026-11-30');
  assert.equal(stmt.count, 2);
  assert.equal(stmt.total, 1030);
});

test('summarizeBusiness calculates spend, revenue, COGS, gross profit, margin and stock valuation', () => {
  const skus: VendorSku[] = [
    {
      id: 'k1',
      sku_code: 'MILK-500',
      name: 'Brookside Fresh Milk 500ml',
      category: 'Dairy',
      unit: 'unit(s)',
      cost_price: 50,
      sell_price: 65,
      units_remaining: 40,
      reorder_level: 10,
      published: true,
      updated: '2026-11-29',
    },
  ];
  const restocks: VendorRestockPurchase[] = [
    {
      id: 'r1',
      sku_id: 'k1',
      item_name: 'Brookside Fresh Milk 500ml',
      supplier: 'Brookside Depot',
      category: 'Dairy',
      qty: 50,
      unit_cost: 50,
      total_cost: 2500,
      date: '2026-11-29',
    },
  ];
  const sales: VendorSale[] = [
    {
      id: 'sl1',
      sku_id: 'k1',
      sku_name: 'Brookside Fresh Milk 500ml',
      qty: 10,
      unit_price: 65,
      cost_price: 50,
      total: 650,
      profit: 150,
      channel: 'manual',
      date: '2026-11-29',
    },
  ];

  const biz = summarizeBusiness(skus, restocks, sales, new Date(2026, 10, 29));
  assert.equal(biz.total_spent, 2500);
  assert.equal(biz.revenue_total, 650);
  assert.equal(biz.cogs_total, 500);
  assert.equal(biz.gross_profit, 150);
  assert.equal(biz.stock_valuation_cost, 2000);
  assert.equal(biz.stock_valuation_retail, 2600);
  assert.equal(biz.total_units, 40);
});
