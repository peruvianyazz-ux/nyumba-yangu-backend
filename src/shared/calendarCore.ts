import { formatMoney, tracksDepletion } from './summaryCore.ts';
import type {
  HouseholdData,
  LocalEvent,
  Purchase,
  ShoppingTrip,
  SubscriptionRecord,
} from './types.ts';

export type CalendarDotKind = 'bought' | 'depleted' | 'trip' | 'subscription' | 'event';

export interface CalendarDotLegendItem {
  kind: CalendarDotKind;
  label: string;
  shortLabel: string;
  dotClass: string;
  primary: boolean;
}

export const CALENDAR_DOT_LEGEND: ReadonlyArray<CalendarDotLegendItem> = [
  {
    kind: 'bought',
    label: 'Bought',
    shortLabel: 'Bought',
    dotClass: 'bg-[#38BDF8] shadow-[0_0_6px_rgba(56,189,248,0.8)]',
    primary: true,
  },
  {
    kind: 'depleted',
    label: 'Depleted',
    shortLabel: 'Depleted',
    dotClass: 'bg-[#F87171] shadow-[0_0_6px_rgba(248,113,113,0.8)]',
    primary: true,
  },
  {
    kind: 'trip',
    label: 'Trip / Plan',
    shortLabel: 'Trip / Plan',
    dotClass: 'bg-[#FBBF24] shadow-[0_0_6px_rgba(251,191,36,0.8)]',
    primary: true,
  },
  {
    kind: 'subscription',
    label: 'Subscription',
    shortLabel: 'Sub',
    dotClass: 'bg-[#34D399] shadow-[0_0_6px_rgba(52,211,153,0.7)]',
    primary: false,
  },
  {
    kind: 'event',
    label: 'Event',
    shortLabel: 'Event',
    dotClass: 'bg-[#E879F9] shadow-[0_0_6px_rgba(232,121,249,0.7)]',
    primary: false,
  },
];

export interface DayCalendarBucket {
  purchases: Purchase[];
  depletions: Purchase[];
  trips: ShoppingTrip[];
  subscriptions: SubscriptionRecord[];
  localEvents: LocalEvent[];
}

export interface MonthMomentPreview {
  day: number;
  kind: CalendarDotKind;
  title: string;
  meta: string;
}

export interface MonthCalendarSummary {
  monthKey: string;
  daysInMonth: number;
  firstWeekdayMon0: number;
  dayEvents: Map<number, DayCalendarBucket>;
  monthMomentsCount: number;
  monthPreviewMoments: MonthMomentPreview[];
}

export function buildMonthCalendarSummary(
  data: HouseholdData,
  events: LocalEvent[],
  viewYear: number,
  viewMonth: number
): MonthCalendarSummary {
  const monthKey = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstWeekdayMon0 = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7;

  const dayEvents = new Map<number, DayCalendarBucket>();
  const ensure = (d: number): DayCalendarBucket => {
    let existing = dayEvents.get(d);
    if (!existing) {
      existing = {
        purchases: [],
        depletions: [],
        trips: [],
        subscriptions: [],
        localEvents: [],
      };
      dayEvents.set(d, existing);
    }
    return existing;
  };

  for (const p of data.purchases || []) {
    if (p.bought?.startsWith(monthKey)) {
      const d = Number.parseInt(p.bought.slice(8, 10), 10);
      if (d >= 1 && d <= daysInMonth) ensure(d).purchases.push(p);
    }
    if (tracksDepletion(data.products || [], p.product) && p.depleted?.startsWith(monthKey)) {
      const d = Number.parseInt(p.depleted.slice(8, 10), 10);
      if (d >= 1 && d <= daysInMonth) ensure(d).depletions.push(p);
    }
  }

  for (const s of data.subscriptions || []) {
    if (s.paid_date?.startsWith(monthKey)) {
      const d = Number.parseInt(s.paid_date.slice(8, 10), 10);
      if (d >= 1 && d <= daysInMonth) ensure(d).subscriptions.push(s);
    }
  }

  for (const t of data.trips || []) {
    if (t.date?.startsWith(monthKey)) {
      const d = Number.parseInt(t.date.slice(8, 10), 10);
      if (d >= 1 && d <= daysInMonth) ensure(d).trips.push(t);
    }
  }

  for (const ev of events || []) {
    if (ev.event_date?.startsWith(monthKey)) {
      const d = Number.parseInt(ev.event_date.slice(8, 10), 10);
      if (d >= 1 && d <= daysInMonth) ensure(d).localEvents.push(ev);
    }
  }

  let monthMomentsCount = 0;
  const monthPreviewMoments: MonthMomentPreview[] = [];

  const sortedDays = [...dayEvents.keys()].sort((a, b) => a - b);
  for (const d of sortedDays) {
    const bucket = dayEvents.get(d)!;
    monthMomentsCount +=
      bucket.purchases.length +
      bucket.depletions.length +
      bucket.trips.length +
      bucket.subscriptions.length +
      bucket.localEvents.length;

    if (bucket.trips.length > 0) {
      const t = bucket.trips[0];
      monthPreviewMoments.push({
        day: d,
        kind: 'trip',
        title: t.title,
        meta: t.done ? 'Completed' : 'Planned',
      });
    } else if (bucket.localEvents.length > 0) {
      const ev = bucket.localEvents[0];
      monthPreviewMoments.push({
        day: d,
        kind: 'event',
        title: ev.title,
        meta: ev.event_time || 'Event',
      });
    } else if (bucket.depletions.length > 0) {
      const p = bucket.depletions[0];
      monthPreviewMoments.push({
        day: d,
        kind: 'depleted',
        title: `Depleted: ${p.product}`,
        meta: 'Restock',
      });
    } else if (bucket.purchases.length > 0) {
      const p = bucket.purchases[0];
      monthPreviewMoments.push({
        day: d,
        kind: 'bought',
        title: `Bought: ${p.product}`,
        meta: formatMoney((p.qty || 0) * (p.unit_price || 0)),
      });
    } else if (bucket.subscriptions.length > 0) {
      const s = bucket.subscriptions[0];
      monthPreviewMoments.push({
        day: d,
        kind: 'subscription',
        title: s.name,
        meta: formatMoney(s.price),
      });
    }
  }

  return {
    monthKey,
    daysInMonth,
    firstWeekdayMon0,
    dayEvents,
    monthMomentsCount,
    monthPreviewMoments,
  };
}

export interface YearMonthOverview {
  monthIndex: number; // 0..11
  monthKey: string;
  bought: number;
  depleted: number;
  trips: number;
  subscriptions: number;
  events: number;
  total: number;
}

export function buildYearCalendarSummary(
  data: HouseholdData,
  events: LocalEvent[],
  viewYear: number
): YearMonthOverview[] {
  const yearPrefix = `${viewYear}-`;
  const months: YearMonthOverview[] = Array.from({ length: 12 }, (_, idx) => ({
    monthIndex: idx,
    monthKey: `${viewYear}-${String(idx + 1).padStart(2, '0')}`,
    bought: 0,
    depleted: 0,
    trips: 0,
    subscriptions: 0,
    events: 0,
    total: 0,
  }));

  const monthIdxFromIso = (iso?: string): number => {
    if (!iso || !iso.startsWith(yearPrefix)) return -1;
    const m = Number.parseInt(iso.slice(5, 7), 10) - 1;
    return m >= 0 && m <= 11 ? m : -1;
  };

  for (const p of data.purchases || []) {
    const bm = monthIdxFromIso(p.bought);
    if (bm >= 0) {
      months[bm].bought += 1;
      months[bm].total += 1;
    }
    if (tracksDepletion(data.products || [], p.product)) {
      const dm = monthIdxFromIso(p.depleted);
      if (dm >= 0) {
        months[dm].depleted += 1;
        months[dm].total += 1;
      }
    }
  }

  for (const s of data.subscriptions || []) {
    const sm = monthIdxFromIso(s.paid_date);
    if (sm >= 0) {
      months[sm].subscriptions += 1;
      months[sm].total += 1;
    }
  }

  for (const t of data.trips || []) {
    const tm = monthIdxFromIso(t.date);
    if (tm >= 0) {
      months[tm].trips += 1;
      months[tm].total += 1;
    }
  }

  for (const ev of events || []) {
    const em = monthIdxFromIso(ev.event_date);
    if (em >= 0) {
      months[em].events += 1;
      months[em].total += 1;
    }
  }

  return months;
}

