import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Flag,
  MapPin,
  Megaphone,
  MessageCircle,
  PauseCircle,
  PlayCircle,
  Search,
  Share2,
  ShieldAlert,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { formatDisplayDate, formatMoney, formatQty, isAdLive, todayIsoDate } from '../shared/summaryCore.ts';
import { UNITS } from '../shared/syncCore.ts';
import type {
  MarketPriceEntry,
  Product,
  Purchase,
  ShoppingItem,
  SponsoredAd,
  SponsoredAdStatus,
  VendorListing,
} from '../shared/types.ts';
import { ProductSearchPicker } from './ProductSearchPicker.tsx';
import { SponsoredAdBanner } from './SponsoredAdBanner.tsx';
import heroFreshMarket from '../assets/images/hero_fresh_market_1796047339987.jpg';
import { resolveProductVisual } from '../lib/visualAssets.ts';

type MarketSubTab = 'market' | 'share' | 'vendors';

interface MarketPricesViewProps {
  prices: MarketPriceEntry[];
  vendorListings: VendorListing[];
  ads: SponsoredAd[];
  products: Product[];
  purchases: Purchase[];
  plannerItems: ShoppingItem[];
  username: string;
  isAdmin: boolean;
  onSharePrice: (payload: {
    product: string;
    brand?: string;
    qty: number;
    unit: string;
    store: string;
    price: number;
    anonymous: boolean;
    date?: string;
    entry_type?: 'purchase' | 'subscription';
  }) => Promise<void>;
  onDeletePrice: (id: string, reason?: string) => Promise<void>;
  onReportPrice?: (id: string, reason: string) => Promise<void>;
  onMessageUser?: (targetUid: string, targetUsername: string, topic?: string) => void;
  onSaveAd: (ad: Record<string, unknown>) => Promise<void>;
  onToggleAd: (id: string) => Promise<void>;
  onModerateAd?: (id: string, status: SponsoredAdStatus) => Promise<void>;
  onDeleteAd: (id: string) => Promise<void>;
}

const MODERATION_REASONS = [
  'Promotional / Spam',
  'False or Misleading Price',
  'Inappropriate Content',
  'Duplicate / Off-Topic',
] as const;

const REPORT_REASONS = [
  'False or Misleading Price',
  'Contains Personal Info / Phone Number',
  'Spam or Advertising',
  'Inappropriate Content',
] as const;

export const MarketPricesView: React.FC<MarketPricesViewProps> = ({
  prices,
  vendorListings,
  ads,
  products,
  purchases,
  plannerItems,
  username,
  isAdmin,
  onSharePrice,
  onDeletePrice,
  onReportPrice,
  onMessageUser,
  onSaveAd,
  onToggleAd,
  onModerateAd,
  onDeleteAd,
}) => {
  const [subTab, setSubTab] = useState<MarketSubTab>('market');
  const [search, setSearch] = useState('');
  const [vendorSearch, setVendorSearch] = useState('');
  const [countyFilter, setCountyFilter] = useState('All');

  // Share tab state: selectable planner picked items + recent logged purchases + manual entry
  const pickedPlannerCandidates = useMemo(
    () =>
      plannerItems
        .filter((i) => i.picked && (i.est_price || 0) > 0)
        .map((i) => ({
          key: `plan:${i.id}`,
          source: 'Planner (Done)',
          product: i.product,
          brand: i.brand || '',
          qty: i.qty || 1,
          unit: i.unit || 'unit(s)',
          store: '',
          price: i.est_price || 0,
          date: todayIsoDate(),
        })),
    [plannerItems]
  );

  const loggedPurchaseCandidates = useMemo(
    () =>
      purchases.slice(0, 30).map((p) => ({
        key: `pur:${p.id}`,
        source: 'Logged Purchase',
        product: p.product,
        brand: p.brand || '',
        qty: p.qty || 1,
        unit: p.unit || 'unit(s)',
        store: p.store || '',
        price: p.unit_price || 0,
        date: p.bought || todayIsoDate(),
      })),
    [purchases]
  );

  const shareCandidates = useMemo(
    () => [...pickedPlannerCandidates, ...loggedPurchaseCandidates],
    [pickedPlannerCandidates, loggedPurchaseCandidates]
  );

  const [selectedCandidateKeys, setSelectedCandidateKeys] = useState<Set<string>>(new Set());
  const [candidateStores, setCandidateStores] = useState<Record<string, string>>({});
  const [bulkShareAnonymous, setBulkShareAnonymous] = useState(false);
  const [bulkSharing, setBulkSharing] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState('');

  const [shareForm, setShareForm] = useState({
    product: '',
    brand: '',
    qty: '1',
    unit: 'unit(s)',
    store: '',
    price: '',
    anonymous: false,
    date: todayIsoDate(),
    error: '',
    saving: false,
    success: '',
  });

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [modModal, setModModal] = useState<{
    entry: MarketPriceEntry | null;
    reasonPreset: string;
    customNote: string;
    saving: boolean;
    error: string;
  }>({
    entry: null,
    reasonPreset: MODERATION_REASONS[0],
    customNote: '',
    saving: false,
    error: '',
  });

  const [reportModal, setReportModal] = useState<{
    entry: MarketPriceEntry | null;
    reasonPreset: string;
    customNote: string;
    saving: boolean;
    error: string;
  }>({
    entry: null,
    reasonPreset: REPORT_REASONS[0],
    customNote: '',
    saving: false,
    error: '',
  });

  const [adsModalOpen, setAdsModalOpen] = useState(false);
  const [adForm, setAdForm] = useState({
    id: '',
    title: '',
    description: '',
    sponsor: '',
    link_url: '',
    image_url: '',
    active: true,
    saving: false,
    error: '',
  });

  const filteredPrices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return prices;
    return prices.filter(
      (p) =>
        p.product.toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        p.store.toLowerCase().includes(q) ||
        p.display_name.toLowerCase().includes(q)
    );
  }, [prices, search]);

  const vendorCounties = useMemo(() => {
    const set = new Set(vendorListings.map((v) => v.county).filter(Boolean));
    return ['All', ...Array.from(set).sort()];
  }, [vendorListings]);

  const filteredVendors = useMemo(() => {
    const q = vendorSearch.trim().toLowerCase();
    return vendorListings.filter((v) => {
      if (countyFilter !== 'All' && v.county !== countyFilter) return false;
      if (!q) return true;
      return (
        v.product.toLowerCase().includes(q) ||
        (v.brand || '').toLowerCase().includes(q) ||
        v.shop_name.toLowerCase().includes(q) ||
        v.county.toLowerCase().includes(q) ||
        v.town.toLowerCase().includes(q) ||
        v.exact_location.toLowerCase().includes(q)
      );
    });
  }, [vendorListings, vendorSearch, countyFilter]);

  const activeAds = useMemo(() => ads.filter((a) => isAdLive(a)), [ads]);

  const toggleCandidate = (key: string) => {
    setSelectedCandidateKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleBulkShareSelected = async () => {
    setBulkFeedback('');
    const chosen = shareCandidates.filter((c) => selectedCandidateKeys.has(c.key));
    if (chosen.length === 0) {
      setBulkFeedback('Select at least one item to share.');
      return;
    }
    for (const item of chosen) {
      const storeVal = (candidateStores[item.key] ?? item.store).trim();
      if (!storeVal) {
        setBulkFeedback(`Enter a store name for "${item.product}" or unselect it to keep private.`);
        return;
      }
    }
    setBulkSharing(true);
    let okCount = 0;
    try {
      for (const item of chosen) {
        const storeVal = (candidateStores[item.key] ?? item.store).trim();
        await onSharePrice({
          product: item.product,
          brand: item.brand,
          qty: item.qty,
          unit: item.unit,
          store: storeVal,
          price: item.price,
          anonymous: bulkShareAnonymous,
          date: item.date,
          entry_type: 'purchase',
        });
        okCount += 1;
      }
      setSelectedCandidateKeys(new Set());
      setBulkFeedback(`Shared ${okCount} item(s) to the Community Marketplace.`);
      setSubTab('market');
    } catch (err) {
      setBulkFeedback(err instanceof Error ? err.message : 'Could not share selected items');
    } finally {
      setBulkSharing(false);
    }
  };

  const handleManualShareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const product = shareForm.product.trim();
    const brand = shareForm.brand.trim();
    const store = shareForm.store.trim();
    const qty = Number(shareForm.qty);
    const price = Number(shareForm.price);

    if (!product) {
      setShareForm((s) => ({ ...s, error: 'Choose or enter a product' }));
      return;
    }
    if (!store) {
      setShareForm((s) => ({ ...s, error: 'Enter a store or market name' }));
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setShareForm((s) => ({ ...s, error: 'Quantity must be above 0' }));
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setShareForm((s) => ({ ...s, error: 'Enter a valid price in Ksh' }));
      return;
    }

    setShareForm((s) => ({ ...s, saving: true, error: '', success: '' }));
    try {
      await onSharePrice({
        product,
        brand,
        qty,
        unit: shareForm.unit,
        store,
        price,
        anonymous: shareForm.anonymous,
        date: shareForm.date || todayIsoDate(),
      });
      setShareForm({
        product: '',
        brand: '',
        qty: '1',
        unit: 'unit(s)',
        store: '',
        price: '',
        anonymous: false,
        date: todayIsoDate(),
        error: '',
        saving: false,
        success: 'Price shared to Community Marketplace!',
      });
    } catch (err) {
      setShareForm((s) => ({
        ...s,
        saving: false,
        error: err instanceof Error ? err.message : 'Could not share price',
      }));
    }
  };

  const handleOwnDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeletePrice(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  const handleAdminModerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modModal.entry) return;
    const reasonText = modModal.customNote.trim()
      ? `${modModal.reasonPreset}: ${modModal.customNote.trim()}`
      : modModal.reasonPreset;

    setModModal((s) => ({ ...s, saving: true, error: '' }));
    try {
      await onDeletePrice(modModal.entry.id, reasonText);
      setModModal({
        entry: null,
        reasonPreset: MODERATION_REASONS[0],
        customNote: '',
        saving: false,
        error: '',
      });
    } catch (err) {
      setModModal((s) => ({
        ...s,
        saving: false,
        error: err instanceof Error ? err.message : 'Could not remove listing',
      }));
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportModal.entry || !onReportPrice) return;
    const reasonText = reportModal.customNote.trim()
      ? `${reportModal.reasonPreset}: ${reportModal.customNote.trim()}`
      : reportModal.reasonPreset;
    setReportModal((s) => ({ ...s, saving: true, error: '' }));
    try {
      await onReportPrice(reportModal.entry.id, reasonText);
      setReportModal({
        entry: null,
        reasonPreset: REPORT_REASONS[0],
        customNote: '',
        saving: false,
        error: '',
      });
    } catch (err) {
      setReportModal((s) => ({
        ...s,
        saving: false,
        error: err instanceof Error ? err.message : 'Could not submit report',
      }));
    }
  };

  const resetAdForm = () => {
    setAdForm({
      id: '',
      title: '',
      description: '',
      sponsor: '',
      link_url: '',
      image_url: '',
      active: true,
      saving: false,
      error: '',
    });
  };

  const handleAdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adForm.title.trim() || !adForm.description.trim() || !adForm.sponsor.trim()) {
      setAdForm((s) => ({
        ...s,
        error: 'Title, description, and sponsor / store name are required',
      }));
      return;
    }
    setAdForm((s) => ({ ...s, saving: true, error: '' }));
    try {
      await onSaveAd({
        id: adForm.id || undefined,
        title: adForm.title.trim(),
        description: adForm.description.trim(),
        sponsor: adForm.sponsor.trim(),
        link_url: adForm.link_url.trim(),
        image_url: adForm.image_url.trim(),
        active: adForm.active,
      });
      resetAdForm();
    } catch (err) {
      setAdForm((s) => ({
        ...s,
        saving: false,
        error: err instanceof Error ? err.message : 'Could not save promotion',
      }));
    }
  };

  return (
    <div className="space-y-6">
      {/* Editorial Fresh Market Hero Banner */}
      <div className="relative rounded-3xl overflow-hidden border border-slate-200 bg-white shadow-xs min-h-[164px] flex items-center">
        <img
          src={heroFreshMarket}
          alt="Fresh Kenyan household groceries and produce basket"
          className="absolute inset-0 w-full h-full object-cover object-right"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-white via-white/95 sm:via-white/90 to-white/20" />
        <div className="relative z-10 p-5 sm:p-7 max-w-xl space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#1F5FCF]">
            Live Kenyan Market Intelligence
          </p>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight leading-snug">
            Compare neighborhood store shelves &amp; crowd-verified prices.
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 tabular-nums">
            {prices.length} community price listings &amp; {vendorListings.length} verified vendor SKUs updated in real time.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setSubTab('vendors')}
              className="px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold shadow-xs min-h-[40px] transition-colors"
            >
              Browse Vendor Shelves
            </button>
            <button
              type="button"
              onClick={() => setSubTab('share')}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white/95 hover:bg-slate-50 text-slate-800 text-xs font-semibold min-h-[40px] transition-colors"
            >
              Share a Price
            </button>
          </div>
        </div>
      </div>

      <div className="bg-white/95 border border-slate-200/90 rounded-2xl p-4 sm:p-6 shadow-sm shadow-slate-900/[0.04]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              User-Published Community Marketplace
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Crowd-shared prices ({prices.length}) &amp; verified Kenyan vendor shelves (
              {vendorListings.length})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* Straight rectangular switcher tabs */}
            {(
              [
                { id: 'market' as const, label: 'Market Prices' },
                { id: 'share' as const, label: 'Share Prices' },
                { id: 'vendors' as const, label: 'Vendor Prices' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setSubTab(btn.id)}
                className={`px-3.5 py-2 rounded-xl border text-xs font-semibold min-h-[40px] whitespace-nowrap shrink-0 transition-colors ${
                  subTab === btn.id
                    ? btn.id === 'vendors'
                      ? 'bg-[#2EAB48] border-[#2EAB48] text-white'
                      : 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                    : 'bg-[#F5F7FA] border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {btn.label}
              </button>
            ))}

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  resetAdForm();
                  setAdsModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px] whitespace-nowrap shrink-0"
              >
                <Megaphone className="w-4 h-4 text-[#D97706]" />
                Manage Ads
              </button>
            )}
          </div>
        </div>

        {/* SUB-TAB 1: COMMUNITY MARKET PRICES */}
        {subTab === 'market' && (
          <>
            <div className="mt-4 relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search product, brand, store, or contributor..."
                className="w-full min-h-[42px] rounded-xl border border-slate-300 pl-9 pr-8 py-2 text-sm focus:border-[#1F5FCF] focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="mt-5 border-t border-slate-100 divide-y divide-slate-100">
              {filteredPrices.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm text-slate-500">
                    No market prices match your search. Switch to &ldquo;Share Prices&rdquo; to post
                    one.
                  </p>
                </div>
              ) : (
                filteredPrices.map((entry) => {
                  const matchedCat = products.find((pr) => pr.name === entry.product)?.category;
                  const visual = resolveProductVisual(entry.product, matchedCat);
                  return (
                  <div
                    key={entry.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-blue-50/40 px-2 rounded-xl transition-colors"
                  >
                    <div className="min-w-0 flex-1 flex items-center gap-3">
                      <img
                        src={visual.image}
                        alt={entry.product}
                        className="w-11 h-11 rounded-xl object-cover shrink-0 border border-slate-200/80 bg-slate-100"
                        referrerPolicy="no-referrer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-sm font-semibold text-slate-900">{entry.product}</span>
                          {entry.brand && (
                            <span className="text-xs font-medium text-slate-500">· {entry.brand}</span>
                          )}
                          <span className="text-xs text-slate-500 font-mono tabular-nums">
                            ({formatQty(entry.qty)} {entry.unit})
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                          <span className="font-medium text-slate-700">{entry.store}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            By{' '}
                            <strong className="font-medium text-slate-700">
                              {entry.display_name}
                            </strong>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDisplayDate(entry.date)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {formatMoney(entry.price)}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {!entry.anonymous &&
                          !entry.is_mine &&
                          entry.allow_message &&
                          entry.owner_uid &&
                          onMessageUser && (
                            <button
                              type="button"
                              onClick={() =>
                                onMessageUser(
                                  entry.owner_uid!,
                                  entry.display_name,
                                  `Market inquiry: ${entry.product} at ${entry.store}`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-blue-200 bg-blue-50 text-xs font-semibold text-[#1F5FCF] hover:bg-blue-100 min-h-[36px]"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              Message
                            </button>
                          )}

                        {entry.is_mine && (
                          <>
                            {confirmDeleteId === entry.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={deletingId === entry.id}
                                  onClick={() => handleOwnDelete(entry.id)}
                                  className="px-2.5 py-1.5 rounded-xl bg-[#D92B2B] text-white text-xs font-semibold hover:bg-red-700"
                                >
                                  {deletingId === entry.id ? '...' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1.5 rounded-xl border border-slate-300 text-xs text-slate-600"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(entry.id)}
                                title="Delete my price listing"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:text-[#D92B2B] hover:border-red-200 hover:bg-red-50 min-h-[36px]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete
                              </button>
                            )}
                          </>
                        )}

                        {!entry.is_mine && onReportPrice && (
                          <button
                            type="button"
                            onClick={() =>
                              setReportModal({
                                entry,
                                reasonPreset: REPORT_REASONS[0],
                                customNote: '',
                                saving: false,
                                error: '',
                              })
                            }
                            title="Report listing"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:text-[#D97706] hover:border-amber-200 hover:bg-amber-50 min-h-[36px]"
                          >
                            <Flag className="w-3.5 h-3.5" />
                            Report
                          </button>
                        )}

                        {isAdmin && !entry.is_mine && (
                          <button
                            type="button"
                            onClick={() =>
                              setModModal({
                                entry,
                                reasonPreset: MODERATION_REASONS[0],
                                customNote: '',
                                saving: false,
                                error: '',
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-amber-200 bg-amber-50 text-xs font-medium text-[#D97706] hover:bg-amber-100 min-h-[36px]"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Moderate
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {/* SUB-TAB 2: SHARE PRICES (From Planner / Purchases with unselect OR Manual Entry) */}
        {subTab === 'share' && (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
              Community Privacy Rule: Share only product names, brands, stores, and prices. Never post personal phone numbers, home addresses, or private household details.
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 6 cols: Select from Planner Done or Logged Purchases */}
            <div className="lg:col-span-6 p-4 rounded-2xl border border-slate-200 bg-[#F5F7FA] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Share from Your Purchases &amp; Planner
                  </h3>
                  <p className="text-xs text-slate-500">
                    Tick items to publish, or leave unchecked to keep private.
                  </p>
                </div>
                {shareCandidates.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedCandidateKeys.size === shareCandidates.length) {
                        setSelectedCandidateKeys(new Set());
                      } else {
                        setSelectedCandidateKeys(new Set(shareCandidates.map((c) => c.key)));
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    {selectedCandidateKeys.size === shareCandidates.length
                      ? 'Unselect All'
                      : 'Select All'}
                  </button>
                )}
              </div>

              {bulkFeedback && (
                <p className="text-xs font-medium text-[#1F5FCF] bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                  {bulkFeedback}
                </p>
              )}

              {shareCandidates.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No purchases or priced picked planner items yet. Use the manual form on the right!
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                  {shareCandidates.map((c) => {
                    const checked = selectedCandidateKeys.has(c.key);
                    const storeVal = candidateStores[c.key] ?? c.store;
                    return (
                      <div
                        key={c.key}
                        className="p-3 rounded-xl bg-white border border-slate-200 space-y-2"
                      >
                        <label className="flex items-start justify-between gap-2 cursor-pointer">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCandidate(c.key)}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1F5FCF]"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {c.product} {c.brand ? `· ${c.brand}` : ''}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {c.source} · {formatQty(c.qty)} {c.unit} · {formatDisplayDate(c.date)}
                              </p>
                            </div>
                          </div>
                          <span className="font-mono text-xs font-bold text-slate-900 shrink-0">
                            {formatMoney(c.price)}
                          </span>
                        </label>
                        {checked && (
                          <input
                            type="text"
                            value={storeVal}
                            onChange={(e) =>
                              setCandidateStores((prev) => ({ ...prev, [c.key]: e.target.value }))
                            }
                            placeholder="Store name (required to publish)"
                            className="w-full min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="pt-2 border-t border-slate-200 space-y-2.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBulkShareAnonymous(false)}
                    className={`py-2 px-2.5 rounded-xl border text-xs font-semibold ${
                      !bulkShareAnonymous
                        ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    Share as {username}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkShareAnonymous(true)}
                    className={`py-2 px-2.5 rounded-xl border text-xs font-semibold ${
                      bulkShareAnonymous
                        ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    Share Anonymously
                  </button>
                </div>
                <button
                  type="button"
                  disabled={bulkSharing || selectedCandidateKeys.size === 0}
                  onClick={handleBulkShareSelected}
                  className="w-full min-h-[42px] rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-50"
                >
                  {bulkSharing
                    ? 'Publishing...'
                    : `Publish ${selectedCandidateKeys.size} Selected Price(s)`}
                </button>
              </div>
            </div>

            {/* Right 6 cols: Manual Price Entry */}
            <form
              onSubmit={handleManualShareSubmit}
              className="lg:col-span-6 p-4 sm:p-5 rounded-2xl border border-slate-200 bg-white space-y-3.5"
            >
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Share2 className="w-4 h-4 text-[#1F5FCF]" />
                Share a Price Manually
              </h3>
              {shareForm.error && (
                <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {shareForm.error}
                </p>
              )}
              {shareForm.success && (
                <p className="text-xs text-[#16A34A] bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {shareForm.success}
                </p>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Product</label>
                <ProductSearchPicker
                  products={products}
                  value={shareForm.product}
                  required
                  onChange={(name, match) =>
                    setShareForm((s) => ({
                      ...s,
                      product: name,
                      brand: match ? match.brand || s.brand : s.brand,
                    }))
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Brand (Optional)
                  </label>
                  <input
                    type="text"
                    value={shareForm.brand}
                    onChange={(e) => setShareForm((s) => ({ ...s, brand: e.target.value }))}
                    placeholder="e.g. Tuzo, Jogoo"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Store / Market *
                  </label>
                  <input
                    type="text"
                    value={shareForm.store}
                    onChange={(e) => setShareForm((s) => ({ ...s, store: e.target.value }))}
                    placeholder="e.g. Naivas, Carrefour"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    value={shareForm.qty}
                    onChange={(e) => setShareForm((s) => ({ ...s, qty: e.target.value }))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Unit</label>
                  <select
                    value={shareForm.unit}
                    onChange={(e) => setShareForm((s) => ({ ...s, unit: e.target.value }))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-2 text-sm bg-white"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Price (Ksh)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={shareForm.price}
                    onChange={(e) => setShareForm((s) => ({ ...s, price: e.target.value }))}
                    placeholder="0"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setShareForm((s) => ({ ...s, anonymous: false }))}
                  className={`py-2 px-2.5 rounded-xl border text-xs font-semibold ${
                    !shareForm.anonymous
                      ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  With Username ({username})
                </button>
                <button
                  type="button"
                  onClick={() => setShareForm((s) => ({ ...s, anonymous: true }))}
                  className={`py-2 px-2.5 rounded-xl border text-xs font-semibold ${
                    shareForm.anonymous
                      ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  Anonymously
                </button>
              </div>

              <button
                type="submit"
                disabled={shareForm.saving}
                className="w-full min-h-[42px] rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-60"
              >
                {shareForm.saving ? 'Publishing...' : 'Publish Price to Community'}
              </button>
            </form>
            </div>
          </div>
        )}

        {/* SUB-TAB 3: LIVE VENDOR PRICES */}
        {subTab === 'vendors' && (
          <div className="mt-4 space-y-5">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={vendorSearch}
                  onChange={(e) => setVendorSearch(e.target.value)}
                  placeholder="Search product, shop name, town, or location..."
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 pl-9 pr-3 text-sm focus:border-[#2EAB48] focus:outline-none"
                />
              </div>
              <select
                value={countyFilter}
                onChange={(e) => setCountyFilter(e.target.value)}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700"
              >
                {vendorCounties.map((c) => (
                  <option key={c} value={c}>
                    {c === 'All' ? 'All Counties' : c}
                  </option>
                ))}
              </select>
            </div>

            {filteredVendors.length === 0 ? (
              <div className="py-12 text-center border-t border-slate-100">
                <Store className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="text-sm text-slate-500">
                  No vendor shelf prices found yet. Verified vendors publish live prices from Maze®
                  Business.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 border-t border-slate-100 pt-4">
                {filteredVendors.map((v) => {
                  const visual = resolveProductVisual(v.product, v.category);
                  return (
                  <div
                    key={v.id}
                    className="p-4 rounded-2xl border border-slate-200/90 bg-gradient-to-br from-white to-[#F4FAF6] flex flex-col justify-between gap-3 shadow-xs hover:border-[#2EAB48]/60 transition-colors"
                  >
                    <div>
                      <div className="flex items-start gap-3">
                        <img
                          src={visual.image}
                          alt={v.product}
                          className="w-14 h-14 rounded-xl object-cover shrink-0 border border-slate-200/80 bg-slate-100"
                          referrerPolicy="no-referrer"
                        />
                        <div className="flex-1 min-w-0 flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="text-sm font-bold text-slate-900 truncate">
                              {v.product}
                              {v.brand ? (
                                <span className="font-normal text-slate-500"> · {v.brand}</span>
                              ) : null}
                            </h3>
                            <p className="text-xs font-semibold text-[#2EAB48] mt-0.5 flex items-center gap-1">
                              <Store className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{v.shop_name}</span>
                            </p>
                          </div>
                          <span className="font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                            {formatMoney(v.price)}
                            <span className="text-[11px] font-normal text-slate-500">/{v.unit}</span>
                          </span>
                        </div>
                      </div>

                      <div className="mt-2.5 space-y-1 text-xs text-slate-600">
                        <p className="flex items-start gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                          <span>
                            {v.county} County · {v.town} · {v.exact_location}
                          </span>
                        </p>
                        {v.contact_info && (
                          <p className="text-[11px] text-slate-500">Contact: {v.contact_info}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-200/70">
                      <span
                        className={`px-2 py-0.5 rounded-xl text-[11px] font-semibold tabular-nums ${
                          v.units_remaining > 0
                            ? 'bg-[#ECF9F0] text-[#248F3B]'
                            : 'bg-red-100 text-[#D92B2B]'
                        }`}
                      >
                        {v.units_remaining > 0
                          ? `${formatQty(v.units_remaining)} units left`
                          : 'Out of stock'}
                      </span>

                      {v.allow_message && onMessageUser && (
                        <button
                          type="button"
                          onClick={() =>
                            onMessageUser(
                              v.vendor_uid,
                              v.vendor_username,
                              `Vendor inquiry (${v.shop_name}): ${v.product}`
                            )
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#2EAB48] text-white text-xs font-semibold hover:bg-[#248F3B]"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          Message Vendor
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}

            {/* Expandable Sponsored Banners Placed Directly Under Vendor Prices */}
            {activeAds.length > 0 && (
              <div className="pt-4 border-t border-slate-100">
                <SponsoredAdBanner
                  ads={activeAds}
                  heading="Sponsored Vendor Offers"
                  accent="green"
                  onMessageUser={onMessageUser}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Expandable Sponsored Promotions Grid (Market & Share Views) */}
      {subTab !== 'vendors' && activeAds.length > 0 && (
        <SponsoredAdBanner
          ads={activeAds}
          heading="Sponsored Offers"
          accent="blue"
          onMessageUser={onMessageUser}
        />
      )}

      {/* Admin Moderation Modal */}
      {modModal.entry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleAdminModerate}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 flex flex-col max-h-[90vh]"
          >
            <div className="p-5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#D97706]" />
                Remove &amp; Notify Author
              </h3>
              <button
                type="button"
                onClick={() => setModModal((s) => ({ ...s, entry: null }))}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {modModal.error && (
                <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {modModal.error}
                </p>
              )}

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
                <p className="font-semibold text-slate-900">
                  {modModal.entry.product} · {formatMoney(modModal.entry.price)}
                </p>
                <p>
                  Store: {modModal.entry.store} · Posted by {modModal.entry.display_name}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Removal Reason (Sent privately to author&apos;s Support Chat)
                </label>
                <select
                  value={modModal.reasonPreset}
                  onChange={(e) => setModModal((s) => ({ ...s, reasonPreset: e.target.value }))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {MODERATION_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Additional Note (Optional)
                </label>
                <textarea
                  rows={3}
                  value={modModal.customNote}
                  onChange={(e) => setModModal((s) => ({ ...s, customNote: e.target.value }))}
                  placeholder="Explain why this price post was removed..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 flex justify-end gap-2 shrink-0 bg-white rounded-b-2xl">
              <button
                type="button"
                onClick={() => setModModal((s) => ({ ...s, entry: null }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={modModal.saving}
                className="px-4 py-2 rounded-xl bg-[#D92B2B] text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-60 min-h-[40px]"
              >
                {modModal.saving ? 'Removing...' : 'Remove & Send Notice'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Ads Manager Modal */}
      {adsModalOpen && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-3 sm:p-4">
          <form
            onSubmit={handleAdSubmit}
            className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 flex flex-col max-h-[92vh]"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">Sponsored Promotions Manager</h3>
                <p className="text-xs text-slate-500">
                  Approve vendor ad requests, pause, edit, or publish promotions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdsModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-5 flex-1 min-h-0">
              {ads.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Promotions &amp; Vendor Submissions ({ads.length})
                  </h4>
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {ads.map((ad) => {
                      const live = isAdLive(ad);
                      const statusLabel =
                        ad.status === 'suspended'
                          ? 'Suspended'
                          : ad.status === 'unpaid'
                            ? 'Unpaid Draft'
                            : ad.status === 'pending'
                              ? 'Pending Approval'
                              : live
                                ? 'Live / Published'
                                : 'Paused';
                      return (
                      <div
                        key={ad.id}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-[11px] font-semibold ${
                                live
                                  ? 'text-[#2EAB48]'
                                  : ad.status === 'suspended'
                                    ? 'text-[#D92B2B]'
                                    : ad.status === 'pending' || ad.status === 'unpaid'
                                      ? 'text-[#D97706]'
                                      : 'text-slate-400'
                              }`}
                            >
                              {statusLabel}
                            </span>
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {ad.title}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 truncate">
                            {ad.shop_name || ad.sponsor}
                            {ad.town ? ` · ${ad.town}` : ''}
                            {ad.mpesa_receipt ? ` · M-Pesa: ${ad.mpesa_receipt}` : ''}
                          </p>
                          {(ad.offer_policy || ad.payment_method) && (
                            <p className="text-[11px] text-slate-400 truncate mt-0.5">
                              {[ad.offer_policy, ad.payment_method].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              onModerateAd
                                ? onModerateAd(ad.id, live ? 'suspended' : 'published')
                                : onToggleAd(ad.id)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[34px]"
                          >
                            {live ? (
                              <>
                                <PauseCircle className="w-3.5 h-3.5 text-[#D97706]" />
                                Suspend
                              </>
                            ) : (
                              <>
                                <PlayCircle className="w-3.5 h-3.5 text-[#2EAB48]" />
                                Publish
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setAdForm({
                                id: ad.id,
                                title: ad.title,
                                description: ad.description,
                                sponsor: ad.sponsor,
                                link_url: ad.link_url,
                                image_url: ad.image_url,
                                active: ad.active,
                                saving: false,
                                error: '',
                              })
                            }
                            className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-[#1F5FCF] hover:bg-blue-50 min-h-[34px]"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteAd(ad.id)}
                            aria-label="Delete ad"
                            className="p-1.5 rounded-xl border border-slate-200 text-slate-400 hover:text-[#D92B2B] hover:border-red-200 min-h-[34px] min-w-[34px] flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-3 pt-1">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  {adForm.id ? 'Edit Promotion' : 'Publish New Promotion'}
                </h4>

                {adForm.error && (
                  <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {adForm.error}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Ad Headline
                    </label>
                    <input
                      type="text"
                      value={adForm.title}
                      onChange={(e) => setAdForm((s) => ({ ...s, title: e.target.value }))}
                      maxLength={80}
                      placeholder="e.g. Weekend Sugar & Flour Offer"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Sponsor / Store Name
                    </label>
                    <input
                      type="text"
                      value={adForm.sponsor}
                      onChange={(e) => setAdForm((s) => ({ ...s, sponsor: e.target.value }))}
                      maxLength={60}
                      placeholder="e.g. Naivas Supermarket"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={adForm.description}
                    onChange={(e) => setAdForm((s) => ({ ...s, description: e.target.value }))}
                    maxLength={220}
                    placeholder="Short promotional copy (max 220 characters)"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Link URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={adForm.link_url}
                      onChange={(e) => setAdForm((s) => ({ ...s, link_url: e.target.value }))}
                      placeholder="https://..."
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Image URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={adForm.image_url}
                      onChange={(e) => setAdForm((s) => ({ ...s, image_url: e.target.value }))}
                      placeholder="https://..."
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={adForm.active}
                    onChange={(e) => setAdForm((s) => ({ ...s, active: e.target.checked }))}
                    className="h-4 w-4 rounded border-slate-300 text-[#1F5FCF]"
                  />
                  <span>Publish immediately as Active</span>
                </label>
              </div>
            </div>

            <div className="px-4 sm:px-5 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 shrink-0 bg-white rounded-b-2xl">
              <button
                type="button"
                onClick={resetAdForm}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setAdsModalOpen(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={adForm.saving}
                className="px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-semibold hover:bg-[#194EB0] disabled:opacity-60 min-h-[40px] whitespace-nowrap"
              >
                {adForm.saving ? 'Saving...' : adForm.id ? 'Save Ad' : 'Publish Ad'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Community Report Price Modal */}
      {reportModal.entry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleReportSubmit}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 flex flex-col max-h-[90vh]"
          >
            <div className="p-5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Flag className="w-4 h-4 text-[#D97706]" />
                Report Price Listing
              </h3>
              <button
                type="button"
                onClick={() => setReportModal((s) => ({ ...s, entry: null }))}
                className="text-slate-400 hover:text-slate-700 p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              {reportModal.error && (
                <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {reportModal.error}
                </p>
              )}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
                <p className="font-semibold text-slate-900">
                  {reportModal.entry.product} · {formatMoney(reportModal.entry.price)}
                </p>
                <p>
                  Store: {reportModal.entry.store} · By {reportModal.entry.display_name}
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason for Report
                </label>
                <select
                  value={reportModal.reasonPreset}
                  onChange={(e) => setReportModal((s) => ({ ...s, reasonPreset: e.target.value }))}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {REPORT_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Additional Details (Optional)
                </label>
                <textarea
                  rows={2}
                  value={reportModal.customNote}
                  onChange={(e) => setReportModal((s) => ({ ...s, customNote: e.target.value }))}
                  placeholder="Describe the issue..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="p-4 border-t border-slate-200 flex justify-end gap-2 shrink-0 bg-white rounded-b-2xl">
              <button
                type="button"
                onClick={() => setReportModal((s) => ({ ...s, entry: null }))}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reportModal.saving}
                className="px-4 py-2 rounded-xl bg-[#D97706] text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-60 min-h-[40px]"
              >
                {reportModal.saving ? 'Reporting...' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
