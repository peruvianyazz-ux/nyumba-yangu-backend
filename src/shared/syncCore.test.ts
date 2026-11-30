import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyChanges,
  DEFAULT_HABITS,
  diffChanges,
  emptyHouseholdData,
  finishSync,
  flatten,
  unflatten,
} from './syncCore.ts';

test('DEFAULT_HABITS contains 10 items including subscriptions', () => {
  assert.equal(DEFAULT_HABITS.length, 10);
  assert.ok(DEFAULT_HABITS.some((h) => /subscription/i.test(h)));
});

test('flatten and unflatten round-trip subscriptions, plans, custom categories & cadences', () => {
  const base = emptyHouseholdData();
  base.custom_categories = ['Pet Care'];
  base.custom_cadences = ['Every 45 Days'];
  base.subscriptions = [
    {
      id: 'sub1',
      name: 'Zuku Fiber',
      frequency: 'Monthly',
      price: 2799,
      paid_date: '2026-11-01',
      next_due: '2026-12-01',
      provider: 'Zuku',
      by: 'alice',
    },
  ];
  base.plans = [
    {
      id: 'plan1',
      title: 'Visit dentist',
      date: '2026-11-28',
      notes: 'Westlands clinic',
      done: false,
      by: 'alice',
    },
  ];

  const restored = unflatten(flatten(base), base);
  assert.deepEqual(restored.custom_categories, ['Pet Care']);
  assert.deepEqual(restored.custom_cadences, ['Every 45 Days']);
  assert.equal(restored.subscriptions?.length, 1);
  assert.equal(restored.subscriptions?.[0].name, 'Zuku Fiber');
  assert.equal(restored.plans?.length, 1);
  assert.equal(restored.plans?.[0].title, 'Visit dentist');
});

test('diffChanges and applyChanges merge concurrent updates cleanly without false conflicts', () => {
  const base = emptyHouseholdData();
  const deviceA = emptyHouseholdData();
  deviceA.custom_categories = ['Solar & Power'];
  deviceA.subscriptions = [
    {
      id: 's1',
      name: 'KPLC Tokens',
      frequency: 'Monthly',
      price: 3500,
      paid_date: '2026-11-02',
      next_due: '2026-12-02',
      by: 'alice',
    },
  ];

  const deviceB = emptyHouseholdData();
  deviceB.plans = [
    {
      id: 'p1',
      title: 'Service car',
      date: '2026-11-29',
      notes: 'Oil + filter',
      done: true,
      by: 'alice',
    },
  ];

  const changesA = diffChanges(base, deviceA);
  const { data: afterA, conflicts: c1 } = applyChanges(base, changesA);
  assert.equal(c1.length, 0);

  const changesB = diffChanges(base, deviceB);
  const { data: afterAB, conflicts: c2 } = applyChanges(afterA, changesB);
  assert.equal(c2.length, 0);
  assert.deepEqual(afterAB.custom_categories, ['Solar & Power']);
  assert.equal(afterAB.subscriptions?.length, 1);
  assert.equal(afterAB.plans?.length, 1);

  const finished = finishSync(base, deviceA, deviceA, afterAB, c2);
  assert.equal(finished.local.plans?.length, 1);
  assert.equal(finished.local.subscriptions?.length, 1);
});
