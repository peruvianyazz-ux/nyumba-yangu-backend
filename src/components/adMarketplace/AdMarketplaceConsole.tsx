import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  Coins,
  Megaphone,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Target,
} from 'lucide-react';
import {
  confirmAdWalletTopup,
  confirmEventPromo,
  createAdCampaign,
  createEventPromo,
  getAdAnalytics,
  getAdRules,
  getAdWallet,
  listAdCampaigns,
  listEventPromos,
  recordAdConversion,
  refundAdWallet,
  topupAdWallet,
  updateAdCampaignStatus,
  upsertAdRule,
  type AdStaffContext,
} from '../../lib/adMarketplaceApi.ts';
import type { ComplianceStaffHeaders } from '../../lib/complianceApi.ts';
import { KENYA_COUNTIES } from '../../shared/kenyaLocations.ts';
import type {
  AdAnalyticsSummary,
  AdCampaignRecord,
  AdCampaignStatus,
  AdCampaignType,
  AdConversionSource,
  AdPaidEventPromoRecord,
  AdPlacementSlot,
  AdPricingModel,
  AdPricingRuleKey,
  AdPricingRuleRecord,
  AdWalletRecord,
  AdWalletTransactionRecord,
  ResolvedAdConfig,
} from '../../shared/adMarketplace/types.ts';
import type { VendorSku } from '../../shared/types.ts';
import { isSafeAdPosterUrl, isSafeAdVideoUrl } from '../../shared/adMarketplace/media.ts';

interface AdMarketplaceConsoleProps {
  sessionToken: string;
  shopName: string;
  county?: string;
  town?: string;
  businessType?: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  staffHeaders?: ComplianceStaffHeaders;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type AdSubTab = 'campaigns' | 'wallet' | 'events' | 'analytics' | 'rules';

const CAMPAIGN_TYPE_OPTIONS: ReadonlyArray<{
  value: AdCampaignType;
  label: string;
  defaultSlot: AdPlacementSlot;
}> = [
  { value: 'sponsored_product', label: 'Sponsored Product', defaultSlot: 'sponsored_product_slot' },
  { value: 'service', label: 'Sponsored Service', defaultSlot: 'sponsored_product_slot' },
  { value: 'vendor_profile', label: 'Vendor Profile Spotlight', defaultSlot: 'featured_store_row' },
  { value: 'featured_store', label: 'Featured Store', defaultSlot: 'featured_store_row' },
  { value: 'featured_event', label: 'Featured Event', defaultSlot: 'featured_event_slot' },
  { value: 'geo_promotion', label: 'Geographic Radius Promo', defaultSlot: 'geo_spotlight' },
  { value: 'discount_campaign', label: 'Discount / Voucher Campaign', defaultSlot: 'sponsored_product_slot' },
];

const PLACEMENT_SLOTS: ReadonlyArray<{ value: AdPlacementSlot; label: string }> = [
  { value: 'sponsored_product_slot', label: 'Sponsored Product Slot' },
  { value: 'featured_store_row', label: 'Featured Store Row' },
  { value: 'featured_event_slot', label: 'Featured Event Slot' },
  { value: 'geo_spotlight', label: 'Geographic Local Spotlight' },
];

const RULE_LABELS: Record<AdPricingRuleKey, string> = {
  MIN_CPC_MINOR: 'Minimum CPC Bid (minor units)',
  MIN_CPM_MINOR: 'Minimum CPM Bid / 1k impr (minor)',
  MIN_CPA_MINOR: 'Minimum CPA Bid (minor)',
  MIN_WALLET_TOPUP_MINOR: 'Minimum M-Pesa Wallet Top-up (minor)',
  EVENT_BOOST_FEE_MINOR: 'Consumer Event Boost Fee (minor)',
  EVENT_BOOST_DURATION_DAYS: 'Event Boost Duration (days)',
  AD_TAX_APPLICABLE_FLAG: 'Apply VAT Tax Rule B (1=Yes, 0=No)',
  BOT_IMPRESSION_COOLDOWN_SEC: 'Bot Impression Cooldown (sec)',
  BOT_CLICK_COOLDOWN_SEC: 'Bot Click Cooldown (sec)',
  BOT_HOURLY_VIEWER_BURST_CAP: 'Bot Hourly Burst Cap (hits/hr)',
  ATTRIBUTION_WINDOW_DAYS: 'Click Attribution Window (days)',
};

function fmtKes(minor: number | null | undefined): string {
  const kes = Number(minor || 0) / 100;
  return `KES ${kes.toLocaleString('en-KE', {
    minimumFractionDigits: kes % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function statusClass(status: string): string {
  switch (status) {
    case 'ACTIVE':
    case 'COMPLETED':
      return 'bg-[#DCFCE7] text-[#15803D] border-[#BBF7D0]';
    case 'SCHEDULED':
    case 'PENDING':
    case 'PENDING_PAYMENT':
      return 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]';
    case 'PAUSED':
    case 'DRAFT':
      return 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]';
    case 'BUDGET_EXHAUSTED':
    case 'FAILED':
      return 'bg-[#FEE2E2] text-[#B91C1C] border-[#FECACA]';
    default:
      return 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]';
  }
}

export const AdMarketplaceConsole: React.FC<AdMarketplaceConsoleProps> = ({
  sessionToken,
  shopName,
  county = 'Nairobi',
  town = '',
  businessType = '',
  skus = [],
  isReadOnlyRole = false,
  staffHeaders,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<AdSubTab>('campaigns');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);

  const [config, setConfig] = useState<ResolvedAdConfig | null>(null);
  const [rules, setRules] = useState<AdPricingRuleRecord[]>([]);
  const [wallet, setWallet] = useState<AdWalletRecord | null>(null);
  const [transactions, setTransactions] = useState<AdWalletTransactionRecord[]>([]);
  const [campaigns, setCampaigns] = useState<AdCampaignRecord[]>([]);
  const [analytics, setAnalytics] = useState<AdAnalyticsSummary | null>(null);
  const [eventPromos, setEventPromos] = useState<AdPaidEventPromoRecord[]>([]);

  // Campaign Builder Form
  const [showNewCampaign, setShowNewCampaign] = useState(false);
  const [campName, setCampName] = useState('');
  const [campType, setCampType] = useState<AdCampaignType>('sponsored_product');
  const [campSlot, setCampSlot] = useState<AdPlacementSlot>('sponsored_product_slot');
  const [pricingModel, setPricingModel] = useState<AdPricingModel>('CPC');
  const [bidKes, setBidKes] = useState('10');
  const [dailyBudgetKes, setDailyBudgetKes] = useState('500');
  const [totalBudgetKes, setTotalBudgetKes] = useState('2500');
  const [startAt, setStartAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [endAt, setEndAt] = useState('');
  const [targetCounty, setTargetCounty] = useState(county || 'Nairobi');
  const [targetTown, setTargetTown] = useState(town || '');
  const [radiusKm, setRadiusKm] = useState('');
  const [targetVertical, setTargetVertical] = useState(businessType || '');
  const [targetSkuId, setTargetSkuId] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [discountPct, setDiscountPct] = useState('0');
  const [creativeTitle, setCreativeTitle] = useState('');
  const [creativeDesc, setCreativeDesc] = useState('');
  const [creativeMediaType, setCreativeMediaType] = useState<'image' | 'video'>('image');
  const [creativeImageUrl, setCreativeImageUrl] = useState('');
  const [creativeVideoUrl, setCreativeVideoUrl] = useState('');
  const [ctaLabel, setCtaLabel] = useState('Shop Offer');

  // M-Pesa Wallet Top-up & Refund Form
  const [topupPhone, setTopupPhone] = useState('2547');
  const [topupKes, setTopupKes] = useState('1000');
  const [topupChannel, setTopupChannel] = useState<'mpesa' | 'bank'>('mpesa');
  const [topupReceipt, setTopupReceipt] = useState('');
  const [refundKes, setRefundKes] = useState('');
  const [refundReason, setRefundReason] = useState('Unused balance withdrawal');

  // Paid Event Boost Form
  const [evTitle, setEvTitle] = useState('');
  const [evCounty, setEvCounty] = useState(county || 'Nairobi');
  const [evDate, setEvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evVenue, setEvVenue] = useState('');
  const [evDesc, setEvDesc] = useState('');
  const [evPayMethod, setEvPayMethod] = useState<'WALLET' | 'MPESA_STK'>('WALLET');
  const [evPhone, setEvPhone] = useState('2547');

  // Attribution / Conversion Recorder Form
  const [convCampaignId, setConvCampaignId] = useState('');
  const [convClickToken, setConvClickToken] = useState('');
  const [convPromoCode, setConvPromoCode] = useState('');
  const [convOrderId, setConvOrderId] = useState('');
  const [convTotalKes, setConvTotalKes] = useState('1500');
  const [convSource, setConvSource] = useState<AdConversionSource>('POS_SALE');

  // Rule Editor Form
  const [editRuleKey, setEditRuleKey] = useState<AdPricingRuleKey>('MIN_CPC_MINOR');
  const [editRuleVal, setEditRuleVal] = useState('500');
  const [editRuleVerified, setEditRuleVerified] = useState<'NEEDS_VERIFICATION' | 'VERIFIED'>(
    'VERIFIED'
  );
  const [editRuleNotes, setEditRuleNotes] = useState('');

  const apiCtx: AdStaffContext = React.useMemo(
    () => ({ token: sessionToken, staffHeaders }),
    [sessionToken, staffHeaders]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [rulesRes, walletRes, campRes, analyticsRes, promoRes] = await Promise.all([
        getAdRules(apiCtx),
        getAdWallet(apiCtx),
        listAdCampaigns(apiCtx),
        getAdAnalytics(apiCtx, { days: 30 }),
        listEventPromos(apiCtx),
      ]);
      setConfig(rulesRes.config);
      setRules(rulesRes.rules);
      setWallet(walletRes.wallet);
      setTransactions(walletRes.transactions);
      setCampaigns(campRes.campaigns);
      setAnalytics(analyticsRes.summary);
      setEventPromos(promoRes.promos);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load advertising marketplace data.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [apiCtx, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    if (creativeMediaType === 'video' && (!isSafeAdVideoUrl(creativeVideoUrl) || !isSafeAdPosterUrl(creativeImageUrl))) {
      onNotify('Video campaigns require an HTTPS MP4/WebM video URL and an HTTPS poster image URL.', 'err');
      return;
    }
    setBusyAction(true);
    try {
      const bidMinor = Math.max(0, Math.round((Number(bidKes) || 0) * 100));
      const dailyBudgetMinor = Math.max(0, Math.round((Number(dailyBudgetKes) || 0) * 100));
      const totalBudgetMinor = Math.max(100, Math.round((Number(totalBudgetKes) || 0) * 100));

      const res = await createAdCampaign(apiCtx, {
        name: campName.trim(),
        campaign_type: campType,
        placement_slot: campSlot,
        pricing_model: pricingModel,
        bid_minor: bidMinor,
        daily_budget_minor: dailyBudgetMinor,
        total_budget_minor: totalBudgetMinor,
        scheduled_start_at: startAt ? new Date(startAt).toISOString() : new Date().toISOString(),
        scheduled_end_at: endAt ? new Date(endAt).toISOString() : null,
        target_county: targetCounty || null,
        target_town: targetTown.trim() || null,
        radius_km: radiusKm ? Math.max(1, Number(radiusKm)) : null,
        target_vertical: targetVertical.trim() || null,
        target_sku_id: targetSkuId || null,
        shop_name: shopName,
        promo_code: promoCode.trim().toUpperCase() || null,
        discount_pct: Math.max(0, Math.round(Number(discountPct) || 0)),
        creative_title: creativeTitle.trim() || campName.trim(),
        creative_description: creativeDesc.trim() || null,
        creative_image_url: creativeImageUrl.trim() || null,
        creative_media_type: creativeMediaType,
        creative_video_url: creativeMediaType === 'video' ? creativeVideoUrl.trim() : null,
        cta_label: ctaLabel.trim() || 'Shop Offer',
      });

      onNotify(`Campaign "${res.campaign.name}" created (${res.campaign.status}).`, 'ok');
      setShowNewCampaign(false);
      setCampName('');
      setCreativeTitle('');
      setCreativeDesc('');
      setCreativeImageUrl('');
      setCreativeVideoUrl('');
      setCreativeMediaType('image');
      setPromoCode('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create campaign.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleCampaignStatus = async (camp: AdCampaignRecord, next: AdCampaignStatus) => {
    if (isReadOnlyRole) return;
    setBusyAction(true);
    try {
      await updateAdCampaignStatus(apiCtx, camp.id, next);
      onNotify(`Campaign "${camp.name}" updated to ${next}.`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update status.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleWalletTopup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusyAction(true);
    try {
      const amountMinor = Math.max(0, Math.round((Number(topupKes) || 0) * 100));
      const res = await topupAdWallet(apiCtx, {
        phone: topupPhone.trim(),
        amount_minor: amountMinor,
        channel: topupChannel,
        mpesa_receipt: topupReceipt.trim() || undefined,
      });
      onNotify(res.customer_message, 'ok');
      setTopupReceipt('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Wallet top-up failed.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmPendingTopup = async (txId: string) => {
    setBusyAction(true);
    try {
      const res = await confirmAdWalletTopup(apiCtx, txId);
      onNotify(
        res.settled_now
          ? 'M-Pesa top-up confirmed and posted to General Ledger.'
          : `Transaction status: ${res.transaction.status}`,
        res.transaction.status === 'FAILED' ? 'err' : 'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to confirm top-up.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleWalletRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusyAction(true);
    try {
      const amountMinor = Math.max(0, Math.round((Number(refundKes) || 0) * 100));
      await refundAdWallet(apiCtx, {
        amount_minor: amountMinor,
        reason: refundReason.trim(),
      });
      onNotify(`Refunded ${fmtKes(amountMinor)} and posted GL journal.`, 'ok');
      setRefundKes('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Wallet refund failed.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateEventPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusyAction(true);
    try {
      const res = await createEventPromo(apiCtx, {
        event_title: evTitle.trim(),
        county: evCounty,
        event_date: evDate,
        venue: evVenue.trim() || undefined,
        description: evDesc.trim() || undefined,
        shop_name: shopName,
        payment_method: evPayMethod,
        phone: evPayMethod === 'MPESA_STK' ? evPhone.trim() : undefined,
      });
      onNotify(res.customer_message, 'ok');
      setEvTitle('');
      setEvVenue('');
      setEvDesc('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to promote event.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmEventPromo = async (promoId: string) => {
    setBusyAction(true);
    try {
      const res = await confirmEventPromo(apiCtx, promoId);
      onNotify(
        res.activated_now
          ? 'Event promotion confirmed and featured!'
          : `Event promo status: ${res.promo.status}`,
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to verify payment.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRecordConversion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusyAction(true);
    try {
      const totalMinor = Math.max(0, Math.round((Number(convTotalKes) || 0) * 100));
      const res = await recordAdConversion(apiCtx, {
        campaign_id: convCampaignId || undefined,
        click_token: convClickToken.trim() || undefined,
        promo_code: convPromoCode.trim() || undefined,
        conversion_source: convSource,
        external_order_id: convOrderId.trim(),
        order_total_minor: totalMinor,
      });
      onNotify(
        res.deduplicated
          ? 'Order already attributed.'
          : `Conversion attributed (${res.conversion.attributed_by}). CPA fee: ${fmtKes(res.conversion.cpa_fee_minor)}.`,
        'ok'
      );
      setConvOrderId('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Conversion attribution failed.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusyAction(true);
    try {
      await upsertAdRule(apiCtx, {
        rule_key: editRuleKey,
        value_int: Math.max(0, Math.round(Number(editRuleVal) || 0)),
        verification_status: editRuleVerified,
        notes: editRuleNotes.trim() || undefined,
      });
      onNotify(`Updated pricing rule ${editRuleKey}.`, 'ok');
      setEditRuleNotes('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save rule.', 'err');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Top KPIs */}
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#0F172A] flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-[#0F5132]" />
              Advertising &amp; Promotion Marketplace
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Sponsored products, services, stores, geo promos, discount codes &amp; paid consumer events. Placements stay compact and separate from organic cheapest-first sorting; page banners are not offered.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading || busyAction}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] min-h-[38px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {!isReadOnlyRole && (
              <Allow need="branches.manage"><button
                type="button"
                onClick={() => {
                  setSubTab('campaigns');
                  setShowNewCampaign((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5132] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#0B3D25] min-h-[38px]"
              >
                <Plus className="w-4 h-4" />
                New Campaign
              </button></Allow>
            )}
          </div>
        </div>

        <p className="text-[11px] text-[#64748B] -mt-2">
          Supported placements appear as compact product, store or event promotions. Maze does not offer page-banner advertising.
        </p>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wide">
              Ad Wallet (Acct 1365)
            </div>
            <div className="text-lg font-extrabold text-[#0F5132] mt-1 tabular-nums">
              {fmtKes(wallet?.balance_minor)}
            </div>
            <div className="text-[11px] text-[#64748B] tabular-nums">
              Spent to date: {fmtKes(wallet?.total_spent_minor)}
            </div>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wide">
              Active Campaigns
            </div>
            <div className="text-lg font-extrabold text-[#0F172A] mt-1 tabular-nums">
              {analytics?.active_campaigns ?? 0} / {analytics?.total_campaigns ?? campaigns.length}
            </div>
            <div className="text-[11px] text-[#64748B] tabular-nums">
              Conversions: {analytics?.total_conversions ?? 0}
            </div>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wide">
              Impressions &amp; Valid Clicks
            </div>
            <div className="text-lg font-extrabold text-[#0F172A] mt-1 tabular-nums">
              {(analytics?.total_impressions ?? 0).toLocaleString()} ·{' '}
              {(analytics?.total_valid_clicks ?? 0).toLocaleString()}
            </div>
            <div className="text-[11px] text-[#64748B] tabular-nums">
              Bots blocked: {analytics?.total_bot_filtered ?? 0} · CTR{' '}
              {((analytics?.overall_ctr_bps ?? 0) / 100).toFixed(2)}%
            </div>
          </div>

          <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3">
            <div className="text-[11px] font-semibold text-[#64748B] uppercase tracking-wide">
              Return on Ad Spend (ROAS)
            </div>
            <div className="text-lg font-extrabold text-[#0F5132] mt-1 tabular-nums">
              {(analytics?.overall_roas_multiple ?? 0).toFixed(2)}x
            </div>
            <div className="text-[11px] text-[#64748B] tabular-nums">
              Attr. Rev: {fmtKes(analytics?.total_attributed_revenue_minor)}
            </div>
          </div>
        </div>

        {/* Navigation Sub-tabs */}
        <div className="flex flex-wrap gap-1.5 border-t border-[#E2E8F0] pt-3">
          {(
            [
              { id: 'campaigns', label: 'Campaigns', icon: Target },
              { id: 'wallet', label: 'M-Pesa Wallet', icon: Coins },
              { id: 'events', label: 'Paid Event Boosts', icon: CalendarDays },
              { id: 'analytics', label: 'Analytics & ROAS', icon: BarChart3 },
              { id: 'rules', label: 'Pricing Rules', icon: SlidersHorizontal },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold min-h-[38px] border transition-colors ${
                  active
                    ? 'bg-[#0F5132] text-white border-[#0F5132]'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F8FAFC]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* SUB-TAB 1: CAMPAIGNS */}
      {subTab === 'campaigns' && (
        <div className="space-y-4">
          {showNewCampaign && !isReadOnlyRole && (
            <Allow need="branches.manage"><form
              onSubmit={handleCreateCampaign}
              className="rounded-xl border border-[#CBD5E1] bg-white p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-extrabold text-[#0F172A]">
                  Create Advertising Campaign
                </h4>
                <button
                  type="button"
                  onClick={() => setShowNewCampaign(false)}
                  className="text-xs font-semibold text-[#64748B] hover:text-[#0F172A]"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Campaign Name</span>
                  <input
                    type="text"
                    required
                    value={campName}
                    onChange={(e) => setCampName(e.target.value)}
                    placeholder="e.g. Weekend Milk Promo"
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Campaign Type</span>
                  <MazeSelect
                    value={campType}
                    onChange={(e) => {
                      const nextType = e.target.value as AdCampaignType;
                      setCampType(nextType);
                      const matched = CAMPAIGN_TYPE_OPTIONS.find((o) => o.value === nextType);
                      if (matched) setCampSlot(matched.defaultSlot);
                    }}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] bg-white"
                  >
                    {CAMPAIGN_TYPE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </MazeSelect>
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Placement Slot</span>
                  <MazeSelect
                    value={campSlot}
                    onChange={(e) => setCampSlot(e.target.value as AdPlacementSlot)}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] bg-white"
                  >
                    {PLACEMENT_SLOTS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </MazeSelect>
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Pricing Model</span>
                  <MazeSelect
                    value={pricingModel}
                    onChange={(e) => {
                      const pm = e.target.value as AdPricingModel;
                      setPricingModel(pm);
                      if (config) {
                        const floor =
                          pm === 'CPC'
                            ? config.min_cpc_minor
                            : pm === 'CPM'
                              ? config.min_cpm_minor
                              : config.min_cpa_minor;
                        setBidKes(String(floor / 100));
                      }
                    }}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] bg-white"
                  >
                    <option value="CPC">CPC (Cost per Click)</option>
                    <option value="CPM">CPM (Cost per 1,000 Impressions)</option>
                    <option value="CPA">CPA (Cost per Acquisition)</option>
                  </MazeSelect>
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">
                    Bid ({pricingModel}, KES)
                    {config && (
                      <span className="text-[#64748B] font-normal ml-1">
                        min{' '}
                        {fmtKes(
                          pricingModel === 'CPC'
                            ? config.min_cpc_minor
                            : pricingModel === 'CPM'
                              ? config.min_cpm_minor
                              : config.min_cpa_minor
                        )}
                      </span>
                    )}
                  </span>
                  <input
                    type="number"
                    step="0.5"
                    min="1"
                    required
                    value={bidKes}
                    onChange={(e) => setBidKes(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] tabular-nums"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Daily Budget (KES)</span>
                  <input
                    type="number"
                    step="1"
                    min="10"
                    required
                    value={dailyBudgetKes}
                    onChange={(e) => setDailyBudgetKes(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] tabular-nums"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Total Budget Cap (KES)</span>
                  <input
                    type="number"
                    step="1"
                    min="50"
                    required
                    value={totalBudgetKes}
                    onChange={(e) => setTotalBudgetKes(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] tabular-nums"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Scheduled Start</span>
                  <input
                    type="datetime-local"
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Scheduled End (Optional)</span>
                  <input
                    type="datetime-local"
                    value={endAt}
                    onChange={(e) => setEndAt(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Target County</span>
                  <MazeSelect
                    value={targetCounty}
                    onChange={(e) => setTargetCounty(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] bg-white"
                  >
                    <option value="">All 47 Counties</option>
                    {KENYA_COUNTIES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </MazeSelect>
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Target Town &amp; Radius (km)</span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={targetTown}
                      onChange={(e) => setTargetTown(e.target.value)}
                      placeholder="Town e.g. Westlands"
                      className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]"
                    />
                    <input
                      type="number"
                      min="1"
                      max="500"
                      value={radiusKm}
                      onChange={(e) => setRadiusKm(e.target.value)}
                      placeholder="km"
                      className="w-20 rounded-lg border border-[#CBD5E1] px-2.5 py-2 text-xs min-h-[38px] tabular-nums"
                    />
                  </div>
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Promo Code &amp; Discount %</span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={promoCode}
                      onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                      placeholder="SAVE10"
                      className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] uppercase"
                    />
                    <input
                      type="number"
                      min="0"
                      max="95"
                      value={discountPct}
                      onChange={(e) => setDiscountPct(e.target.value)}
                      placeholder="%"
                      className="w-20 rounded-lg border border-[#CBD5E1] px-2.5 py-2 text-xs min-h-[38px] tabular-nums"
                    />
                  </div>
                </label>

                {skus.length > 0 && (
                  <label className="block space-y-1 text-xs">
                    <span className="font-semibold text-[#334155]">Linked Product SKU (Optional)</span>
                    <MazeSelect
                      value={targetSkuId}
                      onChange={(e) => setTargetSkuId(e.target.value)}
                      className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] bg-white"
                    >
                      <option value="">None / Storewide</option>
                      {skus.slice(0, 80).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.sell_price} KES)
                        </option>
                      ))}
                    </MazeSelect>
                  </label>
                )}

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Creative Format</span>
                  <MazeSelect
                    value={creativeMediaType}
                    onChange={(e) => setCreativeMediaType(e.target.value === 'video' ? 'video' : 'image')}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px] bg-white"
                  >
                    <option value="image">Photo / Image</option>
                    <option value="video">Video (MP4 / WebM)</option>
                  </MazeSelect>
                </label>
                <label className="block space-y-1 text-xs sm:col-span-2">
                  <span className="font-semibold text-[#334155]">{creativeMediaType === 'video' ? 'Video URL (HTTPS MP4 or WebM)' : 'Image URL (Optional)'}</span>
                  {creativeMediaType === 'video' ? (
                    <input type="url" required value={creativeVideoUrl} onChange={(e) => setCreativeVideoUrl(e.target.value)} placeholder="https://cdn.example.com/campaign.mp4" className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]" />
                  ) : (
                    <input type="url" value={creativeImageUrl} onChange={(e) => setCreativeImageUrl(e.target.value)} placeholder="https://cdn.example.com/campaign.jpg" className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]" />
                  )}
                </label>
                {creativeMediaType === 'video' && (
                  <label className="block space-y-1 text-xs sm:col-span-2">
                    <span className="font-semibold text-[#334155]">Video Poster Image URL (Required)</span>
                    <input type="url" required value={creativeImageUrl} onChange={(e) => setCreativeImageUrl(e.target.value)} placeholder="https://cdn.example.com/campaign-poster.jpg" className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]" />
                    <span className="text-[10px] text-[#64748B]">Shown before playback and when video is unavailable or data-saving is enabled.</span>
                  </label>
                )}

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">Creative Headline</span>
                  <input
                    type="text"
                    required
                    value={creativeTitle}
                    onChange={(e) => setCreativeTitle(e.target.value)}
                    placeholder="Shown to shoppers in sponsored card"
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]"
                  />
                </label>

                <label className="block space-y-1 text-xs sm:col-span-2">
                  <span className="font-semibold text-[#334155]">Creative Offer Description</span>
                  <input
                    type="text"
                    value={creativeDesc}
                    onChange={(e) => setCreativeDesc(e.target.value)}
                    placeholder="Same-day delivery, bulk pricing or voucher details"
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#334155]">CTA Button &amp; Vertical</span>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={ctaLabel}
                      onChange={(e) => setCtaLabel(e.target.value)}
                      placeholder="View Offer"
                      className="w-1/2 rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]"
                    />
                    <input
                      type="text"
                      value={targetVertical}
                      onChange={(e) => setTargetVertical(e.target.value)}
                      placeholder="Vertical"
                      className="w-1/2 rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs min-h-[38px]"
                    />
                  </div>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="submit"
                  disabled={busyAction}
                  className="rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B3D25] min-h-[38px]"
                >
                  {busyAction ? 'Saving...' : 'Launch Campaign'}
                </button>
              </div>
            </form></Allow>
          )}

          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                  <th className="py-2.5 px-3 font-bold">Campaign &amp; Slot</th>
                  <th className="py-2.5 px-3 font-bold">Model &amp; Bid</th>
                  <th className="py-2.5 px-3 font-bold">Budget / Spent</th>
                  <th className="py-2.5 px-3 font-bold">Geo / Targeting</th>
                  <th className="py-2.5 px-3 font-bold">Traffic (Bot Blocked)</th>
                  <th className="py-2.5 px-3 font-bold">Status</th>
                  <th className="py-2.5 px-3 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {campaigns.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#64748B]">
                      No campaigns created yet. Click &ldquo;New Campaign&rdquo; to promote products, services, stores, events or geo offers.
                    </td>
                  </tr>
                ) : (
                  campaigns.map((c) => (
                    <tr key={c.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-[#0F172A]">{c.name}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {c.campaign_type.replace('_', ' ')} · {c.placement_slot}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <span className="font-bold text-[#0F172A]">{c.pricing_model}</span>{' '}
                        <span className="text-[#475569]">{fmtKes(c.bid_minor)}</span>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <div className="font-semibold text-[#0F172A]">
                          {fmtKes(c.spent_minor)} / {fmtKes(c.total_budget_minor)}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          Daily cap: {fmtKes(c.daily_budget_minor)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[#475569]">
                        {c.target_county || 'All Counties'}
                        {c.target_town ? ` · ${c.target_town}` : ''}
                        {c.radius_km ? ` (${c.radius_km} km)` : ''}
                        {c.promo_code ? (
                          <div className="text-[11px] font-semibold text-[#0F5132]">
                            Code: {c.promo_code}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <div>
                          {c.impressions_count.toLocaleString()} impr ·{' '}
                          {c.valid_clicks_count.toLocaleString()} clicks
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          Bots: {c.bot_filtered_count} · Conv: {c.conversions_count}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-block rounded border px-2 py-0.5 text-[11px] font-bold ${statusClass(
                            c.status
                          )}`}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {!isReadOnlyRole && (
                          <div className="inline-flex items-center gap-1.5">
                            {c.status === 'ACTIVE' || c.status === 'SCHEDULED' ? (
                              <Allow need="branches.manage"><button
                                type="button"
                                disabled={busyAction}
                                onClick={() => void handleToggleCampaignStatus(c, 'PAUSED')}
                                className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] px-2 py-1 text-[11px] font-semibold text-[#475569] hover:bg-white"
                              >
                                <Pause className="w-3 h-3" />
                                Pause
                              </button></Allow>
                            ) : c.status !== 'ARCHIVED' ? (
                              <Allow need="branches.manage"><button
                                type="button"
                                disabled={busyAction}
                                onClick={() => void handleToggleCampaignStatus(c, 'ACTIVE')}
                                className="inline-flex items-center gap-1 rounded border border-[#BBF7D0] bg-[#ECFDF5] px-2 py-1 text-[11px] font-semibold text-[#15803D] hover:bg-[#DCFCE7]"
                              >
                                <Play className="w-3 h-3" />
                                Activate
                              </button></Allow>
                            ) : null}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: M-PESA WALLET */}
      {subTab === 'wallet' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Allow need="branches.manage"><form
            onSubmit={handleWalletTopup}
            className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3"
          >
            <h4 className="text-sm font-extrabold text-[#0F172A] flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#0F5132]" />
              Fund Advertising Balance via M-Pesa Express STK
            </h4>
            <p className="text-xs text-[#64748B]">
              Minimum top-up: {fmtKes(config?.min_wallet_topup_minor ?? 10000)}. Posts balanced GL entry (Dr 1365 Prepaid Ad Wallet / Cr 1020 M-Pesa).
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">M-Pesa Phone</span>
                <input
                  type="tel"
                  required
                  value={topupPhone}
                  onChange={(e) => setTopupPhone(e.target.value)}
                  placeholder="2547XXXXXXXX"
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">Amount (KES)</span>
                <input
                  type="number"
                  min="1"
                  required
                  value={topupKes}
                  onChange={(e) => setTopupKes(e.target.value)}
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] tabular-nums"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">Channel</span>
                <MazeSelect
                  value={topupChannel}
                  onChange={(e) => setTopupChannel(e.target.value as 'mpesa' | 'bank')}
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] bg-white"
                >
                  <option value="mpesa">M-Pesa STK Push</option>
                  <option value="bank">Bank / Direct Receipt Reference</option>
                </MazeSelect>
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">Verified Receipt (Optional)</span>
                <input
                  type="text"
                  value={topupReceipt}
                  onChange={(e) => setTopupReceipt(e.target.value.toUpperCase())}
                  placeholder="Leave blank for live STK push"
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
              </label>
            </div>
            {!isReadOnlyRole && (
              <button
                type="submit"
                disabled={busyAction}
                className="rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B3D25] min-h-[38px]"
              >
                {busyAction ? 'Processing...' : 'Top Up Ad Balance'}
              </button>
            )}
          </form></Allow>

          <Allow need="branches.manage"><form
            onSubmit={handleWalletRefund}
            className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3"
          >
            <h4 className="text-sm font-extrabold text-[#0F172A]">
              Refund Unused Ad Wallet Balance
            </h4>
            <p className="text-xs text-[#64748B]">
              Available balance: <strong className="text-[#0F5132]">{fmtKes(wallet?.balance_minor)}</strong>. Posts balanced reversal (Dr 1020 M-Pesa / Cr 1365 Prepaid Ad Wallet).
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">Refund Amount (KES)</span>
                <input
                  type="number"
                  min="1"
                  required
                  value={refundKes}
                  onChange={(e) => setRefundKes(e.target.value)}
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] tabular-nums"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">Reason</span>
                <input
                  type="text"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
              </label>
            </div>
            {!isReadOnlyRole && (
              <button
                type="submit"
                disabled={busyAction}
                className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#F8FAFC] min-h-[38px]"
              >
                Issue Wallet Refund
              </button>
            )}
          </form></Allow>

          <div className="lg:col-span-2 rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                  <th className="py-2.5 px-3 font-bold">Date</th>
                  <th className="py-2.5 px-3 font-bold">Type</th>
                  <th className="py-2.5 px-3 font-bold">Amount</th>
                  <th className="py-2.5 px-3 font-bold">Balance After</th>
                  <th className="py-2.5 px-3 font-bold">Receipt / GL Journal</th>
                  <th className="py-2.5 px-3 font-bold">Status</th>
                  <th className="py-2.5 px-3 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-[#64748B]">
                      No wallet transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2 px-3 tabular-nums text-[#475569]">
                        {tx.created_at.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="py-2 px-3 font-semibold text-[#0F172A]">{tx.tx_type}</td>
                      <td className="py-2 px-3 font-bold tabular-nums">{fmtKes(tx.amount_minor)}</td>
                      <td className="py-2 px-3 tabular-nums">{fmtKes(tx.balance_after_minor)}</td>
                      <td className="py-2 px-3 text-[11px] text-[#475569]">
                        {tx.mpesa_receipt || tx.reference || '—'}
                        {tx.journal_id ? ` · ${tx.journal_id}` : ''}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className={`inline-block rounded border px-2 py-0.5 text-[11px] font-bold ${statusClass(
                            tx.status
                          )}`}
                        >
                          {tx.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right">
                        {tx.status === 'PENDING' && tx.tx_type === 'STK_TOPUP' && (
                          <Allow need="branches.manage"><button
                            type="button"
                            disabled={busyAction}
                            onClick={() => void handleConfirmPendingTopup(tx.id)}
                            className="rounded bg-[#0F5132] px-2.5 py-1 text-[11px] font-bold text-white"
                          >
                            Verify M-Pesa
                          </button></Allow>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: PAID EVENT PROMOTIONS FOR THE CONSUMER APP */}
      {subTab === 'events' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Allow need="branches.manage"><form
            onSubmit={handleCreateEventPromo}
            className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3"
          >
            <h4 className="text-sm font-extrabold text-[#0F172A] flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[#0F5132]" />
              Promote Event in Consumer App
            </h4>
            <p className="text-xs text-[#64748B]">
              Effective boost fee: <strong>{fmtKes(config?.event_boost_fee_minor ?? 10000)}</strong> for{' '}
              <strong>{config?.event_boost_duration_days ?? 7} days</strong>. Creates a separate Featured Event placement slot and flags the event in consumer listings.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="block space-y-1 sm:col-span-2">
                <span className="font-semibold text-[#334155]">Event Title</span>
                <input
                  type="text"
                  required
                  value={evTitle}
                  onChange={(e) => setEvTitle(e.target.value)}
                  placeholder="e.g. Nairobi Farmers & Artisan Expo"
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">County</span>
                <MazeSelect
                  value={evCounty}
                  onChange={(e) => setEvCounty(e.target.value)}
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] bg-white"
                >
                  {KENYA_COUNTIES.map((c) => (
                    <option key={c.code} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">Event Date</span>
                <input
                  type="date"
                  required
                  value={evDate}
                  onChange={(e) => setEvDate(e.target.value)}
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">Venue</span>
                <input
                  type="text"
                  value={evVenue}
                  onChange={(e) => setEvVenue(e.target.value)}
                  placeholder="KICC Grounds"
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#334155]">Payment Method</span>
                <MazeSelect
                  value={evPayMethod}
                  onChange={(e) => setEvPayMethod(e.target.value as 'WALLET' | 'MPESA_STK')}
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] bg-white"
                >
                  <option value="WALLET">Ad Wallet ({fmtKes(wallet?.balance_minor)})</option>
                  <option value="MPESA_STK">Direct M-Pesa STK Push</option>
                </MazeSelect>
              </label>
              {evPayMethod === 'MPESA_STK' && (
                <label className="block space-y-1 sm:col-span-2">
                  <span className="font-semibold text-[#334155]">M-Pesa Phone</span>
                  <input
                    type="tel"
                    required
                    value={evPhone}
                    onChange={(e) => setEvPhone(e.target.value)}
                    placeholder="2547XXXXXXXX"
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                  />
                </label>
              )}
              <label className="block space-y-1 sm:col-span-2">
                <span className="font-semibold text-[#334155]">Highlights</span>
                <input
                  type="text"
                  value={evDesc}
                  onChange={(e) => setEvDesc(e.target.value)}
                  placeholder="Live stalls, entry details & time"
                  className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
              </label>
            </div>
            {!isReadOnlyRole && (
              <button
                type="submit"
                disabled={busyAction}
                className="rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B3D25] min-h-[38px]"
              >
                Promote Event Now
              </button>
            )}
          </form></Allow>

          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                  <th className="py-2.5 px-3 font-bold">Event</th>
                  <th className="py-2.5 px-3 font-bold">Fee &amp; Method</th>
                  <th className="py-2.5 px-3 font-bold">Status</th>
                  <th className="py-2.5 px-3 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {eventPromos.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-[#64748B]">
                      No paid event promotions yet.
                    </td>
                  </tr>
                ) : (
                  eventPromos.map((ep) => (
                    <tr key={ep.id}>
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-[#0F172A]">{ep.event_title}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {ep.county} · {ep.event_date}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <div>{fmtKes(ep.fee_minor + ep.tax_minor)}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {ep.payment_method}
                          {ep.mpesa_receipt ? ` · ${ep.mpesa_receipt}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-block rounded border px-2 py-0.5 text-[11px] font-bold ${statusClass(
                            ep.status
                          )}`}
                        >
                          {ep.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        {ep.status === 'PENDING_PAYMENT' && (
                          <Allow need="branches.manage"><button
                            type="button"
                            disabled={busyAction}
                            onClick={() => void handleConfirmEventPromo(ep.id)}
                            className="rounded bg-[#0F5132] px-2.5 py-1 text-[11px] font-bold text-white"
                          >
                            Verify M-Pesa
                          </button></Allow>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: ANALYTICS, BOT FILTERING & ROAS */}
      {subTab === 'analytics' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-[#0F172A]">
                Campaign Performance &amp; ROAS Breakdown
              </h4>
              <span className="text-xs text-[#64748B]">Last 30 days</span>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                  <th className="py-2.5 px-3 font-bold">Campaign</th>
                  <th className="py-2.5 px-3 font-bold text-right">Impr</th>
                  <th className="py-2.5 px-3 font-bold text-right">Clicks</th>
                  <th className="py-2.5 px-3 font-bold text-right">Bots Blocked</th>
                  <th className="py-2.5 px-3 font-bold text-right">CTR</th>
                  <th className="py-2.5 px-3 font-bold text-right">Conv</th>
                  <th className="py-2.5 px-3 font-bold text-right">Spend</th>
                  <th className="py-2.5 px-3 font-bold text-right">Attr. Rev</th>
                  <th className="py-2.5 px-3 font-bold text-right">ROAS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] tabular-nums">
                {(analytics?.campaigns || []).map((row) => (
                  <tr key={row.campaign_id}>
                    <td className="py-2 px-3 font-semibold text-[#0F172A]">{row.name}</td>
                    <td className="py-2 px-3 text-right">{row.impressions_count.toLocaleString()}</td>
                    <td className="py-2 px-3 text-right">{row.valid_clicks_count.toLocaleString()}</td>
                    <td className="py-2 px-3 text-right text-[#B91C1C]">{row.bot_filtered_count}</td>
                    <td className="py-2 px-3 text-right">{(row.ctr_bps / 100).toFixed(2)}%</td>
                    <td className="py-2 px-3 text-right">{row.conversions_count}</td>
                    <td className="py-2 px-3 text-right">{fmtKes(row.spent_minor)}</td>
                    <td className="py-2 px-3 text-right font-semibold text-[#0F5132]">
                      {fmtKes(row.attributed_revenue_minor)}
                    </td>
                    <td className="py-2 px-3 text-right font-extrabold text-[#0F5132]">
                      {row.roas_multiple.toFixed(2)}x
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!isReadOnlyRole && (
            <Allow need="sales.create"><form
              onSubmit={handleRecordConversion}
              className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3"
            >
              <h4 className="text-sm font-extrabold text-[#0F172A]">
                Record Attributed Conversion (CPA / ROAS Settlement)
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <input
                  type="text"
                  required
                  value={convOrderId}
                  onChange={(e) => setConvOrderId(e.target.value)}
                  placeholder="Order / Receipt ID"
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
                <input
                  type="number"
                  min="1"
                  required
                  value={convTotalKes}
                  onChange={(e) => setConvTotalKes(e.target.value)}
                  placeholder="Order KES"
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] tabular-nums"
                />
                <MazeSelect
                  value={convSource}
                  onChange={(e) => setConvSource(e.target.value as AdConversionSource)}
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] bg-white"
                >
                  <option value="POS_SALE">POS Sale</option>
                  <option value="MARKETPLACE_ORDER">Marketplace Order</option>
                  <option value="EVENT_BOOKING">Event Ticket</option>
                  <option value="SERVICE_BOOKING">Service Booking</option>
                  <option value="PROMO_REDEEM">Promo Redemption</option>
                </MazeSelect>
                <MazeSelect
                  value={convCampaignId}
                  onChange={(e) => setConvCampaignId(e.target.value)}
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] bg-white"
                >
                  <option value="">Via token or promo</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="text"
                  value={convPromoCode}
                  onChange={(e) => setConvPromoCode(e.target.value.toUpperCase())}
                  placeholder="Promo code (opt)"
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
                <input
                  type="text"
                  value={convClickToken}
                  onChange={(e) => setConvClickToken(e.target.value)}
                  placeholder="Click token (opt)"
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                />
              </div>
              <button
                type="submit"
                disabled={busyAction}
                className="rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-bold text-white min-h-[38px]"
              >
                Attribute Conversion
              </button>
            </form></Allow>
          )}
        </div>
      )}

      {/* SUB-TAB 5: EFFECTIVE-DATED PRICING & BOT RULES */}
      {subTab === 'rules' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <Allow need="branches.manage"><form
              onSubmit={handleSaveRule}
              className="rounded-xl border border-[#E2E8F0] bg-white p-4 space-y-3"
            >
              <h4 className="text-sm font-extrabold text-[#0F172A]">
                Configure Effective-Dated Ad Pricing &amp; Bot Rules
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <label className="block space-y-1">
                  <span className="font-semibold text-[#334155]">Rule Key</span>
                  <MazeSelect
                    value={editRuleKey}
                    onChange={(e) => setEditRuleKey(e.target.value as AdPricingRuleKey)}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] bg-white"
                  >
                    {(Object.keys(RULE_LABELS) as AdPricingRuleKey[]).map((k) => (
                      <option key={k} value={k}>
                        {RULE_LABELS[k]}
                      </option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-[#334155]">Integer Value</span>
                  <input
                    type="number"
                    min="0"
                    required
                    value={editRuleVal}
                    onChange={(e) => setEditRuleVal(e.target.value)}
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] tabular-nums"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-[#334155]">Verification</span>
                  <MazeSelect
                    value={editRuleVerified}
                    onChange={(e) =>
                      setEditRuleVerified(
                        e.target.value as 'NEEDS_VERIFICATION' | 'VERIFIED'
                      )
                    }
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px] bg-white"
                  >
                    <option value="VERIFIED">VERIFIED</option>
                    <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  </MazeSelect>
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-[#334155]">Notes</span>
                  <input
                    type="text"
                    value={editRuleNotes}
                    onChange={(e) => setEditRuleNotes(e.target.value)}
                    placeholder="Board / tariff approval ref"
                    className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 min-h-[38px]"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busyAction}
                className="rounded-lg bg-[#0F5132] px-4 py-2 text-xs font-bold text-white min-h-[38px]"
              >
                Save Effective Rule
              </button>
            </form></Allow>
          )}

          <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                  <th className="py-2.5 px-3 font-bold">Rule Key</th>
                  <th className="py-2.5 px-3 font-bold">Scope</th>
                  <th className="py-2.5 px-3 font-bold">Value</th>
                  <th className="py-2.5 px-3 font-bold">Effective From</th>
                  <th className="py-2.5 px-3 font-bold">Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {rules.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 px-3 font-semibold text-[#0F172A]">
                      <div>{RULE_LABELS[r.rule_key] || r.rule_key}</div>
                      {r.notes && <div className="text-[11px] text-[#64748B]">{r.notes}</div>}
                    </td>
                    <td className="py-2 px-3 text-[#475569]">
                      {r.business_id === '*' ? 'Platform Default' : 'Business Override'}
                    </td>
                    <td className="py-2 px-3 font-bold tabular-nums">
                      {r.unit === 'minor' ? fmtKes(r.value_int) : `${r.value_int} ${r.unit}`}
                    </td>
                    <td className="py-2 px-3 tabular-nums text-[#475569]">{r.effective_from}</td>
                    <td className="py-2 px-3">
                      {r.verification_status === 'VERIFIED' ? (
                        <span className="inline-flex items-center gap-1 rounded bg-[#DCFCE7] px-2 py-0.5 text-[11px] font-bold text-[#15803D]">
                          <ShieldCheck className="w-3 h-3" />
                          VERIFIED
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-bold text-[#92400E]">
                          <ShieldAlert className="w-3 h-3" />
                          NEEDS_VERIFICATION
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
