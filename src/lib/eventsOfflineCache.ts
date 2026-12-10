import { evaluateOfflineQrCheckIns } from '../shared/eventsErp/engine.ts';
import type {
  EventGuestRecord,
  EventQrTicketRecord,
  EventTicketCategoryRecord,
  OfflineCheckInResult,
  OfflineCheckInScanItem,
} from '../shared/eventsErp/types.ts';

export interface OfflineEventManifest {
  event_id: string;
  event_title: string;
  event_date: string;
  venue: string;
  downloaded_at: string;
  categories: EventTicketCategoryRecord[];
  tickets: EventQrTicketRecord[];
  guests: EventGuestRecord[];
}

function manifestKey(businessId: string, eventId: string): string {
  return `maze_evt_manifest_${businessId}_${eventId}`;
}

function queueKey(businessId: string): string {
  return `maze_evt_checkin_queue_${businessId}`;
}

function deviceKey(): string {
  const k = 'maze_evt_gate_device_id';
  try {
    const existing = localStorage.getItem(k);
    if (existing) return existing;
    const generated = `gate_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(k, generated);
    return generated;
  } catch {
    return 'gate_browser';
  }
}

export function getGateDeviceId(): string {
  return deviceKey();
}

export function saveOfflineEventManifest(
  businessId: string,
  manifest: OfflineEventManifest
): void {
  try {
    localStorage.setItem(manifestKey(businessId, manifest.event_id), JSON.stringify(manifest));
  } catch {
    // Ignore quota errors
  }
}

export function loadOfflineEventManifest(
  businessId: string,
  eventId: string
): OfflineEventManifest | null {
  try {
    const raw = localStorage.getItem(manifestKey(businessId, eventId));
    if (!raw) return null;
    return JSON.parse(raw) as OfflineEventManifest;
  } catch {
    return null;
  }
}

export function loadPendingCheckInQueue(businessId: string): OfflineCheckInScanItem[] {
  try {
    const raw = localStorage.getItem(queueKey(businessId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineCheckInScanItem[]) : [];
  } catch {
    return [];
  }
}

export function savePendingCheckInQueue(
  businessId: string,
  queue: readonly OfflineCheckInScanItem[]
): void {
  try {
    localStorage.setItem(queueKey(businessId), JSON.stringify(queue));
  } catch {
    // ignore
  }
}

export function clearSyncedScansFromQueue(
  businessId: string,
  syncedKeys: readonly string[]
): OfflineCheckInScanItem[] {
  const keySet = new Set(syncedKeys);
  const next = loadPendingCheckInQueue(businessId).filter(
    (item) => !keySet.has(item.idempotency_key)
  );
  savePendingCheckInQueue(businessId, next);
  return next;
}

/**
 * Applies a scan immediately against the cached offline manifest (zero network required)
 * and enqueues it for guaranteed idempotent sync when online.
 */
export function recordLocalOfflineScan(opts: {
  businessId: string;
  eventId: string;
  scanInput: string;
  operatorName?: string;
  fallbackTickets?: readonly EventQrTicketRecord[];
}): {
  result: OfflineCheckInResult;
  queued: boolean;
  manifest: OfflineEventManifest | null;
  queue: OfflineCheckInScanItem[];
} {
  const existingManifest = loadOfflineEventManifest(opts.businessId, opts.eventId);
  const sourceTickets =
    existingManifest?.tickets && existingManifest.tickets.length > 0
      ? existingManifest.tickets
      : opts.fallbackTickets || [];

  const scanItem: OfflineCheckInScanItem = {
    idempotency_key: `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    event_id: opts.eventId,
    scan_input: opts.scanInput.trim(),
    scanned_at: new Date().toISOString(),
    device_id: deviceKey(),
    operator_name: opts.operatorName || 'Gate Staff',
  };

  const evaluated = evaluateOfflineQrCheckIns(sourceTickets, [scanItem]);
  const res = evaluated.results[0] || {
    idempotency_key: scanItem.idempotency_key,
    ticket_id: null,
    ticket_code: null,
    holder_name: null,
    category_id: null,
    outcome: 'NOT_FOUND',
    message: 'Ticket not found in offline cache.',
    checked_in_at: null,
  };

  let updatedManifest = existingManifest;
  if (existingManifest) {
    updatedManifest = {
      ...existingManifest,
      tickets: evaluated.updated_tickets,
    };
    saveOfflineEventManifest(opts.businessId, updatedManifest);
  }

  let queue = loadPendingCheckInQueue(opts.businessId);
  let queued = false;
  if (res.outcome === 'CHECKED_IN' || res.outcome === 'NOT_FOUND') {
    // Queue newly checked-in passes (or unknown passes in case a fresh online sale occurred after last cache sync)
    queue = [...queue, scanItem];
    savePendingCheckInQueue(opts.businessId, queue);
    queued = true;
  }

  return {
    result: res,
    queued,
    manifest: updatedManifest,
    queue,
  };
}
