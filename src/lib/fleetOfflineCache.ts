import {
  computeTaxSplitMinor,
  resolveEffectiveFleetPolicy,
  resolveEffectiveFleetTaxRule,
  resolveStageFareMinor,
} from '../shared/fleet/engine.ts';
import type {
  FleetBootstrapResponse,
  FleetFareBand,
  FleetOfflineBatchSyncResult,
  FleetPaymentMethod,
  OfflinePendingTicket,
} from '../shared/fleet/types.ts';

const SNAPSHOT_KEY_PREFIX = 'maze_fleet_snapshot_v1:';
const QUEUE_KEY_PREFIX = 'maze_fleet_offline_queue_v1:';

function safeStorageGet(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore quota errors cleanly
  }
}

export function saveFleetWorkspaceSnapshot(
  businessUid: string,
  snapshot: FleetBootstrapResponse
): void {
  if (!businessUid) return;
  safeStorageSet(`${SNAPSHOT_KEY_PREFIX}${businessUid}`, JSON.stringify(snapshot));
}

export function loadFleetWorkspaceSnapshot(businessUid: string): FleetBootstrapResponse | null {
  if (!businessUid) return null;
  const raw = safeStorageGet(`${SNAPSHOT_KEY_PREFIX}${businessUid}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as FleetBootstrapResponse;
  } catch {
    return null;
  }
}

export function loadOfflineTicketQueue(businessUid: string): OfflinePendingTicket[] {
  if (!businessUid) return [];
  const raw = safeStorageGet(`${QUEUE_KEY_PREFIX}${businessUid}`);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflinePendingTicket[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineTicketQueue(
  businessUid: string,
  queue: OfflinePendingTicket[]
): void {
  if (!businessUid) return;
  safeStorageSet(`${QUEUE_KEY_PREFIX}${businessUid}`, JSON.stringify(queue.slice(0, 200)));
}

export function buildProvisionalOfflineTicket(opts: {
  businessUid: string;
  workspace: FleetBootstrapResponse;
  tripId: string;
  seatNo: string;
  originStopId?: string | null;
  destinationStopId?: string | null;
  originStageName?: string;
  destinationStageName?: string;
  fareBand?: FleetFareBand;
  overrideGrossFareMinor?: number;
  passengerName: string;
  passengerPhone?: string;
  nextOfKinName?: string;
  nextOfKinPhone?: string;
  paymentMethod: FleetPaymentMethod;
  paymentRef?: string;
}): OfflinePendingTicket {
  const trip = opts.workspace.trips.find((t) => t.id === opts.tripId);
  const route = trip ? opts.workspace.routes.find((r) => r.id === trip.route_id) || null : null;
  const vehicle = trip
    ? opts.workspace.vehicles.find((v) => v.id === trip.vehicle_id) || null
    : null;
  const stops = route
    ? opts.workspace.route_stops.filter((s) => s.route_id === route.id)
    : [];

  const nowIso = new Date().toISOString();
  const entryDate = trip?.trip_date || nowIso.slice(0, 10);
  const fareBand = opts.fareBand || trip?.fare_band || 'STANDARD';
  const resolved = resolveStageFareMinor({
    business_id: opts.businessUid,
    branch_id: trip?.branch_id || 'main',
    fare_tables: opts.workspace.fare_tables,
    route,
    stops,
    origin_stop_id: opts.originStopId,
    destination_stop_id: opts.destinationStopId,
    vehicle_class: vehicle?.vehicle_class || 'MATATU_14',
    fare_band: fareBand,
    as_of_date: entryDate,
  });

  const grossFareMinor =
    opts.overrideGrossFareMinor && opts.overrideGrossFareMinor > 0
      ? Math.round(opts.overrideGrossFareMinor)
      : resolved.fare_minor;

  const defaultTaxCode =
    resolveEffectiveFleetPolicy(opts.workspace.policies, {
      business_id: opts.businessUid,
      branch_id: trip?.branch_id || 'main',
      rule_key: 'DEFAULT_TAX_CODE',
      as_of_date: entryDate,
      fallback_text: 'FLEET_PSV_EXEMPT',
    }).value_text || 'FLEET_PSV_EXEMPT';
  const taxCode =
    resolved.tax_code || (fareBand === 'PARCEL' ? 'FLEET_PARCEL_VAT' : defaultTaxCode);
  const taxRule = resolveEffectiveFleetTaxRule(opts.workspace.tax_rules, {
    business_id: opts.businessUid,
    branch_id: trip?.branch_id || 'main',
    tax_code: taxCode,
    as_of_date: entryDate,
  });
  const split = computeTaxSplitMinor({
    amount_minor: grossFareMinor,
    rate_bps: taxRule ? Number(taxRule.rate_bps || 0) : 0,
    tax_inclusive: taxRule ? Number(taxRule.tax_inclusive) !== 0 : true,
  });

  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const shortTag = uuid.replace(/-/g, '').slice(0, 5).toUpperCase();

  const origStop = opts.originStopId ? stops.find((s) => s.id === opts.originStopId) : null;
  const destStop = opts.destinationStopId
    ? stops.find((s) => s.id === opts.destinationStopId)
    : null;

  return {
    local_id: `loc_${uuid}`,
    ticket_uuid: uuid,
    provisional_ticket_no: `OFF-${nowIso.slice(2, 10).replace(/-/g, '')}-${shortTag}`,
    trip_id: opts.tripId,
    route_id: route?.id || trip?.route_id || '',
    vehicle_id: vehicle?.id || trip?.vehicle_id || '',
    origin_stop_id: opts.originStopId || null,
    destination_stop_id: opts.destinationStopId || null,
    origin_stage_name:
      opts.originStageName?.trim() || origStop?.stage_name || route?.origin_town || 'Origin',
    destination_stage_name:
      opts.destinationStageName?.trim() ||
      destStop?.stage_name ||
      route?.destination_town ||
      'Destination',
    seat_no: opts.seatNo,
    passenger_name: opts.passengerName.trim(),
    passenger_phone: opts.passengerPhone?.trim() || null,
    next_of_kin_name: opts.nextOfKinName?.trim() || null,
    next_of_kin_phone: opts.nextOfKinPhone?.trim() || null,
    fare_band: fareBand,
    gross_fare_minor: split.gross_minor,
    tax_minor: split.tax_minor,
    net_fare_minor: split.net_minor,
    tax_code: taxCode,
    payment_method: opts.paymentMethod,
    payment_ref: opts.paymentRef?.trim() || null,
    issued_at: nowIso,
    sync_status: 'PENDING',
  };
}

export function enqueueOfflineTicket(
  businessUid: string,
  ticket: OfflinePendingTicket
): OfflinePendingTicket[] {
  const current = loadOfflineTicketQueue(businessUid);
  const next = [...current.filter((item) => item.ticket_uuid !== ticket.ticket_uuid), ticket];
  saveOfflineTicketQueue(businessUid, next);
  return next;
}

export function applySyncBatchResultsToQueue(
  businessUid: string,
  results: readonly FleetOfflineBatchSyncResult[]
): OfflinePendingTicket[] {
  const byUuid = new Map(results.map((r) => [r.ticket_uuid, r]));
  const current = loadOfflineTicketQueue(businessUid);
  const remaining: OfflinePendingTicket[] = [];
  for (const item of current) {
    const res = byUuid.get(item.ticket_uuid);
    if (!res) {
      remaining.push(item);
      continue;
    }
    if (res.status === 'SYNCED') {
      continue;
    }
    remaining.push({
      ...item,
      sync_status: res.status === 'CONFLICT' ? 'CONFLICT' : 'FAILED',
      sync_error: res.error_message || res.error_code || 'Sync failed',
    });
  }
  saveOfflineTicketQueue(businessUid, remaining);
  return remaining;
}

export function removeOfflineQueuedTicket(
  businessUid: string,
  ticketUuid: string
): OfflinePendingTicket[] {
  const current = loadOfflineTicketQueue(businessUid);
  const next = current.filter((item) => item.ticket_uuid !== ticketUuid);
  saveOfflineTicketQueue(businessUid, next);
  return next;
}
