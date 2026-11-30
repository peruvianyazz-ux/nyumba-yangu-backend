import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Check,
  Copy,
  Database,
  FileDown,
  Home,
  KeyRound,
  MapPin,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Package,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Save,
  Search,
  ShoppingBag,
  Store,
  Trash2,
  TrendingUp,
  Upload,
  User,
  WifiOff,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { downloadBusinessSummaryPdf, printBusinessSheet } from '../lib/pdfGenerator.ts';
import { KENYA_COUNTIES, searchKenyaTowns, townsForCounty } from '../shared/kenyaLocations.ts';
import {
  formatDisplayDate,
  formatMoney,
  formatQty,
  summarizeBusiness,
  todayIsoDate,
} from '../shared/summaryCore.ts';
import { CATEGORIES, UNITS } from '../shared/syncCore.ts';
import type {
  HouseholdData,
  PosConnectorStatus,
  SessionInfo,
  SponsoredAd,
  VendorListing,
  VendorProfile,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from '../shared/types.ts';
import { SummaryView } from './SummaryView.tsx';

type BizTab = 'purchases' | 'inventory' | 'sales' | 'market' | 'summary';

interface BusinessAppProps {
  session: SessionInfo;
  householdData: HouseholdData;
  vendorListings: VendorListing[];
  ads: SponsoredAd[];
  unreadChat: boolean;
  isOnline: boolean;
  onSwitchToHousehold: () => void;
  onUpdateSessionProfile: (next: Partial<SessionInfo>) => void;
  onRefreshVendorMarket: () => Promise<void>;
  onOpenChat: (target?: { uid: string; username: string; topic?: string }) => void;
  onOpenAccount: (tab?: 'account' | 'help' | 'admin') => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

interface RestockDraftRow {
  localId: string;
  sku_id: string;
  item_name: string;
  brand: string;
  supplier: string;
  category: string;
  unit: string;
  qty: string;
  unit_cost: string;
  sell_price: string;
  note: string;
}

interface SaleDraftRow {
  localId: string;
  sku_id: string;
  qty: string;
  unit_price: string;
  note: string;
}

interface SkuDraftRow {
  id: string;
  isNew?: boolean;
  sku_code: string;
  barcode: string;
  name: string;
  brand: string;
  category: string;
  unit: string;
  cost_price: string;
  sell_price: string;
  units_remaining: string;
  reorder_level: string;
  published: boolean;
  contact_info: string;
}

function makeLocalId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function toSkuDraft(s: VendorSku): SkuDraftRow {
  return {
    id: s.id,
    sku_code: s.sku_code || '',
    barcode: s.barcode || '',
    name: s.name || '',
    brand: s.brand || '',
    category: s.category || 'Pantry & Kitchen',
    unit: s.unit || 'unit(s)',
    cost_price: String(s.cost_price ?? 0),
    sell_price: String(s.sell_price ?? 0),
    units_remaining: String(s.units_remaining ?? 0),
    reorder_level: String(s.reorder_level ?? 5),
    published: Boolean(s.published),
    contact_info: s.contact_info || '',
  };
}

function emptyRestockRow(): RestockDraftRow {
  return {
    localId: makeLocalId(),
    sku_id: '',
    item_name: '',
    brand: '',
    supplier: '',
    category: 'Pantry & Kitchen',
    unit: 'unit(s)',
    qty: '10',
    unit_cost: '',
    sell_price: '',
    note: '',
  };
}

function emptySaleRow(skus: VendorSku[]): SaleDraftRow {
  const first = skus.find((s) => Number(s.units_remaining || 0) > 0) || skus[0];
  return {
    localId: makeLocalId(),
    sku_id: first ? first.id : '',
    qty: '1',
    unit_price: first ? String(first.sell_price || 0) : '0',
    note: '',
  };
}

export const BusinessApp: React.FC<BusinessAppProps> = ({
  session,
  householdData,
  vendorListings,
  ads,
  unreadChat,
  isOnline,
  onSwitchToHousehold,
  onUpdateSessionProfile,
  onRefreshVendorMarket,
  onOpenChat,
  onOpenAccount,
  onNotify,
}) => {
  const [tab, setTab] = useState<BizTab>('inventory');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [profile, setProfile] = useState<VendorProfile>(
    session.vendor_profile || {
      shop_name: '',
      county: '',
      town: '',
      exact_location: '',
      contact_info: '',
    }
  );
  const [editingLocation, setEditingLocation] = useState(false);

  const [skus, setSkus] = useState<VendorSku[]>([]);
  const [skuDrafts, setSkuDrafts] = useState<SkuDraftRow[]>([]);
  const [deletedSkuIds, setDeletedSkuIds] = useState<string[]>([]);
  const [skuFilter, setSkuFilter] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const [restocks, setRestocks] = useState<VendorRestockPurchase[]>([]);
  const [restockDate, setRestockDate] = useState(todayIsoDate());
  const [restockRows, setRestockRows] = useState<RestockDraftRow[]>([emptyRestockRow()]);

  const [sales, setSales] = useState<VendorSale[]>([]);
  const [saleDate, setSaleDate] = useState(todayIsoDate());
  const [saleRows, setSaleRows] = useState<SaleDraftRow[]>([]);

  const [vendorAds, setVendorAds] = useState<SponsoredAd[]>([]);
  const [pos, setPos] = useState<PosConnectorStatus>({
    configured: false,
    key_prefix: null,
    last_sync: null,
    events: [],
  });

  // Market filter & Ad submission
  const [marketSearch, setMarketSearch] = useState('');
  const [marketCounty, setMarketCounty] = useState('');
  const [adTitle, setAdTitle] = useState('');
  const [adDesc, setAdDesc] = useState('');
  const [adSponsor, setAdSponsor] = useState('');
  const [adLink, setAdLink] = useState('');
  const [adImage, setAdImage] = useState('');

  // Summary state
  const [summaryMode, setSummaryMode] = useState<'business' | 'household'>('business');
  const [sumStart, setSumStart] = useState('');
  const [sumEnd, setSumEnd] = useState('');

  // POS Modal state
  const [posModalOpen, setPosModalOpen] = useState(false);
  const [revealedPosKey, setRevealedPosKey] = useState<string | null>(null);
  const [manualPosKey, setManualPosKey] = useState('');
  const [csvText, setCsvText] = useState('');

  const locationComplete = Boolean(
    profile.county.trim() && profile.town.trim() && profile.exact_location.trim()
  );

  const townOptions = useMemo(
    () => (profile.county ? townsForCounty(profile.county) : searchKenyaTowns('').map((t) => t.town)),
    [profile.county]
  );

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getBusinessState(session.token);
      if (res.profile) {
        setProfile(res.profile);
      }
      const nextSkus = res.skus || [];
      setSkus(nextSkus);
      setSkuDrafts(nextSkus.map(toSkuDraft));
      setDeletedSkuIds([]);
      setRestocks(res.restocks || []);
      setSales(res.sales || []);
      setVendorAds(res.ads || []);
      setPos(res.pos);
      if (nextSkus.length > 0) {
        setSaleRows([emptySaleRow(nextSkus)]);
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load store inventory yet.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [onNotify, session.token]);

  useEffect(() => {
    loadState();
  }, [loadState]);

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile.county.trim() || !profile.town.trim() || !profile.exact_location.trim()) {
      onNotify('County, Town, and Exact Shop Location are required.', 'err');
      return;
    }
    setSaving(true);
    try {
      const cleanProfile: VendorProfile = {
        shop_name: profile.shop_name.trim(),
        county: profile.county.trim(),
        town: profile.town.trim(),
        exact_location: profile.exact_location.trim(),
        contact_info: (profile.contact_info || '').trim(),
      };
      const res = await api.updateProfileSettings(session.token, {
        enable_vendor: true,
        vendor_profile: cleanProfile,
      });
      setProfile(res.vendor_profile || cleanProfile);
      onUpdateSessionProfile({
        role: res.role,
        vendor_profile: res.vendor_profile || cleanProfile,
      });
      setEditingLocation(false);
      onNotify('Shop location saved — your store is active.');
      await onRefreshVendorMarket();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save shop location', 'err');
    } finally {
      setSaving(false);
    }
  };

  // Bulk SKU Editor handlers
  const handleAddSkuRow = () => {
    setSkuDrafts((prev) => [
      {
        id: `new_${makeLocalId()}`,
        isNew: true,
        sku_code: `SKU-${String(prev.length + 1).padStart(3, '0')}`,
        barcode: '',
        name: '',
        brand: '',
        category: 'Pantry & Kitchen',
        unit: 'unit(s)',
        cost_price: '0',
        sell_price: '0',
        units_remaining: '0',
        reorder_level: '5',
        published: true,
        contact_info: profile.contact_info || '',
      },
      ...prev,
    ]);
  };

  const handleSaveBulkSkus = async () => {
    if (!locationComplete) {
      setEditingLocation(true);
      onNotify('Set your Kenyan County, Town, and Exact Location before saving SKUs.', 'err');
      return;
    }
    const validDrafts = skuDrafts.filter((r) => r.name.trim());
    if (validDrafts.length === 0 && deletedSkuIds.length === 0) {
      onNotify('Add at least one product name to save.', 'err');
      return;
    }
    setSaving(true);
    try {
      const upserts: Partial<VendorSku>[] = validDrafts.map((d) => ({
        ...(d.isNew ? {} : { id: d.id }),
        sku_code: d.sku_code.trim() || d.name.trim().slice(0, 8).toUpperCase(),
        barcode: d.barcode.trim(),
        name: d.name.trim(),
        brand: d.brand.trim(),
        category: d.category,
        unit: d.unit,
        cost_price: Math.max(0, Number(d.cost_price || 0)),
        sell_price: Math.max(0, Number(d.sell_price || 0)),
        units_remaining: Math.max(0, Number(d.units_remaining || 0)),
        reorder_level: Math.max(0, Number(d.reorder_level || 0)),
        published: d.published,
        contact_info: d.contact_info.trim(),
      }));
      const res = await api.bulkSaveSkus(session.token, upserts, deletedSkuIds);
      const savedSkus = res.skus || [];
      setSkus(savedSkus);
      setSkuDrafts(savedSkus.map(toSkuDraft));
      setDeletedSkuIds([]);
      if (saleRows.length === 0 && savedSkus.length > 0) {
        setSaleRows([emptySaleRow(savedSkus)]);
      }
      await onRefreshVendorMarket();
      onNotify(`Saved ${savedSkus.length} SKU(s) & updated Vendor Prices`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save inventory changes', 'err');
    } finally {
      setSaving(false);
    }
  };

  // Multi-item Restock handler
  const handleSubmitRestocks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locationComplete) {
      setEditingLocation(true);
      onNotify('Please complete your shop location first.', 'err');
      return;
    }
    const cleaned = restockRows
      .filter((r) => (r.sku_id || r.item_name.trim()) && Number(r.qty) > 0)
      .map((r) => {
        const linked = skus.find((s) => s.id === r.sku_id);
        return {
          sku_id: r.sku_id || undefined,
          item_name: linked ? linked.name : r.item_name.trim(),
          brand: r.brand.trim() || linked?.brand || '',
          supplier: r.supplier.trim() || 'Direct Supplier',
          category: linked ? linked.category : r.category,
          unit: linked ? linked.unit : r.unit,
          qty: Number(r.qty),
          unit_cost: Math.max(0, Number(r.unit_cost || 0)),
          sell_price: r.sell_price ? Math.max(0, Number(r.sell_price)) : undefined,
          note: r.note.trim(),
        };
      });
    if (cleaned.length === 0) {
      onNotify('Enter at least one restock item with quantity > 0.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await api.recordVendorRestocks(session.token, cleaned, restockDate);
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setRestocks(res.restocks || []);
      setRestockRows([emptyRestockRow()]);
      await onRefreshVendorMarket();
      onNotify(`Logged ${cleaned.length} restock item(s) and incremented stock`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to log restocks', 'err');
    } finally {
      setSaving(false);
    }
  };

  // Multi-item Sale handler
  const handleSubmitSales = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = saleRows
      .filter((r) => r.sku_id && Number(r.qty) > 0)
      .map((r) => ({
        sku_id: r.sku_id,
        qty: Number(r.qty),
        unit_price: r.unit_price !== '' ? Math.max(0, Number(r.unit_price)) : undefined,
        note: r.note.trim(),
      }));
    if (cleaned.length === 0) {
      onNotify('Select at least one SKU and quantity > 0 to record a sale.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await api.recordVendorSales(session.token, cleaned, saleDate);
      const updatedSkus = res.skus || [];
      setSkus(updatedSkus);
      setSkuDrafts(updatedSkus.map(toSkuDraft));
      setSales(res.sales || []);
      setSaleRows([emptySaleRow(updatedSkus)]);
      await onRefreshVendorMarket();
      onNotify(`Recorded ${cleaned.length} sale(s) & updated remaining stock`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record sale', 'err');
    } finally {
      setSaving(false);
    }
  };

  // Paid Ad submission
  const handleSubmitAd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adTitle.trim() || !adDesc.trim()) {
      onNotify('Promotion title and description are required.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await api.submitVendorAd(session.token, {
        title: adTitle.trim(),
        description: adDesc.trim(),
        sponsor: adSponsor.trim() || profile.shop_name || session.username,
        link_url: adLink.trim(),
        image_url: adImage.trim(),
      });
      setVendorAds((prev) => [res.ad, ...prev.filter((a) => a.id !== res.ad.id)]);
      setAdTitle('');
      setAdDesc('');
      setAdLink('');
      setAdImage('');
      onNotify('Paid ad submitted for Admin approval before public display');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to submit paid ad', 'err');
    } finally {
      setSaving(false);
    }
  };

  // POS Connector handlers
  const handleGeneratePosKey = async () => {
    setSaving(true);
    try {
      const res = await api.generatePosKey(session.token);
      setRevealedPosKey(res.api_key);
      setManualPosKey(res.api_key);
      setPos(res.pos);
      onNotify('New Store POS API Key generated — copy it now.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to generate POS key', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleRunPosCsv = async () => {
    const key = (manualPosKey || revealedPosKey || '').trim();
    if (!key) {
      onNotify('Generate or paste your Store API Key first.', 'err');
      return;
    }
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      onNotify('Paste or upload CSV rows (event_id,type,sku_code,qty,unit_price).', 'err');
      return;
    }
    const events: Array<{
      event_id: string;
      type: 'sale' | 'restock' | 'price_update';
      sku_code: string;
      qty?: number;
      unit_price?: number;
    }> = [];
    for (const line of lines) {
      if (line.toLowerCase().startsWith('event_id')) continue;
      const parts = line.split(',').map((p) => p.trim());
      if (parts.length < 4) continue;
      const [event_id, typeRaw, sku_code, qtyRaw, priceRaw] = parts;
      const type =
        typeRaw === 'restock' || typeRaw === 'price_update' ? typeRaw : 'sale';
      events.push({
        event_id: event_id || `pos_${makeLocalId()}`,
        type,
        sku_code,
        qty: Number(qtyRaw || 1),
        ...(priceRaw ? { unit_price: Number(priceRaw) } : {}),
      });
    }
    if (events.length === 0) {
      onNotify('No valid POS CSV rows detected.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await api.syncPosWithKey(key, events);
      onNotify(
        `POS Synced: ${res.applied} applied, ${res.duplicate} duplicate, ${res.unmatched} unmatched`
      );
      await loadState();
      await onRefreshVendorMarket();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'POS sync failed', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ''));
    };
    reader.readAsText(file);
  };

  const filteredSkus = useMemo(() => {
    const q = skuFilter.trim().toLowerCase();
    return skuDrafts.filter((s) => {
      if (
        lowStockOnly &&
        Number(s.units_remaining || 0) > Number(s.reorder_level || 0)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.sku_code.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.brand.toLowerCase().includes(q)
      );
    });
  }, [lowStockOnly, skuDrafts, skuFilter]);

  const filteredListings = useMemo(() => {
    const q = marketSearch.trim().toLowerCase();
    return vendorListings.filter((v) => {
      if (marketCounty && v.county.toLowerCase() !== marketCounty.toLowerCase()) return false;
      if (!q) return true;
      return (
        v.product.toLowerCase().includes(q) ||
        v.shop_name.toLowerCase().includes(q) ||
        v.town.toLowerCase().includes(q) ||
        v.county.toLowerCase().includes(q) ||
        v.exact_location.toLowerCase().includes(q)
      );
    });
  }, [marketCounty, marketSearch, vendorListings]);

  const filteredRestocks = useMemo(
    () =>
      restocks.filter((r) => {
        if (sumStart && r.date < sumStart) return false;
        if (sumEnd && r.date > sumEnd) return false;
        return true;
      }),
    [restocks, sumEnd, sumStart]
  );

  const filteredSales = useMemo(
    () =>
      sales.filter((s) => {
        if (sumStart && s.date < sumStart) return false;
        if (sumEnd && s.date > sumEnd) return false;
        return true;
      }),
    [sales, sumEnd, sumStart]
  );

  const bizSummary = useMemo(
    () => summarizeBusiness(skus, filteredRestocks, filteredSales),
    [filteredRestocks, filteredSales, skus]
  );

  const restockDraftTotal = useMemo(
    () =>
      restockRows.reduce(
        (acc, r) => acc + Math.max(0, Number(r.qty || 0)) * Math.max(0, Number(r.unit_cost || 0)),
        0
      ),
    [restockRows]
  );

  const saleDraftTotal = useMemo(
    () =>
      saleRows.reduce(
        (acc, r) => acc + Math.max(0, Number(r.qty || 0)) * Math.max(0, Number(r.unit_price || 0)),
        0
      ),
    [saleRows]
  );

  const NAV_ITEMS: Array<{ id: BizTab; label: string; icon: React.ReactNode }> = [
    { id: 'purchases', label: 'Purchases', icon: <Receipt className="w-4 h-4" /> },
    { id: 'inventory', label: 'Inventory', icon: <Package className="w-4 h-4" /> },
    { id: 'sales', label: 'Sales', icon: <ShoppingBag className="w-4 h-4" /> },
    { id: 'market', label: 'Vendor Market', icon: <Store className="w-4 h-4" /> },
    { id: 'summary', label: 'Summary', icon: <BarChart3 className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-[#0F172A] flex flex-col pb-20 lg:pb-6">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 shrink-0 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#15803D] text-white flex items-center justify-center shrink-0">
              <Store className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <span className="text-sm sm:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
                Maze® Business
              </span>
              <span className="hidden sm:block text-[11px] text-slate-500 leading-none truncate max-w-[180px]">
                {profile.shop_name || (locationComplete ? `${profile.town}, ${profile.county}` : 'Vendor Portal')}
              </span>
            </div>
          </div>

          <nav className="hidden lg:flex items-center gap-1" aria-label="Business navigation">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[3px] text-sm font-semibold whitespace-nowrap shrink-0 transition-colors min-h-[40px] ${
                    active
                      ? 'bg-[#15803D] text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!isOnline && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#D97706] px-1.5 py-1">
                <WifiOff className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Offline</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setPosModalOpen(true)}
              aria-label="POS Sync"
              className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-2 rounded-[3px] border border-emerald-300 bg-emerald-50 text-xs font-semibold text-[#15803D] hover:bg-emerald-100 min-h-[40px] whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">POS Sync</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenChat()}
              aria-label="Messages"
              className="relative inline-flex items-center gap-1.5 px-2 sm:px-3 py-2 rounded-[3px] border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
            >
              <MessageSquare className="w-4 h-4 text-[#15803D]" />
              <span className="hidden sm:inline">Messages</span>
              {unreadChat && <span className="w-2 h-2 rounded-full bg-[#D92B2B]" />}
            </button>

            <button
              type="button"
              onClick={onSwitchToHousehold}
              title="Switch to Maze® Household"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-[3px] border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px] whitespace-nowrap"
            >
              <Home className="w-3.5 h-3.5 text-[#1F5FCF]" />
              <span>Household</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenAccount('account')}
              className="inline-flex items-center gap-1 px-2 sm:px-3 py-2 rounded-[3px] bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 min-h-[40px] whitespace-nowrap"
            >
              <User className="w-3.5 h-3.5 shrink-0" />
              <span className="max-w-[60px] sm:max-w-[90px] truncate">{session.username}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Location Bar */}
      <div className="bg-emerald-50/70 border-b border-emerald-200 px-4 py-2 text-xs text-slate-700">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#15803D]" />
            {locationComplete ? (
              <span>
                <strong>{profile.shop_name || session.username}</strong> — {profile.exact_location},{' '}
                {profile.town}, {profile.county} County
              </span>
            ) : (
              <span className="text-[#D97706] font-semibold">
                Set your Kenyan County, Town, and Exact Shop Location to publish stock on Vendor Prices.
              </span>
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSwitchToHousehold}
              className="sm:hidden inline-flex items-center gap-1 px-2.5 py-1 rounded-[3px] border border-slate-300 bg-white text-[11px] font-semibold text-slate-700"
            >
              <ArrowLeftRight className="w-3 h-3" />
              Household App
            </button>
            <button
              type="button"
              onClick={() => setEditingLocation((v) => !v)}
              className="px-2.5 py-1 rounded-[3px] bg-[#15803D] text-white font-semibold text-[11px]"
            >
              {editingLocation ? 'Close' : locationComplete ? 'Edit Shop Info' : 'Set Location Now'}
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-5 flex-1 space-y-5">
        {/* Mandatory Shop Location Card */}
        {(!locationComplete || editingLocation) && (
          <section className="bg-white rounded-2xl border border-emerald-200 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Shop Location &amp; Store Identity (Kenya)
                </h2>
                <p className="text-xs text-slate-600">
                  Required so buyers on Vendor Prices know exactly which county, town, and street/building your store operates from.
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveLocation} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  County (Required)
                </label>
                <select
                  value={profile.county}
                  onChange={(e) => setProfile((p) => ({ ...p, county: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[42px]"
                  required
                >
                  <option value="">Select County...</option>
                  {KENYA_COUNTIES.map((c) => (
                    <option key={c.code} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Town / Estate (Required)
                </label>
                <input
                  type="text"
                  list="maze-kenya-towns"
                  value={profile.town}
                  onChange={(e) => setProfile((p) => ({ ...p, town: e.target.value }))}
                  placeholder="e.g. Westlands, Thika, Nyali"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[42px]"
                  required
                />
                <datalist id="maze-kenya-towns">
                  {townOptions.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Exact Street / Stall / Landmark (Required)
                </label>
                <input
                  type="text"
                  value={profile.exact_location}
                  onChange={(e) => setProfile((p) => ({ ...p, exact_location: e.target.value }))}
                  placeholder="e.g. Ground Floor, Biashara Plaza, Stall 14"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[42px]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Shop Name (Optional)
                </label>
                <input
                  type="text"
                  value={profile.shop_name}
                  onChange={(e) => setProfile((p) => ({ ...p, shop_name: e.target.value }))}
                  placeholder="e.g. Mama Njeri Minimart"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Phone / Contact Info (Optional)
                </label>
                <input
                  type="text"
                  value={profile.contact_info || ''}
                  onChange={(e) => setProfile((p) => ({ ...p, contact_info: e.target.value }))}
                  placeholder="e.g. 0712 345 678 / Till 123456"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[42px]"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full px-4 py-2.5 rounded-[3px] bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold min-h-[42px]"
                >
                  {saving ? 'Saving...' : 'Save Shop Location'}
                </button>
              </div>
            </form>
          </section>
        )}

        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            Loading store workspace...
          </div>
        ) : (
          <>
            {/* PURCHASES / BULK RESTOCK */}
            {tab === 'purchases' && (
              <div className="space-y-5">
                <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900">
                        Multi-Item Stock Purchase &amp; Auto-Price Logger
                      </h2>
                      <p className="text-xs text-slate-500">
                        Log incoming stock for multiple goods at once. Quantities, buying costs, and optional selling prices update automatically across your SKUs.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-semibold text-slate-600">Date</label>
                      <input
                        type="date"
                        value={restockDate}
                        onChange={(e) => setRestockDate(e.target.value)}
                        className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm min-h-[40px]"
                      />
                    </div>
                  </div>

                  <form onSubmit={handleSubmitRestocks} className="space-y-3">
                    <div className="space-y-2.5">
                      {restockRows.map((row, idx) => (
                        <div
                          key={row.localId}
                          className="grid grid-cols-1 md:grid-cols-12 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 items-end"
                        >
                          <div className="md:col-span-3">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Existing SKU or New Item
                            </label>
                            <select
                              value={row.sku_id}
                              onChange={(e) => {
                                const sid = e.target.value;
                                const found = skus.find((s) => s.id === sid);
                                setRestockRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId
                                      ? {
                                          ...r,
                                          sku_id: sid,
                                          item_name: found ? found.name : r.item_name,
                                          category: found ? found.category : r.category,
                                          unit: found ? found.unit : r.unit,
                                          unit_cost: found ? String(found.cost_price) : r.unit_cost,
                                          sell_price: found ? String(found.sell_price) : r.sell_price,
                                        }
                                      : r
                                  )
                                );
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs min-h-[38px]"
                            >
                              <option value="">+ New Product Name</option>
                              {skus.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({s.sku_code})
                                </option>
                              ))}
                            </select>
                            {!row.sku_id && (
                              <input
                                type="text"
                                placeholder="Item name"
                                value={row.item_name}
                                onChange={(e) =>
                                  setRestockRows((prev) =>
                                    prev.map((r) =>
                                      r.localId === row.localId
                                        ? { ...r, item_name: e.target.value }
                                        : r
                                    )
                                  )
                                }
                                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs min-h-[36px]"
                              />
                            )}
                          </div>

                          <div className="md:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Supplier
                            </label>
                            <input
                              type="text"
                              placeholder="Distributor / Depot"
                              value={row.supplier}
                              onChange={(e) =>
                                setRestockRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId ? { ...r, supplier: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs min-h-[38px]"
                            />
                          </div>

                          <div className="md:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Category
                            </label>
                            <select
                              value={row.category}
                              disabled={Boolean(row.sku_id)}
                              onChange={(e) =>
                                setRestockRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId ? { ...r, category: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs min-h-[38px] disabled:bg-slate-100"
                            >
                              {CATEGORIES.filter((c) => c !== 'All').map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="md:col-span-1">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Qty
                            </label>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={row.qty}
                              onChange={(e) =>
                                setRestockRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId ? { ...r, qty: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs tabular-nums min-h-[38px]"
                            />
                          </div>

                          <div className="md:col-span-1">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Cost (KES)
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              placeholder="0"
                              value={row.unit_cost}
                              onChange={(e) =>
                                setRestockRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId ? { ...r, unit_cost: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs tabular-nums min-h-[38px]"
                            />
                          </div>

                          <div className="md:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              New Sell Price
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              placeholder="Optional"
                              value={row.sell_price}
                              onChange={(e) =>
                                setRestockRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId ? { ...r, sell_price: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs tabular-nums min-h-[38px]"
                            />
                          </div>

                          <div className="md:col-span-1 flex justify-end">
                            <button
                              type="button"
                              disabled={restockRows.length <= 1}
                              onClick={() =>
                                setRestockRows((prev) =>
                                  prev.filter((r) => r.localId !== row.localId)
                                )
                              }
                              aria-label={`Remove row ${idx + 1}`}
                              className="p-2 rounded-[3px] border border-slate-300 bg-white text-slate-500 hover:text-[#D92B2B] disabled:opacity-40 min-h-[38px]"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => setRestockRows((prev) => [...prev, emptyRestockRow()])}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[3px] border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
                      >
                        <Plus className="w-4 h-4" />
                        Add Another Item
                      </button>

                      <div className="flex items-center gap-3">
                        <span className="text-sm font-semibold text-slate-700 tabular-nums">
                          Batch Total: {formatMoney(restockDraftTotal)}
                        </span>
                        <button
                          type="submit"
                          disabled={saving}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[3px] bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold min-h-[42px]"
                        >
                          <Check className="w-4 h-4" />
                          {saving ? 'Logging...' : 'Save Restock Batch'}
                        </button>
                      </div>
                    </div>
                  </form>
                </section>

                <section className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="text-base font-bold text-slate-900 mb-3">
                    Incoming Stock Purchase History ({restocks.length})
                  </h3>
                  {restocks.length === 0 ? (
                    <p className="text-sm text-slate-500">No restock batches recorded yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                            <th className="py-2 pr-3">Date</th>
                            <th className="py-2 pr-3">Item</th>
                            <th className="py-2 pr-3">Supplier</th>
                            <th className="py-2 pr-3 text-right">Qty</th>
                            <th className="py-2 pr-3 text-right">Unit Cost</th>
                            <th className="py-2 text-right">Total Cost</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {restocks.slice(0, 60).map((r) => (
                            <tr key={r.id}>
                              <td className="py-2 pr-3 text-slate-600">{formatDisplayDate(r.date)}</td>
                              <td className="py-2 pr-3 font-medium text-slate-900">{r.item_name}</td>
                              <td className="py-2 pr-3 text-slate-600">{r.supplier}</td>
                              <td className="py-2 pr-3 text-right tabular-nums">{formatQty(r.qty)}</td>
                              <td className="py-2 pr-3 text-right tabular-nums">
                                {formatMoney(r.unit_cost)}
                              </td>
                              <td className="py-2 text-right font-semibold tabular-nums">
                                {formatMoney(r.total_cost)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* INVENTORY / BULK SKU EDITOR */}
            {tab === 'inventory' && (
              <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      Fast Bulk SKU &amp; Price Editor
                    </h2>
                    <p className="text-xs text-slate-500">
                      Edit prices, remaining stock, reorder alerts, and Vendor Prices visibility inline across all goods at once.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddSkuRow}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[3px] border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 min-h-[40px]"
                    >
                      <Plus className="w-4 h-4" />
                      Add SKU Row
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveBulkSkus}
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[3px] bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold min-h-[40px]"
                    >
                      <Save className="w-4 h-4" />
                      {saving ? 'Saving...' : 'Save All Changes'}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={skuFilter}
                      onChange={(e) => setSkuFilter(e.target.value)}
                      placeholder="Filter SKUs by name, code, brand, category..."
                      className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm min-h-[40px]"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={lowStockOnly}
                      onChange={(e) => setLowStockOnly(e.target.checked)}
                      className="rounded border-slate-300 text-[#15803D]"
                    />
                    Low stock alerts only ({bizSummary.low_stock_count})
                  </label>
                </div>

                {filteredSkus.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                    No SKUs yet. Click &ldquo;Add SKU Row&rdquo; above or record a stock purchase to populate your inventory.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-slate-500">
                          <th className="py-2 pr-2">SKU Code</th>
                          <th className="py-2 pr-2">Product Name</th>
                          <th className="py-2 pr-2">Category</th>
                          <th className="py-2 pr-2">Unit</th>
                          <th className="py-2 pr-2 text-right">Cost</th>
                          <th className="py-2 pr-2 text-right">Sell Price</th>
                          <th className="py-2 pr-2 text-right">Stock</th>
                          <th className="py-2 pr-2 text-right">Alert At</th>
                          <th className="py-2 pr-2 text-center">Public</th>
                          <th className="py-2 text-right">Del</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredSkus.map((row) => {
                          const low =
                            Number(row.units_remaining || 0) <= Number(row.reorder_level || 0);
                          return (
                            <tr key={row.id} className={low ? 'bg-amber-50/50' : ''}>
                              <td className="py-1.5 pr-2">
                                <input
                                  type="text"
                                  value={row.sku_code}
                                  onChange={(e) =>
                                    setSkuDrafts((prev) =>
                                      prev.map((d) =>
                                        d.id === row.id ? { ...d, sku_code: e.target.value } : d
                                      )
                                    )
                                  }
                                  className="w-24 rounded border border-slate-300 px-2 py-1.5 bg-white"
                                />
                              </td>
                              <td className="py-1.5 pr-2">
                                <input
                                  type="text"
                                  value={row.name}
                                  placeholder="Product name"
                                  onChange={(e) =>
                                    setSkuDrafts((prev) =>
                                      prev.map((d) =>
                                        d.id === row.id ? { ...d, name: e.target.value } : d
                                      )
                                    )
                                  }
                                  className="w-44 rounded border border-slate-300 px-2 py-1.5 bg-white font-medium"
                                />
                              </td>
                              <td className="py-1.5 pr-2">
                                <select
                                  value={row.category}
                                  onChange={(e) =>
                                    setSkuDrafts((prev) =>
                                      prev.map((d) =>
                                        d.id === row.id ? { ...d, category: e.target.value } : d
                                      )
                                    )
                                  }
                                  className="w-36 rounded border border-slate-300 px-1.5 py-1.5 bg-white"
                                >
                                  {CATEGORIES.filter((c) => c !== 'All').map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1.5 pr-2">
                                <select
                                  value={row.unit}
                                  onChange={(e) =>
                                    setSkuDrafts((prev) =>
                                      prev.map((d) =>
                                        d.id === row.id ? { ...d, unit: e.target.value } : d
                                      )
                                    )
                                  }
                                  className="w-20 rounded border border-slate-300 px-1.5 py-1.5 bg-white"
                                >
                                  {UNITS.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1.5 pr-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={row.cost_price}
                                  onChange={(e) =>
                                    setSkuDrafts((prev) =>
                                      prev.map((d) =>
                                        d.id === row.id ? { ...d, cost_price: e.target.value } : d
                                      )
                                    )
                                  }
                                  className="w-full min-w-[78px] rounded border border-slate-300 px-2 py-1.5 bg-white text-right tabular-nums"
                                />
                              </td>
                              <td className="py-1.5 pr-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={row.sell_price}
                                  onChange={(e) =>
                                    setSkuDrafts((prev) =>
                                      prev.map((d) =>
                                        d.id === row.id ? { ...d, sell_price: e.target.value } : d
                                      )
                                    )
                                  }
                                  className="w-full min-w-[78px] rounded border border-slate-300 px-2 py-1.5 bg-white text-right font-semibold tabular-nums"
                                />
                              </td>
                              <td className="py-1.5 pr-2">
                                <div className="flex items-center justify-end gap-1">
                                  {low && (
                                    <AlertTriangle
                                      className="w-3.5 h-3.5 text-[#D97706]"
                                      aria-label="Low stock"
                                    />
                                  )}
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={row.units_remaining}
                                    onChange={(e) =>
                                      setSkuDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === row.id
                                            ? { ...d, units_remaining: e.target.value }
                                            : d
                                        )
                                      )
                                    }
                                    className="w-full min-w-[72px] rounded border border-slate-300 px-2 py-1.5 bg-white text-right tabular-nums"
                                  />
                                </div>
                              </td>
                              <td className="py-1.5 pr-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={row.reorder_level}
                                  onChange={(e) =>
                                    setSkuDrafts((prev) =>
                                      prev.map((d) =>
                                        d.id === row.id
                                          ? { ...d, reorder_level: e.target.value }
                                          : d
                                      )
                                    )
                                  }
                                  className="w-full min-w-[64px] rounded border border-slate-300 px-2 py-1.5 bg-white text-right tabular-nums"
                                />
                              </td>
                              <td className="py-1.5 pr-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={row.published}
                                  onChange={(e) =>
                                    setSkuDrafts((prev) =>
                                      prev.map((d) =>
                                        d.id === row.id
                                          ? { ...d, published: e.target.checked }
                                          : d
                                      )
                                    )
                                  }
                                  className="rounded border-slate-300 text-[#15803D]"
                                />
                              </td>
                              <td className="py-1.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!row.isNew) {
                                      setDeletedSkuIds((prev) => [...prev, row.id]);
                                    }
                                    setSkuDrafts((prev) => prev.filter((d) => d.id !== row.id));
                                  }}
                                  aria-label={`Delete ${row.name || row.sku_code}`}
                                  className="p-1.5 text-slate-400 hover:text-[#D92B2B]"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {/* SALES LOGGER */}
            {tab === 'sales' && (
              <div className="space-y-5">
                <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900">
                        Point-of-Sale &amp; Manual Sales Logger
                      </h2>
                      <p className="text-xs text-slate-500">
                        Recording a sale automatically deducts units remaining and updates live stock on Vendor Prices.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-semibold text-slate-600">Sale Date</label>
                      <input
                        type="date"
                        value={saleDate}
                        onChange={(e) => setSaleDate(e.target.value)}
                        className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm min-h-[40px]"
                      />
                    </div>
                  </div>

                  {skus.length === 0 ? (
                    <p className="text-sm text-slate-500">
                      Add at least one SKU in Inventory or Purchases before logging sales.
                    </p>
                  ) : (
                    <form onSubmit={handleSubmitSales} className="space-y-3">
                      {saleRows.map((row) => (
                        <div
                          key={row.localId}
                          className="grid grid-cols-1 md:grid-cols-12 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 items-end"
                        >
                          <div className="md:col-span-5">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Product / SKU
                            </label>
                            <select
                              value={row.sku_id}
                              onChange={(e) => {
                                const sid = e.target.value;
                                const found = skus.find((s) => s.id === sid);
                                setSaleRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId
                                      ? {
                                          ...r,
                                          sku_id: sid,
                                          unit_price: found ? String(found.sell_price) : r.unit_price,
                                        }
                                      : r
                                  )
                                );
                              }}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs min-h-[38px]"
                            >
                              {skus.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} ({s.sku_code}) — Stock: {s.units_remaining} @{' '}
                                  {formatMoney(s.sell_price)}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="md:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Qty Sold
                            </label>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={row.qty}
                              onChange={(e) =>
                                setSaleRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId ? { ...r, qty: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums min-h-[38px]"
                            />
                          </div>

                          <div className="md:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Unit Price (KES)
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={row.unit_price}
                              onChange={(e) =>
                                setSaleRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId
                                      ? { ...r, unit_price: e.target.value }
                                      : r
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums min-h-[38px]"
                            />
                          </div>

                          <div className="md:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Note
                            </label>
                            <input
                              type="text"
                              placeholder="Optional receipt ref"
                              value={row.note}
                              onChange={(e) =>
                                setSaleRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId ? { ...r, note: e.target.value } : r
                                  )
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs min-h-[38px]"
                            />
                          </div>

                          <div className="md:col-span-1 flex justify-end">
                            <button
                              type="button"
                              disabled={saleRows.length <= 1}
                              onClick={() =>
                                setSaleRows((prev) => prev.filter((r) => r.localId !== row.localId))
                              }
                              className="p-2 rounded-[3px] border border-slate-300 bg-white text-slate-500 hover:text-[#D92B2B] disabled:opacity-40 min-h-[38px]"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => setSaleRows((prev) => [...prev, emptySaleRow(skus)])}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[3px] border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
                        >
                          <Plus className="w-4 h-4" />
                          Add Sale Line
                        </button>
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-semibold text-slate-700 tabular-nums">
                            Sale Total: {formatMoney(saleDraftTotal)}
                          </span>
                          <button
                            type="submit"
                            disabled={saving}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[3px] bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold min-h-[42px]"
                          >
                            <Check className="w-4 h-4" />
                            {saving ? 'Recording...' : 'Complete Sale'}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}
                </section>

                <section className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="text-base font-bold text-slate-900 mb-3">
                    Recent Sales Ledger ({sales.length})
                  </h3>
                  {sales.length === 0 ? (
                    <p className="text-sm text-slate-500">No sales logged yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                            <th className="py-2 pr-3">Date</th>
                            <th className="py-2 pr-3">Product</th>
                            <th className="py-2 pr-3">Source</th>
                            <th className="py-2 pr-3 text-right">Qty</th>
                            <th className="py-2 pr-3 text-right">Revenue</th>
                            <th className="py-2 text-right">Gross Profit</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {sales.slice(0, 80).map((s) => (
                            <tr key={s.id}>
                              <td className="py-2 pr-3 text-slate-600">{formatDisplayDate(s.date)}</td>
                              <td className="py-2 pr-3 font-medium text-slate-900">{s.sku_name}</td>
                              <td className="py-2 pr-3">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-[3px] text-[11px] font-semibold ${
                                    s.channel === 'pos'
                                      ? 'bg-emerald-50 text-[#15803D]'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {s.channel === 'pos' ? 'POS' : 'Manual'}
                                </span>
                              </td>
                              <td className="py-2 pr-3 text-right tabular-nums">{formatQty(s.qty)}</td>
                              <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                                {formatMoney(s.total)}
                              </td>
                              <td className="py-2 text-right font-semibold text-[#15803D] tabular-nums">
                                {formatMoney(s.profit)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* VENDOR MARKET & PAID ADS */}
            {tab === 'market' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <section className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900">
                        Public Vendor Prices Directory
                      </h2>
                      <p className="text-xs text-slate-500">
                        Browse live shop prices across Kenya. Published SKUs from your Inventory appear here automatically.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="sm:col-span-2 relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={marketSearch}
                        onChange={(e) => setMarketSearch(e.target.value)}
                        placeholder="Search product, shop name, town, or street..."
                        className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm min-h-[40px]"
                      />
                    </div>
                    <select
                      value={marketCounty}
                      onChange={(e) => setMarketCounty(e.target.value)}
                      className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white min-h-[40px]"
                    >
                      <option value="">All Counties</option>
                      {KENYA_COUNTIES.map((c) => (
                        <option key={c.code} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {filteredListings.length === 0 ? (
                    <p className="text-sm text-slate-500 py-6 text-center">
                      No matching vendor prices yet.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {filteredListings.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-2xl border border-slate-200 p-4 space-y-2 bg-slate-50/50"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h3 className="text-sm font-bold text-slate-900">{item.product}</h3>
                              <p className="text-xs font-semibold text-[#15803D]">
                                {item.shop_name || item.vendor_username}
                              </p>
                            </div>
                            <span className="text-sm font-bold text-slate-900 tabular-nums">
                              {formatMoney(item.price)}
                              <span className="text-[11px] font-normal text-slate-500">
                                /{item.unit}
                              </span>
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 flex items-start gap-1">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <span>
                              {item.exact_location}, {item.town}, {item.county}
                            </span>
                          </p>
                          <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                            <span>Stock left: {formatQty(item.units_remaining)}</span>
                            {item.allow_message && item.vendor_uid !== session.uid && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenChat({
                                    uid: item.vendor_uid,
                                    username: item.vendor_username,
                                    topic: `Inquiry about ${item.product} (${formatMoney(item.price)})`,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[3px] bg-[#15803D] text-white font-semibold"
                              >
                                <MessageCircle className="w-3 h-3" />
                                Message
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Paid Ad Submission Card */}
                <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 h-fit">
                  <div className="flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-[#15803D]" />
                    <h3 className="text-base font-bold text-slate-900">Post Paid Store Ad</h3>
                  </div>
                  <p className="text-xs text-slate-500">
                    Promotions are reviewed by Maze® Admin before appearing to households in Summary and Market Prices.
                  </p>
                  <form onSubmit={handleSubmitAd} className="space-y-3">
                    <input
                      type="text"
                      placeholder="Headline (e.g. Weekend Sugar & Flour Offer)"
                      value={adTitle}
                      onChange={(e) => setAdTitle(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm min-h-[40px]"
                      required
                    />
                    <textarea
                      rows={3}
                      placeholder="Offer details, location & contact"
                      value={adDesc}
                      onChange={(e) => setAdDesc(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                      required
                    />
                    <input
                      type="text"
                      placeholder={`Sponsor name (${profile.shop_name || session.username})`}
                      value={adSponsor}
                      onChange={(e) => setAdSponsor(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm min-h-[40px]"
                    />
                    <input
                      type="url"
                      placeholder="Optional website / WhatsApp link"
                      value={adLink}
                      onChange={(e) => setAdLink(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm min-h-[40px]"
                    />
                    <input
                      type="url"
                      placeholder="Optional banner image URL"
                      value={adImage}
                      onChange={(e) => setAdImage(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm min-h-[40px]"
                    />
                    <button
                      type="submit"
                      disabled={saving}
                      className="w-full px-4 py-2.5 rounded-[3px] bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold min-h-[42px]"
                    >
                      {saving ? 'Submitting...' : 'Submit Paid Ad Request'}
                    </button>
                  </form>

                  {vendorAds.length > 0 && (
                    <div className="pt-3 border-t border-slate-200 space-y-2">
                      <h4 className="text-xs font-bold text-slate-700 uppercase">
                        Your Submitted Promotions
                      </h4>
                      {vendorAds.map((ad) => (
                        <div key={ad.id} className="rounded-xl border border-slate-200 p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{ad.title}</span>
                            <span
                              className={`px-2 py-0.5 rounded-[3px] text-[10px] font-bold uppercase ${
                                ad.active
                                  ? 'bg-emerald-50 text-[#15803D]'
                                  : ad.status === 'pending'
                                  ? 'bg-amber-50 text-[#D97706]'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {ad.active ? 'Active' : ad.status === 'pending' ? 'Pending Approval' : 'Paused'}
                            </span>
                          </div>
                          <p className="text-slate-600">{ad.description}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* SUMMARY (DUAL: BUSINESS P&L vs HOUSEHOLD SUMMARY) */}
            {tab === 'summary' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="inline-flex border border-slate-300 overflow-hidden rounded-[3px]">
                    <button
                      type="button"
                      onClick={() => setSummaryMode('business')}
                      className={`px-4 py-2 text-xs font-semibold min-h-[38px] ${
                        summaryMode === 'business'
                          ? 'bg-[#15803D] text-white'
                          : 'bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Business P&amp;L Summary
                    </button>
                    <button
                      type="button"
                      onClick={() => setSummaryMode('household')}
                      className={`px-4 py-2 text-xs font-semibold min-h-[38px] ${
                        summaryMode === 'household'
                          ? 'bg-[#1F5FCF] text-white'
                          : 'bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Household &amp; Subscriptions Summary
                    </button>
                  </div>

                  {summaryMode === 'business' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="date"
                        value={sumStart}
                        onChange={(e) => setSumStart(e.target.value)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs min-h-[36px]"
                      />
                      <span className="text-xs text-slate-400">to</span>
                      <input
                        type="date"
                        value={sumEnd}
                        onChange={(e) => setSumEnd(e.target.value)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs min-h-[36px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          downloadBusinessSummaryPdf(
                            session.username,
                            profile.shop_name,
                            skus,
                            filteredRestocks,
                            filteredSales,
                            sumStart || null,
                            sumEnd || null
                          );
                          onNotify('Business P&L PDF downloaded');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[3px] bg-[#15803D] text-white text-xs font-semibold min-h-[38px]"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        Download PDF
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          printBusinessSheet(
                            session.username,
                            profile.shop_name,
                            skus,
                            filteredRestocks,
                            filteredSales,
                            sumStart || null,
                            sumEnd || null
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[3px] border border-slate-300 bg-white text-slate-700 text-xs font-semibold min-h-[38px]"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Print / Android PDF
                      </button>
                    </div>
                  )}
                </div>

                {summaryMode === 'business' ? (
                  <div className="space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="bg-white rounded-2xl border border-slate-200 p-4">
                        <p className="text-xs font-semibold text-slate-500">Total Revenue</p>
                        <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                          {formatMoney(bizSummary.revenue_total)}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          {bizSummary.sales_count} sale(s) · This month:{' '}
                          {formatMoney(bizSummary.revenue_month)}
                        </p>
                      </div>
                      <div className="bg-white rounded-2xl border border-slate-200 p-4">
                        <p className="text-xs font-semibold text-slate-500">Restock Spend</p>
                        <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                          {formatMoney(bizSummary.total_spent)}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          COGS sold: {formatMoney(bizSummary.cogs_total)}
                        </p>
                      </div>
                      <div className="bg-white rounded-2xl border border-slate-200 p-4">
                        <p className="text-xs font-semibold text-slate-500">Gross Profit</p>
                        <p className="text-2xl font-bold text-[#15803D] mt-1 tabular-nums">
                          {formatMoney(bizSummary.gross_profit)}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Margin: {bizSummary.margin_pct.toFixed(1)}%
                        </p>
                      </div>
                      <div className="bg-white rounded-2xl border border-slate-200 p-4">
                        <p className="text-xs font-semibold text-slate-500">Stock Valuation (Retail)</p>
                        <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                          {formatMoney(bizSummary.stock_valuation_retail)}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Cost: {formatMoney(bizSummary.stock_valuation_cost)} ·{' '}
                          {formatQty(bizSummary.total_units)} units
                        </p>
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <TrendingUp className="w-4 h-4 text-[#15803D]" />
                        <h3 className="text-base font-bold text-slate-900">
                          Restock Spend by Category
                        </h3>
                      </div>
                      {Object.keys(bizSummary.spend_by_category).length === 0 ? (
                        <p className="text-sm text-slate-500">No restock purchases in this range.</p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          {Object.entries(bizSummary.spend_by_category).map(([cat, amt]) => (
                            <div
                              key={cat}
                              className="rounded-xl border border-slate-200 px-3.5 py-2.5 flex items-center justify-between text-sm"
                            >
                              <span className="font-medium text-slate-700">{cat}</span>
                              <span className="font-bold text-slate-900 tabular-nums">
                                {formatMoney(amt)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <SummaryView
                    data={householdData}
                    username={session.username}
                    ads={ads}
                    onNotify={(msg) => onNotify(msg)}
                  />
                )}
              </div>
            )}
          </>
        )}
      </main>

      {/* Mobile Bottom Nav */}
      <nav
        aria-label="Business mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-2 py-1.5 grid grid-cols-5 gap-1"
      >
        {NAV_ITEMS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[48px] rounded-[3px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
                active ? 'text-[#15803D] bg-emerald-50/80' : 'text-slate-500'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* POS & Store Database Sync Modal */}
      {posModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="POS and Store Database Sync"
        >
          <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  POS &amp; Store Database Connector
                </h2>
                <p className="text-xs text-slate-500">
                  Link your supermarket/shop till or external inventory database directly to Maze® Business.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPosModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs space-y-0.5">
                  <p className="font-bold text-slate-900">
                    Connector Status: {pos.configured ? 'Configured' : 'Not configured yet'}
                  </p>
                  {pos.key_prefix && (
                    <p className="text-slate-600">
                      Active Key Prefix: <code>{pos.key_prefix}...</code>
                    </p>
                  )}
                  {pos.last_sync && (
                    <p className="text-slate-600">
                      Last Sync: {new Date(pos.last_sync).toLocaleString()}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleGeneratePosKey}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[3px] bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold min-h-[38px]"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {pos.configured ? 'Rotate Store API Key' : 'Generate Store API Key'}
                </button>
              </div>

              {revealedPosKey && (
                <div className="rounded-lg bg-white border border-emerald-300 p-3 space-y-1.5">
                  <p className="text-[11px] font-bold text-[#15803D]">
                    Copy your Store API Key now (shown once):
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-xs bg-slate-100 px-2.5 py-1.5 rounded select-all break-all">
                      {revealedPosKey}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(revealedPosKey);
                        onNotify('POS API key copied to clipboard');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[3px] border border-slate-300 text-xs font-semibold"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase text-slate-600">
                REST Webhook Endpoint
              </h3>
              <pre className="rounded-xl bg-slate-900 text-slate-100 p-3 text-[11px] overflow-x-auto">
{`POST ${typeof window !== 'undefined' ? window.location.origin : ''}/api/business/pos/sync
Headers:
  Content-Type: application/json
  x-store-key: YOUR_MAZE_POS_KEY
Body:
{
  "events": [
    { "event_id": "till-9012", "type": "sale", "sku_code": "SKU-001", "qty": 2, "unit_price": 150 }
  ]
}`}
              </pre>
            </div>

            <div className="space-y-2 border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase text-slate-600">
                  CSV Batch Upload / Live Sync Test
                </h3>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] border border-slate-300 bg-white text-xs font-semibold cursor-pointer hover:bg-slate-50">
                  <Upload className="w-3.5 h-3.5" />
                  Load CSV File
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleCsvFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
              <input
                type="text"
                value={manualPosKey}
                onChange={(e) => setManualPosKey(e.target.value)}
                placeholder="Paste Store API Key (maze_pos_...)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <textarea
                rows={3}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={'event_id,type,sku_code,qty,unit_price\nevt-101,sale,SKU-001,2,150'}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
              />
              <button
                type="button"
                onClick={handleRunPosCsv}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[3px] bg-[#15803D] text-white text-xs font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Run POS Sync Batch
              </button>
            </div>

            {pos.events.length > 0 && (
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <h4 className="text-xs font-bold uppercase text-slate-600">
                  Recent POS Sync Events ({pos.events.length})
                </h4>
                <div className="max-h-40 overflow-y-auto space-y-1.5 text-xs">
                  {pos.events.slice(0, 15).map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 border border-slate-200"
                    >
                      <span>
                        <strong>{ev.sku_ref}</strong> ({ev.type}, qty {ev.qty}) — {ev.message}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                          ev.status === 'applied'
                            ? 'bg-emerald-50 text-[#15803D]'
                            : ev.status === 'duplicate'
                            ? 'bg-slate-200 text-slate-600'
                            : 'bg-amber-50 text-[#D97706]'
                        }`}
                      >
                        {ev.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
