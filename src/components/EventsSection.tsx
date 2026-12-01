import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  Clock,
  Info,
  MapPin,
  Plus,
  Sparkles,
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

interface EventsSectionProps {
  events: LocalEvent[];
  token: string | null;
  userUid?: string;
  username?: string;
  userAdmin?: boolean;
  isAuthenticated: boolean;
  defaultCounty?: string;
  compact?: boolean;
  accent?: 'blue' | 'green';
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

  const parsedSeats = Math.max(0, Math.round(Number(totalSeats) || 0));
  const parsedFee = Math.max(0, Math.round(Number(entryFee) || 0));
  const estimatedEarningsKes = parsedSeats * parsedFee;

  const filteredEvents = useMemo(() => {
    return events.filter(
      (ev) => countyFilter === 'All' || ev.county.toLowerCase() === countyFilter.toLowerCase()
    );
  }, [events, countyFilter]);

  const isGreen = accent === 'green';
  const primaryBtn = isGreen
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

      if (wantBoost && platform !== 'android_twa') {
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
            <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[#D97706]" />
              {compact ? 'Upcoming Local Events' : 'Local Events & Community Happenings'}
            </h3>
            <p className="text-xs text-slate-600">
              Free community listings across all 47 Kenyan counties.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={countyFilter}
              onChange={(e) => setCountyFilter(e.target.value)}
              aria-label="Filter events by county"
              className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-800 min-h-[36px]"
            >
              <option value="All">All 47 Counties</option>
              {KENYA_COUNTIES.map((c) => (
                <option key={c.code} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>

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

        {filteredEvents.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white/75 p-4 text-xs text-slate-600 flex items-center justify-between gap-3">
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
              return (
                <article
                  key={ev.id}
                  className={`rounded-2xl border p-3.5 bg-white/95 flex flex-col justify-between gap-2.5 ${
                    ev.is_featured
                      ? 'border-amber-300 ring-1 ring-amber-200/80 bg-gradient-to-br from-amber-50/60 via-white to-white'
                      : 'border-slate-200/90'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {ev.is_featured && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500 text-white text-[10px] font-bold">
                            <Sparkles className="w-3 h-3" />
                            FEATURED
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-900 border border-sky-200/70 text-[10px] font-semibold">
                          {ev.category}
                        </span>
                        {ev.event_type && (
                          <span className="px-2 py-0.5 rounded-md bg-fuchsia-50 text-fuchsia-900 border border-fuchsia-200/70 text-[10px] font-semibold">
                            {ev.event_type}
                          </span>
                        )}
                        {ev.dress_code && (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-semibold">
                            Dress: {ev.dress_code}
                          </span>
                        )}
                      </div>

                      <span className="text-xs font-bold text-emerald-700 tabular-nums shrink-0">
                        {ev.entry_fee_kes > 0 ? formatKes(ev.entry_fee_kes) : 'Free Entry'}
                      </span>
                    </div>

                    <h4 className="text-sm font-bold text-slate-900 line-clamp-1">{ev.title}</h4>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="w-3 h-3 text-slate-400" />
                        {ev.event_date}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        {ev.event_time}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-400" />
                        {ev.venue}, {ev.county}
                      </span>
                    </div>

                    {hasSeats && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold tabular-nums border ${
                            slotsLeft === 0
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : slotsLeft <= 10
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          }`}
                        >
                          <Ticket className="w-3 h-3" />
                          {slotsLeft === 0
                            ? `Sold Out (${ev.total_seats} seats)`
                            : `${slotsLeft} left / ${ev.total_seats} seats`}
                        </span>
                      </div>
                    )}

                    {!compact && ev.description && (
                      <p className="text-xs text-slate-600 line-clamp-2">{ev.description}</p>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1 truncate">
                      <Users className="w-3 h-3 text-slate-400 shrink-0" />
                      By {ev.organizer_name}
                    </span>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {canDelete && hasSeats && (
                        <button
                          type="button"
                          onClick={() => openTicketModal(ev)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-fuchsia-50 hover:bg-fuchsia-100 text-fuchsia-800 border border-fuchsia-200 text-[10px] font-bold"
                        >
                          <Ticket className="w-3 h-3" />
                          Log Sold Tickets
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(ev.id)}
                          title="Delete event"
                          className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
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
            <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between bg-white/85 shrink-0">
              <h3 className="text-base font-bold text-slate-900">Post Local Community Event</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900"
                aria-label="Close event modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Event Title</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Ruaka Farmers Market & Artisan Pop-Up"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                  >
                    {EVENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">County</label>
                  <select
                    value={county}
                    onChange={(e) => setCounty(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                  >
                    {KENYA_COUNTIES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Venue / Estate</label>
                <input
                  required
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  placeholder="e.g. Two Rivers Amphitheatre / Kimathi Street"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Time</label>
                  <input
                    type="time"
                    value={eventTime}
                    onChange={(e) => setEventTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Entry Fee (Ksh)</label>
                  <input
                    type="number"
                    min="0"
                    value={entryFee}
                    onChange={(e) => setEntryFee(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Event Type</label>
                  <input
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value)}
                    placeholder="e.g. Concert, Wedding, Brunch"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Total Seats / Capacity</label>
                  <input
                    type="number"
                    min="0"
                    value={totalSeats}
                    onChange={(e) => setTotalSeats(e.target.value)}
                    placeholder="e.g. 120"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Dress Code</label>
                  <input
                    value={dressCode}
                    onChange={(e) => setDressCode(e.target.value)}
                    placeholder="e.g. Smart Casual / White"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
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
                <label className="block font-semibold text-slate-700 mb-1">Organizer Name</label>
                <input
                  required
                  value={organizerName}
                  onChange={(e) => setOrganizerName(e.target.value)}
                  placeholder="Your name, club, or shop"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Brief schedule, highlights, or who should attend..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                />
              </div>

              {platform === 'android_twa' ? (
                <div className="rounded-xl border border-sky-200 bg-sky-50/90 p-3 flex items-start gap-2 text-xs text-sky-950">
                  <Info className="w-4 h-4 text-[#1F5FCF] shrink-0 mt-0.5" />
                  <span>
                    Community events post completely free here. Manage ad boosts &amp; billing on your Maze® Web Dashboard.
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
                        className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-sm text-slate-900"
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
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50"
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
                    : wantBoost && platform !== 'android_twa'
                      ? 'Pay Ksh 100 & Feature via M-Pesa'
                      : 'Post Community Event (Free)'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Log Sold Tickets Modal */}
      {ticketModalEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Log Sold Tickets"
        >
          <div className="bento-glass w-full max-w-md overflow-hidden shadow-2xl border border-white/90">
            <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between bg-white/85">
              <div>
                <h3 className="text-base font-bold text-slate-900">Log Sold Tickets</h3>
                <p className="text-xs text-slate-500 truncate max-w-[260px]">{ticketModalEvent.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setTicketModalEvent(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900"
                aria-label="Close ticket modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTickets} className="p-5 space-y-3.5 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between">
                <span className="text-slate-600 font-medium">Capacity / Slots Left</span>
                <span className="font-bold text-slate-900 tabular-nums">
                  {Math.max(
                    0,
                    Number(ticketModalEvent.total_seats || 0) -
                      Math.max(0, Math.round(Number(ticketSoldInput) || 0))
                  )}{' '}
                  left / {ticketModalEvent.total_seats || 0} seats
                </span>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Total Tickets Sold (0–{ticketModalEvent.total_seats || 0})
                </label>
                <input
                  type="number"
                  min="0"
                  max={ticketModalEvent.total_seats || undefined}
                  value={ticketSoldInput}
                  onChange={(e) => setTicketSoldInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 tabular-nums"
                />
              </div>

              {Number(ticketModalEvent.entry_fee_kes || 0) > 0 && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-center justify-between text-emerald-900">
                  <span className="font-semibold">Ticket Revenue Collected</span>
                  <strong className="font-bold tabular-nums">
                    {formatKes(
                      Math.max(0, Math.round(Number(ticketSoldInput) || 0)) *
                        Number(ticketModalEvent.entry_fee_kes || 0)
                    )}
                  </strong>
                </div>
              )}

              {ticketErr && (
                <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 font-medium">
                  {ticketErr}
                </p>
              )}

              <div className="pt-1 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTicketModalEvent(null)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={ticketBusy}
                  className={`px-4 py-2 rounded-xl font-bold disabled:opacity-60 ${primaryBtn}`}
                >
                  {ticketBusy ? 'Updating...' : 'Save Tickets Sold'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
