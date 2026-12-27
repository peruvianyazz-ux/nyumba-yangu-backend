import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  CreditCard,
  DollarSign,
  Megaphone,
  Minus,
  Plus,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Ticket,
  TrendingUp,
  Truck,
  Users,
} from 'lucide-react';
import { api } from '../../lib/api.ts';
import {
  eventsErpApi,
  type EventsErpBootstrapResponse,
} from '../../lib/eventsErpApi.ts';
import {
  computeEventReports,
  evaluateTicketSaleWindow,
  kesToMinorInt,
  minorToKesDisplay,
  resolveEffectiveEventPolicy,
} from '../../shared/eventsErp/engine.ts';
import type {
  ErpEventRecord,
  ErpEventStatus,
  EventExpenseRecord,
  EventExpenseStage,
  EventPaymentMethod,
  EventPolicyRuleKey,
  EventPromoCampaignRecord,
  EventQrTicketRecord,
  EventSponsorRecord,
  EventTicketOrderRecord,
  EventVendorRecord,
} from '../../shared/eventsErp/types.ts';
import { KENYA_COUNTIES } from '../../shared/kenyaLocations.ts';
import { OfflineQrCheckInPanel } from './OfflineQrCheckInPanel.tsx';

export type EventsErpSubTab =
  | 'overview'
  | 'tickets'
  | 'checkin_guests'
  | 'sponsors_vendors'
  | 'budget_expenses'
  | 'promotions'
  | 'reports_policies';

interface EventsErpConsoleProps {
  sessionToken: string;
  businessUid: string;
  shopName?: string;
  county?: string;
  isReadOnlyRole?: boolean;
  initialSubTab?: EventsErpSubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

const SUB_TABS: ReadonlyArray<{
  id: EventsErpSubTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Events & Deferred Rev', icon: Calendar },
  { id: 'tickets', label: 'Tickets, Windows & Refunds', icon: Ticket },
  { id: 'checkin_guests', label: 'QR Gate & Guest List', icon: QrCode },
  { id: 'sponsors_vendors', label: 'Sponsors & Vendors', icon: Award },
  { id: 'budget_expenses', label: 'Budget & Expenses', icon: Receipt },
  { id: 'promotions', label: 'Promotions & Boost', icon: Megaphone },
  { id: 'reports_policies', label: 'Reports & Policies', icon: BarChart3 },
];

const POLICY_LABELS: Record<EventPolicyRuleKey, string> = {
  DEFAULT_TICKET_TAX_TY_CD: 'Default Ticket Tax Code (A/B/D/E)',
  DEFAULT_EXPENSE_TAX_TY_CD: 'Default Expense Tax Code (A/B/D/E)',
  DEFAULT_REFUND_FEE_BPS: 'Default Refund Fee (bps)',
  REFUND_CUTOFF_HOURS_BEFORE_EVENT: 'Refund Cutoff Hours Before Event',
  SPONSOR_REVENUE_DEFER_UNTIL_EVENT: 'Defer Sponsor Revenue Until Event (1=Yes)',
  TICKET_DEFER_ACCOUNT_CODE: 'Ticket Deferred Liability Account (2300/2310)',
};

function fmtKesMinor(minor: number): string {
  const kes = minorToKesDisplay(minor);
  return `KES ${kes.toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

export const EventsErpConsole: React.FC<EventsErpConsoleProps> = ({
  sessionToken,
  businessUid,
  shopName = 'Events Organizer',
  county = 'Nairobi',
  isReadOnlyRole = false,
  initialSubTab,
  requestedNonce,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<EventsErpSubTab>(
    () => initialSubTab || 'overview'
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<EventsErpBootstrapResponse | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string>('');

  // Event Form
  const [editingEventId, setEditingEventId] = useState<string>('');
  const [evTitle, setEvTitle] = useState('');
  const [evVenue, setEvVenue] = useState('');
  const [evCounty, setEvCounty] = useState(county || 'Nairobi');
  const [evDate, setEvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evStartTime, setEvStartTime] = useState('18:00');
  const [evCapacity, setEvCapacity] = useState('300');
  const [evBudgetKes, setEvBudgetKes] = useState('250000');
  const [evType, setEvType] = useState('Live Concert');
  const [evDressCode, setEvDressCode] = useState('Smart Casual');
  const [evPublishConsumer, setEvPublishConsumer] = useState(true);
  const [evConsumerFeeKes, setEvConsumerFeeKes] = useState('1500');
  const [evStatus, setEvStatus] = useState<ErpEventStatus>('ON_SALE');

  // Ticket Category Form
  const [catName, setCatName] = useState('');
  const [catTierGroup, setCatTierGroup] = useState('VIP');
  const [catPriceKes, setCatPriceKes] = useState('2500');
  const [catCapacity, setCatCapacity] = useState('100');
  const [catWindowStart, setCatWindowStart] = useState(
    () => `${new Date().toISOString().slice(0, 10)}T00:00`
  );
  const [catWindowEnd, setCatWindowEnd] = useState(
    () => `${new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10)}T23:59`
  );
  const [catTaxTyCd, setCatTaxTyCd] = useState('B');
  const [catPerks, setCatPerks] = useState('Priority Entry, Welcome Drink');

  // Ticket Order Form (Express Accessible Sell)
  const [ordCategoryId, setOrdCategoryId] = useState('');
  const [ordQty, setOrdQty] = useState('1');
  const [ordBuyerName, setOrdBuyerName] = useState('');
  const [ordBuyerPhone, setOrdBuyerPhone] = useState('');
  const [ordPaymentMethod, setOrdPaymentMethod] = useState<EventPaymentMethod>('mpesa');
  const [ordPaymentRef, setOrdPaymentRef] = useState('');
  const [ordPromoCode, setOrdPromoCode] = useState('');
  const [ordSeatPrefix, setOrdSeatPrefix] = useState('');
  const [ordAddGuest, setOrdAddGuest] = useState(true);
  const [ordShowOptional, setOrdShowOptional] = useState(false);
  const [lastIssuedReceipt, setLastIssuedReceipt] = useState<{
    order: EventTicketOrderRecord;
    tickets: EventQrTicketRecord[];
  } | null>(null);
  const [copiedOrderId, setCopiedOrderId] = useState('');

  // Refund Form
  const [refundOrderTarget, setRefundOrderTarget] = useState<EventTicketOrderRecord | null>(null);
  const [refundQty, setRefundQty] = useState('1');
  const [refundReason, setRefundReason] = useState('Attendee requested cancellation');
  const [refundFeeBps, setRefundFeeBps] = useState('0');
  const [refundMethod, setRefundMethod] = useState<EventPaymentMethod>('mpesa');

  // Sponsor Form
  const [spName, setSpName] = useState('');
  const [spTier, setSpTier] = useState('Gold');
  const [spPledgedKes, setSpPledgedKes] = useState('150000');
  const [spCollectedKes, setSpCollectedKes] = useState('0');
  const [spMethod, setSpMethod] = useState<EventPaymentMethod>('bank');
  const [spDeliverables, setSpDeliverables] = useState('Main Stage Banner, VIP Lounge Branding');
  const [spCampaignId, setSpCampaignId] = useState('');
  const [spCollectAmounts, setSpCollectAmounts] = useState<Record<string, string>>({});

  // Vendor Form
  const [vnName, setVnName] = useState('');
  const [vnCategory, setVnCategory] = useState('Sound & Lighting');
  const [vnPhone, setVnPhone] = useState('');
  const [vnContractedKes, setVnContractedKes] = useState('80000');
  const [vnPaidKes, setVnPaidKes] = useState('0');
  const [vnMethod, setVnMethod] = useState<EventPaymentMethod>('mpesa');
  const [vnDeliverables, setVnDeliverables] = useState('PA Rigging, 8 Moving Heads, Technician');
  const [vnPayAmounts, setVnPayAmounts] = useState<Record<string, string>>({});

  // Budget & Expense Form
  const [bgCategory, setBgCategory] = useState('Venue & Staging');
  const [bgLineName, setBgLineName] = useState('');
  const [bgPlannedKes, setBgPlannedKes] = useState('100000');
  const [exBudgetLineId, setExBudgetLineId] = useState('');
  const [exVendorId, setExVendorId] = useState('');
  const [exCategory, setExCategory] = useState('Venue & Staging');
  const [exDescription, setExDescription] = useState('');
  const [exTotalKes, setExTotalKes] = useState('');
  const [exTaxTyCd, setExTaxTyCd] = useState('B');
  const [exPaymentMethod, setExPaymentMethod] = useState<EventPaymentMethod>('mpesa');
  const [exDate, setExDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [exStage, setExStage] = useState<EventExpenseStage>('PRE_EVENT');
  const [exIsUnprecedented, setExIsUnprecedented] = useState(false);
  const [exNotes, setExNotes] = useState('');
  const [exSettleMethods, setExSettleMethods] = useState<Record<string, EventPaymentMethod>>({});

  // Promo & Boost Form
  const [cmName, setCmName] = useState('');
  const [cmChannel, setCmChannel] = useState('Consumer App + Social');
  const [cmCode, setCmCode] = useState('');
  const [cmDiscountPct, setCmDiscountPct] = useState('10');
  const [cmBudgetKes, setCmBudgetKes] = useState('20000');
  const [cmSpendKes, setCmSpendKes] = useState('5000');
  const [cmMethod, setCmMethod] = useState<EventPaymentMethod>('mpesa');
  const [boostPhones, setBoostPhones] = useState<Record<string, string>>({});

  // Policy Form
  const [polRuleKey, setPolRuleKey] = useState<EventPolicyRuleKey>('DEFAULT_REFUND_FEE_BPS');
  const [polValueInt, setPolValueInt] = useState('0');
  const [polTextValue, setPolTextValue] = useState('');
  const [polStatus, setPolStatus] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>('VERIFIED');
  const [polNotes, setPolNotes] = useState('');

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, requestedNonce]);

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    try {
      const res = await eventsErpApi.bootstrap(sessionToken);
      setData(res);
      setSelectedEventId((prev) => {
        if (prev && res.events.some((e) => e.id === prev)) return prev;
        return res.events[0]?.id || '';
      });
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load Events & Planners workspace',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const activeEvent: ErpEventRecord | null = useMemo(() => {
    if (!data || data.events.length === 0) return null;
    return data.events.find((e) => e.id === selectedEventId) || data.events[0] || null;
  }, [data, selectedEventId]);

  useEffect(() => {
    if (!activeEvent) return;
    const today = new Date().toISOString().slice(0, 10);
    if (
      activeEvent.status === 'COMPLETED' ||
      activeEvent.revenue_recognized ||
      activeEvent.event_date < today
    ) {
      setExStage('POST_EVENT');
    } else if (activeEvent.event_date === today) {
      setExStage('DURING_EVENT');
    } else {
      setExStage('PRE_EVENT');
    }
  }, [activeEvent?.id, activeEvent?.event_date, activeEvent?.status, activeEvent?.revenue_recognized]);

  const eventCategories = useMemo(
    () =>
      activeEvent && data
        ? data.categories.filter((c) => c.event_id === activeEvent.id)
        : [],
    [activeEvent, data]
  );

  useEffect(() => {
    if (eventCategories.length > 0 && !eventCategories.some((c) => c.id === ordCategoryId)) {
      setOrdCategoryId(eventCategories[0].id);
    }
  }, [eventCategories, ordCategoryId]);

  const eventOrders = useMemo(
    () =>
      activeEvent && data
        ? data.orders.filter((o) => o.event_id === activeEvent.id)
        : [],
    [activeEvent, data]
  );

  const eventSponsors = useMemo(
    () =>
      activeEvent && data
        ? data.sponsors.filter((s) => s.event_id === activeEvent.id)
        : [],
    [activeEvent, data]
  );

  const eventVendors = useMemo(
    () =>
      activeEvent && data
        ? data.vendors.filter((v) => v.event_id === activeEvent.id)
        : [],
    [activeEvent, data]
  );

  const eventBudgetLines = useMemo(
    () =>
      activeEvent && data
        ? data.budget_lines.filter((b) => b.event_id === activeEvent.id)
        : [],
    [activeEvent, data]
  );

  const eventExpenses = useMemo(
    () =>
      activeEvent && data
        ? data.expenses.filter((x) => x.event_id === activeEvent.id)
        : [],
    [activeEvent, data]
  );

  const eventCampaigns = useMemo(
    () =>
      activeEvent && data
        ? data.campaigns.filter((c) => c.event_id === activeEvent.id)
        : [],
    [activeEvent, data]
  );

  const reports = useMemo(() => {
    if (!data) return null;
    return computeEventReports({
      events: data.events,
      categories: data.categories,
      orders: data.orders,
      tickets: data.tickets,
      sponsors: data.sponsors,
      vendors: data.vendors,
      budget_lines: data.budget_lines,
      expenses: data.expenses,
      refunds: data.refunds,
      campaigns: data.campaigns,
    });
  }, [data]);

  const activeEventProfit = useMemo(
    () => reports?.profitability.find((p) => p.event_id === activeEvent?.id) || null,
    [activeEvent?.id, reports]
  );

  const activeEventBudgetSummary = useMemo(
    () => reports?.budget_variance.find((b) => b.event_id === activeEvent?.id) || null,
    [activeEvent?.id, reports]
  );

  const defaultRefundPolicy = useMemo(() => {
    if (!data) return null;
    return resolveEffectiveEventPolicy(data.policies, {
      branch_id: activeEvent?.branch_id || 'main',
      rule_key: 'DEFAULT_REFUND_FEE_BPS',
      as_of_date: new Date().toISOString().slice(0, 10),
    });
  }, [activeEvent?.branch_id, data]);

  const startEditingEvent = (ev: ErpEventRecord) => {
    setEditingEventId(ev.id);
    setEvTitle(ev.title);
    setEvVenue(ev.venue);
    setEvCounty(ev.county);
    setEvDate(ev.event_date);
    setEvStartTime(ev.start_time);
    setEvCapacity(String(ev.capacity));
    setEvBudgetKes(String(minorToKesDisplay(ev.budget_minor)));
    setEvType(ev.event_type);
    setEvDressCode(ev.dress_code || '');
    setEvPublishConsumer(Boolean(ev.consumer_published));
    setEvStatus(ev.status);
  };

  const resetEventForm = () => {
    setEditingEventId('');
    setEvTitle('');
    setEvVenue('');
    setEvCapacity('300');
    setEvBudgetKes('250000');
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evTitle.trim() || !evVenue.trim() || !evDate) return;
    setBusy(true);
    try {
      const res = await eventsErpApi.saveEvent(sessionToken, {
        id: editingEventId || undefined,
        title: evTitle.trim(),
        venue: evVenue.trim(),
        county: evCounty,
        event_date: evDate,
        start_time: evStartTime || '18:00',
        capacity: Math.max(0, Math.trunc(Number(evCapacity) || 0)),
        budget_minor: kesToMinorInt(Number(evBudgetKes) || 0),
        event_type: evType.trim() || 'Live Show',
        dress_code: evDressCode.trim() || undefined,
        organizer_name: shopName,
        status: evStatus,
        publish_to_consumer: evPublishConsumer,
        consumer_entry_fee_kes: Math.max(0, Math.round(Number(evConsumerFeeKes) || 0)),
        default_ticket_price_minor: kesToMinorInt(Math.max(0, Number(evConsumerFeeKes) || 0)),
        default_ticket_name: 'Standard Ticket',
        auto_create_ticket_tier: true,
      });
      setSelectedEventId(res.event.id);
      resetEventForm();
      await loadBootstrap();
      onRefreshErp?.();
      onNotify(
        editingEventId
          ? `Updated event "${res.event.title}".`
          : res.default_category
            ? `Created event "${res.event.title}" with default ticket tier "${res.default_category.name}" ready for sales.`
            : `Created event "${res.event.title}".`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save event', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecognizeRevenue = async (ev: ErpEventRecord) => {
    setBusy(true);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const asOf = today >= ev.event_date ? today : ev.event_date;
      const res = await eventsErpApi.recognizeEventRevenue(sessionToken, ev.id, asOf);
      await loadBootstrap();
      onRefreshErp?.();
      onNotify(
        `Released ${res.released_count} deferred schedule(s) (${fmtKesMinor(res.released_total_minor)}) to Event Revenue (4020).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to recognize event revenue', 'err');
    } finally {
      setBusy(false);
    }
  };

  const normalizeWindowDatetime = (raw: string, fallbackTime: string): string => {
    const clean = String(raw || '').trim();
    if (!clean) return `${new Date().toISOString().slice(0, 10)}T${fallbackTime}`;
    if (clean.length === 16) return `${clean}:00`;
    return clean;
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !catName.trim()) return;
    setBusy(true);
    try {
      const perks = catPerks
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const saved = await eventsErpApi.saveTicketCategory(sessionToken, {
        event_id: activeEvent.id,
        name: catName.trim(),
        tier_group: catTierGroup.trim() || 'Regular',
        price_minor: kesToMinorInt(Number(catPriceKes) || 0),
        capacity: Math.max(0, Math.trunc(Number(catCapacity) || 0)),
        sale_window_start: normalizeWindowDatetime(catWindowStart, '00:00:00'),
        sale_window_end: normalizeWindowDatetime(catWindowEnd, '23:59:59'),
        tax_ty_cd: catTaxTyCd,
        tax_inclusive: true,
        perks,
      });
      setCatName('');
      if (saved?.category?.id) {
        setOrdCategoryId(saved.category.id);
      }
      await loadBootstrap();
      onNotify('Ticket tier saved and ready for immediate sales.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save ticket category', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickCreateDefaultTier = async () => {
    if (!activeEvent) return;
    setBusy(true);
    try {
      const priceKes = Math.max(0, Number(evConsumerFeeKes) || 1500);
      const todayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00`;
      const endDate = activeEvent.event_date >= todayStart.slice(0, 10)
        ? `${activeEvent.event_date}T23:59:59`
        : `${new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10)}T23:59:59`;
      const saved = await eventsErpApi.saveTicketCategory(sessionToken, {
        event_id: activeEvent.id,
        name: 'Standard Ticket',
        tier_group: 'Regular',
        price_minor: kesToMinorInt(priceKes),
        capacity: Math.max(10, activeEvent.capacity || 200),
        sale_window_start: todayStart,
        sale_window_end: endDate,
        tax_ty_cd: 'B',
        tax_inclusive: true,
        perks: ['General Admission', 'QR Gate Pass'],
      });
      if (saved?.category?.id) {
        setOrdCategoryId(saved.category.id);
      }
      await loadBootstrap();
      onNotify(`Created "Standard Ticket" (${fmtKesMinor(kesToMinorInt(priceKes))}). Ready to sell!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create standard tier', 'err');
    } finally {
      setBusy(false);
    }
  };

  const selectedCategory = useMemo(
    () => eventCategories.find((c) => c.id === ordCategoryId) || eventCategories[0] || null,
    [eventCategories, ordCategoryId]
  );

  const selectedWindowStatus = useMemo(() => {
    if (!selectedCategory) return null;
    return evaluateTicketSaleWindow(selectedCategory, {
      qty: Math.max(1, Math.trunc(Number(ordQty) || 1)),
      nowIso: new Date().toISOString(),
    });
  }, [ordQty, selectedCategory]);

  const parsedOrderQty = Math.max(1, Math.min(50, Math.trunc(Number(ordQty) || 1)));
  const estimatedOrderTotalMinor = selectedCategory
    ? selectedCategory.price_minor * parsedOrderQty
    : 0;

  const stepOrderQty = (delta: number) => {
    const maxAllowed = selectedWindowStatus
      ? Math.max(1, Math.min(50, selectedWindowStatus.remaining || 50))
      : 50;
    const next = Math.max(1, Math.min(maxAllowed, parsedOrderQty + delta));
    setOrdQty(String(next));
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !selectedCategory) return;
    const buyer = ordBuyerName.trim() || 'Walk-in Guest';
    setBusy(true);
    try {
      const res = await eventsErpApi.createTicketOrder(sessionToken, {
        event_id: activeEvent.id,
        category_id: selectedCategory.id,
        buyer_name: buyer,
        buyer_phone: ordBuyerPhone.trim() || undefined,
        qty: parsedOrderQty,
        payment_method: ordPaymentMethod,
        payment_reference: ordPaymentRef.trim() || undefined,
        promo_code: ordPromoCode.trim() || undefined,
        seat_prefix: ordSeatPrefix.trim() || undefined,
        add_to_guest_list: ordAddGuest,
      });
      setLastIssuedReceipt({ order: res.order, tickets: res.tickets });
      setOrdBuyerName('');
      setOrdBuyerPhone('');
      setOrdPaymentRef('');
      setOrdQty('1');
      await loadBootstrap();
      onRefreshErp?.();
      onNotify(
        `Sold ${res.tickets.length} ticket(s) (${res.order.order_no}) to ${buyer}. QR pass ready.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to issue ticket order', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyTicketPass = async (order: EventTicketOrderRecord, tickets: EventQrTicketRecord[]) => {
    if (!activeEvent) return;
    const lines = [
      `${activeEvent.title} — ${activeEvent.event_date} ${activeEvent.start_time}`,
      `Venue: ${activeEvent.venue} (${activeEvent.county})`,
      `Order: ${order.order_no} · Buyer: ${order.buyer_name} · Total: ${fmtKesMinor(order.total_minor)}`,
      ...tickets.map(
        (t, idx) =>
          `Pass ${idx + 1}: ${t.ticket_code}${t.seat_label ? ` (${t.seat_label})` : ''} | QR: ${t.qr_token}`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedOrderId(order.id);
      setTimeout(() => setCopiedOrderId(''), 2500);
      onNotify('Copied ticket pass details to clipboard.');
    } catch {
      onNotify('Pass summary ready on screen.', 'ok');
    }
  };

  const handleSubmitRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundOrderTarget || !refundReason.trim()) return;
    setBusy(true);
    try {
      const res = await eventsErpApi.createRefund(sessionToken, {
        order_id: refundOrderTarget.id,
        qty_refunded: Math.max(1, Math.trunc(Number(refundQty) || 1)),
        fee_bps: Math.max(0, Math.trunc(Number(refundFeeBps) || 0)),
        payment_method: refundMethod,
        reason: refundReason.trim(),
      });
      setRefundOrderTarget(null);
      await loadBootstrap();
      onRefreshErp?.();
      onNotify(
        `Refunded ${fmtKesMinor(res.refund.refund_minor)} (${res.refund.was_deferred ? 'Deferred Liability Reversed' : 'Recognized Revenue Returned'}).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to process refund', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSponsor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !spName.trim()) return;
    setBusy(true);
    try {
      await eventsErpApi.createSponsor(sessionToken, {
        event_id: activeEvent.id,
        sponsor_name: spName.trim(),
        tier: spTier.trim() || 'Gold',
        pledged_minor: kesToMinorInt(Number(spPledgedKes) || 0),
        collected_minor: kesToMinorInt(Number(spCollectedKes) || 0),
        payment_method: spMethod,
        promo_campaign_id: spCampaignId || undefined,
        deliverables: spDeliverables
          .split(',')
          .map((d) => d.trim())
          .filter(Boolean),
      });
      setSpName('');
      setSpCollectedKes('0');
      await loadBootstrap();
      onRefreshErp?.();
      onNotify('Sponsor package recorded and journaled.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add sponsor', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCollectSponsor = async (sp: EventSponsorRecord) => {
    const rawKes = Number(spCollectAmounts[sp.id] || 0);
    if (rawKes <= 0) return;
    setBusy(true);
    try {
      await eventsErpApi.collectSponsor(sessionToken, sp.id, {
        amount_minor: kesToMinorInt(rawKes),
        payment_method: 'bank',
        deliverables_completed_pct: Math.min(100, Math.max(sp.deliverables_completed_pct, 50)),
      });
      setSpCollectAmounts((prev) => ({ ...prev, [sp.id]: '' }));
      await loadBootstrap();
      onRefreshErp?.();
      onNotify(`Collected KES ${rawKes.toLocaleString()} from ${sp.sponsor_name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to collect sponsor funds', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !vnName.trim()) return;
    setBusy(true);
    try {
      await eventsErpApi.createVendor(sessionToken, {
        event_id: activeEvent.id,
        vendor_name: vnName.trim(),
        service_category: vnCategory.trim() || 'Production',
        contact_phone: vnPhone.trim() || undefined,
        contracted_minor: kesToMinorInt(Number(vnContractedKes) || 0),
        paid_minor: kesToMinorInt(Number(vnPaidKes) || 0),
        payment_method: vnMethod,
        deliverables: vnDeliverables
          .split(',')
          .map((d) => d.trim())
          .filter(Boolean),
        post_payable_bill: true,
      });
      setVnName('');
      setVnPhone('');
      setVnPaidKes('0');
      await loadBootstrap();
      onRefreshErp?.();
      onNotify('Production vendor contracted and booked to Accounts Payable (2010).');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to register vendor', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handlePayVendor = async (vn: EventVendorRecord) => {
    const rawKes = Number(vnPayAmounts[vn.id] || 0);
    if (rawKes <= 0) return;
    setBusy(true);
    try {
      await eventsErpApi.payVendor(sessionToken, vn.id, {
        amount_minor: kesToMinorInt(rawKes),
        payment_method: 'mpesa',
        delivery_status: 'VERIFIED',
      });
      setVnPayAmounts((prev) => ({ ...prev, [vn.id]: '' }));
      await loadBootstrap();
      onRefreshErp?.();
      onNotify(`Paid KES ${rawKes.toLocaleString()} to ${vn.vendor_name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to pay vendor', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBudgetLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !bgLineName.trim()) return;
    setBusy(true);
    try {
      await eventsErpApi.createBudgetLine(sessionToken, {
        event_id: activeEvent.id,
        category: bgCategory.trim() || 'Production',
        line_name: bgLineName.trim(),
        planned_minor: kesToMinorInt(Number(bgPlannedKes) || 0),
      });
      setBgLineName('');
      await loadBootstrap();
      onNotify('Budget line saved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add budget line', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !exDescription.trim() || Number(exTotalKes) <= 0) return;
    setBusy(true);
    try {
      await eventsErpApi.createExpense(sessionToken, {
        event_id: activeEvent.id,
        budget_line_id: exBudgetLineId || undefined,
        vendor_id: exVendorId || undefined,
        category: exCategory.trim() || 'Production',
        description: exDescription.trim(),
        expense_date: exDate,
        tax_ty_cd: exTaxTyCd,
        tax_inclusive: true,
        total_minor: kesToMinorInt(Number(exTotalKes) || 0),
        payment_method: exPaymentMethod,
        expense_stage: exStage,
        is_unprecedented: exIsUnprecedented,
        notes: exNotes.trim() || undefined,
      });
      setExDescription('');
      setExTotalKes('');
      setExNotes('');
      setExIsUnprecedented(false);
      await loadBootstrap();
      onRefreshErp?.();
      onNotify(
        `${exStage === 'POST_EVENT' ? 'Post-event' : exStage === 'DURING_EVENT' ? 'During-event' : 'Pre-event'} expense posted to budget, P&L, and double-entry ledger.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post expense', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSettleExpense = async (exp: EventExpenseRecord) => {
    setBusy(true);
    try {
      const method = exSettleMethods[exp.id] || 'mpesa';
      await eventsErpApi.settleExpense(sessionToken, exp.id, {
        payment_method: method,
        entry_date: new Date().toISOString().slice(0, 10),
      });
      await loadBootstrap();
      onRefreshErp?.();
      onNotify(`Settled unpaid expense "${exp.description}" via ${method.toUpperCase()}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to settle expense', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent || !cmName.trim()) return;
    setBusy(true);
    try {
      const discBps = Math.max(0, Math.min(10_000, Math.round((Number(cmDiscountPct) || 0) * 100)));
      await eventsErpApi.createCampaign(sessionToken, {
        event_id: activeEvent.id,
        campaign_name: cmName.trim(),
        channel: cmChannel.trim() || 'Consumer App',
        promo_code: cmCode.trim() ? cmCode.trim().toUpperCase() : undefined,
        discount_bps: discBps,
        budget_minor: kesToMinorInt(Number(cmBudgetKes) || 0),
        spend_minor: kesToMinorInt(Number(cmSpendKes) || 0),
        payment_method: cmMethod,
        consumer_event_id: activeEvent.consumer_event_id || undefined,
      });
      setCmName('');
      setCmCode('');
      await loadBootstrap();
      onRefreshErp?.();
      onNotify('Promotion campaign created.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create campaign', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleBoostOnConsumerApp = async (cmp: EventPromoCampaignRecord) => {
    if (!activeEvent) return;
    const phone = (boostPhones[cmp.id] || '').trim();
    if (!phone) {
      onNotify('Enter an M-Pesa phone number (e.g. 0712345678) to initiate consumer event boost.', 'err');
      return;
    }
    setBusy(true);
    try {
      const targetConsumerId =
        cmp.consumer_event_id ||
        activeEvent.consumer_event_id ||
        `evt_${activeEvent.id.replace(/^eevt_/, '')}`;
      const minCatPriceKes =
        eventCategories.length > 0
          ? Math.round(Math.min(...eventCategories.map((c) => c.price_minor)) / 100)
          : 0;

      const stkRes = await api.requestEventFeature(sessionToken, {
        id: targetConsumerId,
        title: activeEvent.title,
        category: activeEvent.category,
        event_type: activeEvent.event_type,
        dress_code: activeEvent.dress_code || undefined,
        county: activeEvent.county,
        venue: activeEvent.venue,
        event_date: activeEvent.event_date,
        event_time: activeEvent.start_time,
        entry_fee_kes: minCatPriceKes,
        total_seats: activeEvent.capacity,
        tickets_sold: activeEventProfit?.tickets_sold || 0,
        setup_cost_kes: Math.round(activeEvent.budget_minor / 100),
        description: activeEvent.description || `${activeEvent.title} at ${activeEvent.venue}`,
        organizer_name: activeEvent.organizer_name || shopName,
        phone,
      });

      await eventsErpApi.linkCampaignBoost(sessionToken, cmp.id, {
        consumer_event_id: stkRes.event?.id || targetConsumerId,
        boost_checkout_request_id: stkRes.checkout_request_id,
        boost_fee_minor: kesToMinorInt(stkRes.amount_kes || 1000),
        boost_status: 'PENDING_STK',
      });

      await loadBootstrap();
      onNotify(stkRes.customer_message || 'M-Pesa STK prompt sent for Consumer App Event Boost.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to initiate consumer event boost', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshBoostStatus = async (cmp: EventPromoCampaignRecord) => {
    const consumerId = cmp.consumer_event_id || activeEvent?.consumer_event_id;
    if (!consumerId) return;
    setBusy(true);
    try {
      const statusRes = await api.getEventStatus(sessionToken, consumerId);
      const isFeatured = Boolean(statusRes.event?.is_featured);
      const receipt = statusRes.event?.mpesa_receipt || statusRes.payment?.mpesa_receipt || undefined;
      await eventsErpApi.linkCampaignBoost(sessionToken, cmp.id, {
        consumer_event_id: consumerId,
        boost_mpesa_receipt: receipt,
        boost_status: isFeatured ? 'FEATURED' : cmp.boost_status,
      });
      await loadBootstrap();
      onNotify(
        isFeatured
          ? `Featured boost confirmed (${receipt || 'M-Pesa verified'}).`
          : 'Boost still awaiting M-Pesa confirmation.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to check boost status', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await eventsErpApi.savePolicy(sessionToken, {
        branch_id: activeEvent?.branch_id || 'main',
        rule_key: polRuleKey,
        value_int: Math.trunc(Number(polValueInt) || 0),
        text_value: polTextValue.trim() || null,
        verification_status: polStatus,
        notes: polNotes.trim() || undefined,
      });
      await loadBootstrap();
      onNotify(`Saved effective-dated rule ${polRuleKey} (${polStatus}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update policy rule', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Custom Events & Planners Header */}
      <header className="rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] text-[var(--maze-text)] p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--maze-text-muted)]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Events &amp; Planners Workspace · {shopName}</span>
            </div>
            <h2 className="text-xl font-extrabold tracking-tight">
              Events, Ticketing, Deferred Revenue &amp; Offline QR Gate
            </h2>
            <p className="text-xs text-[var(--maze-text-muted)] max-w-3xl">
              Manage venue budgets, timed ticket categories, deferred ticket liability (2300) released on event day, offline QR gate check-ins, VIP guest lists, sponsors, production vendors &amp; consumer app boosts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {data && data.events.length > 0 && (
              <MazeSelect
                aria-label="Active Event"
                value={activeEvent?.id || ''}
                onChange={(e) => setSelectedEventId(e.target.value)}
                className="px-3 py-2 rounded-lg bg-white/15 border border-white/30 text-white text-xs font-bold min-w-[210px]"
              >
                {data.events.map((ev) => (
                  <option key={ev.id} value={ev.id} className="text-slate-900">
                    {ev.title} ({ev.event_date})
                  </option>
                ))}
              </MazeSelect>
            )}
            <button
              type="button"
              onClick={() => void loadBootstrap()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-bold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* KPI Ribbon */}
        {reports && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs tabular-nums">
            <div className="rounded-lg bg-white/10 border border-white/15 p-3">
              <p className="text-[var(--maze-text-muted)] font-medium">Total Events</p>
              <p className="text-lg font-extrabold mt-0.5">{reports.totals.events_count}</p>
            </div>
            <div className="rounded-lg bg-white/10 border border-white/15 p-3">
              <p className="text-[var(--maze-text-muted)] font-medium">Sold / Checked In</p>
              <p className="text-lg font-extrabold mt-0.5">
                {reports.totals.tickets_sold} / {reports.totals.tickets_checked_in}
              </p>
            </div>
            <div className="rounded-lg bg-white/10 border border-white/15 p-3">
              <p className="text-[var(--maze-text-muted)] font-medium">Deferred Rev (2300)</p>
              <p className="text-base font-extrabold mt-0.5">
                {fmtKesMinor(reports.totals.deferred_revenue_minor)}
              </p>
            </div>
            <div className="rounded-lg bg-white/10 border border-white/15 p-3">
              <p className="text-[var(--maze-text-muted)] font-medium">Recognized Rev</p>
              <p className="text-base font-extrabold mt-0.5">
                {fmtKesMinor(reports.totals.recognized_revenue_minor)}
              </p>
            </div>
            <div className="rounded-lg bg-white/10 border border-white/15 p-3">
              <p className="text-[var(--maze-text-muted)] font-medium">Sponsor Collected</p>
              <p className="text-base font-extrabold mt-0.5">
                {fmtKesMinor(reports.totals.sponsor_collected_minor)}
              </p>
            </div>
            <div className="rounded-lg bg-white/10 border border-white/15 p-3">
              <p className="text-[var(--maze-text-muted)] font-medium">Total Costs</p>
              <p className="text-base font-extrabold mt-0.5">
                {fmtKesMinor(reports.totals.expenses_total_minor)}
              </p>
            </div>
          </div>
        )}
      </header>

      {/* Sub-Tab Bar */}
      <nav aria-label="Events ERP Sections" className="flex flex-wrap gap-1.5">
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-bold transition-colors ${
                active
                  ? 'bg-[#4A044E] border-[#4A044E] text-white'
                  : 'bg-[var(--maze-surface)] border-[var(--maze-border)] text-[var(--maze-text)] hover:border-[var(--maze-accent)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      {loading && !data ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          Loading Events &amp; Planners ERP workspace...
        </div>
      ) : (
        <>
          {/* ==================== 1. EVENTS & DEFERRED REVENUE ==================== */}
          {subTab === 'overview' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {!isReadOnlyRole && (
                <section className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900">
                      {editingEventId ? 'Edit Event Record' : 'Create Event Record'}
                    </h3>
                    {editingEventId && (
                      <Allow need="sales.create"><button
                        type="button"
                        onClick={resetEventForm}
                        className="text-xs font-semibold text-[var(--maze-accent)] hover:underline"
                      >
                        + New Event
                      </button></Allow>
                    )}
                  </div>
                  <Allow need="sales.create"><form onSubmit={handleSaveEvent} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-600 mb-1">Event Title *</label>
                      <input
                        type="text"
                        required
                        value={evTitle}
                        onChange={(e) => setEvTitle(e.target.value)}
                        placeholder="e.g. Rift Valley Summer Acoustic Fest"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Venue *</label>
                      <input
                        type="text"
                        required
                        value={evVenue}
                        onChange={(e) => setEvVenue(e.target.value)}
                        placeholder="e.g. Carnivore Grounds"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">County</label>
                      <MazeSelect
                        value={evCounty}
                        onChange={(e) => setEvCounty(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        {KENYA_COUNTIES.map((c) => (
                          <option key={c.name} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </MazeSelect>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Event Date *</label>
                      <input
                        type="date"
                        required
                        value={evDate}
                        onChange={(e) => setEvDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Start Time</label>
                      <input
                        type="time"
                        value={evStartTime}
                        onChange={(e) => setEvStartTime(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Total Capacity</label>
                      <input
                        type="number"
                        min="0"
                        value={evCapacity}
                        onChange={(e) => setEvCapacity(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Event Budget (KES)</label>
                      <input
                        type="number"
                        min="0"
                        value={evBudgetKes}
                        onChange={(e) => setEvBudgetKes(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Event Type</label>
                      <input
                        type="text"
                        value={evType}
                        onChange={(e) => setEvType(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Status</label>
                      <MazeSelect
                        value={evStatus}
                        onChange={(e) => setEvStatus(e.target.value as ErpEventStatus)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="DRAFT">DRAFT</option>
                        <option value="PUBLISHED">PUBLISHED</option>
                        <option value="ON_SALE">ON_SALE</option>
                        <option value="CHECKIN_OPEN">CHECKIN_OPEN</option>
                        <option value="COMPLETED">COMPLETED</option>
                        <option value="CANCELLED">CANCELLED</option>
                      </MazeSelect>
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1">
                      <label className="inline-flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={evPublishConsumer}
                          onChange={(e) => setEvPublishConsumer(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        Sync listing to Consumer App Events
                      </label>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-medium text-slate-500">
                          Standard Ticket (KES)
                        </span>
                        <input
                          type="number"
                          min="0"
                          value={evConsumerFeeKes}
                          onChange={(e) => setEvConsumerFeeKes(e.target.value)}
                          placeholder="Ticket KES"
                          className="w-28 px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#A21CAF] hover:bg-[#86198F] text-white font-bold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {busy ? 'Saving...' : editingEventId ? 'Update Event' : 'Create Event'}
                    </button>
                  </form></Allow>
                </section>
              )}

              <div className={`${isReadOnlyRole ? 'xl:col-span-12' : 'xl:col-span-7'} space-y-4`}>
                <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">
                    Event Portfolio &amp; Deferred Revenue Recognition
                  </h3>
                  {!data || data.events.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-500">
                      No events registered yet. Create your first event on the left to start ticketing, budgeting, and offline QR gate check-ins.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {data.events.map((ev) => {
                        const prof = reports?.profitability.find((p) => p.event_id === ev.id);
                        const isSel = ev.id === activeEvent?.id;
                        return (
                          <div
                            key={ev.id}
                            className={`rounded-xl border p-4 space-y-2.5 text-xs transition-colors ${
                              isSel ? 'border-[var(--maze-accent)] bg-[var(--maze-surface-muted)]' : 'border-[var(--maze-border)] bg-[var(--maze-surface)]'
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-[11px] font-bold text-[var(--maze-text)]">
                                    {ev.event_code}
                                  </span>
                                  <h4 className="text-sm font-extrabold text-slate-900">{ev.title}</h4>
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                                    {ev.status}
                                  </span>
                                  {ev.revenue_recognized ? (
                                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                                      REVENUE RECOGNIZED
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                      DEFERRED UNTIL {ev.event_date}
                                    </span>
                                  )}
                                </div>
                                <p className="text-slate-600 mt-0.5">
                                  {ev.event_date} · {ev.start_time} · {ev.venue} ({ev.county}) · Cap {ev.capacity} · Budget {fmtKesMinor(ev.budget_minor)}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedEventId(ev.id)}
                                  className="px-2.5 py-1 rounded border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  {isSel ? 'Active' : 'Select'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedEventId(ev.id);
                                    setSubTab('tickets');
                                  }}
                                  className="px-2.5 py-1 rounded border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] font-semibold text-[var(--maze-text)] hover:opacity-80"
                                >
                                  Sell Tickets
                                </button>
                                {!isReadOnlyRole && (
                                  <Allow need="ledger.post"><button
                                    type="button"
                                    onClick={() => {
                                      const today = new Date().toISOString().slice(0, 10);
                                      setSelectedEventId(ev.id);
                                      setExStage(
                                        ev.status === 'COMPLETED' || ev.revenue_recognized || ev.event_date < today
                                          ? 'POST_EVENT'
                                          : 'DURING_EVENT'
                                      );
                                      setExIsUnprecedented(true);
                                      setSubTab('budget_expenses');
                                    }}
                                    className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 font-semibold text-amber-900 hover:bg-amber-100"
                                  >
                                    + Log During/Post Expense
                                  </button></Allow>
                                )}
                                {!isReadOnlyRole && (
                                  <Allow need="sales.create"><button
                                    type="button"
                                    onClick={() => startEditingEvent(ev)}
                                    className="px-2.5 py-1 rounded border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50"
                                  >
                                    Edit
                                  </button></Allow>
                                )}
                                {!isReadOnlyRole && !ev.revenue_recognized && (
                                  <Allow need="ledger.post"><button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleRecognizeRevenue(ev)}
                                    className="px-2.5 py-1 rounded bg-[#0F5132] hover:bg-[#0B3D26] text-white font-bold"
                                  >
                                    Recognize Deferred Revenue
                                  </button></Allow>
                                )}
                              </div>
                            </div>
                            {prof && (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 tabular-nums">
                                <div>
                                  <span className="text-slate-500">Tickets Sold:</span>{' '}
                                  <span className="font-bold text-slate-900">{prof.tickets_sold}</span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Deferred (2300):</span>{' '}
                                  <span className="font-bold text-amber-800">
                                    {fmtKesMinor(prof.deferred_ticket_revenue_minor)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Recognized (4020):</span>{' '}
                                  <span className="font-bold text-emerald-800">
                                    {fmtKesMinor(prof.recognized_ticket_revenue_minor)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Total Cost:</span>{' '}
                                  <span className="font-bold text-slate-900">
                                    {fmtKesMinor(prof.total_cost_minor)}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Deferred Revenue Schedules Table */}
                {data && data.deferred_schedules.length > 0 && (
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                      Deferred Revenue Schedules (accounting_schedules)
                    </h4>
                    <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-60">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="py-2 px-3 text-left font-semibold">Schedule</th>
                            <th className="py-2 px-3 text-left font-semibold">Release Date</th>
                            <th className="py-2 px-3 text-left font-semibold">Accts</th>
                            <th className="py-2 px-3 text-right font-semibold">Total</th>
                            <th className="py-2 px-3 text-right font-semibold">Released</th>
                            <th className="py-2 px-3 text-left font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 tabular-nums">
                          {data.deferred_schedules.slice(0, 40).map((sch) => (
                            <tr key={sch.id}>
                              <td className="py-2 px-3 font-medium text-slate-900">{sch.title}</td>
                              <td className="py-2 px-3 font-mono text-slate-600">
                                {sch.next_release_date}
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-500">
                                {sch.source_account_code} → {sch.recognition_account_code}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-semibold">
                                {fmtKesMinor(sch.total_minor)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono text-emerald-700">
                                {fmtKesMinor(sch.recognized_minor)}
                              </td>
                              <td className="py-2 px-3 font-bold text-slate-700">{sch.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}

          {/* ==================== 2. TICKETS, WINDOWS & REFUNDS ==================== */}
          {subTab === 'tickets' && (
            <div className="space-y-5">
              {!activeEvent ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
                  <p className="text-sm font-semibold text-slate-700">
                    Create or select an event first to start selling QR tickets.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSubTab('overview')}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#A21CAF] text-white text-xs font-bold min-h-[44px]"
                  >
                    <Plus className="w-4 h-4" />
                    Go to Events &amp; Create Event
                  </button>
                </div>
              ) : (
                <>
                  {/* Express Tap-to-Sell Ticket Counter (Simple & Accessible 3-Step Flow) */}
                  <section
                    aria-label="Express Ticket Selling Counter"
                    className="rounded-xl border-2 border-[var(--maze-border)] bg-[var(--maze-surface)] p-4 sm:p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#A21CAF]">
                          Simple Ticket Counter · {activeEvent.title}
                        </p>
                        <h3 className="text-base font-extrabold text-slate-900">
                          Sell Tickets in 3 Taps (Auto QR Pass &amp; Deferred Revenue)
                        </h3>
                      </div>
                      {selectedWindowStatus && (
                        <span
                          role="status"
                          className={`px-3 py-1 rounded-lg text-xs font-bold ${
                            selectedWindowStatus.allowed
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {selectedWindowStatus.allowed ? 'ON SALE' : selectedWindowStatus.window_status} ·{' '}
                          {selectedWindowStatus.remaining} seats left
                        </span>
                      )}
                    </div>

                    {eventCategories.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--maze-border)] bg-[var(--maze-surface)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-bold text-slate-900">
                            No ticket tiers set up for "{activeEvent.title}" yet
                          </p>
                          <p className="text-xs text-slate-600">
                            Create a ready-to-sell Standard Ticket tier in one click or customize tiers below.
                          </p>
                        </div>
                        {!isReadOnlyRole && (
                          <Allow need="sales.create"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleQuickCreateDefaultTier()}
                            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#A21CAF] hover:bg-[#86198F] text-white text-xs font-bold min-h-[44px] shrink-0"
                          >
                            <Ticket className="w-4 h-4" />
                            Create Standard Ticket Tier (KES {Math.max(0, Number(evConsumerFeeKes) || 1500).toLocaleString('en-KE')})
                          </button></Allow>
                        )}
                      </div>
                    ) : (
                      <Allow need="sales.create"><form onSubmit={handleCreateOrder} className="space-y-4">
                        {/* Step 1: Visual Tier Cards */}
                        <div className="space-y-1.5">
                          <span className="block text-xs font-bold text-slate-800">
                            1. Select Ticket Tier
                          </span>
                          <div
                            role="radiogroup"
                            aria-label="Ticket Tiers"
                            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5"
                          >
                            {eventCategories.map((cat) => {
                              const w = evaluateTicketSaleWindow(cat, {
                                qty: 1,
                                nowIso: new Date().toISOString(),
                              });
                              const isSelected = selectedCategory?.id === cat.id;
                              return (
                                <button
                                  key={cat.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={isSelected}
                                  onClick={() => setOrdCategoryId(cat.id)}
                                  className={`text-left rounded-xl border-2 p-3.5 min-h-[76px] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A21CAF] ${
                                    isSelected
                                      ? 'border-[var(--maze-accent)] bg-[var(--maze-surface-muted)] shadow-sm'
                                      : 'border-[var(--maze-border)] bg-[var(--maze-surface)] hover:border-[var(--maze-accent)]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-sm font-extrabold text-slate-900 truncate">
                                      {cat.name}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                        w.allowed
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : 'bg-amber-100 text-amber-900'
                                      }`}
                                    >
                                      {w.remaining > 0 ? `${w.remaining} left` : 'SOLD OUT'}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline justify-between gap-2 mt-1.5">
                                    <span className="text-base font-mono font-extrabold text-[#A21CAF]">
                                      {fmtKesMinor(cat.price_minor)}
                                    </span>
                                    <span className="text-[11px] text-slate-500">
                                      {cat.sold_count}/{cat.capacity} sold
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Step 2 & 3: Quantity Stepper, Buyer & Payment */}
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                          <div className="md:col-span-4 space-y-1.5">
                            <label htmlFor="express-ticket-qty" className="block text-xs font-bold text-slate-800">
                              2. Quantity
                            </label>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                aria-label="Decrease ticket quantity"
                                onClick={() => stepOrderQty(-1)}
                                className="min-w-[44px] min-h-[44px] rounded-lg border border-slate-300 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-800 font-bold focus-visible:ring-2 focus-visible:ring-[#A21CAF]"
                              >
                                <Minus className="w-4 h-4" />
                              </button>
                              <input
                                id="express-ticket-qty"
                                type="number"
                                min="1"
                                max="50"
                                required
                                value={ordQty}
                                onChange={(e) => setOrdQty(e.target.value)}
                                className="w-16 min-h-[44px] px-2 rounded-lg border border-slate-300 bg-white text-center text-sm font-mono font-extrabold text-slate-900"
                              />
                              <button
                                type="button"
                                aria-label="Increase ticket quantity"
                                onClick={() => stepOrderQty(1)}
                                className="min-w-[44px] min-h-[44px] rounded-lg border border-slate-300 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-800 font-bold focus-visible:ring-2 focus-visible:ring-[#A21CAF]"
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                              {[1, 2, 5].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setOrdQty(String(preset))}
                                  className={`min-h-[44px] px-2.5 rounded-lg border text-xs font-bold ${
                                    parsedOrderQty === preset
                                      ? 'border-[var(--maze-accent)] bg-[var(--maze-surface-muted)] text-[var(--maze-text)]'
                                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  {preset}x
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="md:col-span-4 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <label htmlFor="express-buyer-name" className="block text-xs font-bold text-slate-800">
                                Buyer Name
                              </label>
                              <button
                                type="button"
                                onClick={() => setOrdBuyerName('Walk-in Guest')}
                                className="text-[11px] font-bold text-[#A21CAF] hover:underline"
                              >
                                Use Walk-in Guest
                              </button>
                            </div>
                            <input
                              id="express-buyer-name"
                              type="text"
                              value={ordBuyerName}
                              onChange={(e) => setOrdBuyerName(e.target.value)}
                              placeholder="Full Name (defaults to Walk-in Guest)"
                              className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
                            />
                          </div>

                          <div className="md:col-span-4 space-y-1.5">
                            <span className="block text-xs font-bold text-slate-800">
                              3. Payment Method
                            </span>
                            <div className="grid grid-cols-3 gap-1.5">
                              {([
                                ['mpesa', 'M-Pesa'],
                                ['cash', 'Cash'],
                                ['bank', 'Bank/Card'],
                              ] as Array<[EventPaymentMethod, string]>).map(([method, label]) => (
                                <button
                                  key={method}
                                  type="button"
                                  aria-pressed={ordPaymentMethod === method}
                                  onClick={() => setOrdPaymentMethod(method)}
                                  className={`min-h-[44px] px-2 rounded-lg border text-xs font-bold transition-colors ${
                                    ordPaymentMethod === method
                                      ? 'border-[#0F5132] bg-[#0F5132] text-white'
                                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                                  }`}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* Optional Extra Fields (Collapsible for Clean Counter UX) */}
                        <div>
                          <button
                            type="button"
                            aria-expanded={ordShowOptional}
                            onClick={() => setOrdShowOptional((p) => !p)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 py-1"
                          >
                            {ordShowOptional ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                            Optional details (Phone, M-Pesa Ref, Promo Code, Seat Prefix, Corporate Credit)
                          </button>
                          {ordShowOptional && (
                            <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs bg-white rounded-xl border border-slate-200 p-3">
                              <div>
                                <label htmlFor="ord-phone" className="block font-medium text-slate-600 mb-1">
                                  Buyer Phone
                                </label>
                                <input
                                  id="ord-phone"
                                  type="tel"
                                  value={ordBuyerPhone}
                                  onChange={(e) => setOrdBuyerPhone(e.target.value)}
                                  placeholder="0712..."
                                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300"
                                />
                              </div>
                              <div>
                                <label htmlFor="ord-ref" className="block font-medium text-slate-600 mb-1">
                                  M-Pesa / Bank Ref
                                </label>
                                <input
                                  id="ord-ref"
                                  type="text"
                                  value={ordPaymentRef}
                                  onChange={(e) => setOrdPaymentRef(e.target.value)}
                                  placeholder="Receipt code"
                                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 font-mono"
                                />
                              </div>
                              <div>
                                <label htmlFor="ord-promo" className="block font-medium text-slate-600 mb-1">
                                  Promo Code
                                </label>
                                <input
                                  id="ord-promo"
                                  type="text"
                                  value={ordPromoCode}
                                  onChange={(e) => setOrdPromoCode(e.target.value)}
                                  placeholder="Optional code"
                                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300 uppercase"
                                />
                              </div>
                              <div>
                                <label htmlFor="ord-seat" className="block font-medium text-slate-600 mb-1">
                                  Seat / Zone Prefix
                                </label>
                                <input
                                  id="ord-seat"
                                  type="text"
                                  value={ordSeatPrefix}
                                  onChange={(e) => setOrdSeatPrefix(e.target.value)}
                                  placeholder="e.g. VIP-A"
                                  className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300"
                                />
                              </div>
                              <div className="flex flex-col justify-between gap-1.5">
                                <button
                                  type="button"
                                  aria-pressed={ordPaymentMethod === 'credit'}
                                  onClick={() => setOrdPaymentMethod('credit')}
                                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold ${
                                    ordPaymentMethod === 'credit'
                                      ? 'border-amber-600 bg-amber-100 text-amber-950'
                                      : 'border-slate-300 bg-slate-50 text-slate-700'
                                  }`}
                                >
                                  Corporate Credit (AR 1100)
                                </button>
                                <label className="inline-flex items-center gap-2 font-medium text-slate-700 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={ordAddGuest}
                                    onChange={(e) => setOrdAddGuest(e.target.checked)}
                                    className="rounded border-slate-300"
                                  />
                                  Add to Guest List
                                </label>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Checkout Footer */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--maze-border)]">
                          <div>
                            <p className="text-xs text-slate-600">
                              Total for {parsedOrderQty} × {selectedCategory?.name || 'Ticket'} ({ordPaymentMethod.toUpperCase()})
                            </p>
                            <p className="text-2xl font-mono font-extrabold text-slate-900 tabular-nums">
                              {fmtKesMinor(estimatedOrderTotalMinor)}
                            </p>
                          </div>
                          {!isReadOnlyRole && (
                            <button
                              type="submit"
                              disabled={busy || !selectedWindowStatus?.allowed}
                              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-sm font-extrabold min-h-[48px] shadow-sm focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#0F5132]"
                            >
                              <Ticket className="w-4 h-4" />
                              {busy ? 'Issuing Ticket...' : `Sell & Issue ${parsedOrderQty} QR Ticket${parsedOrderQty > 1 ? 's' : ''}`}
                            </button>
                          )}
                        </div>
                      </form></Allow>
                    )}

                    {/* Instant Confirmation & Shareable QR Pass Card */}
                    {lastIssuedReceipt && (
                      <div
                        role="status"
                        aria-live="polite"
                        className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-emerald-950 font-extrabold text-sm">
                            <CheckCircle2 className="w-5 h-5 text-emerald-700" />
                            <span>
                              Tickets Issued · {lastIssuedReceipt.order.order_no} ({lastIssuedReceipt.order.buyer_name})
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyTicketPass(
                                  lastIssuedReceipt.order,
                                  lastIssuedReceipt.tickets
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400 bg-white text-emerald-900 font-bold min-h-[36px]"
                            >
                              {copiedOrderId === lastIssuedReceipt.order.id ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              {copiedOrderId === lastIssuedReceipt.order.id ? 'Copied!' : 'Copy Pass Text'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSubTab('checkin_guests')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#4A044E] text-white font-bold min-h-[36px]"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              QR Gate Check-In
                            </button>
                            <button
                              type="button"
                              onClick={() => setLastIssuedReceipt(null)}
                              className="px-2.5 py-1.5 rounded-lg text-emerald-900 font-semibold hover:underline"
                            >
                              Dismiss
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                          {lastIssuedReceipt.tickets.map((t) => (
                            <div
                              key={t.id}
                              className="rounded-lg border border-emerald-200 bg-white p-2.5 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-extrabold text-slate-900">
                                  {t.ticket_code}
                                </span>
                                {t.seat_label && (
                                  <span className="px-1.5 py-0.5 rounded bg-[var(--maze-surface-muted)] text-[var(--maze-text)] font-bold text-[10px]">
                                    {t.seat_label}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-600 truncate">
                                Holder: {t.holder_name}
                              </p>
                              <p className="text-[10px] font-mono text-slate-500 truncate">
                                QR Token: {t.qr_token}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Ticket Categories & Accessible Sale Window Editor */}
                  {!isReadOnlyRole && (
                    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900">
                          Manage Ticket Tiers &amp; Sale Windows — {activeEvent.title}
                        </h3>
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              const nowLocal = new Date().toISOString().slice(0, 16);
                              const evEnd = `${activeEvent.event_date}T23:59`;
                              setCatWindowStart(nowLocal);
                              setCatWindowEnd(evEnd >= nowLocal ? evEnd : nowLocal);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 font-semibold text-slate-700"
                          >
                            Preset: Open Now → Event Day
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const start = new Date().toISOString().slice(0, 16);
                              const end = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 16);
                              setCatWindowStart(start);
                              setCatWindowEnd(end);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 font-semibold text-slate-700"
                          >
                            Preset: 7-Day Early Bird
                          </button>
                        </div>
                      </div>
                      <Allow need="sales.create"><form onSubmit={handleSaveCategory} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                        <div>
                          <label htmlFor="cat-name" className="block font-medium text-slate-600 mb-1">
                            Category Name *
                          </label>
                          <input
                            id="cat-name"
                            type="text"
                            required
                            value={catName}
                            onChange={(e) => setCatName(e.target.value)}
                            placeholder="e.g. Early Bird VIP"
                            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300"
                          />
                        </div>
                        <div>
                          <label htmlFor="cat-group" className="block font-medium text-slate-600 mb-1">
                            Tier Group
                          </label>
                          <input
                            id="cat-group"
                            type="text"
                            value={catTierGroup}
                            onChange={(e) => setCatTierGroup(e.target.value)}
                            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300"
                          />
                        </div>
                        <div>
                          <label htmlFor="cat-price" className="block font-medium text-slate-600 mb-1">
                            Price (KES, Tax Incl)
                          </label>
                          <input
                            id="cat-price"
                            type="number"
                            min="0"
                            value={catPriceKes}
                            onChange={(e) => setCatPriceKes(e.target.value)}
                            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 font-mono"
                          />
                        </div>
                        <div>
                          <label htmlFor="cat-cap" className="block font-medium text-slate-600 mb-1">
                            Tier Capacity
                          </label>
                          <input
                            id="cat-cap"
                            type="number"
                            min="0"
                            value={catCapacity}
                            onChange={(e) => setCatCapacity(e.target.value)}
                            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 font-mono"
                          />
                        </div>
                        <div>
                          <label htmlFor="cat-tax" className="block font-medium text-slate-600 mb-1">
                            VAT Tax Code
                          </label>
                          <MazeSelect
                            id="cat-tax"
                            value={catTaxTyCd}
                            onChange={(e) => setCatTaxTyCd(e.target.value)}
                            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white"
                          >
                            <option value="B">B (Standard 16% VAT)</option>
                            <option value="E">E (8% Special)</option>
                            <option value="C">C (Zero-Rated 0%)</option>
                            <option value="D">D (Exempt 0%)</option>
                          </MazeSelect>
                        </div>
                        <div>
                          <label htmlFor="cat-win-start" className="block font-medium text-slate-600 mb-1">
                            Sale Window Start
                          </label>
                          <input
                            id="cat-win-start"
                            type="datetime-local"
                            value={catWindowStart.slice(0, 16)}
                            onChange={(e) => setCatWindowStart(e.target.value)}
                            className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 font-mono"
                          />
                        </div>
                        <div>
                          <label htmlFor="cat-win-end" className="block font-medium text-slate-600 mb-1">
                            Sale Window End
                          </label>
                          <input
                            id="cat-win-end"
                            type="datetime-local"
                            value={catWindowEnd.slice(0, 16)}
                            onChange={(e) => setCatWindowEnd(e.target.value)}
                            className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 font-mono"
                          />
                        </div>
                        <div>
                          <label htmlFor="cat-perks" className="block font-medium text-slate-600 mb-1">
                            Perks (comma-separated)
                          </label>
                          <input
                            id="cat-perks"
                            type="text"
                            value={catPerks}
                            onChange={(e) => setCatPerks(e.target.value)}
                            className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300"
                          />
                        </div>
                        <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                          <button
                            type="submit"
                            disabled={busy}
                            className="px-5 py-2.5 rounded-lg bg-[#A21CAF] hover:bg-[#86198F] text-white font-bold min-h-[42px]"
                          >
                            {busy ? 'Saving...' : 'Add / Save Ticket Tier'}
                          </button>
                        </div>
                      </form></Allow>
                    </section>
                  )}

                  {/* Ticket Orders & Refund Ledger */}
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <h4 className="text-sm font-bold text-slate-900">
                      Ticket Orders &amp; Refund Processing ({eventOrders.length})
                    </h4>

                    {refundOrderTarget && (
                      <Allow need="sales.void"><form
                        onSubmit={handleSubmitRefund}
                        className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs items-end"
                      >
                        <div className="sm:col-span-5 flex items-center justify-between">
                          <p className="font-bold text-rose-900">
                            Issue Refund for {refundOrderTarget.order_no} ({refundOrderTarget.buyer_name} ·{' '}
                            {refundOrderTarget.deferred_status === 'DEFERRED'
                              ? 'Reverses Deferred Liability 2300/2310'
                              : 'Posts Sales Return 4030'}
                            )
                          </p>
                          <button
                            type="button"
                            onClick={() => setRefundOrderTarget(null)}
                            className="text-rose-700 font-semibold hover:underline"
                          >
                            Cancel
                          </button>
                        </div>
                        <div>
                          <label className="block font-medium text-rose-900 mb-1">Qty to Refund</label>
                          <input
                            type="number"
                            min="1"
                            max={Math.max(1, refundOrderTarget.qty - refundOrderTarget.refunded_qty)}
                            value={refundQty}
                            onChange={(e) => setRefundQty(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded border border-rose-300 bg-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-rose-900 mb-1">Fee Retained (bps)</label>
                          <input
                            type="number"
                            min="0"
                            max="5000"
                            value={refundFeeBps}
                            onChange={(e) => setRefundFeeBps(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded border border-rose-300 bg-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-rose-900 mb-1">Refund Method</label>
                          <MazeSelect
                            value={refundMethod}
                            onChange={(e) => setRefundMethod(e.target.value as EventPaymentMethod)}
                            className="w-full px-2.5 py-1.5 rounded border border-rose-300 bg-white"
                          >
                            <option value="mpesa">M-Pesa</option>
                            <option value="cash">Cash</option>
                            <option value="bank">Bank</option>
                          </MazeSelect>
                        </div>
                        <div>
                          <label className="block font-medium text-rose-900 mb-1">Reason *</label>
                          <input
                            type="text"
                            required
                            value={refundReason}
                            onChange={(e) => setRefundReason(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded border border-rose-300 bg-white"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-3 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold"
                        >
                          {busy ? 'Processing...' : 'Confirm Refund'}
                        </button>
                      </form></Allow>
                    )}

                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="py-2 px-3 text-left font-semibold">Order</th>
                            <th className="py-2 px-3 text-left font-semibold">Buyer</th>
                            <th className="py-2 px-3 text-right font-semibold">Qty</th>
                            <th className="py-2 px-3 text-right font-semibold">Total</th>
                            <th className="py-2 px-3 text-left font-semibold">Deferred Status</th>
                            <th className="py-2 px-3 text-left font-semibold">Order Status</th>
                            <th className="py-2 px-3 text-right font-semibold">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 tabular-nums">
                          {eventOrders.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-6 text-center text-slate-500">
                                No ticket orders recorded yet.
                              </td>
                            </tr>
                          ) : (
                            eventOrders.map((ord) => {
                              const refundableQty = ord.qty - ord.refunded_qty;
                              return (
                                <tr key={ord.id}>
                                  <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                                    {ord.order_no}
                                  </td>
                                  <td className="py-2 px-3 text-slate-800">
                                    {ord.buyer_name}
                                    {ord.promo_code ? (
                                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[var(--maze-surface-muted)] text-[var(--maze-text)] text-[10px] font-bold">
                                        {ord.promo_code}
                                      </span>
                                    ) : null}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono">
                                    {ord.qty}
                                    {ord.refunded_qty > 0 ? ` (-${ord.refunded_qty})` : ''}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono font-semibold">
                                    {fmtKesMinor(ord.total_minor)}
                                  </td>
                                  <td className="py-2 px-3">
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                        ord.deferred_status === 'RECOGNIZED'
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : ord.deferred_status === 'DEFERRED'
                                            ? 'bg-amber-100 text-amber-800'
                                            : 'bg-rose-100 text-rose-800'
                                      }`}
                                    >
                                      {ord.deferred_status}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 font-semibold text-slate-700">{ord.status}</td>
                                  <td className="py-2 px-3 text-right">
                                    {!isReadOnlyRole && refundableQty > 0 && ord.total_minor > 0 && (
                                      <Allow need="sales.void"><button
                                        type="button"
                                        onClick={() => {
                                          setRefundOrderTarget(ord);
                                          setRefundQty(String(refundableQty));
                                          setRefundFeeBps(
                                            String(defaultRefundPolicy?.value_int ?? 0)
                                          );
                                          setRefundMethod(ord.payment_method);
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                        Refund
                                      </button></Allow>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}
            </div>
          )}

          {/* ==================== 3. OFFLINE QR GATE & GUEST LIST ==================== */}
          {subTab === 'checkin_guests' && (
            <OfflineQrCheckInPanel
              sessionToken={sessionToken}
              businessUid={businessUid}
              event={activeEvent}
              categories={eventCategories}
              tickets={data?.tickets || []}
              guests={data?.guests || []}
              isReadOnlyRole={isReadOnlyRole}
              onNotify={onNotify}
              onReloadBootstrap={loadBootstrap}
            />
          )}

          {/* ==================== 4. SPONSORS & PRODUCTION VENDORS ==================== */}
          {subTab === 'sponsors_vendors' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              {/* Sponsors */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Award className="w-4 h-4 text-[#A21CAF]" />
                  Sponsors &amp; Deliverables ({eventSponsors.length})
                </h3>
                {!isReadOnlyRole && activeEvent && (
                  <Allow need="ledger.post"><form onSubmit={handleCreateSponsor} className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <input
                      type="text"
                      required
                      value={spName}
                      onChange={(e) => setSpName(e.target.value)}
                      placeholder="Sponsor Name *"
                      className="px-2.5 py-2 rounded-lg border border-slate-300"
                    />
                    <input
                      type="text"
                      value={spTier}
                      onChange={(e) => setSpTier(e.target.value)}
                      placeholder="Tier (Title / Gold / Silver)"
                      className="px-2.5 py-2 rounded-lg border border-slate-300"
                    />
                    <input
                      type="number"
                      min="0"
                      value={spPledgedKes}
                      onChange={(e) => setSpPledgedKes(e.target.value)}
                      placeholder="Pledged KES"
                      className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                    />
                    <input
                      type="number"
                      min="0"
                      value={spCollectedKes}
                      onChange={(e) => setSpCollectedKes(e.target.value)}
                      placeholder="Initial Collected KES"
                      className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                    />
                    <MazeSelect
                      value={spMethod}
                      onChange={(e) => setSpMethod(e.target.value as EventPaymentMethod)}
                      className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="bank">Bank Deposit</option>
                      <option value="mpesa">M-Pesa Paybill</option>
                      <option value="cash">Cash</option>
                    </MazeSelect>
                    <MazeSelect
                      value={spCampaignId}
                      onChange={(e) => setSpCampaignId(e.target.value)}
                      className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="">Optional Promo Campaign Link</option>
                      {eventCampaigns.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.campaign_name} ({c.promo_code || c.channel})
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="text"
                      value={spDeliverables}
                      onChange={(e) => setSpDeliverables(e.target.value)}
                      placeholder="Deliverables (comma-separated)"
                      className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#A21CAF] hover:bg-[#86198F] text-white font-bold"
                    >
                      Record Sponsor Pledge
                    </button>
                  </form></Allow>
                )}

                <div className="space-y-2.5">
                  {eventSponsors.map((sp) => (
                    <div key={sp.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-slate-900">{sp.sponsor_name}</span>
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-[var(--maze-surface-muted)] text-[var(--maze-text)] text-[10px] font-bold">
                            {sp.tier}
                          </span>
                        </div>
                        <span className="font-bold text-slate-700">{sp.payment_status}</span>
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 text-slate-600 tabular-nums">
                        <span>Pledged: {fmtKesMinor(sp.pledged_minor)}</span>
                        <span className="text-emerald-700 font-semibold">
                          Collected: {fmtKesMinor(sp.collected_minor)}
                        </span>
                        <span>Deliverables: {sp.deliverables_completed_pct}%</span>
                      </div>
                      {!isReadOnlyRole && sp.collected_minor < sp.pledged_minor && (
                        <div className="flex items-center gap-2 pt-1">
                          <input
                            type="number"
                            min="1"
                            value={spCollectAmounts[sp.id] || ''}
                            onChange={(e) =>
                              setSpCollectAmounts((prev) => ({ ...prev, [sp.id]: e.target.value }))
                            }
                            placeholder="Collect KES"
                            className="w-32 px-2 py-1 rounded border border-slate-300 font-mono"
                          />
                          <Allow need="ledger.post"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCollectSponsor(sp)}
                            className="px-3 py-1 rounded bg-[#0F5132] text-white font-semibold"
                          >
                            Record Receipt
                          </button></Allow>
                        </div>
                      )}
                    </div>
                  ))}
                  {eventSponsors.length === 0 && (
                    <p className="text-center text-xs text-slate-500 py-4">No sponsors added yet.</p>
                  )}
                </div>
              </section>

              {/* Production Vendors */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Truck className="w-4 h-4 text-[#0F5132]" />
                  Production Vendors (Sound, Tents, Catering) ({eventVendors.length})
                </h3>
                {!isReadOnlyRole && activeEvent && (
                  <Allow need="purchases.create"><form onSubmit={handleCreateVendor} className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <input
                      type="text"
                      required
                      value={vnName}
                      onChange={(e) => setVnName(e.target.value)}
                      placeholder="Vendor / Crew Name *"
                      className="px-2.5 py-2 rounded-lg border border-slate-300"
                    />
                    <input
                      type="text"
                      value={vnCategory}
                      onChange={(e) => setVnCategory(e.target.value)}
                      placeholder="Category (Sound, Tents, Security)"
                      className="px-2.5 py-2 rounded-lg border border-slate-300"
                    />
                    <input
                      type="number"
                      min="0"
                      value={vnContractedKes}
                      onChange={(e) => setVnContractedKes(e.target.value)}
                      placeholder="Contracted KES"
                      className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                    />
                    <input
                      type="number"
                      min="0"
                      value={vnPaidKes}
                      onChange={(e) => setVnPaidKes(e.target.value)}
                      placeholder="Deposit Paid KES"
                      className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                    />
                    <input
                      type="text"
                      value={vnPhone}
                      onChange={(e) => setVnPhone(e.target.value)}
                      placeholder="Phone"
                      className="px-2.5 py-2 rounded-lg border border-slate-300"
                    />
                    <MazeSelect
                      value={vnMethod}
                      onChange={(e) => setVnMethod(e.target.value as EventPaymentMethod)}
                      className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="mpesa">M-Pesa</option>
                      <option value="bank">Bank Transfer</option>
                      <option value="cash">Cash</option>
                    </MazeSelect>
                    <input
                      type="text"
                      value={vnDeliverables}
                      onChange={(e) => setVnDeliverables(e.target.value)}
                      placeholder="Scope / Deliverables"
                      className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white font-bold"
                    >
                      Contract Vendor &amp; Post AP Bill
                    </button>
                  </form></Allow>
                )}

                <div className="space-y-2.5">
                  {eventVendors.map((vn) => (
                    <div key={vn.id} className="rounded-lg border border-slate-200 p-3 text-xs space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-slate-900">{vn.vendor_name}</span>
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                            {vn.service_category}
                          </span>
                        </div>
                        <span className="font-bold text-slate-700">
                          {vn.delivery_status} · {vn.payment_status}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 text-slate-600 tabular-nums">
                        <span>Contracted: {fmtKesMinor(vn.contracted_minor)}</span>
                        <span className="text-emerald-700 font-semibold">
                          Paid: {fmtKesMinor(vn.paid_minor)}
                        </span>
                        <span className="text-rose-700">
                          Balance: {fmtKesMinor(Math.max(0, vn.contracted_minor - vn.paid_minor))}
                        </span>
                      </div>
                      {!isReadOnlyRole && vn.paid_minor < vn.contracted_minor && (
                        <div className="flex items-center gap-2 pt-1">
                          <input
                            type="number"
                            min="1"
                            value={vnPayAmounts[vn.id] || ''}
                            onChange={(e) =>
                              setVnPayAmounts((prev) => ({ ...prev, [vn.id]: e.target.value }))
                            }
                            placeholder="Pay KES"
                            className="w-32 px-2 py-1 rounded border border-slate-300 font-mono"
                          />
                          <Allow need="ledger.post"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handlePayVendor(vn)}
                            className="px-3 py-1 rounded bg-slate-900 text-white font-semibold"
                          >
                            Pay Vendor
                          </button></Allow>
                        </div>
                      )}
                    </div>
                  ))}
                  {eventVendors.length === 0 && (
                    <p className="text-center text-xs text-slate-500 py-4">No production vendors contracted yet.</p>
                  )}
                </div>
              </section>
            </div>
          )}

          {/* ==================== 5. BUDGET & EXPENSES ==================== */}
          {subTab === 'budget_expenses' && (
            <div className="space-y-5">
              {!activeEvent ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                  Select an event to manage budget lines and expenses.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                    {!isReadOnlyRole && (
                      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                        <h3 className="text-sm font-bold text-slate-900">
                          Add Budget Line — {activeEvent.title}
                        </h3>
                        <Allow need="purchases.create"><form onSubmit={handleCreateBudgetLine} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                          <input
                            type="text"
                            value={bgCategory}
                            onChange={(e) => setBgCategory(e.target.value)}
                            placeholder="Category"
                            className="px-2.5 py-2 rounded-lg border border-slate-300"
                          />
                          <input
                            type="text"
                            required
                            value={bgLineName}
                            onChange={(e) => setBgLineName(e.target.value)}
                            placeholder="Budget Line Name *"
                            className="px-2.5 py-2 rounded-lg border border-slate-300"
                          />
                          <input
                            type="number"
                            min="0"
                            required
                            value={bgPlannedKes}
                            onChange={(e) => setBgPlannedKes(e.target.value)}
                            placeholder="Planned KES"
                            className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                          />
                          <button
                            type="submit"
                            disabled={busy}
                            className="sm:col-span-3 px-3 py-2 rounded-lg bg-[#4A044E] text-white font-bold"
                          >
                            Save Budget Allocation
                          </button>
                        </form></Allow>
                      </section>
                    )}

                    {!isReadOnlyRole && (
                      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-slate-900">
                            Post Event Expense (Pre / During / Post-Event)
                          </h3>
                          {(activeEvent.status === 'COMPLETED' || activeEvent.revenue_recognized) && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                              POST-EVENT ADJUSTMENT ENABLED
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Unplanned expenses occurring during or after the event automatically post to GL (5225 / 1350), update Budget Variance, P&amp;L Net Profit, and Business Summary costs.
                        </p>
                        <Allow need="ledger.post"><form onSubmit={handleCreateExpense} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                          <MazeSelect
                            value={exBudgetLineId}
                            onChange={(e) => setExBudgetLineId(e.target.value)}
                            className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                          >
                            <option value="">Unbudgeted / General Budget</option>
                            {eventBudgetLines.map((bl) => (
                              <option key={bl.id} value={bl.id}>
                                {bl.line_name} ({bl.category})
                              </option>
                            ))}
                          </MazeSelect>
                          <MazeSelect
                            value={exVendorId}
                            onChange={(e) => setExVendorId(e.target.value)}
                            className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                          >
                            <option value="">No Vendor Link</option>
                            {eventVendors.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.vendor_name}
                              </option>
                            ))}
                          </MazeSelect>
                          <MazeSelect
                            aria-label="Expense Stage"
                            value={exStage}
                            onChange={(e) => setExStage(e.target.value as EventExpenseStage)}
                            className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                          >
                            <option value="PRE_EVENT">Stage: Pre-Event Prep</option>
                            <option value="DURING_EVENT">Stage: During Event / Gate Day</option>
                            <option value="POST_EVENT">Stage: Post-Event / After Event</option>
                          </MazeSelect>
                          <input
                            type="text"
                            value={exCategory}
                            onChange={(e) => setExCategory(e.target.value)}
                            placeholder="Category"
                            className="px-2.5 py-2 rounded-lg border border-slate-300"
                          />
                          <input
                            type="text"
                            required
                            value={exDescription}
                            onChange={(e) => setExDescription(e.target.value)}
                            placeholder="Expense Description *"
                            className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300"
                          />
                          <input
                            type="number"
                            min="1"
                            required
                            value={exTotalKes}
                            onChange={(e) => setExTotalKes(e.target.value)}
                            placeholder="Total KES (Tax Incl) *"
                            className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                          />
                          <input
                            type="date"
                            value={exDate}
                            onChange={(e) => setExDate(e.target.value)}
                            className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                          />
                          <MazeSelect
                            value={exTaxTyCd}
                            onChange={(e) => setExTaxTyCd(e.target.value)}
                            className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                          >
                            <option value="B">B (16% VAT Input)</option>
                            <option value="D">D (Exempt 0%)</option>
                            <option value="C">C (Zero-Rated 0%)</option>
                          </MazeSelect>
                          <MazeSelect
                            value={exPaymentMethod}
                            onChange={(e) => setExPaymentMethod(e.target.value as EventPaymentMethod)}
                            className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                          >
                            <option value="mpesa">M-Pesa (1020)</option>
                            <option value="cash">Cash (1010)</option>
                            <option value="bank">Bank (1030)</option>
                            <option value="credit">On Credit AP (2010)</option>
                          </MazeSelect>
                          <input
                            type="text"
                            value={exNotes}
                            onChange={(e) => setExNotes(e.target.value)}
                            placeholder="Reason / incident notes (optional)"
                            className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300"
                          />
                          <label className="sm:col-span-3 inline-flex items-center gap-2 font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={exIsUnprecedented}
                              onChange={(e) => setExIsUnprecedented(e.target.checked)}
                              className="rounded border-amber-400"
                            />
                            Unprecedented / Unplanned Expense (flag separately in P&amp;L &amp; Budget Variance)
                          </label>
                          <button
                            type="submit"
                            disabled={busy}
                            className="sm:col-span-3 px-3 py-2 rounded-lg bg-[#0F5132] text-white font-bold"
                          >
                            Post Expense to Ledger
                          </button>
                        </form></Allow>
                      </section>
                    )}
                  </div>

                  {/* Budget Variance Tracker */}
                  {activeEventBudgetSummary && (
                    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <h4 className="text-sm font-bold text-slate-900">
                            Budget Burn vs Planned ({fmtKesMinor(activeEventBudgetSummary.total_actual_expenses_minor)} /{' '}
                            {fmtKesMinor(activeEventBudgetSummary.event_budget_minor)})
                          </h4>
                          {(activeEventBudgetSummary.post_event_expenses_minor > 0 ||
                            activeEventBudgetSummary.unprecedented_expenses_minor > 0) && (
                            <p className="text-[11px] text-amber-800 font-medium">
                              Includes {fmtKesMinor(activeEventBudgetSummary.post_event_expenses_minor)} post-event ·{' '}
                              {fmtKesMinor(activeEventBudgetSummary.unprecedented_expenses_minor)} unprecedented
                            </p>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded font-bold ${
                            activeEventBudgetSummary.over_budget
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {activeEventBudgetSummary.over_budget ? 'OVER BUDGET' : 'WITHIN BUDGET'} ·{' '}
                          {(activeEventBudgetSummary.utilization_bps / 100).toFixed(1)}%
                        </span>
                      </div>
                      <div className="space-y-2">
                        {activeEventBudgetSummary.lines.map((line) => {
                          const pct = line.is_unbudgeted
                            ? 100
                            : Math.min(100, Math.round(line.utilization_bps / 100));
                          return (
                            <div key={line.budget_line_id} className="space-y-1">
                              <div className="flex flex-wrap justify-between gap-2 font-medium">
                                <span className="inline-flex items-center gap-1.5">
                                  <span>
                                    {line.line_name} ({line.category})
                                  </span>
                                  {line.is_unbudgeted && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                      UNBUDGETED / UNPRECEDENTED
                                    </span>
                                  )}
                                </span>
                                <span className="font-mono">
                                  {fmtKesMinor(line.actual_minor)} / {fmtKesMinor(line.planned_minor)}
                                </span>
                              </div>
                              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    line.over_budget ? 'bg-rose-600' : 'bg-[#0F5132]'
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Posted Expenses Table */}
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                      Posted Event Expenses ({eventExpenses.length})
                    </h4>
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="py-2 px-3 text-left font-semibold">Date</th>
                            <th className="py-2 px-3 text-left font-semibold">Stage / Flag</th>
                            <th className="py-2 px-3 text-left font-semibold">Category</th>
                            <th className="py-2 px-3 text-left font-semibold">Description</th>
                            <th className="py-2 px-3 text-left font-semibold">Payment</th>
                            <th className="py-2 px-3 text-right font-semibold">Net</th>
                            <th className="py-2 px-3 text-right font-semibold">Input VAT</th>
                            <th className="py-2 px-3 text-right font-semibold">Total</th>
                            <th className="py-2 px-3 text-right font-semibold">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 tabular-nums">
                          {eventExpenses.map((ex) => {
                            const stage = ex.expense_stage || 'PRE_EVENT';
                            const payStatus =
                              ex.payment_status ||
                              (ex.payment_method === 'credit' ? 'UNPAID' : 'PAID');
                            return (
                              <tr key={ex.id}>
                                <td className="py-2 px-3 font-mono">{ex.expense_date}</td>
                                <td className="py-2 px-3">
                                  <div className="flex flex-wrap gap-1">
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                        stage === 'POST_EVENT'
                                          ? 'bg-[var(--maze-surface-muted)] text-[var(--maze-text)]'
                                          : stage === 'DURING_EVENT'
                                            ? 'bg-sky-100 text-sky-900'
                                            : 'bg-slate-100 text-slate-700'
                                      }`}
                                    >
                                      {stage}
                                    </span>
                                    {Boolean(ex.is_unprecedented) && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                        UNPRECEDENTED
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2 px-3">{ex.category}</td>
                                <td className="py-2 px-3 font-medium text-slate-900">
                                  {ex.description}
                                  {ex.notes ? (
                                    <span className="block text-[10px] text-slate-500 font-normal">
                                      {ex.notes}
                                    </span>
                                  ) : null}
                                </td>
                                <td className="py-2 px-3">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                      payStatus === 'UNPAID'
                                        ? 'bg-rose-100 text-rose-800'
                                        : 'bg-emerald-100 text-emerald-800'
                                    }`}
                                  >
                                    {payStatus} ({(ex.settlement_method || ex.payment_method).toUpperCase()})
                                  </span>
                                </td>
                                <td className="py-2 px-3 text-right font-mono">
                                  {fmtKesMinor(ex.net_minor)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-slate-500">
                                  {fmtKesMinor(ex.input_vat_minor)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-bold">
                                  {fmtKesMinor(ex.total_minor)}
                                </td>
                                <td className="py-2 px-3 text-right">
                                  {!isReadOnlyRole && payStatus === 'UNPAID' && (
                                    <div className="inline-flex items-center gap-1">
                                      <MazeSelect
                                        value={exSettleMethods[ex.id] || 'mpesa'}
                                        onChange={(e) =>
                                          setExSettleMethods((prev) => ({
                                            ...prev,
                                            [ex.id]: e.target.value as EventPaymentMethod,
                                          }))
                                        }
                                        className="px-1.5 py-1 rounded border border-slate-300 bg-white text-[11px]"
                                      >
                                        <option value="mpesa">M-Pesa</option>
                                        <option value="bank">Bank</option>
                                        <option value="cash">Cash</option>
                                      </MazeSelect>
                                      <Allow need="ledger.post"><button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleSettleExpense(ex)}
                                        className="px-2 py-1 rounded bg-[#0F5132] hover:bg-[#0B3D26] text-white font-bold text-[11px]"
                                      >
                                        Settle AP
                                      </button></Allow>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                          {eventExpenses.length === 0 && (
                            <tr>
                              <td colSpan={9} className="py-6 text-center text-slate-500">
                                No expenses posted yet.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              )}
            </div>
          )}

          {/* ==================== 6. PROMOTIONS & CONSUMER APP BOOST ==================== */}
          {subTab === 'promotions' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {!isReadOnlyRole && activeEvent && (
                <section className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">
                    Create Promotion Campaign — {activeEvent.title}
                  </h3>
                  <Allow need="sales.create"><form onSubmit={handleCreateCampaign} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-600 mb-1">Campaign Name *</label>
                      <input
                        type="text"
                        required
                        value={cmName}
                        onChange={(e) => setCmName(e.target.value)}
                        placeholder="e.g. Weekend Early Bird Push"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Channel</label>
                      <input
                        type="text"
                        value={cmChannel}
                        onChange={(e) => setCmChannel(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Promo Code</label>
                      <input
                        type="text"
                        value={cmCode}
                        onChange={(e) => setCmCode(e.target.value)}
                        placeholder="e.g. MAZE10"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 uppercase font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Ticket Discount %</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={cmDiscountPct}
                        onChange={(e) => setCmDiscountPct(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Budget (KES)</label>
                      <input
                        type="number"
                        min="0"
                        value={cmBudgetKes}
                        onChange={(e) => setCmBudgetKes(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Ad Spend Now (KES)</label>
                      <input
                        type="number"
                        min="0"
                        value={cmSpendKes}
                        onChange={(e) => setCmSpendKes(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Spend Method</label>
                      <MazeSelect
                        value={cmMethod}
                        onChange={(e) => setCmMethod(e.target.value as EventPaymentMethod)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="mpesa">M-Pesa</option>
                        <option value="bank">Bank</option>
                        <option value="cash">Cash</option>
                      </MazeSelect>
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="sm:col-span-2 px-4 py-2 rounded-lg bg-[#A21CAF] hover:bg-[#86198F] text-white font-bold"
                    >
                      Save Promo Campaign
                    </button>
                  </form></Allow>
                </section>
              )}

              <section className={`${isReadOnlyRole ? 'xl:col-span-12' : 'xl:col-span-7'} rounded-xl border border-slate-200 bg-white p-4 space-y-3`}>
                <h3 className="text-sm font-bold text-slate-900">
                  Campaigns &amp; Paid Consumer App Featured Promotion ({eventCampaigns.length})
                </h3>
                <div className="space-y-3">
                  {eventCampaigns.map((cmp) => (
                    <div key={cmp.id} className="rounded-xl border border-slate-200 p-4 text-xs space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-slate-900 text-sm">{cmp.campaign_name}</span>
                          {cmp.promo_code && (
                            <span className="ml-2 px-2 py-0.5 rounded bg-[var(--maze-surface-muted)] text-[var(--maze-text)] font-mono font-bold">
                              {cmp.promo_code} (-{(cmp.discount_bps / 100).toFixed(0)}%)
                            </span>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            cmp.boost_status === 'FEATURED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : cmp.boost_status === 'PENDING_STK'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          Consumer Boost: {cmp.boost_status}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-600 tabular-nums">
                        <div>
                          Budget: <span className="font-semibold text-slate-900">{fmtKesMinor(cmp.budget_minor)}</span>
                        </div>
                        <div>
                          Spend: <span className="font-semibold text-slate-900">{fmtKesMinor(cmp.spend_minor)}</span>
                        </div>
                        <div>
                          Attributed Orders: <span className="font-semibold text-slate-900">{cmp.attributed_orders}</span>
                        </div>
                        <div>
                          Attributed Rev: <span className="font-semibold text-emerald-700">{fmtKesMinor(cmp.attributed_revenue_minor)}</span>
                        </div>
                      </div>

                      {!isReadOnlyRole && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                          {cmp.boost_status !== 'FEATURED' && (
                            <>
                              <input
                                type="text"
                                value={boostPhones[cmp.id] || ''}
                                onChange={(e) =>
                                  setBoostPhones((prev) => ({ ...prev, [cmp.id]: e.target.value }))
                                }
                                placeholder="M-Pesa Phone (0712...)"
                                className="w-44 px-2.5 py-1.5 rounded-lg border border-slate-300"
                              />
                              <Allow need="sales.create"><button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleBoostOnConsumerApp(cmp)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white font-bold"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                Boost on Consumer App (M-Pesa STK)
                              </button></Allow>
                            </>
                          )}
                          {(cmp.consumer_event_id || activeEvent?.consumer_event_id) && (
                            <Allow need="sales.create"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRefreshBoostStatus(cmp)}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-700"
                            >
                              Refresh Boost Status
                            </button></Allow>
                          )}
                          {cmp.boost_mpesa_receipt && (
                            <span className="text-[11px] font-mono text-emerald-800">
                              Receipt: {cmp.boost_mpesa_receipt}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  {eventCampaigns.length === 0 && (
                    <p className="py-6 text-center text-xs text-slate-500">
                      Create a promo campaign on the left to generate discount codes and launch paid featured event boosts on the Maze consumer app.
                    </p>
                  )}
                </div>
              </section>
            </div>
          )}

          {/* ==================== 7. REPORTS & EFFECTIVE-DATED POLICIES ==================== */}
          {subTab === 'reports_policies' && reports && (
            <div className="space-y-5">
              {/* Report 1: Event Profitability */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-[#0F5132]" />
                  1. Event Profitability Report
                </h3>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2 px-3 text-left font-semibold">Event</th>
                        <th className="py-2 px-3 text-right font-semibold">Tickets</th>
                        <th className="py-2 px-3 text-right font-semibold">Deferred Rev</th>
                        <th className="py-2 px-3 text-right font-semibold">Recognized Rev</th>
                        <th className="py-2 px-3 text-right font-semibold">Sponsor Pledged</th>
                        <th className="py-2 px-3 text-right font-semibold">Total Costs</th>
                        <th className="py-2 px-3 text-right font-semibold">Net Profit</th>
                        <th className="py-2 px-3 text-right font-semibold">Margin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {reports.profitability.map((row) => (
                        <tr key={row.event_id}>
                          <td className="py-2 px-3 font-semibold text-slate-900">
                            {row.title}
                            <span className="block text-[10px] font-normal text-slate-500">
                              {row.event_date} · {row.revenue_recognized ? 'Recognized' : 'Pre-Recognition'}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono">{row.tickets_sold}</td>
                          <td className="py-2 px-3 text-right font-mono text-amber-800">
                            {fmtKesMinor(row.deferred_ticket_revenue_minor)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-emerald-700">
                            {fmtKesMinor(row.recognized_ticket_revenue_minor)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">
                            {fmtKesMinor(row.sponsor_pledged_minor)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-rose-700">
                            {fmtKesMinor(row.total_cost_minor)}
                            {(row.post_event_expenses_minor > 0 || row.unprecedented_expenses_minor > 0) && (
                              <span className="block text-[10px] font-normal text-amber-800">
                                Post: {fmtKesMinor(row.post_event_expenses_minor)} · Unplan:{' '}
                                {fmtKesMinor(row.unprecedented_expenses_minor)}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-bold">
                            {fmtKesMinor(row.net_profit_minor)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono">
                            {(row.margin_bps / 100).toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Report 2: Ticket Sales Velocity */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#A21CAF]" />
                  2. Ticket Sales Velocity Report
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  {reports.sales_velocity.map((vel) => (
                    <div key={vel.event_id} className="rounded-lg border border-slate-200 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-900">{vel.title}</span>
                        <span className="font-mono font-bold text-[var(--maze-text)]">
                          {vel.sold_count}/{vel.capacity} ({(vel.sell_through_bps / 100).toFixed(1)}%)
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-3 text-slate-600 tabular-nums">
                        <span>Avg/Day: {vel.avg_daily_tickets}</span>
                        <span>Remaining: {vel.remaining_capacity}</span>
                        <span>
                          Est. Days to Sellout:{' '}
                          {vel.projected_days_to_sellout ?? 'N/A'}
                        </span>
                      </div>
                      {vel.categories.length > 0 && (
                        <div className="space-y-1 pt-1 border-t border-slate-100">
                          {vel.categories.map((cat) => (
                            <div key={cat.category_id} className="flex justify-between">
                              <span>
                                {cat.name} ({cat.window_status})
                              </span>
                              <span className="font-mono">
                                {cat.sold_count}/{cat.capacity} · {fmtKesMinor(cat.revenue_minor)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              {/* Report 3: Sponsorship Return & Report 4: Budget Variance */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#A21CAF]" />
                    3. Sponsorship Return Report
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2 px-3 text-left font-semibold">Sponsor</th>
                          <th className="py-2 px-3 text-right font-semibold">Pledged</th>
                          <th className="py-2 px-3 text-right font-semibold">Collected</th>
                          <th className="py-2 px-3 text-right font-semibold">Attr. Rev</th>
                          <th className="py-2 px-3 text-right font-semibold">Net Return</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {reports.sponsorship_return.map((sr) => (
                          <tr key={sr.sponsor_id}>
                            <td className="py-2 px-3 font-medium text-slate-900">
                              {sr.sponsor_name}
                              <span className="block text-[10px] text-slate-500">
                                {sr.event_title} · {sr.tier} ({sr.deliverables_completed_pct}%)
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-mono">
                              {fmtKesMinor(sr.pledged_minor)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-emerald-700">
                              {fmtKesMinor(sr.collected_minor)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono">
                              {fmtKesMinor(sr.attributed_revenue_minor)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-bold">
                              {fmtKesMinor(sr.net_return_minor)}
                            </td>
                          </tr>
                        ))}
                        {reports.sponsorship_return.length === 0 && (
                          <tr>
                            <td colSpan={5} className="py-5 text-center text-slate-500">
                              No sponsor data yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    4. Budget Variance Report
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2 px-3 text-left font-semibold">Event</th>
                          <th className="py-2 px-3 text-right font-semibold">Event Budget</th>
                          <th className="py-2 px-3 text-right font-semibold">Actual Exp</th>
                          <th className="py-2 px-3 text-right font-semibold">Variance</th>
                          <th className="py-2 px-3 text-right font-semibold">Util %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {reports.budget_variance.map((bv) => (
                          <tr key={bv.event_id}>
                            <td className="py-2 px-3 font-medium text-slate-900">
                              {bv.event_title}
                              {bv.unbudgeted_expenses_minor > 0 && (
                                <span className="block text-[10px] text-amber-800">
                                  Unbudgeted: {fmtKesMinor(bv.unbudgeted_expenses_minor)}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-mono">
                              {fmtKesMinor(bv.event_budget_minor)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono">
                              {fmtKesMinor(bv.total_actual_expenses_minor)}
                              {bv.post_event_expenses_minor > 0 && (
                                <span className="block text-[10px] text-[var(--maze-text-muted)]">
                                  Post-event: {fmtKesMinor(bv.post_event_expenses_minor)}
                                </span>
                              )}
                            </td>
                            <td
                              className={`py-2 px-3 text-right font-mono font-bold ${
                                bv.variance_vs_event_budget_minor < 0
                                  ? 'text-rose-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {fmtKesMinor(bv.variance_vs_event_budget_minor)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono">
                              {(bv.utilization_bps / 100).toFixed(1)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>

              {/* Effective-Dated Event Policy Rules */}
              <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#0F5132]" />
                    Effective-Dated Tax &amp; Event Policy Rules (Database-Driven)
                  </h3>
                  <span className="text-xs text-slate-500">
                    Review and verify seeded rules (`NEEDS_VERIFICATION`) for your business tax &amp; refund policy.
                  </span>
                </div>

                {!isReadOnlyRole && (
                  <Allow need="ledger.post"><form onSubmit={handleSavePolicy} className="grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
                    <MazeSelect
                      value={polRuleKey}
                      onChange={(e) => setPolRuleKey(e.target.value as EventPolicyRuleKey)}
                      className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      {(Object.keys(POLICY_LABELS) as EventPolicyRuleKey[]).map((k) => (
                        <option key={k} value={k}>
                          {POLICY_LABELS[k]}
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="number"
                      value={polValueInt}
                      onChange={(e) => setPolValueInt(e.target.value)}
                      placeholder="Numeric Value"
                      className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                    />
                    <input
                      type="text"
                      value={polTextValue}
                      onChange={(e) => setPolTextValue(e.target.value)}
                      placeholder="Text Value (e.g. B or 2300)"
                      className="px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                    />
                    <MazeSelect
                      value={polStatus}
                      onChange={(e) =>
                        setPolStatus(e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION')
                      }
                      className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="VERIFIED">VERIFIED</option>
                      <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                    </MazeSelect>
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-3 py-2 rounded-lg bg-[#0F5132] text-white font-bold"
                    >
                      Save Rule
                    </button>
                  </form></Allow>
                )}

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2 px-3 text-left font-semibold">Rule</th>
                        <th className="py-2 px-3 text-left font-semibold">Effective From</th>
                        <th className="py-2 px-3 text-left font-semibold">Value</th>
                        <th className="py-2 px-3 text-left font-semibold">Verification</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data?.policies.map((pol) => (
                        <tr key={pol.id}>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {POLICY_LABELS[pol.rule_key] || pol.rule_key}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600">{pol.effective_from}</td>
                          <td className="py-2 px-3 font-mono font-bold">
                            {pol.text_value ? pol.text_value : `${pol.value_int} ${pol.unit}`}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${
                                pol.verification_status === 'VERIFIED'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {pol.verification_status === 'VERIFIED' && (
                                <CheckCircle2 className="w-3 h-3" />
                              )}
                              {pol.verification_status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
};
