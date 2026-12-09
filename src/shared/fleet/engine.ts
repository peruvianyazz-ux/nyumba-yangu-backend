import type { PostingJournalInput, PostingLineInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import { CURATED_KENYA_ROUTES, estimateKenyaCorridorFare } from '../kenyaTransportRoutes.ts';
import type { ErpJournalSourceType, JournalEntryRecord, TransportMode } from '../types.ts';
import type {
  FleetAnalyticsReport,
  FleetCommissionEntryRecord,
  FleetCommissionRuleRecord,
  FleetComplianceAlert,
  FleetDriverRecord,
  FleetEmptySeatTripRow,
  FleetFareBand,
  FleetFareTableRecord,
  FleetFuelLogRecord,
  FleetMaintenanceScheduleRecord,
  FleetPaymentMethod,
  FleetPayoutMethod,
  FleetPolicyRuleKey,
  FleetPolicyRuleRecord,
  FleetRouteProfitabilityRow,
  FleetRouteRecord,
  FleetRouteStopRecord,
  FleetSeatCell,
  FleetSeatLayout,
  FleetServiceLogRecord,
  FleetTaxRuleRecord,
  FleetTicketRecord,
  FleetTripRecord,
  FleetTyreRecord,
  FleetVehicleClass,
  FleetVehicleEfficiencyRow,
  FleetVehicleRecord,
} from './types.ts';

export class FleetDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'FleetDomainError';
    this.code = code;
    this.status = status;
  }
}

export const FLEET_CASH_ACCOUNT = '1010';
export const FLEET_MPESA_ACCOUNT = '1020';
export const FLEET_BANK_ACCOUNT = '1030';
export const FLEET_AR_ACCOUNT = '1100';
export const FLEET_VAT_INPUT_ACCOUNT = '1350';
export const FLEET_AP_ACCOUNT = '2010';
export const FLEET_VAT_OUTPUT_ACCOUNT = '2100';
export const FLEET_WAGES_LIABILITY_ACCOUNT = '2200';
export const FLEET_ROUTE_REVENUE_ACCOUNT = '4020';
export const FLEET_PARCEL_REVENUE_ACCOUNT = '4025';
export const FLEET_SALES_RETURNS_ACCOUNT = '4030';
export const FLEET_COMMISSION_EXPENSE_ACCOUNT = '5215';
export const FLEET_FUEL_EXPENSE_ACCOUNT = '5220';
export const FLEET_MAINT_EXPENSE_ACCOUNT = '5222';
export const FLEET_STAGE_LEVY_ACCOUNT = '5225';

function makeJournalId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `jrnl_${prefix}_${rand}`;
}

export function cashAccountForFleetMethod(method: FleetPaymentMethod | FleetPayoutMethod): string {
  if (method === 'mpesa') return FLEET_MPESA_ACCOUNT;
  if (method === 'bank') return FLEET_BANK_ACCOUNT;
  if (method === 'credit') return FLEET_AR_ACCOUNT;
  return FLEET_CASH_ACCOUNT;
}

export function expenseCreditAccountForFleetMethod(method: FleetPaymentMethod): string {
  if (method === 'mpesa') return FLEET_MPESA_ACCOUNT;
  if (method === 'bank') return FLEET_BANK_ACCOUNT;
  if (method === 'credit') return FLEET_AP_ACCOUNT;
  return FLEET_CASH_ACCOUNT;
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso.slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${toIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export function addDaysIsoDate(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate.slice(0, 10);
  dt.setUTCDate(dt.getUTCDate() + Math.round(days));
  return dt.toISOString().slice(0, 10);
}

export function resolveEffectiveFleetPolicy(
  policies: readonly FleetPolicyRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: FleetPolicyRuleKey;
    as_of_date: string;
    fallback_int?: number;
    fallback_text?: string | null;
  }
): {
  value_int: number;
  value_text: string | null;
  unit: string;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  rule_id: string | null;
} {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = policies.filter((p) => {
    if (p.business_id !== opts.business_id) return false;
    if (p.rule_key !== opts.rule_key || Number(p.active) === 0) return false;
    if (p.branch_id !== opts.branch_id && p.branch_id !== '*') return false;
    if (p.effective_from > date) return false;
    if (p.effective_to && p.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) {
    return {
      value_int: Math.round(Number(opts.fallback_int ?? 0)),
      value_text: opts.fallback_text ?? null,
      unit: 'days',
      verification_status: 'NEEDS_VERIFICATION',
      rule_id: null,
    };
  }
  candidates.sort((a, b) => {
    const branchScoreA = a.branch_id === opts.branch_id ? 1 : 0;
    const branchScoreB = b.branch_id === opts.branch_id ? 1 : 0;
    if (branchScoreA !== branchScoreB) return branchScoreB - branchScoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  const top = candidates[0];
  return {
    value_int: Math.round(Number(top.value_int || 0)),
    value_text: top.value_text ?? null,
    unit: top.unit || 'days',
    verification_status: top.verification_status,
    rule_id: top.id,
  };
}

export function resolveEffectiveFleetTaxRule(
  taxRules: readonly FleetTaxRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    tax_code: string;
    as_of_date: string;
  }
): FleetTaxRuleRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = taxRules.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.tax_code !== opts.tax_code || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const branchScoreA = a.branch_id === opts.branch_id ? 1 : 0;
    const branchScoreB = b.branch_id === opts.branch_id ? 1 : 0;
    if (branchScoreA !== branchScoreB) return branchScoreB - branchScoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

export function resolveEffectiveDriverCommissionRule(
  rules: readonly FleetCommissionRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    driver_id: string;
    route_id: string;
    as_of_date: string;
  }
): FleetCommissionRuleRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = rules.filter((r) => {
    if (r.business_id !== opts.business_id || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    if (r.driver_id !== opts.driver_id && r.driver_id !== '*') return false;
    if (r.route_id !== opts.route_id && r.route_id !== '*') return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const specA =
      (a.driver_id === opts.driver_id ? 4 : 0) +
      (a.route_id === opts.route_id ? 2 : 0) +
      (a.branch_id === opts.branch_id ? 1 : 0);
    const specB =
      (b.driver_id === opts.driver_id ? 4 : 0) +
      (b.route_id === opts.route_id ? 2 : 0) +
      (b.branch_id === opts.branch_id ? 1 : 0);
    if (specA !== specB) return specB - specA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

export function computeTaxSplitMinor(opts: {
  amount_minor: number;
  rate_bps: number;
  tax_inclusive: boolean;
}): { net_minor: number; tax_minor: number; gross_minor: number } {
  const amt = Math.max(0, Math.round(Number(opts.amount_minor || 0)));
  const bps = Math.max(0, Math.round(Number(opts.rate_bps || 0)));
  if (amt <= 0 || bps <= 0) {
    return { net_minor: amt, tax_minor: 0, gross_minor: amt };
  }
  if (opts.tax_inclusive) {
    const net = Math.round((amt * 10_000) / (10_000 + bps));
    const tax = amt - net;
    return { net_minor: net, tax_minor: tax, gross_minor: amt };
  }
  const tax = Math.round((amt * bps) / 10_000);
  return { net_minor: amt, tax_minor: tax, gross_minor: amt + tax };
}

export function computeDriverCommissionMinor(opts: {
  base_fare_minor: number;
  seats_count?: number;
  rule: FleetCommissionRuleRecord | null;
  driver_default_bps?: number;
  policy_default_bps?: number;
}): { commission_bps: number; commission_minor: number } {
  const baseMinor = Math.max(0, Math.round(Number(opts.base_fare_minor || 0)));
  const seatsCount = Math.max(1, Math.round(Number(opts.seats_count || 1)));
  if (opts.rule) {
    if (opts.rule.commission_type === 'FLAT_PER_TRIP_MINOR') {
      const flat = Math.max(0, Math.round(Number(opts.rule.flat_minor || 0)));
      const effectiveBps = baseMinor > 0 ? Math.round((flat * 10_000) / baseMinor) : 0;
      return { commission_bps: effectiveBps, commission_minor: flat };
    }
    if (opts.rule.commission_type === 'FLAT_PER_SEAT_MINOR') {
      const flat = Math.max(0, Math.round(Number(opts.rule.flat_minor || 0))) * seatsCount;
      const effectiveBps = baseMinor > 0 ? Math.round((flat * 10_000) / baseMinor) : 0;
      return { commission_bps: effectiveBps, commission_minor: flat };
    }
    const bps = Math.max(0, Math.min(10_000, Math.round(Number(opts.rule.rate_bps || 0))));
    return {
      commission_bps: bps,
      commission_minor: Math.round((baseMinor * bps) / 10_000),
    };
  }
  const fallbackBps = Math.max(
    0,
    Math.min(
      10_000,
      Math.round(Number(opts.driver_default_bps || opts.policy_default_bps || 0))
    )
  );
  return {
    commission_bps: fallbackBps,
    commission_minor: Math.round((baseMinor * fallbackBps) / 10_000),
  };
}

export function generateSeatLayout(
  seatCapacity: number,
  vehicleClass?: FleetVehicleClass
): FleetSeatLayout {
  const cap = Math.max(1, Math.min(100, Math.round(Number(seatCapacity || 14))));
  const cells: FleetSeatCell[] = [];
  const seatNumbers: string[] = [];

  if (cap === 14 || vehicleClass === 'MATATU_14') {
    // Standard 14-seater Kenyan PSV Matatu: Driver + Front 1,2 + 4 rows of 3 seats
    const rows: FleetSeatCell[][] = [
      [
        { row: 0, col: 0, kind: 'DRIVER', label: 'DRV' },
        { row: 0, col: 1, kind: 'AISLE' },
        { row: 0, col: 2, kind: 'SEAT', seat_no: '1', seat_type: 'VIP' },
        { row: 0, col: 3, kind: 'SEAT', seat_no: '2', seat_type: 'VIP' },
      ],
      [
        { row: 1, col: 0, kind: 'DOOR', label: 'DOOR' },
        { row: 1, col: 1, kind: 'SEAT', seat_no: '3', seat_type: 'STANDARD' },
        { row: 1, col: 2, kind: 'SEAT', seat_no: '4', seat_type: 'STANDARD' },
        { row: 1, col: 3, kind: 'SEAT', seat_no: '5', seat_type: 'STANDARD' },
      ],
      [
        { row: 2, col: 0, kind: 'SEAT', seat_no: '6', seat_type: 'STANDARD' },
        { row: 2, col: 1, kind: 'AISLE' },
        { row: 2, col: 2, kind: 'SEAT', seat_no: '7', seat_type: 'STANDARD' },
        { row: 2, col: 3, kind: 'SEAT', seat_no: '8', seat_type: 'STANDARD' },
      ],
      [
        { row: 3, col: 0, kind: 'SEAT', seat_no: '9', seat_type: 'STANDARD' },
        { row: 3, col: 1, kind: 'AISLE' },
        { row: 3, col: 2, kind: 'SEAT', seat_no: '10', seat_type: 'STANDARD' },
        { row: 3, col: 3, kind: 'SEAT', seat_no: '11', seat_type: 'STANDARD' },
      ],
      [
        { row: 4, col: 0, kind: 'SEAT', seat_no: '12', seat_type: 'BACK_ROW' },
        { row: 4, col: 1, kind: 'SEAT', seat_no: '13', seat_type: 'BACK_ROW' },
        { row: 4, col: 2, kind: 'SEAT', seat_no: '14', seat_type: 'BACK_ROW' },
        { row: 4, col: 3, kind: 'AISLE' },
      ],
    ];
    for (const r of rows) {
      for (const cell of r) {
        if (cell.kind === 'SEAT' && cell.seat_no) {
          if (seatNumbers.length < cap) {
            cells.push(cell);
            seatNumbers.push(cell.seat_no);
          }
        } else {
          cells.push(cell);
        }
      }
    }
    // If cap > 14 on a MATATU_14 class, append overflow seats cleanly
    let extra = seatNumbers.length + 1;
    let extraRow = 5;
    while (seatNumbers.length < cap) {
      for (let col = 0; col < 4 && seatNumbers.length < cap; col += 1) {
        const sNo = String(extra++);
        cells.push({ row: extraRow, col, kind: 'SEAT', seat_no: sNo, seat_type: 'BACK_ROW' });
        seatNumbers.push(sNo);
      }
      extraRow += 1;
    }
    return {
      template: 'MATATU_14',
      cols: 4,
      rows: Math.max(5, extraRow),
      cells,
      seat_numbers: seatNumbers,
    };
  }

  if (cap === 7 || cap === 11 || vehicleClass === 'SHUTTLE_7' || vehicleClass === 'SHUTTLE_11') {
    const cols = 4;
    cells.push({ row: 0, col: 0, kind: 'DRIVER', label: 'DRV' });
    cells.push({ row: 0, col: 1, kind: 'AISLE' });
    cells.push({ row: 0, col: 2, kind: 'SEAT', seat_no: '1', seat_type: 'VIP' });
    seatNumbers.push('1');
    if (cap >= 2) {
      cells.push({ row: 0, col: 3, kind: 'DOOR', label: 'DOOR' });
    }
    let seatCounter = 2;
    let rowIdx = 1;
    while (seatCounter <= cap) {
      for (let col = 0; col < cols; col += 1) {
        if (col === 2 && seatCounter + 2 < cap) {
          cells.push({ row: rowIdx, col, kind: 'AISLE' });
          continue;
        }
        if (seatCounter <= cap) {
          const sNo = String(seatCounter++);
          cells.push({
            row: rowIdx,
            col,
            kind: 'SEAT',
            seat_no: sNo,
            seat_type: seatCounter > cap - 2 ? 'BACK_ROW' : 'STANDARD',
          });
          seatNumbers.push(sNo);
        } else {
          cells.push({ row: rowIdx, col, kind: 'AISLE' });
        }
      }
      rowIdx += 1;
    }
    return {
      template: cap <= 7 ? 'SHUTTLE_7' : 'SHUTTLE_11',
      cols,
      rows: rowIdx,
      cells,
      seat_numbers: seatNumbers,
    };
  }

  // Standard 2+2 aisle layout for 33-seater minibus, 45-seater coach, or custom capacities
  const cols = 5;
  cells.push({ row: 0, col: 0, kind: 'DRIVER', label: 'DRV' });
  cells.push({ row: 0, col: 1, kind: 'AISLE' });
  cells.push({ row: 0, col: 2, kind: 'AISLE' });
  cells.push({ row: 0, col: 3, kind: 'AISLE' });
  cells.push({ row: 0, col: 4, kind: 'DOOR', label: 'DOOR' });

  let seatIdx = 1;
  let rowIdx = 1;
  while (seatIdx <= cap) {
    const remaining = cap - seatIdx + 1;
    const isBackRow = remaining <= 5;
    for (let col = 0; col < cols; col += 1) {
      if (!isBackRow && col === 2) {
        cells.push({ row: rowIdx, col, kind: 'AISLE' });
        continue;
      }
      if (seatIdx <= cap) {
        const sNo = String(seatIdx++);
        cells.push({
          row: rowIdx,
          col,
          kind: 'SEAT',
          seat_no: sNo,
          seat_type: isBackRow ? 'BACK_ROW' : rowIdx === 1 ? 'VIP' : 'STANDARD',
        });
        seatNumbers.push(sNo);
      } else {
        cells.push({ row: rowIdx, col, kind: 'AISLE' });
      }
    }
    rowIdx += 1;
  }

  return {
    template: vehicleClass || (cap >= 40 ? 'COACH_45' : 'MINIBUS_33'),
    cols,
    rows: rowIdx,
    cells,
    seat_numbers: seatNumbers,
  };
}

export function parseSeatLayout(
  json: string | null | undefined,
  seatCapacity: number,
  vehicleClass?: FleetVehicleClass
): FleetSeatLayout {
  if (json && json.trim()) {
    try {
      const parsed = JSON.parse(json) as Partial<FleetSeatLayout>;
      if (
        parsed &&
        Array.isArray(parsed.cells) &&
        Array.isArray(parsed.seat_numbers) &&
        parsed.seat_numbers.length > 0
      ) {
        return {
          template: parsed.template || vehicleClass || 'CUSTOM',
          cols: Number(parsed.cols || 4),
          rows: Number(parsed.rows || 5),
          cells: parsed.cells,
          seat_numbers: parsed.seat_numbers.map((s) => String(s)),
        };
      }
    } catch {
      // fall through to generator
    }
  }
  return generateSeatLayout(seatCapacity, vehicleClass);
}

export function resolveStageFareMinor(opts: {
  business_id: string;
  branch_id: string;
  fare_tables: readonly FleetFareTableRecord[];
  route: FleetRouteRecord | null;
  stops?: readonly FleetRouteStopRecord[];
  origin_stop_id?: string | null;
  destination_stop_id?: string | null;
  vehicle_class: string;
  fare_band: FleetFareBand;
  as_of_date: string;
}): {
  fare_minor: number;
  tax_code: string | null;
  source: 'FARE_TABLE' | 'ROUTE_STAGE_PROP' | 'ROUTE_BASE' | 'KENYA_CORRIDOR' | 'NONE';
  fare_table_id: string | null;
} {
  const date = opts.as_of_date.slice(0, 10);
  const routeId = opts.route?.id || '';
  const origId = opts.origin_stop_id || '*';
  const destId = opts.destination_stop_id || '*';

  const candidates = opts.fare_tables.filter((f) => {
    if (f.business_id !== opts.business_id || Number(f.active) === 0) return false;
    if (f.branch_id !== opts.branch_id && f.branch_id !== '*') return false;
    if (f.route_id !== routeId) return false;
    if (f.origin_stop_id !== origId && f.origin_stop_id !== '*') return false;
    if (f.destination_stop_id !== destId && f.destination_stop_id !== '*') return false;
    if (f.vehicle_class !== opts.vehicle_class && f.vehicle_class !== '*') return false;
    if (f.fare_band !== opts.fare_band && f.fare_band !== 'STANDARD') return false;
    if (f.effective_from > date) return false;
    if (f.effective_to && f.effective_to < date) return false;
    return true;
  });

  if (candidates.length > 0) {
    candidates.sort((a, b) => {
      const score = (row: FleetFareTableRecord) =>
        (row.origin_stop_id === origId && origId !== '*' ? 16 : 0) +
        (row.destination_stop_id === destId && destId !== '*' ? 16 : 0) +
        (row.fare_band === opts.fare_band ? 8 : 0) +
        (row.vehicle_class === opts.vehicle_class ? 4 : 0) +
        (row.branch_id === opts.branch_id ? 2 : 0);
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      return b.effective_from.localeCompare(a.effective_from);
    });
    const best = candidates[0];
    return {
      fare_minor: Math.max(0, Math.round(Number(best.fare_minor || 0))),
      tax_code: best.tax_code ?? null,
      source: 'FARE_TABLE',
      fare_table_id: best.id,
    };
  }

  if (opts.route) {
    const baseMinor =
      opts.fare_band === 'PARCEL' && opts.route.parcel_base_fare_minor > 0
        ? opts.route.parcel_base_fare_minor
        : opts.route.base_fare_minor;

    // Proportional stage fare if intermediate stops have distance_from_origin_km
    if (baseMinor > 0 && opts.stops && opts.stops.length >= 2 && origId !== '*' && destId !== '*') {
      const origStop = opts.stops.find((s) => s.id === origId);
      const destStop = opts.stops.find((s) => s.id === destId);
      const totalDist = Math.max(
        1,
        opts.route.distance_km ||
          Math.max(...opts.stops.map((s) => Number(s.distance_from_origin_km || 0)))
      );
      if (origStop && destStop && totalDist > 0) {
        const segKm = Math.abs(
          Number(destStop.distance_from_origin_km || 0) -
            Number(origStop.distance_from_origin_km || 0)
        );
        if (segKm > 0 && segKm < totalDist) {
          // Round proportional stage fare to nearest 10 KES (1000 minor units) with 50% floor? No, exact minor rounded to 100
          const raw = Math.round((baseMinor * segKm) / totalDist);
          const rounded = Math.max(100, Math.round(raw / 100) * 100);
          return {
            fare_minor: rounded,
            tax_code: null,
            source: 'ROUTE_STAGE_PROP',
            fare_table_id: null,
          };
        }
      }
    }

    if (baseMinor > 0) {
      return {
        fare_minor: Math.round(baseMinor),
        tax_code: null,
        source: 'ROUTE_BASE',
        fare_table_id: null,
      };
    }

    // Fallback to existing Kenyan SACCO corridor fare dataset / county estimator
    if (opts.route.curated_corridor_id) {
      const corridor = CURATED_KENYA_ROUTES.find(
        (c) => c.id === opts.route?.curated_corridor_id
      );
      if (corridor) {
        const kes =
          opts.fare_band === 'PEAK' || opts.fare_band === 'HOLIDAY'
            ? corridor.fare_max_kes
            : opts.fare_band === 'OFF_PEAK'
              ? corridor.fare_min_kes
              : corridor.fare_typical_kes;
        return {
          fare_minor: Math.round(kes * 100),
          tax_code: null,
          source: 'KENYA_CORRIDOR',
          fare_table_id: null,
        };
      }
    }

    const est = estimateKenyaCorridorFare({
      originCounty: opts.route.origin_county,
      originTown: opts.route.origin_town,
      destinationCounty: opts.route.destination_county,
      destinationTown: opts.route.destination_town,
      mode: (opts.route.mode as TransportMode) || 'matatu',
    });
    if (est.oneWayFareKes > 0) {
      const kes =
        opts.fare_band === 'PEAK' || opts.fare_band === 'HOLIDAY'
          ? est.fareMaxKes
          : opts.fare_band === 'OFF_PEAK'
            ? est.fareMinKes
            : est.oneWayFareKes;
      return {
        fare_minor: Math.round(kes * 100),
        tax_code: null,
        source: 'KENYA_CORRIDOR',
        fare_table_id: null,
      };
    }
  }

  return {
    fare_minor: 0,
    tax_code: null,
    source: 'NONE',
    fare_table_id: null,
  };
}

export function computeFuelEfficiencyMetrics(opts: {
  prev_odometer_km: number | null;
  odometer_km: number;
  litres_milli: number;
  total_cost_minor: number;
  full_tank: boolean;
}): {
  distance_km: number;
  efficiency_x100: number;
  cost_per_km_minor: number;
} {
  const odo = Math.max(0, Math.round(Number(opts.odometer_km || 0)));
  const prev =
    opts.prev_odometer_km !== null && opts.prev_odometer_km !== undefined
      ? Math.max(0, Math.round(Number(opts.prev_odometer_km)))
      : null;
  if (prev !== null && odo < prev) {
    throw new FleetDomainError(
      'INVALID_ODOMETER',
      `Odometer (${odo} km) cannot be lower than previous fill (${prev} km).`
    );
  }
  const distanceKm = prev !== null ? odo - prev : 0;
  const litresMilli = Math.max(0, Math.round(Number(opts.litres_milli || 0)));
  const totalCostMinor = Math.max(0, Math.round(Number(opts.total_cost_minor || 0)));
  const efficiencyX100 =
    opts.full_tank && distanceKm > 0 && litresMilli > 0
      ? Math.round((distanceKm * 100 * 1000) / litresMilli)
      : 0;
  const costPerKmMinor =
    distanceKm > 0 && totalCostMinor > 0 ? Math.round(totalCostMinor / distanceKm) : 0;

  return {
    distance_km: distanceKm,
    efficiency_x100: efficiencyX100,
    cost_per_km_minor: costPerKmMinor,
  };
}

export function computeTyreCostPerKm(
  tyre: FleetTyreRecord,
  vehicleCurrentOdometerKm?: number
): { km_run: number; cost_per_km_minor: number; remaining_life_km: number } {
  const effectiveOdo = Math.max(
    Number(tyre.current_odometer_km || 0),
    Number(vehicleCurrentOdometerKm || 0),
    Number(tyre.install_odometer_km || 0)
  );
  const kmRun = Math.max(0, effectiveOdo - Number(tyre.install_odometer_km || 0));
  const costPerKmMinor =
    kmRun > 0 ? Math.round(Number(tyre.purchase_cost_minor || 0) / kmRun) : 0;
  const remainingLifeKm = Math.max(0, Number(tyre.expected_life_km || 0) - kmRun);
  return {
    km_run: kmRun,
    cost_per_km_minor: costPerKmMinor,
    remaining_life_km: remainingLifeKm,
  };
}

export function computeComplianceAlerts(opts: {
  business_id: string;
  branch_id?: string;
  as_of_date: string;
  vehicles: readonly FleetVehicleRecord[];
  drivers: readonly FleetDriverRecord[];
  schedules: readonly FleetMaintenanceScheduleRecord[];
  policies: readonly FleetPolicyRuleRecord[];
}): FleetComplianceAlert[] {
  const branchId = opts.branch_id || 'main';
  const insDays = resolveEffectiveFleetPolicy(opts.policies, {
    business_id: opts.business_id,
    branch_id: branchId,
    rule_key: 'INSURANCE_ALERT_DAYS',
    as_of_date: opts.as_of_date,
    fallback_int: 30,
  }).value_int;
  const licDays = resolveEffectiveFleetPolicy(opts.policies, {
    business_id: opts.business_id,
    branch_id: branchId,
    rule_key: 'LICENCE_ALERT_DAYS',
    as_of_date: opts.as_of_date,
    fallback_int: 30,
  }).value_int;
  const ntsaDays = resolveEffectiveFleetPolicy(opts.policies, {
    business_id: opts.business_id,
    branch_id: branchId,
    rule_key: 'NTSA_INSPECTION_ALERT_DAYS',
    as_of_date: opts.as_of_date,
    fallback_int: 30,
  }).value_int;
  const svcAlertKm = resolveEffectiveFleetPolicy(opts.policies, {
    business_id: opts.business_id,
    branch_id: branchId,
    rule_key: 'SERVICE_ALERT_KM',
    as_of_date: opts.as_of_date,
    fallback_int: 500,
  }).value_int;
  const svcAlertDays = resolveEffectiveFleetPolicy(opts.policies, {
    business_id: opts.business_id,
    branch_id: branchId,
    rule_key: 'SERVICE_ALERT_DAYS',
    as_of_date: opts.as_of_date,
    fallback_int: 14,
  }).value_int;

  const alerts: FleetComplianceAlert[] = [];
  const vehicleById = new Map(opts.vehicles.map((v) => [v.id, v]));

  const pushDateAlert = (args: {
    entity_type: 'VEHICLE' | 'DRIVER' | 'MAINTENANCE';
    entity_id: string;
    entity_label: string;
    category: FleetComplianceAlert['category'];
    label: string;
    due_date?: string | null;
    lead_days: number;
  }) => {
    if (!args.due_date || !/^\d{4}-\d{2}-\d{2}$/.test(args.due_date)) return;
    const days = daysBetweenIso(opts.as_of_date, args.due_date);
    if (days < 0) {
      alerts.push({
        id: `${args.entity_type}_${args.entity_id}_${args.category}`,
        entity_type: args.entity_type,
        entity_id: args.entity_id,
        entity_label: args.entity_label,
        category: args.category,
        severity: 'EXPIRED',
        due_date: args.due_date,
        days_remaining: days,
        message: `${args.entity_label}: ${args.label} expired ${Math.abs(days)}d ago (${args.due_date}).`,
      });
    } else if (days <= Math.max(0, args.lead_days)) {
      alerts.push({
        id: `${args.entity_type}_${args.entity_id}_${args.category}`,
        entity_type: args.entity_type,
        entity_id: args.entity_id,
        entity_label: args.entity_label,
        category: args.category,
        severity: 'DUE_SOON',
        due_date: args.due_date,
        days_remaining: days,
        message: `${args.entity_label}: ${args.label} due in ${days}d (${args.due_date}).`,
      });
    }
  };

  for (const v of opts.vehicles) {
    if (v.status === 'RETIRED') continue;
    pushDateAlert({
      entity_type: 'VEHICLE',
      entity_id: v.id,
      entity_label: v.reg_plate,
      category: 'VEHICLE_INSURANCE',
      label: 'Motor Insurance',
      due_date: v.insurance_expiry_date,
      lead_days: insDays,
    });
    pushDateAlert({
      entity_type: 'VEHICLE',
      entity_id: v.id,
      entity_label: v.reg_plate,
      category: 'NTSA_INSPECTION',
      label: 'NTSA Inspection',
      due_date: v.ntsa_inspection_expiry_date,
      lead_days: ntsaDays,
    });
    pushDateAlert({
      entity_type: 'VEHICLE',
      entity_id: v.id,
      entity_label: v.reg_plate,
      category: 'TLB_PSV',
      label: 'TLB / PSV Licence',
      due_date: v.tlb_psv_expiry_date,
      lead_days: licDays,
    });
    pushDateAlert({
      entity_type: 'VEHICLE',
      entity_id: v.id,
      entity_label: v.reg_plate,
      category: 'SPEED_GOVERNOR',
      label: 'Speed Governor Cert',
      due_date: v.speed_governor_expiry_date,
      lead_days: ntsaDays,
    });
  }

  for (const d of opts.drivers) {
    if (d.status === 'INACTIVE') continue;
    pushDateAlert({
      entity_type: 'DRIVER',
      entity_id: d.id,
      entity_label: d.full_name,
      category: 'DRIVER_LICENCE',
      label: 'Driving Licence',
      due_date: d.licence_expiry_date,
      lead_days: licDays,
    });
    pushDateAlert({
      entity_type: 'DRIVER',
      entity_id: d.id,
      entity_label: d.full_name,
      category: 'DRIVER_PSV_BADGE',
      label: 'PSV Badge',
      due_date: d.psv_badge_expiry_date,
      lead_days: licDays,
    });
  }

  for (const s of opts.schedules) {
    if (Number(s.active) === 0) continue;
    const v = vehicleById.get(s.vehicle_id);
    if (!v || v.status === 'RETIRED') continue;
    if (s.next_due_km > 0) {
      const kmRem = Number(s.next_due_km) - Number(v.current_odometer_km || 0);
      if (kmRem <= 0) {
        alerts.push({
          id: `MAINT_KM_${s.id}`,
          entity_type: 'MAINTENANCE',
          entity_id: s.id,
          entity_label: v.reg_plate,
          category: 'MAINTENANCE_KM',
          severity: 'EXPIRED',
          due_km: s.next_due_km,
          current_km: v.current_odometer_km,
          km_remaining: kmRem,
          message: `${v.reg_plate}: ${s.service_type} overdue by ${Math.abs(kmRem).toLocaleString()} km.`,
        });
      } else if (kmRem <= Math.max(0, svcAlertKm)) {
        alerts.push({
          id: `MAINT_KM_${s.id}`,
          entity_type: 'MAINTENANCE',
          entity_id: s.id,
          entity_label: v.reg_plate,
          category: 'MAINTENANCE_KM',
          severity: 'DUE_SOON',
          due_km: s.next_due_km,
          current_km: v.current_odometer_km,
          km_remaining: kmRem,
          message: `${v.reg_plate}: ${s.service_type} due in ${kmRem.toLocaleString()} km (at ${s.next_due_km.toLocaleString()} km).`,
        });
      }
    }
    pushDateAlert({
      entity_type: 'MAINTENANCE',
      entity_id: s.id,
      entity_label: v.reg_plate,
      category: 'MAINTENANCE_DATE',
      label: s.service_type,
      due_date: s.next_due_date,
      lead_days: svcAlertDays,
    });
  }

  alerts.sort((a, b) => {
    const sevOrder = (s: FleetComplianceAlert['severity']) =>
      s === 'EXPIRED' ? 0 : s === 'DUE_SOON' ? 1 : 2;
    const diff = sevOrder(a.severity) - sevOrder(b.severity);
    if (diff !== 0) return diff;
    return (a.days_remaining ?? a.km_remaining ?? 0) - (b.days_remaining ?? b.km_remaining ?? 0);
  });

  return alerts;
}

function assertFleetJournalViaErpEngine(opts: {
  id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  source_type: ErpJournalSourceType;
  source_id: string;
  memo: string;
  created_by?: string;
  lines: PostingLineInput[];
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const erpLines = opts.lines.map((line) => ({
    account_code: line.account_code,
    debit_kes: Number(((line.debit_minor ?? 0) / 100).toFixed(2)),
    credit_kes: Number(((line.credit_minor ?? 0) / 100).toFixed(2)),
    memo: line.line_memo,
  }));
  const journalEntry = buildBalancedJournalEntry({
    id: opts.id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: opts.source_type,
    source_id: opts.source_id,
    memo: opts.memo,
    created_by: opts.created_by,
    lines: erpLines,
  });

  const journalInput: PostingJournalInput = {
    id: opts.id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date.slice(0, 10),
    source_type: opts.source_type,
    source_id: opts.source_id,
    memo: opts.memo,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    lines: opts.lines,
  };

  return { journal_input: journalInput, journal_entry: journalEntry };
}

export function buildFleetTicketJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  ticketId: string;
  ticketNo: string;
  fareBand: FleetFareBand;
  paymentMethod: FleetPaymentMethod;
  grossFareMinor: number;
  netFareMinor: number;
  taxMinor: number;
  revenueAccountCode?: string;
  parcelRevenueAccountCode?: string;
  taxOutputAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const grossMinor = Math.max(0, Math.round(Number(opts.grossFareMinor || 0)));
  const taxMinor = Math.max(0, Math.round(Number(opts.taxMinor || 0)));
  const netMinor = Math.max(0, Math.round(Number(opts.netFareMinor || 0)));
  if (grossMinor <= 0 || netMinor + taxMinor !== grossMinor) {
    throw new FleetDomainError(
      'INVALID_TICKET_AMOUNT',
      'Ticket gross_fare_minor must equal net_fare_minor + tax_minor and be > 0.'
    );
  }
  const revAcct =
    opts.fareBand === 'PARCEL'
      ? (opts.parcelRevenueAccountCode || FLEET_PARCEL_REVENUE_ACCOUNT).trim() ||
        FLEET_PARCEL_REVENUE_ACCOUNT
      : (opts.revenueAccountCode || FLEET_ROUTE_REVENUE_ACCOUNT).trim() ||
        FLEET_ROUTE_REVENUE_ACCOUNT;
  const taxAcct =
    (opts.taxOutputAccountCode || FLEET_VAT_OUTPUT_ACCOUNT).trim() ||
    FLEET_VAT_OUTPUT_ACCOUNT;

  const lines: PostingLineInput[] = [
    {
      account_code: cashAccountForFleetMethod(opts.paymentMethod),
      debit_minor: grossMinor,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `${opts.paymentMethod.toUpperCase()} fare collection · ${opts.ticketNo}`,
      dimension_tag: `fleet_ticket:${opts.ticketId}`,
    },
  ];
  if (netMinor > 0) {
    lines.push({
      account_code: revAcct,
      debit_minor: 0,
      credit_minor: netMinor,
      branch_id: opts.branchId,
      line_memo: `Passenger/freight fare revenue · ${opts.ticketNo}`,
      dimension_tag: `fleet_ticket:${opts.ticketId}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: taxAcct,
      debit_minor: 0,
      credit_minor: taxMinor,
      branch_id: opts.branchId,
      line_memo: `Output VAT on fare · ${opts.ticketNo}`,
      dimension_tag: `fleet_ticket:${opts.ticketId}`,
    });
  }

  return assertFleetJournalViaErpEngine({
    id: opts.journalId || makeJournalId('flttkt'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'FLEET_TICKET',
    source_id: opts.ticketId,
    memo: `Fleet ticket ${opts.ticketNo}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildFleetTicketVoidJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  ticketId: string;
  ticketNo: string;
  paymentMethod: FleetPaymentMethod;
  grossFareMinor: number;
  netFareMinor: number;
  taxMinor: number;
  returnsAccountCode?: string;
  taxOutputAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const grossMinor = Math.max(0, Math.round(Number(opts.grossFareMinor || 0)));
  const taxMinor = Math.max(0, Math.round(Number(opts.taxMinor || 0)));
  const netMinor = Math.max(0, Math.round(Number(opts.netFareMinor || 0)));
  if (grossMinor <= 0 || netMinor + taxMinor !== grossMinor) {
    throw new FleetDomainError('INVALID_AMOUNT', 'Void ticket amounts must balance and be > 0.');
  }
  const retAcct =
    (opts.returnsAccountCode || FLEET_SALES_RETURNS_ACCOUNT).trim() ||
    FLEET_SALES_RETURNS_ACCOUNT;
  const taxAcct =
    (opts.taxOutputAccountCode || FLEET_VAT_OUTPUT_ACCOUNT).trim() ||
    FLEET_VAT_OUTPUT_ACCOUNT;

  const lines: PostingLineInput[] = [];
  if (netMinor > 0) {
    lines.push({
      account_code: retAcct,
      debit_minor: netMinor,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `Ticket void / refund · ${opts.ticketNo}`,
      dimension_tag: `fleet_ticket:${opts.ticketId}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: taxAcct,
      debit_minor: taxMinor,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `Reverse output VAT · ${opts.ticketNo}`,
      dimension_tag: `fleet_ticket:${opts.ticketId}`,
    });
  }
  lines.push({
    account_code: cashAccountForFleetMethod(opts.paymentMethod),
    debit_minor: 0,
    credit_minor: grossMinor,
    branch_id: opts.branchId,
    line_memo: `Fare refund (${opts.paymentMethod.toUpperCase()}) · ${opts.ticketNo}`,
    dimension_tag: `fleet_ticket:${opts.ticketId}`,
  });

  return assertFleetJournalViaErpEngine({
    id: opts.journalId || makeJournalId('fltvoid'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'FLEET_TICKET_VOID',
    source_id: opts.ticketId,
    memo: `Void fleet ticket ${opts.ticketNo}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildFleetFuelJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  fuelLogId: string;
  regPlate: string;
  paymentMethod: FleetPaymentMethod;
  totalCostMinor: number;
  taxMinor: number;
  vatEligible: boolean;
  fuelExpenseAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const totalMinor = Math.max(0, Math.round(Number(opts.totalCostMinor || 0)));
  const claimableVat = opts.vatEligible
    ? Math.max(0, Math.min(totalMinor, Math.round(Number(opts.taxMinor || 0))))
    : 0;
  const netExpense = totalMinor - claimableVat;
  if (totalMinor <= 0) {
    throw new FleetDomainError('INVALID_AMOUNT', 'Fuel total_cost_minor must be > 0.');
  }
  const fuelAcct =
    (opts.fuelExpenseAccountCode || FLEET_FUEL_EXPENSE_ACCOUNT).trim() ||
    FLEET_FUEL_EXPENSE_ACCOUNT;

  const lines: PostingLineInput[] = [];
  if (netExpense > 0) {
    lines.push({
      account_code: fuelAcct,
      debit_minor: netExpense,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `Fuel expense (${opts.regPlate})`,
      dimension_tag: `fleet_fuel:${opts.fuelLogId}`,
    });
  }
  if (claimableVat > 0) {
    lines.push({
      account_code: FLEET_VAT_INPUT_ACCOUNT,
      debit_minor: claimableVat,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `Claimable Input VAT on fuel (${opts.regPlate})`,
      dimension_tag: `fleet_fuel:${opts.fuelLogId}`,
    });
  }
  lines.push({
    account_code: expenseCreditAccountForFleetMethod(opts.paymentMethod),
    debit_minor: 0,
    credit_minor: totalMinor,
    branch_id: opts.branchId,
    line_memo: `Fuel settlement (${opts.paymentMethod.toUpperCase()}) · ${opts.regPlate}`,
    dimension_tag: `fleet_fuel:${opts.fuelLogId}`,
  });

  return assertFleetJournalViaErpEngine({
    id: opts.journalId || makeJournalId('fltfuel'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'FLEET_FUEL',
    source_id: opts.fuelLogId,
    memo: `Fleet fuel fill · ${opts.regPlate}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildFleetServiceJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  serviceLogId: string;
  regPlate: string;
  serviceType: string;
  paymentMethod: FleetPaymentMethod;
  totalCostMinor: number;
  taxMinor: number;
  vatEligible: boolean;
  maintExpenseAccountCode?: string;
  sourceType?: 'FLEET_MAINTENANCE' | 'FLEET_TYRE_PURCHASE';
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const totalMinor = Math.max(0, Math.round(Number(opts.totalCostMinor || 0)));
  const claimableVat = opts.vatEligible
    ? Math.max(0, Math.min(totalMinor, Math.round(Number(opts.taxMinor || 0))))
    : 0;
  const netExpense = totalMinor - claimableVat;
  if (totalMinor <= 0) {
    throw new FleetDomainError('INVALID_AMOUNT', 'Maintenance/tyre total_cost_minor must be > 0.');
  }
  const maintAcct =
    (opts.maintExpenseAccountCode || FLEET_MAINT_EXPENSE_ACCOUNT).trim() ||
    FLEET_MAINT_EXPENSE_ACCOUNT;

  const lines: PostingLineInput[] = [];
  if (netExpense > 0) {
    lines.push({
      account_code: maintAcct,
      debit_minor: netExpense,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `${opts.serviceType} (${opts.regPlate})`,
      dimension_tag: `fleet_maint:${opts.serviceLogId}`,
    });
  }
  if (claimableVat > 0) {
    lines.push({
      account_code: FLEET_VAT_INPUT_ACCOUNT,
      debit_minor: claimableVat,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `Claimable Input VAT on ${opts.serviceType}`,
      dimension_tag: `fleet_maint:${opts.serviceLogId}`,
    });
  }
  lines.push({
    account_code: expenseCreditAccountForFleetMethod(opts.paymentMethod),
    debit_minor: 0,
    credit_minor: totalMinor,
    branch_id: opts.branchId,
    line_memo: `Maintenance settlement (${opts.paymentMethod.toUpperCase()}) · ${opts.regPlate}`,
    dimension_tag: `fleet_maint:${opts.serviceLogId}`,
  });

  return assertFleetJournalViaErpEngine({
    id: opts.journalId || makeJournalId('fltmnt'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: opts.sourceType || 'FLEET_MAINTENANCE',
    source_id: opts.serviceLogId,
    memo: `${opts.serviceType} · ${opts.regPlate}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildFleetStageLevyJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  tripId: string;
  tripNo: string;
  stageLevyMinor: number;
  otherExpenseMinor: number;
  paymentMethod: FleetPaymentMethod;
  stageLevyAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const levyMinor = Math.max(0, Math.round(Number(opts.stageLevyMinor || 0)));
  const otherMinor = Math.max(0, Math.round(Number(opts.otherExpenseMinor || 0)));
  const totalMinor = levyMinor + otherMinor;
  if (totalMinor <= 0) {
    throw new FleetDomainError('INVALID_AMOUNT', 'Trip stage levy/expense must be > 0.');
  }
  const levyAcct =
    (opts.stageLevyAccountCode || FLEET_STAGE_LEVY_ACCOUNT).trim() ||
    FLEET_STAGE_LEVY_ACCOUNT;

  const lines: PostingLineInput[] = [];
  if (levyMinor > 0) {
    lines.push({
      account_code: levyAcct,
      debit_minor: levyMinor,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `SACCO stage levy & tolls · ${opts.tripNo}`,
      dimension_tag: `fleet_trip:${opts.tripId}`,
    });
  }
  if (otherMinor > 0) {
    lines.push({
      account_code: FLEET_FUEL_EXPENSE_ACCOUNT,
      debit_minor: otherMinor,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `En-route trip expense · ${opts.tripNo}`,
      dimension_tag: `fleet_trip:${opts.tripId}`,
    });
  }
  lines.push({
    account_code: expenseCreditAccountForFleetMethod(opts.paymentMethod),
    debit_minor: 0,
    credit_minor: totalMinor,
    branch_id: opts.branchId,
    line_memo: `Trip dispatch cash/wallet disbursement · ${opts.tripNo}`,
    dimension_tag: `fleet_trip:${opts.tripId}`,
  });

  return assertFleetJournalViaErpEngine({
    id: opts.journalId || makeJournalId('fltlevy'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'FLEET_STAGE_LEVY',
    source_id: opts.tripId,
    memo: `Trip stage levies & expenses · ${opts.tripNo}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildFleetCommissionAccrualJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  commissionEntryId: string;
  tripId: string;
  driverName: string;
  commissionMinor: number;
  commissionExpenseAccountCode?: string;
  wagesLiabilityAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const commMinor = Math.max(0, Math.round(Number(opts.commissionMinor || 0)));
  if (commMinor <= 0) {
    throw new FleetDomainError('INVALID_AMOUNT', 'Commission amount must be > 0.');
  }
  const expAcct =
    (opts.commissionExpenseAccountCode || FLEET_COMMISSION_EXPENSE_ACCOUNT).trim() ||
    FLEET_COMMISSION_EXPENSE_ACCOUNT;
  const liabAcct =
    (opts.wagesLiabilityAccountCode || FLEET_WAGES_LIABILITY_ACCOUNT).trim() ||
    FLEET_WAGES_LIABILITY_ACCOUNT;

  return assertFleetJournalViaErpEngine({
    id: opts.journalId || makeJournalId('fltcomm'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'FLEET_COMMISSION_ACCRUAL',
    source_id: opts.commissionEntryId,
    memo: `Driver commission accrual · ${opts.driverName}`,
    created_by: opts.createdBy,
    lines: [
      {
        account_code: expAcct,
        debit_minor: commMinor,
        credit_minor: 0,
        branch_id: opts.branchId,
        line_memo: `Driver commission · ${opts.driverName}`,
        dimension_tag: `fleet_trip:${opts.tripId}`,
      },
      {
        account_code: liabAcct,
        debit_minor: 0,
        credit_minor: commMinor,
        branch_id: opts.branchId,
        line_memo: `Accrued driver commission payable (${opts.driverName})`,
        dimension_tag: `fleet_trip:${opts.tripId}`,
      },
    ],
  });
}

export function buildFleetCommissionPayoutJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  payoutRefId: string;
  driverName: string;
  payoutMinor: number;
  paymentMethod: FleetPayoutMethod;
  wagesLiabilityAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const payMinor = Math.max(0, Math.round(Number(opts.payoutMinor || 0)));
  if (payMinor <= 0) {
    throw new FleetDomainError('INVALID_AMOUNT', 'Commission payout must be > 0.');
  }
  const liabAcct =
    (opts.wagesLiabilityAccountCode || FLEET_WAGES_LIABILITY_ACCOUNT).trim() ||
    FLEET_WAGES_LIABILITY_ACCOUNT;

  return assertFleetJournalViaErpEngine({
    id: opts.journalId || makeJournalId('fltpay'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'FLEET_COMMISSION_PAYOUT',
    source_id: opts.payoutRefId,
    memo: `Driver commission payout · ${opts.driverName}`,
    created_by: opts.createdBy,
    lines: [
      {
        account_code: liabAcct,
        debit_minor: payMinor,
        credit_minor: 0,
        branch_id: opts.branchId,
        line_memo: `Clear accrued commission (${opts.driverName})`,
        dimension_tag: `fleet_payout:${opts.payoutRefId}`,
      },
      {
        account_code: cashAccountForFleetMethod(opts.paymentMethod),
        debit_minor: 0,
        credit_minor: payMinor,
        branch_id: opts.branchId,
        line_memo: `Payout via ${opts.paymentMethod.toUpperCase()} (${opts.driverName})`,
        dimension_tag: `fleet_payout:${opts.payoutRefId}`,
      },
    ],
  });
}

export function computeFleetAnalyticsReport(opts: {
  as_of_date: string;
  vehicles: readonly FleetVehicleRecord[];
  routes: readonly FleetRouteRecord[];
  trips: readonly FleetTripRecord[];
  tickets: readonly FleetTicketRecord[];
  fuel_logs: readonly FleetFuelLogRecord[];
  service_logs: readonly FleetServiceLogRecord[];
  tyres: readonly FleetTyreRecord[];
  commission_entries: readonly FleetCommissionEntryRecord[];
  alerts: readonly FleetComplianceAlert[];
  policies: readonly FleetPolicyRuleRecord[];
  tax_rules: readonly FleetTaxRuleRecord[];
  commission_rules: readonly FleetCommissionRuleRecord[];
}): FleetAnalyticsReport {
  const routeById = new Map(opts.routes.map((r) => [r.id, r]));
  const vehicleById = new Map(opts.vehicles.map((v) => [v.id, v]));

  // Active (non-void, non-cancelled) tickets
  const activeTickets = opts.tickets.filter((t) => t.boarding_status !== 'VOID');
  const ticketsByTrip = new Map<string, FleetTicketRecord[]>();
  for (const t of activeTickets) {
    const list = ticketsByTrip.get(t.trip_id) || [];
    list.push(t);
    ticketsByTrip.set(t.trip_id, list);
  }

  const activeTrips = opts.trips.filter((tr) => tr.status !== 'CANCELLED');

  // Vehicle accumulators
  const vehMap = new Map<string, FleetVehicleEfficiencyRow>();
  for (const v of opts.vehicles) {
    vehMap.set(v.id, {
      vehicle_id: v.id,
      reg_plate: v.reg_plate,
      vehicle_class: v.vehicle_class,
      trips_count: 0,
      passengers_count: 0,
      seats_offered: 0,
      load_factor_bps: 0,
      total_km: 0,
      fuel_litres_milli: 0,
      avg_efficiency_x100: 0,
      revenue_net_minor: 0,
      fuel_cost_minor: 0,
      maintenance_cost_minor: 0,
      tyre_cost_minor: 0,
      stage_levy_minor: 0,
      commission_minor: 0,
      total_operating_cost_minor: 0,
      cost_per_km_minor: 0,
      cost_per_passenger_minor: 0,
      net_contribution_minor: 0,
    });
  }

  // Track route accumulators
  const routeMap = new Map<string, FleetRouteProfitabilityRow>();
  for (const r of opts.routes) {
    routeMap.set(r.id, {
      route_id: r.id,
      route_code: r.route_code,
      route_name: r.name,
      trips_count: 0,
      seats_offered: 0,
      seats_sold: 0,
      empty_seats: 0,
      load_factor_bps: 0,
      gross_fare_minor: 0,
      net_revenue_minor: 0,
      fuel_cost_minor: 0,
      maintenance_cost_minor: 0,
      stage_levy_minor: 0,
      commission_minor: 0,
      total_cost_minor: 0,
      net_profit_minor: 0,
      margin_bps: 0,
      est_empty_seat_opportunity_minor: 0,
      avg_fare_minor: 0,
    });
  }

  // Pre-compute fuel, maintenance, tyre cost per vehicle
  const fuelCostByVehicle = new Map<string, number>();
  const fuelDistByVehicle = new Map<string, number>();
  const fuelLitresByVehicle = new Map<string, number>();
  const fuelEffSamplesByVehicle = new Map<string, number[]>();
  for (const f of opts.fuel_logs) {
    fuelCostByVehicle.set(f.vehicle_id, (fuelCostByVehicle.get(f.vehicle_id) || 0) + Number(f.total_cost_minor || 0));
    fuelDistByVehicle.set(f.vehicle_id, (fuelDistByVehicle.get(f.vehicle_id) || 0) + Number(f.distance_km || 0));
    fuelLitresByVehicle.set(f.vehicle_id, (fuelLitresByVehicle.get(f.vehicle_id) || 0) + Number(f.litres_milli || 0));
    if (f.efficiency_x100 > 0) {
      const arr = fuelEffSamplesByVehicle.get(f.vehicle_id) || [];
      arr.push(Number(f.efficiency_x100));
      fuelEffSamplesByVehicle.set(f.vehicle_id, arr);
    }
    const vr = vehMap.get(f.vehicle_id);
    if (vr) {
      vr.fuel_cost_minor += Number(f.total_cost_minor || 0);
      vr.fuel_litres_milli += Number(f.litres_milli || 0);
    }
  }

  const maintCostByVehicle = new Map<string, number>();
  for (const s of opts.service_logs) {
    maintCostByVehicle.set(s.vehicle_id, (maintCostByVehicle.get(s.vehicle_id) || 0) + Number(s.total_cost_minor || 0));
    const vr = vehMap.get(s.vehicle_id);
    if (vr) vr.maintenance_cost_minor += Number(s.total_cost_minor || 0);
  }

  const tyreCostByVehicle = new Map<string, number>();
  for (const t of opts.tyres) {
    tyreCostByVehicle.set(t.vehicle_id, (tyreCostByVehicle.get(t.vehicle_id) || 0) + Number(t.purchase_cost_minor || 0));
    const vr = vehMap.get(t.vehicle_id);
    if (vr) vr.tyre_cost_minor += Number(t.purchase_cost_minor || 0);
  }

  const commByTrip = new Map<string, number>();
  for (const c of opts.commission_entries) {
    if (c.status === 'REVERSED') continue;
    commByTrip.set(c.trip_id, (commByTrip.get(c.trip_id) || 0) + Number(c.commission_minor || 0));
  }

  // Count trips per vehicle to prorate vehicle-level fuel/maint/tyre costs onto routes
  const tripCountByVehicle = new Map<string, number>();
  const tripDistByVehicle = new Map<string, number>();
  for (const tr of activeTrips) {
    tripCountByVehicle.set(tr.vehicle_id, (tripCountByVehicle.get(tr.vehicle_id) || 0) + 1);
    const route = routeById.get(tr.route_id);
    const dist =
      tr.end_odometer_km != null &&
      tr.start_odometer_km != null &&
      tr.end_odometer_km > tr.start_odometer_km
        ? tr.end_odometer_km - tr.start_odometer_km
        : Number(route?.distance_km || 0);
    tripDistByVehicle.set(tr.vehicle_id, (tripDistByVehicle.get(tr.vehicle_id) || 0) + dist);
  }

  const emptySeatTrips: FleetEmptySeatTripRow[] = [];
  let totalSeatsOffered = 0;
  let totalTicketsSold = 0;
  let totalGrossRev = 0;
  let totalNetRev = 0;
  let totalTax = 0;
  let totalStageLevy = 0;
  let totalCommission = 0;
  let totalEmptyOpportunity = 0;

  for (const tr of activeTrips) {
    const tripTickets = ticketsByTrip.get(tr.id) || [];
    const seatsTotal = Math.max(1, Number(tr.seats_total || 14));
    const seatsSold = tripTickets.length;
    const emptySeats = Math.max(0, seatsTotal - seatsSold);
    const tripGross = tripTickets.reduce((acc, t) => acc + Number(t.gross_fare_minor || 0), 0);
    const tripNet = tripTickets.reduce((acc, t) => acc + Number(t.net_fare_minor || 0), 0);
    const tripTax = tripTickets.reduce((acc, t) => acc + Number(t.tax_minor || 0), 0);
    const tripLevy = Number(tr.stage_levy_minor || 0) + Number(tr.other_expense_minor || 0);
    const tripComm = commByTrip.get(tr.id) || 0;
    const route = routeById.get(tr.route_id);
    const vehicle = vehicleById.get(tr.vehicle_id);

    const tripDistKm =
      tr.end_odometer_km != null &&
      tr.start_odometer_km != null &&
      tr.end_odometer_km > tr.start_odometer_km
        ? tr.end_odometer_km - tr.start_odometer_km
        : Number(route?.distance_km || 0);

    const avgFareMinor =
      seatsSold > 0
        ? Math.round(tripGross / seatsSold)
        : Number(route?.base_fare_minor || 0);
    const estOppMinor = emptySeats * avgFareMinor;

    totalSeatsOffered += seatsTotal;
    totalTicketsSold += seatsSold;
    totalGrossRev += tripGross;
    totalNetRev += tripNet;
    totalTax += tripTax;
    totalStageLevy += tripLevy;
    totalCommission += tripComm;
    totalEmptyOpportunity += estOppMinor;

    emptySeatTrips.push({
      trip_id: tr.id,
      trip_no: tr.trip_no,
      trip_date: tr.trip_date,
      departure_time: tr.departure_time,
      route_id: tr.route_id,
      route_name: route?.name || tr.route_id,
      reg_plate: vehicle?.reg_plate || tr.vehicle_id,
      seats_total: seatsTotal,
      seats_sold: seatsSold,
      empty_seats: emptySeats,
      load_factor_bps: Math.round((seatsSold * 10_000) / seatsTotal),
      gross_fare_minor: tripGross,
      est_empty_seat_opportunity_minor: estOppMinor,
    });

    const vr = vehMap.get(tr.vehicle_id);
    if (vr) {
      vr.trips_count += 1;
      vr.passengers_count += seatsSold;
      vr.seats_offered += seatsTotal;
      vr.total_km += tripDistKm;
      vr.revenue_net_minor += tripNet;
      vr.stage_levy_minor += tripLevy;
      vr.commission_minor += tripComm;
    }

    const rr = routeMap.get(tr.route_id);
    if (rr) {
      rr.trips_count += 1;
      rr.seats_offered += seatsTotal;
      rr.seats_sold += seatsSold;
      rr.empty_seats += emptySeats;
      rr.gross_fare_minor += tripGross;
      rr.net_revenue_minor += tripNet;
      rr.stage_levy_minor += tripLevy;
      rr.commission_minor += tripComm;
      rr.est_empty_seat_opportunity_minor += estOppMinor;

      // Allocate vehicle fuel & maintenance costs proportionally to trip distance (or trip count)
      const vehTotalDist = tripDistByVehicle.get(tr.vehicle_id) || 0;
      const vehTripCount = Math.max(1, tripCountByVehicle.get(tr.vehicle_id) || 1);
      const shareNum = vehTotalDist > 0 ? tripDistKm : 1;
      const shareDen = vehTotalDist > 0 ? vehTotalDist : vehTripCount;
      const vFuel = fuelCostByVehicle.get(tr.vehicle_id) || 0;
      const vMaint =
        (maintCostByVehicle.get(tr.vehicle_id) || 0) +
        (tyreCostByVehicle.get(tr.vehicle_id) || 0);
      rr.fuel_cost_minor += Math.round((vFuel * shareNum) / shareDen);
      rr.maintenance_cost_minor += Math.round((vMaint * shareNum) / shareDen);
    }
  }

  let totalDistanceKm = 0;
  let totalFuelCost = 0;
  let totalMaintCost = 0;
  let totalTyreCost = 0;
  let totalFuelLitresMilli = 0;

  const byVehicle: FleetVehicleEfficiencyRow[] = [];
  for (const vr of vehMap.values()) {
    const fuelOdoKm = fuelDistByVehicle.get(vr.vehicle_id) || 0;
    const effectiveKm = Math.max(vr.total_km, fuelOdoKm);
    vr.total_km = effectiveKm;
    const samples = fuelEffSamplesByVehicle.get(vr.vehicle_id) || [];
    if (samples.length > 0) {
      vr.avg_efficiency_x100 = Math.round(
        samples.reduce((a, b) => a + b, 0) / samples.length
      );
    } else if (effectiveKm > 0 && vr.fuel_litres_milli > 0) {
      vr.avg_efficiency_x100 = Math.round((effectiveKm * 100 * 1000) / vr.fuel_litres_milli);
    }
    vr.load_factor_bps =
      vr.seats_offered > 0 ? Math.round((vr.passengers_count * 10_000) / vr.seats_offered) : 0;
    vr.total_operating_cost_minor =
      vr.fuel_cost_minor +
      vr.maintenance_cost_minor +
      vr.tyre_cost_minor +
      vr.stage_levy_minor +
      vr.commission_minor;
    vr.cost_per_km_minor =
      effectiveKm > 0 ? Math.round(vr.total_operating_cost_minor / effectiveKm) : 0;
    vr.cost_per_passenger_minor =
      vr.passengers_count > 0
        ? Math.round(vr.total_operating_cost_minor / vr.passengers_count)
        : 0;
    vr.net_contribution_minor = vr.revenue_net_minor - vr.total_operating_cost_minor;

    totalDistanceKm += effectiveKm;
    totalFuelCost += vr.fuel_cost_minor;
    totalMaintCost += vr.maintenance_cost_minor;
    totalTyreCost += vr.tyre_cost_minor;
    totalFuelLitresMilli += vr.fuel_litres_milli;
    byVehicle.push(vr);
  }
  byVehicle.sort((a, b) => b.net_contribution_minor - a.net_contribution_minor);

  const byRoute: FleetRouteProfitabilityRow[] = [];
  for (const rr of routeMap.values()) {
    rr.load_factor_bps =
      rr.seats_offered > 0 ? Math.round((rr.seats_sold * 10_000) / rr.seats_offered) : 0;
    rr.total_cost_minor =
      rr.fuel_cost_minor +
      rr.maintenance_cost_minor +
      rr.stage_levy_minor +
      rr.commission_minor;
    rr.net_profit_minor = rr.net_revenue_minor - rr.total_cost_minor;
    rr.margin_bps =
      rr.net_revenue_minor > 0
        ? Math.round((rr.net_profit_minor * 10_000) / rr.net_revenue_minor)
        : 0;
    rr.avg_fare_minor =
      rr.seats_sold > 0 ? Math.round(rr.gross_fare_minor / rr.seats_sold) : 0;
    byRoute.push(rr);
  }
  byRoute.sort((a, b) => b.net_profit_minor - a.net_profit_minor);

  emptySeatTrips.sort((a, b) => b.empty_seats - a.empty_seats);

  const totalOperatingCost =
    totalFuelCost + totalMaintCost + totalTyreCost + totalStageLevy + totalCommission;
  const unverifiedRulesCount =
    opts.policies.filter((p) => p.verification_status === 'NEEDS_VERIFICATION').length +
    opts.tax_rules.filter((t) => t.verification_status === 'NEEDS_VERIFICATION').length +
    opts.commission_rules.filter((c) => c.verification_status === 'NEEDS_VERIFICATION').length;

  return {
    as_of_date: opts.as_of_date,
    total_trips: activeTrips.length,
    total_tickets_sold: totalTicketsSold,
    total_seats_offered: totalSeatsOffered,
    total_empty_seats: Math.max(0, totalSeatsOffered - totalTicketsSold),
    overall_load_factor_bps:
      totalSeatsOffered > 0 ? Math.round((totalTicketsSold * 10_000) / totalSeatsOffered) : 0,
    total_distance_km: totalDistanceKm,
    total_fuel_litres_milli: totalFuelLitresMilli,
    fleet_avg_km_per_l_x100:
      totalDistanceKm > 0 && totalFuelLitresMilli > 0
        ? Math.round((totalDistanceKm * 100 * 1000) / totalFuelLitresMilli)
        : 0,
    gross_ticket_revenue_minor: totalGrossRev,
    net_ticket_revenue_minor: totalNetRev,
    total_tax_minor: totalTax,
    total_fuel_cost_minor: totalFuelCost,
    total_maintenance_cost_minor: totalMaintCost,
    total_tyre_cost_minor: totalTyreCost,
    total_stage_levy_minor: totalStageLevy,
    total_commission_minor: totalCommission,
    total_operating_cost_minor: totalOperatingCost,
    fleet_net_profit_minor: totalNetRev - totalOperatingCost,
    cost_per_km_minor:
      totalDistanceKm > 0 ? Math.round(totalOperatingCost / totalDistanceKm) : 0,
    cost_per_passenger_minor:
      totalTicketsSold > 0 ? Math.round(totalOperatingCost / totalTicketsSold) : 0,
    est_empty_seat_opportunity_minor: totalEmptyOpportunity,
    unverified_rules_count: unverifiedRulesCount,
    alerts_expired_count: opts.alerts.filter((a) => a.severity === 'EXPIRED').length,
    alerts_due_soon_count: opts.alerts.filter((a) => a.severity === 'DUE_SOON').length,
    by_vehicle: byVehicle,
    by_route: byRoute,
    empty_seat_trips: emptySeatTrips,
  };
}
