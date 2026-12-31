import { MazeSelect } from './MazeSelect.tsx';
import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  Clock,
  Info,
  MapPin,
  Plus,
  Ticket,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { getAppPlatform } from '../lib/appPlatform.ts';
import { KENYA_COUNTIES } from '../shared/kenyaLocations.ts';
import { formatKes } from '../shared/summaryCore.ts';
import type { EventCategory, LocalEvent } from '../shared/types.ts';
import { SponsoredSlotStrip } from './adMarketplace/SponsoredSlotStrip.tsx';

interface EventsSectionProps {
  events: LocalEvent[];
  token: string | null;
  userUid?: string;
  username?: string;
  userAdmin?: boolean;
  isAuthenticated: boolean;
  defaultCounty?: string;
  compact?: boolean;
  accent?: 'blue' | 'green' | 'neutral';
  onEventsUpdated: (next: LocalEvent[]) => void;
  onRequireAuth?: () => void;
}

const EVENT_CATEGORIES: EventCategory[] = [
  'Market & Pop-Up',
  'Community & Charity',
  'Sports & Fitness',
  'Music & Culture',
  'Tech & Business',
  'Family & Church',
];

export const EventsSection: React.FC<EventsSectionProps> = ({
  events,
  token,
  userUid,
  username,
  userAdmin = false,
  isAuthenticated,
  defaultCounty = 'Nairobi',
  compact = false,
  accent = 'blue',
  onEventsUpdated,
  onRequireAuth,
}) => {
  const platform = getAppPlatform();
  const isStoreShell = platform === 'android_twa' || platform === 'windows';
  const [countyFilter, setCountyFilter] = useState<string>('All');
  const [modalOpen, setModalOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<EventCategory>('Market & Pop-Up');
  const [county, setCounty] = useState<string>(
    KENYA_COUNTIES.some((c) => c.name.toLowerCase() === defaultCounty.toLowerCase())
      ? defaultCounty
      : 'Nairobi'
  );
  const [venue, setVenue] = useState('');
  const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [eventTime, setEventTime] = useState('10:00');
  const [entryFee, setEntryFee] = useState('0');
  const [eventType, setEventType] = useState('');
  const [totalSeats, setTotalSeats] = useState('');
  const [dressCode, setDressCode] = useState('');
  const [organizerName, setOrganizerName] = useState(username || '');
  const [description, setDescription] = useState('');
  const [wantBoost, setWantBoost] = useState(false);
  const [mpesaPhone, setMpesaPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const [ticketModalEvent, setTicketModalEvent] = useState<LocalEvent | null>(null);
  const [ticketSoldInput, setTicketSoldInput] = useState('0');
  const [ticketBusy, setTicketBusy] = useState(false);
  const [ticketErr, setTicketErr] = useState('');
  const [detailEvent, setDetailEvent] = useState<LocalEvent | null>(null);

  const parsedSeats = Math.max(0, Math.round(Number(totalSeats) || 0));
  const parsedFee = Math.max(0, Math.round(Number(entryFee) || 0));
  const estimatedEarningsKes = parsedSeats * parsedFee;

  const filteredEvents = useMemo(() => {
    return events.filter(
      (ev) => countyFilter === 'All' || ev.county.toLowerCase() === countyFilter.toLowerCase()
    );
  }, [events, countyFilter]);

  const isGreen = accent === 'green';
  const primaryBtn = accent === 'neutral'
    ? 'bg-[#141414] hover:bg-black/90 text-white dark:bg-white dark:text-[#141414]'
    : isGreen
      ? 'bg-[#2EAB48] hover:bg-[#248F3B] text-white'
      : 'bg-[#1F5FCF] hover:bg-[#194EB0] text-white';

  const openPostModal = () => {
    if (!isAuthenticated) {
      onRequireAuth?.();
      return;
    }
    setErr('');
    setStatusMsg('');
    if (!organizerName && username) setOrganizerName(username);
    setModalOpen(true);
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteEvent(token, id);
      onEventsUpdated(events.filter((e) => e.id !== id));
    } catch {
      // ignore error
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setStatusMsg('');
    setBusy(true);
    try {
      const payload = {
        title: title.trim(),
        category,
        county,
        venue: venue.trim(),
        event_date: eventDate,
        event_time: eventTime.trim() || '10:00',
        entry_fee_kes: parsedFee,
        ...(eventType.trim() ? { event_type: eventType.trim() } : {}),
        ...(dressCode.trim() ? { dress_code: dressCode.trim() } : {}),
        ...(parsedSeats > 0 ? { total_seats: parsedSeats } : {}),
        description: description.trim(),
        organizer_name: organizerName.trim() || username || 'Community Organizer',
      };

      if (wantBoost && !isStoreShell) {
        const res = await api.requestEventFeature(token, {
          ...payload,
          phone: mpesaPhone.trim(),
        });
        const nextList = [res.event, ...events.filter((ev) => ev.id !== res.event.id)];
        onEventsUpdated(nextList);
        setStatusMsg(res.customer_message || 'STK Push sent. Waiting for M-Pesa confirmation...');

        // Poll up to 8 times cleanly
        let attempts = 0;
        const timer = setInterval(async () => {
          attempts += 1;
          try {
            const st = await api.getEventStatus(token, res.event.id);
            if (st.event?.is_featured) {
              clearInterval(timer);
              onEventsUpdated([st.event, ...events.filter((ev) => ev.id !== st.event!.id)]);
              setStatusMsg('Confirmed! Your event is now Featured at the top of its county.');
              setBusy(false);
            } else if (st.payment?.status === 'failed' || attempts >= 8) {
              clearInterval(timer);
              setBusy(false);
            }
          } catch {
            if (attempts >= 8) {
              clearInterval(timer);
              setBusy(false);
            }
          }
        }, 3000);
        return;
      }

      const res = await api.saveEvent(token, payload);
      onEventsUpdated([res.event, ...events.filter((ev) => ev.id !== res.event.id)]);
      setModalOpen(false);
      setTitle('');
      setVenue('');
      setDescription('');
      setEntryFee('0');
      setEventType('');
      setTotalSeats('');
      setDressCode('');
      setWantBoost(false);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to save event');
    } finally {
      setBusy(false);
    }
  };

  const openTicketModal = (ev: LocalEvent) => {
    setTicketModalEvent(ev);
    setTicketSoldInput(String(ev.tickets_sold || 0));
    setTicketErr('');
  };

  const handleSaveTickets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketModalEvent) return;
    setTicketErr('');
    setTicketBusy(true);
    try {
      const cap = Math.max(0, Number(ticketModalEvent.total_seats || 0));
      const nextSold = Math.max(
        0,
        cap > 0 ? Math.min(cap, Math.round(Number(ticketSoldInput) || 0)) : Math.round(Number(ticketSoldInput) || 0)
      );
      const res = await api.logEventTickets(token, ticketModalEvent.id, {
        tickets_sold: nextSold,
      });
      onEventsUpdated(
        events.map((item) => (item.id === res.event.id ? res.event : item))
      );
      setTicketModalEvent(null);
    } catch (error) {
      setTicketErr(error instanceof Error ? error.message : 'Unable to update sold tickets');
    } finally {
      setTicketBusy(false);
    }
  };

  return (
    <section className="space-y-3" aria-label="Local Community Events">
      <div className="bento-glass p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-[var(--maze-text)] flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[var(--maze-accent)]" />
              {compact ? 'Upcoming Local Events' : 'Local Events & Community Happenings'}
            </h3>
            <p className="text-xs text-[var(--maze-text-muted)]">
              Free community listings across all 47 Kenyan counties.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <MazeSelect
              value={countyFilter}
              onChange={(e) => setCountyFilter(e.target.value)}
              aria-label="Filter events by county"
              className="px-3 py-1.5 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-medium text-[var(--maze-text)] min-h-[36px]"
            >
              <option value="All">All 47 Counties</option>
              {KENYA_COUNTIES.map((c) => (
                <option key={c.code} value={c.name}>
                  {c.name}
                </option>
              ))}
            </MazeSelect>

            <button
              type="button"
              onClick={openPostModal}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold min-h-[36px] transition-colors ${primaryBtn}`}
            >
              <Plus className="w-3.5 h-3.5" />
              Post Event
            </button>
          </div>
        </div>

        <SponsoredSlotStrip
          slot="featured_event_slot"
          surface="consumer_events"
          county={countyFilter !== 'All' ? countyFilter : undefined}
          heading="Promoted Events"
        />

        {filteredEvents.length === 0 ? (
          <div className="rounded-2xl border border-[var(--maze-border)]/80 bg-[var(--maze-surface)] p-4 text-xs text-[var(--maze-text-muted)] flex items-center justify-between gap-3">
            <span>
              No upcoming events in {countyFilter === 'All' ? 'Kenya' : `${countyFilter} County`} yet.
            </span>
            <button
              type="button"
              onClick={openPostModal}
              className="text-xs font-bold text-[#1F5FCF] hover:underline shrink-0"
            >
              + Post the first event
            </button>
          </div>
        ) : (
          <div className="maze-bento-grid">
            {(compact ? filteredEvents.slice(0, 6) : filteredEvents).map((ev) => {
              const canDelete = Boolean(isAuthenticated && (ev.owner_uid === userUid || userAdmin));
              const hasSeats = typeof ev.total_seats === 'number' && ev.total_seats > 0;
              const soldCount = Math.max(0, Number(ev.tickets_sold || 0));
              const slotsLeft = hasSeats ? Math.max(0, (ev.total_seats || 0) - soldCount) : 0;
              const soldPct = hasSeats && ev.total_seats ? Math.min(100, Math.round((soldCount / ev.total_seats) * 100)) : 0;
              return (
                <article
                  key={ev.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setDetailEvent(ev)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setDetailEvent(ev);
                    }
                  }}
                  aria-label={`View full details for ${ev.title}`}
                  className={`group relative overflow-hidden rounded-[24px] flex flex-col justify-between shadow-[0_14px_34px_rgba(15,23,42,0.14)] border transition-transform duration-300 hover:-translate-y-0.5 cursor-pointer text-left focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                    compact ? 'min-h-[176px]' : 'min-h-[264px]'
                  } ${
                    ev.is_featured
                      ? 'border-amber-300/90 ring-2 ring-amber-300/65'
                      : 'border-white/65'
                  }`}
                  style={{
                    background: '#141414',
                  }}
                >
                  {/* Outdoor festival stage photo backdrop (compressed WebP) */}
                  <img
                    src="/assets/event-backdrop.webp"
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                    className="absolute inset-0 w-full h-full object-cover object-center transition-transform duration-500 group-hover:scale-[1.04]"
                  />

                  {/* Solid dark photo overlay preserves event-card text contrast. */}
                  <div aria-hidden="true" className="absolute inset-0 pointer-events-none bg-black/55" />

                  {/* Top Frosted Glass Badges & Entry Fee */}
                  <div className="relative z-10 p-3.5 flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {ev.is_featured && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400/90 backdrop-blur-md text-slate-950 text-[10px] font-extrabold tracking-wide shadow-sm">
                          <Ticket className="w-3 h-3" />
                          FEATURED
                        </span>
                      )}
                      <span
                        className="px-2.5 py-1 rounded-full text-white text-[11px] font-semibold border border-white/30 shadow-xs"
                        style={{
                          background: 'rgba(15, 23, 42, 0.42)',
                          backdropFilter: 'blur(12px)',
                          WebkitBackdropFilter: 'blur(12px)',
                        }}
                      >
                        {ev.event_type ? `${ev.category} · ${ev.event_type}` : ev.category}
                      </span>
                    </div>

                    <span
                      className="px-2.5 py-1 rounded-full text-[11px] font-extrabold tabular-nums shrink-0 shadow-sm border border-white/60 text-[var(--maze-text)]"
                      style={{
                        background: 'rgba(255, 255, 255, 0.90)',
                        backdropFilter: 'blur(12px)',
                        WebkitBackdropFilter: 'blur(12px)',
                      }}
                    >
                      {ev.entry_fee_kes > 0 ? formatKes(ev.entry_fee_kes) : 'Free Entry'}
                    </span>
                  </div>

                  {/* Apple-style Frosted Glass Bottom Sheet */}
                  <div
                    className="relative z-10 m-2.5 mt-auto rounded-[18px] p-3.5 text-white space-y-2 border border-white/25"
                    style={{
                      background: 'rgba(15, 23, 42, 0.56)',
                      backdropFilter: 'blur(20px) saturate(140%)',
                      WebkitBackdropFilter: 'blur(20px) saturate(140%)',
                      boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.24), 0 8px 24px rgba(15, 23, 42, 0.28)',
                    }}
                  >
                    <h4 className="text-[15px] font-bold tracking-tight text-white line-clamp-1">
                      {ev.title}
                    </h4>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-100/90">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="w-3 h-3 text-sky-300 shrink-0" />
                        {ev.event_date}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-sky-300 shrink-0" />
                        {ev.event_time}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-emerald-300 shrink-0" />
                        {ev.venue}, {ev.county}
                      </span>
                    </div>

                    {(ev.dress_code || hasSeats) && (
                      <div className="space-y-1.5 pt-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          {hasSeats ? (
                            <span
                              className={`inline-flex items-center gap-1 font-bold tabular-nums ${
                                slotsLeft === 0
                                  ? 'text-rose-300'
                                  : slotsLeft <= 10
                                    ? 'text-amber-300'
                                    : 'text-emerald-300'
                              }`}
                            >
                              <Ticket className="w-3 h-3 shrink-0" />
                              {slotsLeft === 0
                                ? `Sold Out (${ev.total_seats} seats)`
                                : `${slotsLeft} left / ${ev.total_seats} seats`}
                            </span>
                          ) : (
                            <span />
                          )}
                          {ev.dress_code && (
                            <span className="text-slate-200/90 font-medium truncate">
                              Dress: <strong className="text-white">{ev.dress_code}</strong>
                            </span>
                          )}
                        </div>
                        {hasSeats && (
                          <div className="h-1.5 w-full rounded-full bg-[var(--maze-surface)]/15 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                slotsLeft === 0
                                  ? 'bg-rose-400'
                                  : slotsLeft <= 10
                                    ? 'bg-amber-400'
                                    : 'bg-emerald-400'
                              }`}
                              style={{ width: `${Math.max(4, soldPct)}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {!compact && ev.description && (
                      <p className="text-xs text-slate-100/85 line-clamp-2 leading-relaxed">
                        {ev.description}
                      </p>
                    )}

                    <div className="pt-2 border-t border-white/15 flex items-center justify-between gap-2 text-[11px] text-slate-200/90">
                      <span className="inline-flex items-center gap-1 truncate">
                        <Users className="w-3 h-3 text-sky-300 shrink-0" />
                        By {ev.organizer_name}
                      </span>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-200/95">
                          <Info className="w-3 h-3" />
                          Full info
                        </span>
                        {canDelete && hasSeats && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openTicketModal(ev);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[var(--maze-surface)]/18 hover:bg-[var(--maze-surface)]/28 text-white border border-white/30 text-[10px] font-bold transition-colors min-h-[28px]"
                          >
                            <Ticket className="w-3 h-3" />
                            Log Sold Tickets
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDelete(ev.id);
                            }}
                            title="Delete event"
                            aria-label="Delete event"
                            className="p-1.5 rounded-xl text-slate-200 hover:text-rose-200 hover:bg-rose-500/25 transition-colors min-h-[28px] min-w-[28px] flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Post Local Event Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Post Local Community Event"
        >
          <div className="bento-glass w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-white/90">
            <div className="px-5 py-4 border-b border-[var(--maze-border)]/80 flex items-center justify-between bg-[var(--maze-surface)] shrink-0">
              <h3 className="text-base font-bold text-[var(--maze-text)]">Post Local Community Event</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-[var(--maze-text-muted)] hover:text-[var(--maze-text)]"
                aria-label="Close event modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-[var(--maze-text)] mb-1">Event Title</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Ruaka Farmers Market & Artisan Pop-Up"
                  className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Category</label>
                  <MazeSelect
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                  >
                    {EVENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </MazeSelect>
                </div>

                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">County</label>
                  <MazeSelect
                    value={county}
                    onChange={(e) => setCounty(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                  >
                    {KENYA_COUNTIES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[var(--maze-text)] mb-1">Venue / Estate</label>
                <input
                  required
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  placeholder="e.g. Two Rivers Amphitheatre / Kimathi Street"
                  className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Time</label>
                  <input
                    type="time"
                    value={eventTime}
                    onChange={(e) => setEventTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Entry Fee (Ksh)</label>
                  <input
                    type="number"
                    min="0"
                    value={entryFee}
                    onChange={(e) => setEntryFee(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Event Type</label>
                  <input
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value)}
                    placeholder="e.g. Concert, Wedding, Brunch"
                    className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Total Seats / Capacity</label>
                  <input
                    type="number"
                    min="0"
                    value={totalSeats}
                    onChange={(e) => setTotalSeats(e.target.value)}
                    placeholder="e.g. 120"
                    className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--maze-text)] mb-1">Dress Code</label>
                  <input
                    value={dressCode}
                    onChange={(e) => setDressCode(e.target.value)}
                    placeholder="e.g. Smart Casual / White"
                    className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                  />
                </div>
              </div>

              {parsedSeats > 0 && parsedFee > 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
                  <span className="font-semibold">
                    Estimated Earnings ({parsedSeats} seats × {formatKes(parsedFee)})
                  </span>
                  <strong className="text-sm font-extrabold text-emerald-700 tabular-nums">
                    {formatKes(estimatedEarningsKes)}
                  </strong>
                </div>
              )}

              <div>
                <label className="block font-semibold text-[var(--maze-text)] mb-1">Organizer Name</label>
                <input
                  required
                  value={organizerName}
                  onChange={(e) => setOrganizerName(e.target.value)}
                  placeholder="Your name, club, or shop"
                  className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[var(--maze-text)] mb-1">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Brief schedule, highlights, or who should attend..."
                  className="w-full px-3 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                />
              </div>

              {isStoreShell ? (
                <div className="rounded-xl border border-sky-200 bg-sky-50/90 p-3 flex items-start gap-2 text-xs text-sky-950">
                  <Info className="w-4 h-4 text-[#1F5FCF] shrink-0 mt-0.5" />
                  <span>
                    Community events post free here. Optional event boosts and billing settings are managed in your Maze® Web account.
                  </span>
                </div>
              ) : (
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer font-semibold text-amber-950">
                    <input
                      type="checkbox"
                      checked={wantBoost}
                      onChange={(e) => setWantBoost(e.target.checked)}
                      className="rounded border-amber-400"
                    />
                    <span>Optional: Pin as Featured Event in {county} (Ksh 100 via M-Pesa Express)</span>
                  </label>
                  {wantBoost && (
                    <div>
                      <label className="block text-[11px] font-semibold text-amber-900 mb-1">
                        Safaricom M-Pesa Phone Number
                      </label>
                      <input
                        required={wantBoost}
                        value={mpesaPhone}
                        onChange={(e) => setMpesaPhone(e.target.value)}
                        placeholder="0712345678 or 254712345678"
                        className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-[var(--maze-surface)] text-sm text-[var(--maze-text)]"
                      />
                    </div>
                  )}
                </div>
              )}

              {err && (
                <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 font-medium">
                  {err}
                </p>
              )}
              {statusMsg && (
                <p className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800 font-medium">
                  {statusMsg}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] font-semibold text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`px-4 py-2 rounded-xl font-bold disabled:opacity-60 ${primaryBtn}`}
                >
                  {busy
                    ? 'Publishing...'
                    : wantBoost && !isStoreShell
                      ? 'Pay Ksh 100 & Feature via M-Pesa'
                      : 'Post Community Event (Free)'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Log Sold Tickets Modal (Simple & Accessible Counter) */}
      {ticketModalEvent && (() => {
        const totalCap = Math.max(0, Number(ticketModalEvent.total_seats || 0));
        const currentSold = Math.max(
          0,
          totalCap > 0
            ? Math.min(totalCap, Math.round(Number(ticketSoldInput) || 0))
            : Math.round(Number(ticketSoldInput) || 0)
        );
        const stepSold = (delta: number) => {
          const next = totalCap > 0
            ? Math.max(0, Math.min(totalCap, currentSold + delta))
            : Math.max(0, currentSold + delta);
          setTicketSoldInput(String(next));
        };
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="log-tickets-modal-title"
          >
            <div className="bento-glass w-full max-w-md overflow-hidden shadow-2xl border border-white/60 bg-[var(--maze-surface)]/95 backdrop-blur-xl">
              <div className="px-5 py-4 border-b border-[var(--maze-border)]/80 flex items-center justify-between bg-[var(--maze-surface)]">
                <div>
                  <h3 id="log-tickets-modal-title" className="text-base font-bold text-[var(--maze-text)]">
                    Sell / Log Tickets
                  </h3>
                  <p className="text-xs text-[var(--maze-text-muted)] truncate max-w-[260px]">{ticketModalEvent.title}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setTicketModalEvent(null)}
                  className="p-2 rounded-lg text-[var(--maze-text-muted)] hover:text-[var(--maze-text)] min-w-[40px] min-h-[40px] flex items-center justify-center"
                  aria-label="Close ticket modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveTickets} className="p-5 space-y-4 text-xs">
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-xl bg-[var(--maze-surface-muted)] border border-[var(--maze-border)] p-3 flex items-center justify-between"
                >
                  <span className="text-[var(--maze-text-muted)] font-medium">Capacity / Slots Left</span>
                  <span className="font-bold text-[var(--maze-text)] tabular-nums">
                    {Math.max(0, totalCap - currentSold)} left / {totalCap} seats
                  </span>
                </div>

                <div className="space-y-2">
                  <label htmlFor="community-tickets-sold-input" className="block font-semibold text-[var(--maze-text)]">
                    Total Tickets Sold (0–{totalCap || 'Unlimited'})
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => stepSold(-1)}
                      aria-label="Subtract 1 ticket"
                      className="min-w-[44px] min-h-[44px] rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] hover:bg-[var(--maze-surface-muted)] font-bold text-[var(--maze-text)]"
                    >
                      −1
                    </button>
                    <input
                      id="community-tickets-sold-input"
                      type="number"
                      min="0"
                      max={totalCap || undefined}
                      value={ticketSoldInput}
                      onChange={(e) => setTicketSoldInput(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-center text-base font-bold text-[var(--maze-text)] tabular-nums"
                    />
                    {[1, 2, 5, 10].map((inc) => (
                      <button
                        key={inc}
                        type="button"
                        onClick={() => stepSold(inc)}
                        aria-label={`Add ${inc} ticket${inc > 1 ? 's' : ''}`}
                        className="min-w-[44px] min-h-[44px] px-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 font-bold text-emerald-900"
                      >
                        +{inc}
                      </button>
                    ))}
                  </div>
                </div>

                {Number(ticketModalEvent.entry_fee_kes || 0) > 0 && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 flex items-center justify-between text-emerald-950">
                    <span className="font-semibold">Ticket Revenue Collected</span>
                    <strong className="text-sm font-extrabold tabular-nums">
                      {formatKes(currentSold * Number(ticketModalEvent.entry_fee_kes || 0))}
                    </strong>
                  </div>
                )}

                {ticketErr && (
                  <p role="alert" className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 font-medium">
                    {ticketErr}
                  </p>
                )}

                <div className="pt-1 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setTicketModalEvent(null)}
                    className="px-4 py-2.5 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] font-semibold text-[var(--maze-text)] min-h-[44px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={ticketBusy}
                    className={`px-5 py-2.5 rounded-xl font-bold disabled:opacity-60 min-h-[44px] ${primaryBtn}`}
                  >
                    {ticketBusy ? 'Updating...' : 'Save Sold Tickets'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Full Event Details Modal */}
      {detailEvent && (() => {
        const ev = detailEvent;
        const canManage = Boolean(isAuthenticated && (ev.owner_uid === userUid || userAdmin));
        const hasSeats = typeof ev.total_seats === 'number' && ev.total_seats > 0;
        const soldCount = Math.max(0, Number(ev.tickets_sold || 0));
        const slotsLeft = hasSeats ? Math.max(0, (ev.total_seats || 0) - soldCount) : 0;
        const soldPct =
          hasSeats && ev.total_seats ? Math.min(100, Math.round((soldCount / ev.total_seats) * 100)) : 0;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-sm p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label={`Event Details: ${ev.title}`}
            onClick={() => setDetailEvent(null)}
          >
            <div
              className="bento-glass w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-white/90 bg-[var(--maze-surface)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="relative p-5 text-white shrink-0 overflow-hidden border-b border-white/25">
                <img src="/assets/event-backdrop.webp" alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover object-center" />
                <div aria-hidden="true" className="absolute inset-0 bg-slate-950/65 backdrop-blur-[2px]" />
                <div className="relative z-10">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ev.is_featured && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-extrabold tracking-wide">
                        <Ticket className="w-3 h-3" />
                        FEATURED
                      </span>
                    )}
                    <span className="px-2.5 py-0.5 rounded-full bg-[var(--maze-surface)]/15 border border-white/25 text-white text-[11px] font-semibold">
                      {ev.event_type ? `${ev.category} · ${ev.event_type}` : ev.category}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-[var(--maze-surface)] text-[var(--maze-text)] text-[11px] font-extrabold tabular-nums">
                      {ev.entry_fee_kes > 0 ? formatKes(ev.entry_fee_kes) : 'Free Entry'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailEvent(null)}
                    aria-label="Close event details"
                    className="p-1.5 rounded-lg bg-[var(--maze-surface)]/15 hover:bg-[var(--maze-surface)]/25 text-white shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <h3 className="text-lg sm:text-xl font-bold tracking-tight text-white mt-3 break-words">
                  {ev.title}
                </h3>
                <p className="text-xs text-slate-200/90 mt-1 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <span>Hosted by {ev.organizer_name}</span>
                </p>
                </div>
              </div>

              <div className="p-5 overflow-y-auto overscroll-contain space-y-4 text-xs text-[var(--maze-text)]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] px-3 py-2.5 flex items-start gap-2">
                    <CalendarDays className="w-4 h-4 text-[#1F5FCF] shrink-0 mt-0.5" />
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--maze-text-muted)]">
                        Date &amp; Time
                      </p>
                      <p className="font-semibold text-[var(--maze-text)] mt-0.5">
                        {ev.event_date} · {ev.event_time}
                      </p>
                    </div>
                  </div>
                  <div className="rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] px-3 py-2.5 flex items-start gap-2">
                    <MapPin className="w-4 h-4 text-[#2EAB48] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--maze-text-muted)]">
                        Venue &amp; County
                      </p>
                      <p className="font-semibold text-[var(--maze-text)] mt-0.5 break-words">
                        {ev.venue}, {ev.county} County
                      </p>
                    </div>
                  </div>
                </div>

                {ev.dress_code && (
                  <div className="rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] px-3 py-2.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--maze-text-muted)] block">
                      Dress Code
                    </span>
                    <p className="font-semibold text-[var(--maze-text)] mt-0.5 break-words">{ev.dress_code}</p>
                  </div>
                )}

                {hasSeats && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[var(--maze-text)] inline-flex items-center gap-1.5">
                        <Ticket className="w-4 h-4 text-[#248F3B]" />
                        Tickets &amp; Seating Capacity
                      </span>
                      <span className="font-bold tabular-nums text-[#248F3B]">
                        {slotsLeft === 0
                          ? `Sold Out (${ev.total_seats} seats)`
                          : `${slotsLeft} remaining / ${ev.total_seats} total (${soldCount} sold)`}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[var(--maze-surface)] border border-emerald-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          slotsLeft === 0
                            ? 'bg-rose-500'
                            : slotsLeft <= 10
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.max(4, soldPct)}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--maze-text-muted)]">
                    Event Overview
                  </p>
                  {ev.description ? (
                    <p className="text-xs sm:text-sm text-[var(--maze-text)] leading-relaxed whitespace-pre-wrap break-words">
                      {ev.description}
                    </p>
                  ) : (
                    <p className="text-xs text-[var(--maze-text-muted)] italic">
                      No additional organizer notes provided for this event.
                    </p>
                  )}
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-[var(--maze-border)] bg-[var(--maze-surface-muted)] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  {canManage && hasSeats && (
                    <button
                      type="button"
                      onClick={() => {
                        setDetailEvent(null);
                        openTicketModal(ev);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold ${primaryBtn}`}
                    >
                      <Ticket className="w-3.5 h-3.5" />
                      Log Sold Tickets
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        const idToDelete = ev.id;
                        setDetailEvent(null);
                        void handleDelete(idToDelete);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-200 bg-[var(--maze-surface)] text-xs font-semibold text-[#D92B2B] hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Event
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setDetailEvent(null)}
                  className="px-4 py-2 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-xs font-semibold text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)] ml-auto"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
};
