import { Allow } from '../Allow.tsx';
import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Camera,
  CheckCircle2,
  CloudOff,
  Download,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { eventsErpApi } from '../../lib/eventsErpApi.ts';
import {
  clearSyncedScansFromQueue,
  loadOfflineEventManifest,
  loadPendingCheckInQueue,
  recordLocalOfflineScan,
  saveOfflineEventManifest,
} from '../../lib/eventsOfflineCache.ts';
import { buildQrTicketPayload } from '../../shared/eventsErp/engine.ts';
import type {
  ErpEventRecord,
  EventGuestRecord,
  EventGuestRsvpStatus,
  EventGuestType,
  EventQrTicketRecord,
  EventTicketCategoryRecord,
  OfflineCheckInResult,
  OfflineCheckInScanItem,
} from '../../shared/eventsErp/types.ts';

interface OfflineQrCheckInPanelProps {
  sessionToken: string;
  businessUid: string;
  event: ErpEventRecord | null;
  categories: EventTicketCategoryRecord[];
  tickets: EventQrTicketRecord[];
  guests: EventGuestRecord[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onReloadBootstrap: () => Promise<void>;
}

interface NativeQrDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

export const OfflineQrCheckInPanel: React.FC<OfflineQrCheckInPanelProps> = ({
  sessionToken,
  businessUid,
  event,
  categories,
  tickets,
  guests,
  isReadOnlyRole = false,
  onNotify,
  onReloadBootstrap,
}) => {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [scanInput, setScanInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [operatorName, setOperatorName] = useState('Gate Staff');
  const [lastResult, setLastResult] = useState<OfflineCheckInResult | null>(null);
  const [pendingQueue, setPendingQueue] = useState<OfflineCheckInScanItem[]>(() =>
    loadPendingCheckInQueue(businessUid)
  );
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [cachedTickets, setCachedTickets] = useState<EventQrTicketRecord[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [downloadingManifest, setDownloadingManifest] = useState(false);

  // QR Camera Scanner state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraErr, setCameraErr] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  // QR Pass Preview Modal
  const [previewTicket, setPreviewTicket] = useState<EventQrTicketRecord | null>(null);
  const [previewQrDataUrl, setPreviewQrDataUrl] = useState<string>('');

  // Guest List Form
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestType, setGuestType] = useState<EventGuestType>('VIP');
  const [guestZone, setGuestZone] = useState('VIP Lounge');
  const [guestPlusOnes, setGuestPlusOnes] = useState('0');
  const [guestDietary, setGuestDietary] = useState('');
  const [savingGuest, setSavingGuest] = useState(false);

  const eventId = event?.id || '';
  const categoryNameMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  // Hydrate offline manifest from localStorage whenever event changes
  useEffect(() => {
    if (!eventId) {
      setCachedAt(null);
      setCachedTickets([]);
      return;
    }
    const existing = loadOfflineEventManifest(businessUid, eventId);
    if (existing) {
      setCachedAt(existing.downloaded_at);
      setCachedTickets(existing.tickets);
    } else {
      setCachedAt(null);
      setCachedTickets([]);
    }
    setPendingQueue(loadPendingCheckInQueue(businessUid));
  }, [businessUid, eventId]);

  const effectiveTickets = useMemo(() => {
    if (!eventId) return [];
    const serverTickets = tickets.filter((t) => t.event_id === eventId);
    if (cachedTickets.length === 0) return serverTickets;
    // Merge: keep locally checked-in status if pending in offline queue
    const localMap = new Map(cachedTickets.map((t) => [t.id, t]));
    const merged: EventQrTicketRecord[] = serverTickets.map((st) => {
      const lt = localMap.get(st.id);
      if (lt && lt.status === 'CHECKED_IN' && st.status === 'VALID') {
        return lt;
      }
      return st;
    });
    const mergedIds = new Set(merged.map((t) => t.id));
    for (const lt of cachedTickets) {
      if (!mergedIds.has(lt.id)) merged.push(lt);
    }
    return merged;
  }, [cachedTickets, eventId, tickets]);

  const eventGuests = useMemo(
    () => (eventId ? guests.filter((g) => g.event_id === eventId) : []),
    [eventId, guests]
  );

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return effectiveTickets;
    return effectiveTickets.filter(
      (t) =>
        t.ticket_code.toLowerCase().includes(q) ||
        t.holder_name.toLowerCase().includes(q) ||
        (t.holder_phone || '').toLowerCase().includes(q) ||
        (t.seat_label || '').toLowerCase().includes(q)
    );
  }, [effectiveTickets, searchQuery]);

  const gateStats = useMemo(() => {
    const totalValidOrChecked = effectiveTickets.filter(
      (t) => t.status === 'VALID' || t.status === 'CHECKED_IN'
    ).length;
    const checkedIn = effectiveTickets.filter((t) => t.status === 'CHECKED_IN').length;
    const refunded = effectiveTickets.filter((t) => t.status === 'REFUNDED').length;
    const guestsChecked = eventGuests.filter((g) => Boolean(g.checked_in)).length;
    return {
      totalValidOrChecked,
      checkedIn,
      remaining: Math.max(0, totalValidOrChecked - checkedIn),
      refunded,
      guestsCount: eventGuests.length,
      guestsChecked,
    };
  }, [effectiveTickets, eventGuests]);

  const handleDownloadManifest = useCallback(async () => {
    if (!event) return;
    setDownloadingManifest(true);
    try {
      const res = await eventsErpApi.fetchCheckInManifest(sessionToken, event.id);
      const manifest = {
        event_id: event.id,
        event_title: event.title,
        event_date: event.event_date,
        venue: event.venue,
        downloaded_at: res.downloaded_at,
        categories: res.categories,
        tickets: res.tickets,
        guests: res.guests,
      };
      saveOfflineEventManifest(businessUid, manifest);
      setCachedAt(res.downloaded_at);
      setCachedTickets(res.tickets);
      onNotify(`Cached ${res.tickets.length} QR pass(es) for offline gate scanning.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to download offline manifest', 'err');
    } finally {
      setDownloadingManifest(false);
    }
  }, [businessUid, event, onNotify, sessionToken]);

  const handleSyncQueue = useCallback(async () => {
    const queue = loadPendingCheckInQueue(businessUid);
    if (queue.length === 0) return;
    setSyncing(true);
    try {
      const res = await eventsErpApi.syncCheckIns(sessionToken, { scans: queue });
      const nextQueue = clearSyncedScansFromQueue(
        businessUid,
        queue.map((q) => q.idempotency_key)
      );
      setPendingQueue(nextQueue);
      await onReloadBootstrap();
      if (event) {
        const refreshed = await eventsErpApi
          .fetchCheckInManifest(sessionToken, event.id)
          .catch(() => null);
        if (refreshed) {
          saveOfflineEventManifest(businessUid, {
            event_id: event.id,
            event_title: event.title,
            event_date: event.event_date,
            venue: event.venue,
            downloaded_at: refreshed.downloaded_at,
            categories: refreshed.categories,
            tickets: refreshed.tickets,
            guests: refreshed.guests,
          });
          setCachedAt(refreshed.downloaded_at);
          setCachedTickets(refreshed.tickets);
        }
      }
      onNotify(`Synced ${res.results.length} gate scan(s) (${res.checked_in_count} new check-ins).`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Sync deferred — scans safely stored offline.',
        'err'
      );
    } finally {
      setSyncing(false);
    }
  }, [businessUid, event, onNotify, onReloadBootstrap, sessionToken]);

  // Network listeners + auto-sync when connection returns
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (loadPendingCheckInQueue(businessUid).length > 0) {
        void handleSyncQueue();
      }
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [businessUid, handleSyncQueue]);

  const processScan = useCallback(
    async (rawCode: string) => {
      if (!event || !rawCode.trim()) return;
      // Make sure manifest exists locally even if user didn't click Download first
      if (!loadOfflineEventManifest(businessUid, event.id) && effectiveTickets.length > 0) {
        saveOfflineEventManifest(businessUid, {
          event_id: event.id,
          event_title: event.title,
          event_date: event.event_date,
          venue: event.venue,
          downloaded_at: new Date().toISOString(),
          categories,
          tickets: effectiveTickets,
          guests: eventGuests,
        });
      }

      const localOutcome = recordLocalOfflineScan({
        businessId: businessUid,
        eventId: event.id,
        scanInput: rawCode,
        operatorName,
        fallbackTickets: effectiveTickets,
      });

      setLastResult(localOutcome.result);
      if (localOutcome.manifest) {
        setCachedTickets(localOutcome.manifest.tickets);
        setCachedAt(localOutcome.manifest.downloaded_at);
      }
      setPendingQueue(localOutcome.queue);
      setScanInput('');

      // If online and a new scan was queued, immediately sync in background
      if (isOnline && localOutcome.queued) {
        void handleSyncQueue();
      }
    },
    [
      businessUid,
      categories,
      effectiveTickets,
      event,
      eventGuests,
      handleSyncQueue,
      isOnline,
      operatorName,
    ]
  );

  // Stop camera helper
  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (!cameraOpen) {
      stopCamera();
      setCameraErr('');
      return;
    }
    let cancelled = false;

    async function startQrCamera() {
      const win = window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => NativeQrDetector;
      };
      if (!win.BarcodeDetector || !navigator.mediaDevices?.getUserMedia) {
        setCameraErr(
          'Live QR camera detector is unavailable on this browser. Use a USB QR scanner or type the ticket code below (works 100% offline).'
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const detector = new win.BarcodeDetector({ formats: ['qr_code', 'code_128'] });
        let lastTs = 0;
        const scanLoop = async (ts: number) => {
          if (cancelled) return;
          if (ts - lastTs >= 320 && videoRef.current && videoRef.current.readyState >= 2) {
            lastTs = ts;
            try {
              const hits = await detector.detect(videoRef.current);
              const val = hits.find((h) => Boolean(h.rawValue))?.rawValue;
              if (val) {
                setCameraOpen(false);
                stopCamera();
                await processScan(val);
                return;
              }
            } catch {
              // ignore frame errors
            }
          }
          rafRef.current = requestAnimationFrame(scanLoop);
        };
        rafRef.current = requestAnimationFrame(scanLoop);
      } catch {
        if (!cancelled) {
          setCameraErr('Camera permission denied. Enter the ticket code manually below.');
        }
      }
    }

    void startQrCamera();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [cameraOpen, processScan, stopCamera]);

  // Render QR Pass image when previewTicket changes
  useEffect(() => {
    if (!previewTicket) {
      setPreviewQrDataUrl('');
      return;
    }
    const payload = buildQrTicketPayload(previewTicket);
    void QRCode.toDataURL(payload, { width: 260, margin: 2 })
      .then((url) => setPreviewQrDataUrl(url))
      .catch(() => setPreviewQrDataUrl(''));
  }, [previewTicket]);

  const handleSaveGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!event || !guestName.trim()) return;
    setSavingGuest(true);
    try {
      await eventsErpApi.saveGuest(sessionToken, {
        event_id: event.id,
        full_name: guestName.trim(),
        phone: guestPhone.trim() || undefined,
        guest_type: guestType,
        table_or_zone: guestZone.trim() || undefined,
        plus_ones: Math.max(0, Number(guestPlusOnes) || 0),
        rsvp_status: 'CONFIRMED',
        dietary_notes: guestDietary.trim() || undefined,
      });
      setGuestName('');
      setGuestPhone('');
      setGuestPlusOnes('0');
      setGuestDietary('');
      await onReloadBootstrap();
      onNotify('Guest added to event guest list.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save guest', 'err');
    } finally {
      setSavingGuest(false);
    }
  };

  const handleToggleGuestCheckIn = async (g: EventGuestRecord) => {
    try {
      await eventsErpApi.saveGuest(sessionToken, {
        id: g.id,
        event_id: g.event_id,
        full_name: g.full_name,
        guest_type: g.guest_type,
        rsvp_status: g.rsvp_status,
        checked_in: !g.checked_in,
      });
      await onReloadBootstrap();
      onNotify(!g.checked_in ? `${g.full_name} checked in.` : `${g.full_name} check-in reverted.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Guest check-in update failed', 'err');
    }
  };

  const handleRsvpChange = async (g: EventGuestRecord, nextRsvp: EventGuestRsvpStatus) => {
    try {
      await eventsErpApi.saveGuest(sessionToken, {
        id: g.id,
        event_id: g.event_id,
        full_name: g.full_name,
        guest_type: g.guest_type,
        rsvp_status: nextRsvp,
        checked_in: Boolean(g.checked_in),
      });
      await onReloadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update RSVP', 'err');
    }
  };

  if (!event) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        Create or select an event above to open the Offline QR Check-In Gate &amp; Guest List.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Gate Connectivity & Offline Manifest Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold ${
                isOnline
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-amber-50 text-amber-900 border border-amber-300'
              }`}
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {isOnline ? 'Online Gate Mode' : 'Offline Gate Mode Active'}
            </span>
            <span className="text-xs text-slate-600">
              {cachedAt
                ? `Offline manifest cached (${cachedTickets.length} passes · ${cachedAt.slice(0, 16).replace('T', ' ')})`
                : 'Manifest not cached yet — download before heading to low-signal venues'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Scans verify instantly against local passes even with zero internet, prevent duplicate entry, and queue idempotently for sync.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadManifest()}
            disabled={downloadingManifest}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            {downloadingManifest ? 'Caching...' : 'Cache Offline Passes'}
          </button>
          <Allow need="sales.create"><button
            type="button"
            onClick={() => void handleSyncQueue()}
            disabled={syncing || pendingQueue.length === 0 || !isOnline}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-semibold"
          >
            {syncing ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudOff className="w-3.5 h-3.5" />
            )}
            Sync Queue ({pendingQueue.length})
          </button></Allow>
        </div>
      </div>

      {/* Gate KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs tabular-nums">
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <p className="text-slate-500 font-medium">Valid Issued Passes</p>
          <p className="text-xl font-extrabold text-slate-900 mt-1">{gateStats.totalValidOrChecked}</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
          <p className="text-emerald-800 font-medium">Checked In</p>
          <p className="text-xl font-extrabold text-emerald-800 mt-1">{gateStats.checkedIn}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5">
          <p className="text-slate-500 font-medium">Awaiting Gate</p>
          <p className="text-xl font-extrabold text-slate-900 mt-1">{gateStats.remaining}</p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3.5">
          <p className="text-rose-800 font-medium">Refunded / Blocked</p>
          <p className="text-xl font-extrabold text-rose-800 mt-1">{gateStats.refunded}</p>
        </div>
        <div className="rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] p-3.5">
          <p className="text-[var(--maze-text)] font-medium">Guest List Checked</p>
          <p className="text-xl font-extrabold text-[var(--maze-text)] mt-1">
            {gateStats.guestsChecked} / {gateStats.guestsCount}
          </p>
        </div>
      </div>

      {/* Two-Column Gate Scanner + VIP Guest List */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: QR Scanner & Ticket Registry */}
        <div className="xl:col-span-7 space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <QrCode className="w-4 h-4 text-[#A21CAF]" />
                QR Gate Scanner — {event.title}
              </h3>
              <button
                type="button"
                onClick={() => setCameraOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#A21CAF] hover:bg-[#86198F] text-white text-xs font-semibold"
              >
                <Camera className="w-3.5 h-3.5" />
                {cameraOpen ? 'Stop Camera' : 'Scan QR Camera'}
              </button>
            </div>

            {cameraOpen && (
              <div className="rounded-xl border border-slate-200 bg-slate-950 overflow-hidden p-3 space-y-2">
                {cameraErr ? (
                  <p className="text-xs text-amber-300">{cameraErr}</p>
                ) : (
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="w-full max-h-60 rounded-lg object-cover"
                  />
                )}
              </div>
            )}

            <Allow need="sales.create"><form
              onSubmit={(e) => {
                e.preventDefault();
                void processScan(scanInput);
              }}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2"
            >
              <input
                type="text"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder="Scan QR payload (MAZE_EVT|v1|...) or enter ticket code..."
                className="sm:col-span-7 px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
              />
              <input
                type="text"
                value={operatorName}
                onChange={(e) => setOperatorName(e.target.value)}
                placeholder="Gate Staff"
                className="sm:col-span-3 px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <button
                type="submit"
                disabled={isReadOnlyRole || !scanInput.trim()}
                className="sm:col-span-2 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold"
              >
                Verify
              </button>
            </form></Allow>

            {lastResult && (
              <div
                className={`rounded-xl border p-3.5 flex items-start gap-3 text-xs ${
                  lastResult.outcome === 'CHECKED_IN'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                    : lastResult.outcome === 'ALREADY_CHECKED_IN'
                      ? 'border-amber-300 bg-amber-50 text-amber-950'
                      : 'border-rose-300 bg-rose-50 text-rose-950'
                }`}
              >
                {lastResult.outcome === 'CHECKED_IN' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                ) : lastResult.outcome === 'ALREADY_CHECKED_IN' ? (
                  <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-700 shrink-0" />
                )}
                <div className="space-y-0.5">
                  <p className="font-bold">
                    {lastResult.outcome.replace(/_/g, ' ')}
                    {lastResult.ticket_code ? ` · ${lastResult.ticket_code}` : ''}
                    {lastResult.holder_name ? ` — ${lastResult.holder_name}` : ''}
                  </p>
                  <p>{lastResult.message}</p>
                </div>
              </div>
            )}
          </section>

          {/* Issued QR Passes Table */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Issued QR Tickets ({filteredTickets.length})
              </h4>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search code, holder, phone..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                />
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[380px]">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                  <tr>
                    <th className="py-2 px-3 text-left font-semibold">Ticket Code</th>
                    <th className="py-2 px-3 text-left font-semibold">Holder</th>
                    <th className="py-2 px-3 text-left font-semibold">Tier</th>
                    <th className="py-2 px-3 text-left font-semibold">Status</th>
                    <th className="py-2 px-3 text-right font-semibold">Gate Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTickets.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        No QR passes issued for this event yet. Sell tickets in the Tickets tab.
                      </td>
                    </tr>
                  ) : (
                    filteredTickets.slice(0, 120).map((tk) => (
                      <tr key={tk.id}>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                          {tk.ticket_code}
                          {tk.seat_label ? (
                            <span className="block text-[10px] font-normal text-slate-500">
                              {tk.seat_label}
                            </span>
                          ) : null}
                        </td>
                        <td className="py-2 px-3 text-slate-800">
                          {tk.holder_name}
                          {tk.holder_phone ? (
                            <span className="block text-[10px] text-slate-500">{tk.holder_phone}</span>
                          ) : null}
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {categoryNameMap.get(tk.category_id) || 'Ticket'}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${
                              tk.status === 'CHECKED_IN'
                                ? 'bg-emerald-100 text-emerald-800'
                                : tk.status === 'VALID'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {tk.status}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPreviewTicket(tk)}
                            className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                          >
                            QR Pass
                          </button>
                          {tk.status === 'VALID' && !isReadOnlyRole && (
                            <Allow need="sales.create"><button
                              type="button"
                              onClick={() => void processScan(tk.ticket_code)}
                              className="px-2 py-1 rounded bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[11px] font-semibold"
                            >
                              Admit
                            </button></Allow>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        {/* Right: VIP / Speaker / Comp Guest List */}
        <div className="xl:col-span-5 space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#A21CAF]" />
              VIP, Speaker &amp; Comp Guest List
            </h3>

            {!isReadOnlyRole && (
              <Allow need="sales.create"><form onSubmit={handleSaveGuest} className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <input
                  type="text"
                  required
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Guest Full Name *"
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <input
                  type="text"
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  placeholder="Phone (e.g. 0712...)"
                  className="px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <MazeSelect
                  value={guestType}
                  onChange={(e) => setGuestType(e.target.value as EventGuestType)}
                  className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="VIP">VIP</option>
                  <option value="SPEAKER">Speaker / Artist</option>
                  <option value="SPONSOR_GUEST">Sponsor Guest</option>
                  <option value="MEDIA">Media / Press</option>
                  <option value="COMP">Complimentary</option>
                  <option value="TICKET_HOLDER">Ticket Holder</option>
                </MazeSelect>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={guestZone}
                    onChange={(e) => setGuestZone(e.target.value)}
                    placeholder="Table / Zone"
                    className="px-2.5 py-2 rounded-lg border border-slate-300"
                  />
                  <input
                    type="number"
                    min="0"
                    max="20"
                    value={guestPlusOnes}
                    onChange={(e) => setGuestPlusOnes(e.target.value)}
                    placeholder="+1s"
                    className="px-2.5 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <input
                  type="text"
                  value={guestDietary}
                  onChange={(e) => setGuestDietary(e.target.value)}
                  placeholder="Dietary / Accessibility / Notes"
                  className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300"
                />
                <button
                  type="submit"
                  disabled={savingGuest}
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#A21CAF] hover:bg-[#86198F] text-white font-bold"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {savingGuest ? 'Saving...' : 'Add Guest to List'}
                </button>
              </form></Allow>
            )}

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-[380px] overflow-y-auto">
              {eventGuests.length === 0 ? (
                <p className="p-5 text-center text-xs text-slate-500">
                  No VIP or RSVP guests added yet.
                </p>
              ) : (
                eventGuests.map((g) => (
                  <div key={g.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-slate-900 truncate">{g.full_name}</span>
                        <span className="px-1.5 py-0.5 rounded bg-[var(--maze-surface-muted)] text-[var(--maze-text)] text-[10px] font-bold">
                          {g.guest_type}
                        </span>
                        {g.plus_ones > 0 && (
                          <span className="text-[10px] text-slate-500">+{g.plus_ones}</span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">
                        {[g.table_or_zone, g.phone, g.dietary_notes].filter(Boolean).join(' · ') || 'General RSVP'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <MazeSelect
                        disabled={isReadOnlyRole}
                        value={g.rsvp_status}
                        onChange={(e) =>
                          void handleRsvpChange(g, e.target.value as EventGuestRsvpStatus)
                        }
                        className="px-1.5 py-1 rounded border border-slate-200 text-[11px] bg-white"
                      >
                        <option value="CONFIRMED">Confirmed</option>
                        <option value="INVITED">Invited</option>
                        <option value="WAITLIST">Waitlist</option>
                        <option value="DECLINED">Declined</option>
                      </MazeSelect>
                      <Allow need="sales.create"><button
                        type="button"
                        disabled={isReadOnlyRole}
                        onClick={() => void handleToggleGuestCheckIn(g)}
                        className={`px-2.5 py-1 rounded text-[11px] font-bold ${
                          g.checked_in
                            ? 'bg-emerald-600 text-white'
                            : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {g.checked_in ? 'Checked In' : 'Check In'}
                      </button></Allow>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>

      {/* QR Pass Modal */}
      {previewTicket && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setPreviewTicket(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-[#4A044E] text-white">
              <div>
                <p className="text-xs font-semibold text-[var(--maze-text-muted)]">{event.title}</p>
                <h4 className="text-sm font-extrabold">
                  {categoryNameMap.get(previewTicket.category_id) || 'Event Pass'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTicket(null)}
                className="p-1 rounded hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 flex flex-col items-center text-center space-y-3">
              {previewQrDataUrl ? (
                <img
                  src={previewQrDataUrl}
                  alt={`QR Pass ${previewTicket.ticket_code}`}
                  className="w-52 h-52 border border-slate-200 rounded-lg p-2 bg-white"
                />
              ) : (
                <div className="w-52 h-52 border border-slate-200 rounded-lg flex items-center justify-center text-xs text-slate-400">
                  Generating QR...
                </div>
              )}
              <div className="space-y-0.5 text-xs">
                <p className="font-mono text-sm font-extrabold text-slate-900">
                  {previewTicket.ticket_code}
                </p>
                <p className="font-semibold text-slate-800">{previewTicket.holder_name}</p>
                <p className="text-slate-500">
                  {event.event_date} · {event.start_time} · {event.venue}
                </p>
                {previewTicket.seat_label && (
                  <p className="text-[var(--maze-text)] font-semibold">{previewTicket.seat_label}</p>
                )}
              </div>
              {previewQrDataUrl && (
                <a
                  href={previewQrDataUrl}
                  download={`${previewTicket.ticket_code}.png`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#A21CAF] hover:bg-[#86198F] text-white text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download QR Pass PNG
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
