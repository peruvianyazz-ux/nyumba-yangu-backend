import assert from 'node:assert/strict';
import test from 'node:test';
import { CALENDAR_DOT_LEGEND, buildMonthCalendarSummary } from './calendarCore.ts';
import type { HouseholdData, LocalEvent } from './types.ts';

test('CALENDAR_DOT_LEGEND explicitly labels Bought, Depleted, and Trip / Plan dots', () => {
  const labels = CALENDAR_DOT_LEGEND.map((item) => item.label);
  assert.ok(labels.includes('Bought'));
  assert.ok(labels.includes('Depleted'));
  assert.ok(labels.includes('Trip / Plan'));
});

test('buildMonthCalendarSummary groups bought, depleted, trip/plan, subscriptions, and local events accurately', () => {
  const data: HouseholdData = {
    products: [
      { name: 'Pishori Rice', category: 'Pantry & Kitchen', cadence: 'Monthly' },
      { name: 'Laundry Detergent', category: 'Cleaning & Laundry', cadence: 'Monthly' },
    ],
    purchases: [
      {
        id: 'p1',
        product: 'Pishori Rice',
        bought: '2026-11-09',
        qty: 2,
        unit: 'kg',
        unit_price: 220,
        store: 'Naivas',
        depleted: '2026-11-21',
        note: '',
        by: 'dev1',
      },
      {
        id: 'p2',
        product: 'Laundry Detergent',
        bought: '2026-10-15',
        qty: 1,
        unit: 'L',
        unit_price: 450,
        store: 'Quickmart',
        depleted: '',
        note: '',
        by: 'dev1',
      },
    ],
    trips: [
      {
        id: 't1',
        title: 'Used-goods Market Run',
        date: '2026-11-21',
        notes: '',
        done: false,
        by: 'dev1',
      },
    ],
    shopping_items: [],
    subscriptions: [
      {
        id: 's1',
        name: 'Zuku Fiber',
        frequency: 'Monthly',
        price: 2799,
        paid_date: '2026-11-05',
        next_due: '2026-12-05',
        by: 'dev1',
      },
    ],
    habits: [],
    months: {},
  };

  const events: LocalEvent[] = [
    {
      id: 'e1',
      owner_uid: 'u1',
      owner_username: 'dev1',
      title: 'Sunday Farmers Market',
      description: 'Fresh produce pop-up',
      category: 'Festival',
      county: 'Nairobi',
      venue: 'Kilimani Grounds',
      event_date: '2026-11-15',
      event_time: '10:30 AM',
      entry_fee_kes: 0,
      organizer_name: 'dev1',
      is_featured: false,
      created: '2026-11-01T00:00:00Z',
      updated: '2026-11-01T00:00:00Z',
    },
  ];

  // viewMonth is 0-indexed (10 = November 2026)
  const summary = buildMonthCalendarSummary(data, events, 2026, 10);

  assert.equal(summary.monthKey, '2026-11');
  assert.equal(summary.daysInMonth, 30);
  // Nov 1, 2026 is Sunday -> Monday-indexed 6
  assert.equal(summary.firstWeekdayMon0, 6);
  assert.equal(summary.monthMomentsCount, 5);

  const day9 = summary.dayEvents.get(9);
  assert.equal(day9?.purchases.length, 1);
  assert.equal(day9?.depletions.length, 0);

  const day21 = summary.dayEvents.get(21);
  assert.equal(day21?.depletions.length, 1);
  assert.equal(day21?.trips.length, 1);

  const day5 = summary.dayEvents.get(5);
  assert.equal(day5?.subscriptions.length, 1);

  const day15 = summary.dayEvents.get(15);
  assert.equal(day15?.localEvents.length, 1);
});
