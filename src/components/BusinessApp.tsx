import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  Banknote,
  BarChart3,
  Barcode,
  Bluetooth,
  Boxes,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CreditCard,
  Database,
  Download,
  FileDown,
  FileText,
  HardDrive,
  Home,
  Inbox,
  KeyRound,
  Landmark,
  LayoutGrid,
  LocateFixed,
  Lock,
  MapPin,
  Maximize2,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Package,
  Phone,
  Plus,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Save,
  ScanBarcode,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Store,
  Tag,
  Ticket,
  Trash2,
  TrendingUp,
  Truck,
  Unlock,
  Upload,
  User,
  Users,
  Wallet,
  WifiOff,
  X,
  CalendarDays,
} from 'lucide-react';
import {
  ApiHttpError,
  api,
  clearCatalogCache,
} from '../lib/api.ts';
import {
  awardLoyaltyPointsForPosSale,
  enrollLoyaltyCustomer,
  listLoyaltyAccounts,
} from '../lib/crmSalesApi.ts';
import { listArCustomers } from '../lib/customerLedgerApi.ts';
import {
  businessStore,
  hydrateBusinessStoreMeta,
  isBusinessUpgradedToTables,
  isV2BusinessSyncEnabled,
  setActiveBusinessId,
  setV2BusinessSyncEnabled,
  upgradeBusinessStateToTables,
  type BusinessUpgradeStep,
} from '../lib/businessStore.ts';
import { getAppPlatform } from '../lib/appPlatform.ts';
import { IS_UNIFIED_FLAVOR } from '../lib/appFlavor.ts';
import { useExtraKenyanCatalog } from '../lib/extraCatalog.ts';
import { compressMediaForStorageMode } from '../lib/imageCompression.ts';
import {
  computeOfflineBackoffMs,
  enqueueOfflineReceipt,
  enqueueOfflineSale,
  enforceCacheEvictionPolicy,
  estimateCacheStorageQuota,
  generateSaleUuid,
  getOfflineSyncStatus,
  getOrCreatePosDeviceRegistration,
  hydrateLocalCacheForUser,
  loadCachedPosCatalogAsync,
  loadLicenseLastSeenMs,
  loadOfflineLicenseCache,
  loadOfflinePosSalesQueue,
  loadOfflinePosSalesQueueAsync,
  markOfflineReceiptSynced,
  recordOfflineSyncSuccess,
  saveCachedPosCatalog,
  saveLicenseLastSeenMs,
  saveOfflineLicenseCache,
  saveOfflinePosSalesQueue,
  savePosDeviceRegistration,
  subscribeLocalCacheChange,
  type OfflinePosBatch,
  type OfflineSyncStatus,
} from '../lib/localCache.ts';
import {
  computeNextRetryAtIso,
  isRetryDue,
} from '../shared/offlineSync/syncQueue.ts';
import {
  playPosScanBeep,
  useHardwareBarcodeScanner,
} from '../hooks/useHardwareBarcodeScanner.ts';
import { useScrollCollapse } from '../hooks/useScrollCollapse.ts';
import {
  downloadBusinessSummaryPdf,
  printBusinessSheet,
  printZReportThermal,
} from '../lib/pdfGenerator.ts';
import { StoreAvatar, StoreIconPicker } from './StoreIconPicker.tsx';
import { SyncBadge } from './SyncBadge.tsx';
import {
  KENYA_COUNTIES,
  detectBrowserKenyanLocation,
  townsForCounty,
} from '../shared/kenyaLocations.ts';
import { compareCatalogAndVendorPrices, normalizeBarcode, suggestCanonicalTitle } from '../shared/canonicalProduct.ts';
import { CATALOG_DEPARTMENTS } from '../shared/kenyaCatalog500k.ts';
import { DEFAULT_PRODUCTS } from '../shared/catalog.ts';
import { gzipCompressJsonBase64 } from '../lib/compress.ts';
import { encryptMazeBackup, decryptMazeBackup } from '../lib/backupVault.ts';
import {
  ETIMS_PAYMENT_LABELS,
  ETIMS_TAX_TYPE_LABELS,
  calculateEtimsLineTax,
  calculateEtimsReceiptTotals,
  defaultEtimsConfig,
  effectiveTaxTypeForSku,
  getEffectiveTaxDetailsForSku,
  getEtimsVerticalDefaults,
  isValidKraPin,
  parseInventoryCsvWithTax,
} from '../shared/etims.ts';
import {
  evaluateOfflineLicenseState,
  updateMonotonicLastSeen,
} from '../shared/offlineLicense.ts';
import {
  analyzeSkuIntelligence,
  computeBufferedPublicUnits,
  formatDisplayDate,
  formatMoney,
  formatQty,
  formatZReportWhatsAppDigest,
  getStockAvailabilityBadge,
  summarizeBusiness,
  summarizeElaborateZReport,
  summarizeShiftPayments,
  todayIsoDate,
} from '../shared/summaryCore.ts';
import {
  CATEGORIES,
  SUBSCRIPTION_TIER_ORDER,
  UNITS,
  computePromoSavings,
  defaultPricingConfig,
  normalizePlatformPricing,
  resolveAdTierSpec,
  resolveSubscriptionTierSpec,
} from '../shared/syncCore.ts';
import {
  applySubscriptionDiscount,
  resolveEffectiveBusinessEntitlements,
  resolveFreeSkuLimitForVertical,
  tierRank,
} from '../shared/subscriptionEntitlements.ts';
import {
  BUSINESS_VERTICALS,
  buildSpecsFromCustomFields,
  buildVerticalUnitOptions,
  formatCustomFieldBadges,
  getBusinessVertical,
  getVerticalCustomFieldsForItem,
  isWholesaleB2bAd,
  isWholesaleB2bBusiness,
  isWholesaleB2bListing,
  normalizeBusinessVerticalId,
  type BusinessVerticalConfig,
  type BusinessVerticalId,
} from '../shared/businessVerticals.ts';
import {
  indexItemModelCatalogBySku,
  itemModelApi,
  loadCachedItemModelCatalog,
  saveCachedItemModelCatalog,
} from '../lib/itemModelApi.ts';
import {
  formatVariantLabel,
  resolvePosCartLinePricing,
  type ItemModelBundle,
} from '../shared/inventory/itemModel.ts';
import { ItemModelModal } from './inventory/ItemModelModal.tsx';

const ALL_VENDOR_CATEGORIES = Array.from(
  new Set([
    ...BUSINESS_VERTICALS.map((v) => v.id),
    ...CATEGORIES.filter((c) => c !== 'All'),
    ...CATALOG_DEPARTMENTS,
  ])
);
import {
  CARD_SCHEMES,
  KENYA_PDQ_ACQUIRERS,
  defaultCardTerminals,
  formatCardPaymentProvider,
  formatCardPaymentReference,
  normalizeUnifiedCardResult,
  validateLocalBridgeUrl,
} from '../shared/cardEcr.ts';
import { buildCbkKeQrPayload } from '../shared/darajaCrypto.ts';
import { computeWeightedAverageCost } from '../shared/erpAccounting.ts';
import type {
  AdTierId,
  B2bRestockOrder,
  B2bRestockOrderStatus,
  BankSettlementStatus,
  BankTransferRail,
  BusinessDemandAnalytics,
  BusinessEntitlementSummary,
  BusinessSubscriptionPayment,
  C2bPoolTransaction,
  CardTerminalMode,
  CardTerminalProfile,
  CashDenominations,
  CategoryTaxRule,
  CloudEcrProviderId,
  CompactBatchPayload,
  DarajaEnv,
  DarajaShortcodeType,
  ElaborateZReportSummary,
  ErpConnectorType,
  EtimsQueueItem,
  EtimsVendorConfig,
  EventCategory,
  HouseholdData,
  KraRefundReasonCode,
  KraTaxTypeCode,
  LocalEvent,
  MarketPriceEntry,
  MarketplaceOrder,
  MarketplaceOrderStatus,
  MediaStorageMode,
  MerchantCardEcrConfig,
  MerchantDarajaConfig,
  MerchantQrResult,
  PlatformPricingConfig,
  PosAuditEvent,
  PosConnectorStatus,
  PosStkPaymentAttempt,
  PriceVisibilityMode,
  RegisterShift,
  SaleCaptureMode,
  SalePaymentMethod,
  ScheduledTaxRule,
  SessionInfo,
  ShiftCashMovement,
  ShiftCashMovementType,
  SignedOfflineLicense,
  SponsoredAd,
  StockDisplayMode,
  SubscriptionPaymentMethod,
  SubscriptionTierId,
  TransportDispatchRecord,
  UnifiedCardPaymentResult,
  VendorBankAccount,
  VendorExpenseMode,
  VendorListing,
  VendorProfile,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
  VendorStaffMember,
  VendorStaffRole,
  VendorSubscriptionOverride,
  VerticalQuickAction,
} from '../shared/types.ts';

const KENYA_DEFAULT_BANKS = [
  'KCB Bank',
  'Equity Bank',
  'Co-operative Bank',
  'NCBA Bank',
  'Absa Kenya',
  'Stanbic Bank',
  'DTB Kenya',
  'I&M Bank',
  'Family Bank',
  'Standard Chartered',
] as const;

const BANK_TRANSFER_RAILS: ReadonlyArray<{
  id: BankTransferRail;
  label: string;
  defaultSettlement: BankSettlementStatus;
}> = [
  { id: 'PesaLink', label: 'PesaLink (Instant)', defaultSettlement: 'verified' },
  { id: 'Internal Transfer', label: 'Internal Transfer (Instant)', defaultSettlement: 'verified' },
  { id: 'EFT', label: 'EFT (Next-Day / Batch)', defaultSettlement: 'pending_clearance' },
  { id: 'RTGS', label: 'RTGS (Same-Day Wire)', defaultSettlement: 'pending_clearance' },
];

function offsetIsoDays(baseIso: string, days: number): string {
  const parsed = new Date(`${baseIso || todayIsoDate()}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return todayIsoDate();
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}
import { BarcodeScannerModal } from './BarcodeScannerModal.tsx';
import { BusinessTypeSelectorGrid } from './BusinessTypeSelectorGrid.tsx';
import { PartnerBriefModal } from './PartnerBriefModal.tsx';
import { PermissionsHardwareModal } from './PermissionsHardwareModal.tsx';
import {
  CardEcrSetupModal,
  CreditNoteModal,
  CustomerQrDisplayModal,
  DarajaSetupWizardModal,
  EditRestockModal,
  EditSaleModal,
  EtimsSettingsModal,
  PinSwitchModal,
  PosReceiptModal,
  QrSvgGraphic,
  ShiftControlModal,
  StaffManagerModal,
  type PosReceiptData,
} from './BusinessModals.tsx';
import { ProductThumbnail } from './ProductThumbnail.tsx';
import { LocationSearchSelect } from './LocationSearchSelect.tsx';
import { SponsoredAdBanner } from './SponsoredAdBanner.tsx';
import { SummaryView } from './SummaryView.tsx';
import { WholesaleDeskPanel, type WholesaleDeskTab } from './WholesaleDeskPanel.tsx';
import { BusinessErpPanel } from './BusinessErpPanel.tsx';
import type { HardwareSubTab } from './hardware/BuildingHardwareConsole.tsx';
import { HardwareMoreGridCard, HardwareQuickAccessBar } from './hardware/HardwareMiniappLauncher.tsx';
import { BranchStaffRoleManager } from './orgRbac/BranchStaffRoleManager.tsx';
import {
  GovernanceCenterModal,
  type GovernanceTab,
} from './governance/GovernanceCenterModal.tsx';
import { TenantStorageModal } from './storage/TenantStoragePanel.tsx';
import type { ApprovalRecord } from '../shared/governance/approvals.ts';
import { summarizeWholesaleExposure } from '../shared/wholesaleDesk.ts';
import { VISUAL_BANNERS } from '../lib/visualAssets.ts';

type BizTab = 'purchases' | 'inventory' | 'sales' | 'market' | 'b2b_inbox' | 'summary' | 'erp' | 'more';

interface BusinessAppProps {
  session: SessionInfo;
  householdData: HouseholdData;
  marketPrices?: MarketPriceEntry[];
  vendorListings: VendorListing[];
  ads: SponsoredAd[];
  unreadChat: boolean;
  isOnline: boolean;
  mediaStorageMode?: MediaStorageMode;
  onSwitchToHousehold?: () => void;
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
  payment_status: 'paid' | 'credit';
  note: string;
  add_to_skus: boolean;
  expense_mode: VendorExpenseMode;
  tax_ty_cd: KraTaxTypeCode;
  vat_eligible: boolean;
  supplier_kra_pin: string;
  etims_cu_invc_no: string;
}

interface SaleDraftRow {
  localId: string;
  sku_id: string;
  qty: string;
  unit_price: string;
  note: string;
  sell_unit?: string;
  variant_id?: string;
  serial_no?: string;
  batch_no?: string;
}

interface SkuDraftRow {
  id: string;
  isNew?: boolean;
  sku_code: string;
  barcode: string;
  name: string;
  brand: string;
  specs: string;
  item_mode: string;
  custom_fields: Record<string, string>;
  image_url: string;
  category: string;
  unit: string;
  cost_price: string;
  sell_price: string;
  promo_price: string;
  promo_label: string;
  stock_safety_buffer: string;
  units_remaining: string;
  initial_stock?: number;
  reorder_level: string;
  published: boolean;
  contact_info: string;
  tax_ty_cd: KraTaxTypeCode;
  tax_override?: boolean;
  item_cls_cd: string;
}

function makeLocalId(): string {
  return Math.random().toString(36).slice(2, 10);
}

function parseLeadingPositiveNumber(raw?: string | null, fallback = 1): number {
  if (!raw) return fallback;
  const match = String(raw).match(/(\d+(?:\.\d+)?)/);
  if (!match) return fallback;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function formatWhatsAppUrl(phone?: string | null, prefillText?: string): string | null {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (!digits) return null;
  let normalized = digits;
  if (normalized.startsWith('0') && normalized.length >= 9) {
    normalized = `254${normalized.slice(1)}`;
  } else if ((normalized.startsWith('7') || normalized.startsWith('1')) && normalized.length === 9) {
    normalized = `254${normalized}`;
  }
  const base = `https://wa.me/${normalized}`;
  return prefillText ? `${base}?text=${encodeURIComponent(prefillText)}` : base;
}

function toSkuDraft(s: VendorSku): SkuDraftRow {
  const etimsDef = getEtimsVerticalDefaults(s.category);
  return {
    id: s.id,
    sku_code: s.sku_code || '',
    barcode: s.barcode || '',
    name: s.name || '',
    brand: s.brand || '',
    specs: s.specs || '',
    item_mode: s.item_mode || '',
    custom_fields: { ...(s.custom_fields || {}) },
    image_url: s.image_url || '',
    category: s.category || 'Shopping',
    unit: s.unit || 'unit(s)',
    cost_price: String(s.cost_price ?? 0),
    sell_price: String(s.sell_price ?? 0),
    promo_price:
      typeof s.promo_price === 'number' && s.promo_price > 0 ? String(s.promo_price) : '',
    promo_label: s.promo_label || '',
    stock_safety_buffer:
      typeof s.stock_safety_buffer === 'number' ? String(s.stock_safety_buffer) : '',
    units_remaining: String(s.units_remaining ?? 0),
    initial_stock: s.initial_stock,
    reorder_level: String(s.reorder_level ?? 5),
    published: Boolean(s.published),
    contact_info: s.contact_info || '',
    tax_ty_cd: s.tax_ty_cd || etimsDef.defaultTaxTyCd,
    tax_override: s.tax_override === true,
    item_cls_cd: s.item_cls_cd || etimsDef.itemClsCd,
  };
}

function defaultExpenseModeForVertical(vertical?: BusinessVerticalConfig): VendorExpenseMode {
  if (!vertical) return 'resale_stock';
  const defaultAdd = vertical.fields.purchaseDefaultAddToSkus !== false;
  if (vertical.purchaseMode === 'ingredients') {
    return defaultAdd ? 'resale_stock' : 'ingredient_supply';
  }
  if (vertical.purchaseMode === 'fleet') return 'fleet_expense';
  if (vertical.purchaseMode === 'supplies') return 'service_consumable';
  if (vertical.purchaseMode === 'events_ops') return 'event_expense';
  return 'resale_stock';
}

function emptyRestockRow(vertical?: BusinessVerticalConfig): RestockDraftRow {
  const defaultAddToSkus = vertical ? vertical.fields.purchaseDefaultAddToSkus !== false : true;
  const etimsDef = getEtimsVerticalDefaults(vertical?.id);
  return {
    localId: makeLocalId(),
    sku_id: '',
    item_name: '',
    brand: '',
    supplier: '',
    category: vertical ? vertical.id : 'Pantry & Kitchen',
    unit: vertical ? vertical.fields.defaultUnit : 'unit(s)',
    qty: defaultAddToSkus ? '10' : '1',
    unit_cost: '',
    sell_price: '',
    payment_status: 'paid',
    note: '',
    add_to_skus: defaultAddToSkus,
    expense_mode: defaultExpenseModeForVertical(vertical),
    tax_ty_cd: etimsDef.defaultTaxTyCd,
    vat_eligible: etimsDef.defaultTaxTyCd === 'B' || etimsDef.defaultTaxTyCd === 'E',
    supplier_kra_pin: '',
    etims_cu_invc_no: '',
  };
}

function emptySaleRow(): SaleDraftRow {
  return {
    localId: makeLocalId(),
    sku_id: '',
    qty: '1',
    unit_price: '0',
    note: '',
  };
}

function readStoredCashier(uid: string): VendorStaffMember | null {
  try {
    const raw = sessionStorage.getItem(`maze_cashier_${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VendorStaffMember;
    return parsed &&
      parsed.id &&
      (parsed.role === 'cashier' || parsed.role === 'accountant' || parsed.role === 'auditor')
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export const BusinessApp: React.FC<BusinessAppProps> = ({
  session,
  householdData,
  marketPrices = [],
  vendorListings,
  ads,
  unreadChat,
  isOnline,
  mediaStorageMode = 'd1_inline_webp',
  onSwitchToHousehold,
  onUpdateSessionProfile,
  onRefreshVendorMarket,
  onOpenChat,
  onOpenAccount,
  onNotify,
}) => {
  const [tab, setTab] = useState<BizTab>('inventory');
  const scrollViewportToTop = useCallback((smooth = false) => {
    if (typeof window === 'undefined') return;
    const behavior: ScrollBehavior = smooth ? 'smooth' : 'auto';
    window.scrollTo({ top: 0, left: 0, behavior });
    document.documentElement?.scrollTo?.({ top: 0, left: 0, behavior });
    document.body?.scrollTo?.({ top: 0, left: 0, behavior });
  }, []);

  useEffect(() => {
    scrollViewportToTop(false);
  }, [tab, scrollViewportToTop]);

  const selectTab = useCallback(
    (nextTab: BizTab) => {
      if (nextTab === tab) {
        scrollViewportToTop(true);
        return;
      }
      setTab(nextTab);
    },
    [tab, scrollViewportToTop]
  );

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
  const [shopGpsLoading, setShopGpsLoading] = useState(false);

  const [skus, setSkus] = useState<VendorSku[]>([]);
  const [skuDrafts, setSkuDrafts] = useState<SkuDraftRow[]>([]);
  const [deletedSkuIds, setDeletedSkuIds] = useState<string[]>([]);
  const [skuFilter, setSkuFilter] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [expandedDesktopSkuIds, setExpandedDesktopSkuIds] = useState<Record<string, boolean>>({});
  const [selectedSkuIds, setSelectedSkuIds] = useState<string[]>([]);
  const [bulkTaxBand, setBulkTaxBand] = useState<KraTaxTypeCode>('B');

  const [restocks, setRestocks] = useState<VendorRestockPurchase[]>([]);
  const [restockDate, setRestockDate] = useState(todayIsoDate());
  const [restockRows, setRestockRows] = useState<RestockDraftRow[]>(() => [
    emptyRestockRow(getBusinessVertical(session.vendor_profile?.business_type)),
  ]);
  const [editingRestock, setEditingRestock] = useState<VendorRestockPurchase | null>(null);
  const [b2bRestockOrders, setB2bRestockOrders] = useState<B2bRestockOrder[]>([]);
  const [incomingB2bOrders, setIncomingB2bOrders] = useState<B2bRestockOrder[]>([]);
  const [incomingB2bUnreadCount, setIncomingB2bUnreadCount] = useState<number>(0);
  const [b2bDirectoryListings, setB2bDirectoryListings] = useState<VendorListing[]>([]);
  const [restockOrderModalListing, setRestockOrderModalListing] = useState<VendorListing | null>(null);
  const [restockOrderQty, setRestockOrderQty] = useState<string>('1');
  const [restockOrderFulfillment, setRestockOrderFulfillment] = useState<string>('Depot Pickup');
  const [restockOrderPaymentStatus, setRestockOrderPaymentStatus] = useState<'paid' | 'credit'>('credit');
  const [restockOrderNotes, setRestockOrderNotes] = useState<string>('');
  const [modifyingB2bOrderId, setModifyingB2bOrderId] = useState<string | null>(null);
  const [modifyingB2bQtys, setModifyingB2bQtys] = useState<Record<string, string>>({});
  const [decliningB2bOrderId, setDecliningB2bOrderId] = useState<string | null>(null);
  const [declineB2bReason, setDeclineB2bReason] = useState<string>('');
  const [loadedB2bOrder, setLoadedB2bOrder] = useState<B2bRestockOrder | null>(null);
  const [purchasesSubTab, setPurchasesSubTab] = useState<
    'receive' | 'followup' | 'direct' | 'history'
  >('receive');
  const [selectedReceiveOrderId, setSelectedReceiveOrderId] = useState<string>('');
  const [receiveDraftDate, setReceiveDraftDate] = useState<string>(todayIsoDate());
  const [receiveDraftPaymentStatus, setReceiveDraftPaymentStatus] = useState<'paid' | 'credit'>(
    'credit'
  );
  const [receiveDraftVatEligible, setReceiveDraftVatEligible] = useState<boolean>(true);
  const [receiveDraftKraPin, setReceiveDraftKraPin] = useState<string>('');
  const [receiveDraftCuInv, setReceiveDraftCuInv] = useState<string>('');
  const [receiveDraftLines, setReceiveDraftLines] = useState<
    Array<{
      line_id: string;
      sku_id: string;
      item_name: string;
      unit: string;
      ordered_qty: number;
      actual_qty_received: string;
      damaged_short_qty: string;
      unit_cost: string;
      sell_price: string;
      batch_no: string;
      expiry_date: string;
      short_delivery_note: string;
    }>
  >([]);
  const [newPoOpen, setNewPoOpen] = useState(false);
  const [newPoSupplierName, setNewPoSupplierName] = useState('');
  const [newPoSupplierContact, setNewPoSupplierContact] = useState('');
  const [newPoSupplierKraPin, setNewPoSupplierKraPin] = useState('');
  const [newPoExpectedDate, setNewPoExpectedDate] = useState(todayIsoDate());
  const [newPoStatus, setNewPoStatus] = useState<'ORDERED' | 'DISPATCHED' | 'DELIVERED'>(
    'DELIVERED'
  );
  const [newPoPaymentStatus, setNewPoPaymentStatus] = useState<'paid' | 'credit'>('credit');
  const [newPoItems, setNewPoItems] = useState<
    Array<{
      localId: string;
      sku_id: string;
      listing_id: string;
      item_name: string;
      brand: string;
      category: string;
      unit: string;
      ordered_qty: string;
      unit_cost: string;
      sell_price: string;
    }>
  >(() => [
    {
      localId: makeLocalId(),
      sku_id: '',
      listing_id: '',
      item_name: '',
      brand: '',
      category: 'Shopping',
      unit: 'unit(s)',
      ordered_qty: '10',
      unit_cost: '0',
      sell_price: '',
    },
  ]);
  const [resolvingFollowupNote, setResolvingFollowupNote] = useState<Record<string, string>>({});

  const [dispatches, setDispatches] = useState<TransportDispatchRecord[]>([]);
  const [editingDispatchId, setEditingDispatchId] = useState<string | null>(null);
  const [dispatchForm, setDispatchForm] = useState<{
    date: string;
    departure_time: string;
    eta: string;
    vehicle_plate: string;
    driver_name: string;
    route: string;
    seats_total: string;
    seats_booked: string;
    fare_kes: string;
    fuel_cost_kes: string;
    driver_commission_kes: string;
    driver_commission_mode: 'manual' | 'percent';
    driver_commission_pct: string;
    maintenance_cost_kes: string;
    stage_fee_kes: string;
    status: 'boarding' | 'en_route' | 'arrived';
    note: string;
  }>({
    date: todayIsoDate(),
    departure_time: '07:00',
    eta: '10:30',
    vehicle_plate: '',
    driver_name: '',
    route: '',
    seats_total: '14',
    seats_booked: '12',
    fare_kes: '400',
    fuel_cost_kes: '1800',
    driver_commission_kes: '800',
    driver_commission_mode: 'manual',
    driver_commission_pct: '15',
    maintenance_cost_kes: '0',
    stage_fee_kes: '200',
    status: 'boarding',
    note: '',
  });

  const [sales, setSales] = useState<VendorSale[]>([]);
  const [saleDate, setSaleDate] = useState(todayIsoDate());
  const [saleRows, setSaleRows] = useState<SaleDraftRow[]>(() => [emptySaleRow()]);
  const [scanInput, setScanInput] = useState('');
  const [instantDeductOnScan, setInstantDeductOnScan] = useState(false);
  const [barcodeScannerState, setBarcodeScannerState] = useState<{
    open: boolean;
    target: 'pos' | 'inventory_new' | 'inventory_row';
    rowId?: string;
  }>({ open: false, target: 'pos' });
  const appPlatform = useMemo(() => getAppPlatform(), []);
  const isStoreApp = appPlatform === 'android_twa' || appPlatform === 'windows';
  const { items: extraCatalog } = useExtraKenyanCatalog();
  const [salePaymentMethod, setSalePaymentMethod] = useState<SalePaymentMethod>('cash');
  const [salePaymentProvider, setSalePaymentProvider] = useState('');
  const [salePaymentReference, setSalePaymentReference] = useState('');
  const [saleCustomerKraPin, setSaleCustomerKraPin] = useState('');
  const [tenderedCash, setTenderedCash] = useState('');
  const [splitCash, setSplitCash] = useState('');
  const [splitMpesa, setSplitMpesa] = useState('');
  const [splitCard, setSplitCard] = useState('');
  const [splitWallet, setSplitWallet] = useState('');
  const [splitBank, setSplitBank] = useState('');
  const [creditCustomer, setCreditCustomer] = useState('');
  const [creditCustomerPhone, setCreditCustomerPhone] = useState('');
  const [creditDueDate, setCreditDueDate] = useState(() => offsetIsoDays(todayIsoDate(), 14));
  const [creditPaid, setCreditPaid] = useState(false);
  const [bankAccountId, setBankAccountId] = useState('');
  const [bankAccountLabel, setBankAccountLabel] = useState('KCB Bank');
  const [bankTransferRail, setBankTransferRail] = useState<BankTransferRail>('PesaLink');
  const [bankSettlementStatus, setBankSettlementStatus] =
    useState<BankSettlementStatus>('verified');
  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'pending_bank' | 'credit_ledger'>('all');
  const [repaySaleTarget, setRepaySaleTarget] = useState<VendorSale | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [repayMethod, setRepayMethod] = useState<'cash' | 'mpesa' | 'bank_transfer'>('mpesa');
  const [repayRef, setRepayRef] = useState('');
  const [repayNote, setRepayNote] = useState('');
  const [editingSale, setEditingSale] = useState<VendorSale | null>(null);
  const [receiptData, setReceiptData] = useState<PosReceiptData | null>(null);
  const [wholesaleDeskState, setWholesaleDeskState] = useState<{
    open: boolean;
    tab: WholesaleDeskTab;
  }>({ open: false, tab: 'quote' });
  const [hardwareDeskLink, setHardwareDeskLink] = useState<{
    subTab?: HardwareSubTab;
    nonce: number;
  } | null>(null);

  // KRA eTIMS, Multi-Tenant Shop Daraja STK & Offline POS Batches
  const [etimsConfig, setEtimsConfig] = useState<EtimsVendorConfig>(() => defaultEtimsConfig());
  const [etimsQueue, setEtimsQueue] = useState<EtimsQueueItem[]>([]);
  const [showEtimsModal, setShowEtimsModal] = useState(false);
  const [creditNoteTarget, setCreditNoteTarget] = useState<PosReceiptData | null>(null);
  const [permissionsModalOpen, setPermissionsModalOpen] = useState(false);
  const [itemModelBySku, setItemModelBySku] = useState<Record<string, ItemModelBundle>>(() =>
    indexItemModelCatalogBySku(loadCachedItemModelCatalog(session.uid))
  );
  const [itemModelModalState, setItemModelModalState] = useState<{
    open: boolean;
    skuId?: string | null;
    tab?: 'units' | 'variants' | 'batches' | 'serials';
  }>({ open: false, skuId: null, tab: 'units' });
  const [darajaConfig, setDarajaConfig] = useState<MerchantDarajaConfig>({
    enabled: false,
    configured: false,
    env: 'sandbox',
    shortcode_type: 'till',
    shortcode: '',
    has_consumer_key: false,
    has_consumer_secret: false,
    has_passkey: false,
  });
  const [darajaModalOpen, setDarajaModalOpen] = useState(false);
  const [stkCustomerPhone, setStkCustomerPhone] = useState('');
  const [stkLoading, setStkLoading] = useState(false);
  const [stkAttempt, setStkAttempt] = useState<PosStkPaymentAttempt | null>(null);
  const stkPollTimerRef = useRef<number | null>(null);
  const [posQrResult, setPosQrResult] = useState<MerchantQrResult | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrDisplayModalOpen, setQrDisplayModalOpen] = useState(false);
  const [walletProviderPreset, setWalletProviderPreset] = useState<
    'M-Pesa QR' | 'Airtel Money' | 'Pesapal / Bank QR' | 'T-Kash'
  >('M-Pesa QR');
  const [unclaimedC2bPool, setUnclaimedC2bPool] = useState<C2bPoolTransaction[]>([]);
  const [c2bVerifiedLock, setC2bVerifiedLock] = useState<{
    transId: string;
    amount: number;
    payer?: string;
  } | null>(null);
  const [c2bSimulating, setC2bSimulating] = useState(false);

  // Multi-Tenant Kenyan Card & PDQ Terminal Architecture (Modes A / B / C)
  const [cardEcrConfig, setCardEcrConfig] = useState<MerchantCardEcrConfig>(() => {
    const defaults = defaultCardTerminals();
    return {
      default_terminal_id: defaults[0].id,
      terminals: defaults,
      cloud_provider: 'pesapal_sabi',
      cloud_env: 'sandbox',
      auto_complete_on_approval: false,
      has_api_key: false,
      has_api_secret: false,
    };
  });
  const [cardEcrModalOpen, setCardEcrModalOpen] = useState(false);
  const [selectedCardTerminalId, setSelectedCardTerminalId] = useState<string>(
    () => defaultCardTerminals()[0].id
  );
  const [cardAcquirer, setCardAcquirer] = useState<string>('KCB PDQ');
  const [cardScheme, setCardScheme] = useState<string>('Visa');
  const [cardRrn, setCardRrn] = useState<string>('');
  const [cardLast4, setCardLast4] = useState<string>('');
  const [cardEcrLoading, setCardEcrLoading] = useState(false);
  const [cardEcrAttempt, setCardEcrAttempt] = useState<UnifiedCardPaymentResult | null>(null);
  const [cardEcrModeOverride, setCardEcrModeOverride] = useState<'manual' | null>(null);
  const cardRrnInputRef = useRef<HTMLInputElement | null>(null);
  const cardEcrPollTimerRef = useRef<number | null>(null);
  const autoSyncInFlightRef = useRef(false);

  const [offlinePosBatches, setOfflinePosBatches] = useState<OfflinePosBatch[]>(() =>
    loadOfflinePosSalesQueue(session.uid)
  );
  const [syncStatus, setSyncStatus] = useState<OfflineSyncStatus>(() =>
    getOfflineSyncStatus(session.uid)
  );
  const [storageQuotaRatio, setStorageQuotaRatio] = useState<number | undefined>(undefined);
  const registeredDevice = useMemo(
    () =>
      getOrCreatePosDeviceRegistration(
        session.uid,
        `${profile.shop_name || session.username || 'Maze'} Till`,
        'main',
        getAppPlatform()
      ),
    [profile.shop_name, session.uid, session.username]
  );
  const [platformPricing, setPlatformPricing] = useState<PlatformPricingConfig>(() =>
    defaultPricingConfig()
  );
  const [offlineLicense, setOfflineLicense] = useState<SignedOfflineLicense | null>(() =>
    loadOfflineLicenseCache<SignedOfflineLicense>(session.uid)
  );
  const [subscriptionTier, setSubscriptionTier] = useState<SubscriptionTierId>('free');
  const [subscriptionBilling, setSubscriptionBilling] = useState<'monthly' | 'annual'>('monthly');
  const [subscriptionPaidUntil, setSubscriptionPaidUntil] = useState<string | null>(null);
  const [subscriptionOverride, setSubscriptionOverride] =
    useState<VendorSubscriptionOverride | null>(null);
  const [serverEntitlements, setServerEntitlements] = useState<BusinessEntitlementSummary | null>(
    null
  );
  const [subscriptionPayments, setSubscriptionPayments] = useState<BusinessSubscriptionPayment[]>(
    []
  );
  const [subCheckoutTarget, setSubCheckoutTarget] = useState<{
    tier: SubscriptionTierId;
    billing: 'monthly' | 'annual';
  } | null>(null);
  const [subPayMethod, setSubPayMethod] = useState<SubscriptionPaymentMethod>('mpesa_stk');
  const [subPhone, setSubPhone] = useState('');
  const [subReference, setSubReference] = useState('');
  const [subNotes, setSubNotes] = useState('');
  const [subCheckoutNotice, setSubCheckoutNotice] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const [subPollingPaymentId, setSubPollingPaymentId] = useState<string | null>(null);
  const subPollTimerRef = useRef<number | null>(null);
  const [etimsAddonOpen, setEtimsAddonOpen] = useState(false);
  const [etimsAddonBilling, setEtimsAddonBilling] = useState<'monthly' | 'annual'>('monthly');
  const [etimsAddonPayMethod, setEtimsAddonPayMethod] = useState<SubscriptionPaymentMethod>('mpesa_stk');
  const [etimsAddonPhone, setEtimsAddonPhone] = useState('');
  const [etimsAddonRef, setEtimsAddonRef] = useState('');
  const [etimsAddonNotes, setEtimsAddonNotes] = useState('');
  const [etimsAddonBusy, setEtimsAddonBusy] = useState(false);
  const [skuQuotaWarning, setSkuQuotaWarning] = useState<string | null>(null);
  const [licenseLastSeenMs, setLicenseLastSeenMs] = useState<number>(() =>
    loadLicenseLastSeenMs(session.uid)
  );
  const licenseLastSeenMsRef = useRef<number>(licenseLastSeenMs);
  licenseLastSeenMsRef.current = licenseLastSeenMs;
  const initialLoadDoneRef = useRef(false);
  const lastOfflineSyncFailRef = useRef(0);
  const offlinePosBatchesRef = useRef<OfflinePosBatch[]>(offlinePosBatches);
  offlinePosBatchesRef.current = offlinePosBatches;
  const salePaymentReferenceRef = useRef(salePaymentReference);
  salePaymentReferenceRef.current = salePaymentReference;
  const [licenseBusy, setLicenseBusy] = useState(false);
  const [plansExpanded, setPlansExpanded] = useState(false);
  const [backupSectionOpen, setBackupSectionOpen] = useState(false);
  const [backupModalMode, setBackupModalMode] = useState<'export' | 'restore' | null>(null);
  const [backupPassword, setBackupPassword] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [batchSyncBusy, setBatchSyncBusy] = useState(false);
  const restoreBackupInputRef = useRef<HTMLInputElement | null>(null);
  const locationBannerCollapsed = useScrollCollapse({ threshold: 48 });

  // Staff & Cashier Lock Mode
  const [staff, setStaff] = useState<VendorStaffMember[]>([]);
  const [activeCashier, setActiveCashier] = useState<VendorStaffMember | null>(() =>
    readStoredCashier(session.uid)
  );
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [orgRbacModalOpen, setOrgRbacModalOpen] = useState(false);
  const [govModalOpen, setGovModalOpen] = useState(false);
  const [govModalTab, setGovModalTab] = useState<GovernanceTab>('approvals');
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [activeApprovalId, setActiveApprovalId] = useState<string | null>(null);
  const [storageModalOpen, setStorageModalOpen] = useState(false);
  const [v2SyncModalOpen, setV2SyncModalOpen] = useState(false);
  const [v2SyncEnabled, setV2SyncEnabledState] = useState<boolean>(() =>
    isV2BusinessSyncEnabled(session.uid)
  );
  const [v2UpgradedToTables, setV2UpgradedToTables] = useState<boolean>(() =>
    isBusinessUpgradedToTables(session.uid)
  );
  const [v2UpgradeBusy, setV2UpgradeBusy] = useState(false);
  const [v2UpgradeProgress, setV2UpgradeProgress] = useState<BusinessUpgradeStep | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const staffActorHeaders = useMemo(
    () =>
      activeCashier
        ? { 'x-staff-id': activeCashier.id, 'x-staff-role': activeCashier.role }
        : undefined,
    [activeCashier]
  );

  const isCashierLocked = Boolean(activeCashier && activeCashier.role === 'cashier');
  const isReadOnlyFinanceRole = Boolean(
    activeCashier && (activeCashier.role === 'accountant' || activeCashier.role === 'auditor')
  );

  // POS Loyalty Customer Lookup & Quick Enrollment (available to Cashiers & Managers)
  const [posLoyaltyCustomers, setPosLoyaltyCustomers] = useState<
    Array<{
      id: string;
      name: string;
      phone?: string | null;
      points_balance: number;
      enrolled: boolean;
    }>
  >([]);
  const [posLoyaltyCustomerId, setPosLoyaltyCustomerId] = useState('');
  const [loyaltyEnrollOpen, setLoyaltyEnrollOpen] = useState(false);
  const [loyaltyEnrollName, setLoyaltyEnrollName] = useState('');
  const [loyaltyEnrollPhone, setLoyaltyEnrollPhone] = useState('');
  const [loyaltyEnrollEmail, setLoyaltyEnrollEmail] = useState('');
  const [loyaltyEnrollBusy, setLoyaltyEnrollBusy] = useState(false);

  const refreshPosLoyaltyCustomers = useCallback(async () => {
    if (!isOnline || !session.token || isReadOnlyFinanceRole) return;
    try {
      const [custs, accts] = await Promise.all([
        listArCustomers(session.token, staffActorHeaders).catch(() => []),
        listLoyaltyAccounts(session.token, staffActorHeaders).catch(() => []),
      ]);
      const balMap = new Map(accts.map((a) => [a.customer_id, a]));
      const merged = custs.map((c) => {
        const acct = balMap.get(c.id);
        return {
          id: c.id,
          name: c.name,
          phone: c.phone,
          points_balance: acct ? Number(acct.points_balance || 0) : 0,
          enrolled: Boolean(acct),
        };
      });
      for (const a of accts) {
        if (!merged.some((m) => m.id === a.customer_id)) {
          merged.push({
            id: a.customer_id,
            name: a.customer_name || a.customer_id,
            phone: null,
            points_balance: Number(a.points_balance || 0),
            enrolled: true,
          });
        }
      }
      setPosLoyaltyCustomers(merged);
    } catch {
      // Non-blocking lookup
    }
  }, [isOnline, isReadOnlyFinanceRole, session.token, staffActorHeaders]);

  useEffect(() => {
    if (tab === 'sales' && isOnline && session.token && !isReadOnlyFinanceRole) {
      void refreshPosLoyaltyCustomers();
    }
  }, [tab, isOnline, session.token, isReadOnlyFinanceRole, refreshPosLoyaltyCustomers]);

  const handleEnrollPosLoyaltyCustomer = async (customerIdOverride?: string) => {
    if (isReadOnlyFinanceRole || !isOnline || !session.token) return;
    const cleanName = loyaltyEnrollName.trim();
    if (!customerIdOverride && !cleanName) {
      onNotify('Enter the customer name to enroll them for loyalty points.', 'err');
      return;
    }
    setLoyaltyEnrollBusy(true);
    try {
      const res = await enrollLoyaltyCustomer(
        customerIdOverride
          ? { customer_id: customerIdOverride }
          : {
              name: cleanName,
              phone: loyaltyEnrollPhone.trim() || undefined,
              email: loyaltyEnrollEmail.trim() || undefined,
            },
        session.token,
        staffActorHeaders
      );
      setPosLoyaltyCustomers((prev) => {
        const nextRow = {
          id: res.customer.id,
          name: res.customer.name,
          phone: res.customer.phone,
          points_balance: Number(res.account.points_balance || 0),
          enrolled: true,
        };
        const exists = prev.some((c) => c.id === res.customer.id);
        return exists ? prev.map((c) => (c.id === res.customer.id ? nextRow : c)) : [nextRow, ...prev];
      });
      setPosLoyaltyCustomerId(res.customer.id);
      if (salePaymentMethod === 'credit' && !creditCustomer.trim()) {
        setCreditCustomer(res.customer.name);
        if (res.customer.phone) setCreditCustomerPhone(res.customer.phone);
      }
      if (!customerIdOverride) {
        setLoyaltyEnrollName('');
        setLoyaltyEnrollPhone('');
        setLoyaltyEnrollEmail('');
        setLoyaltyEnrollOpen(false);
      }
      onNotify(
        res.already_enrolled
          ? `${res.customer.name} is already enrolled (${res.account.points_balance} pts).`
          : `${res.customer.name} enrolled for loyalty points (${res.account.points_balance} pts).`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to enroll customer for loyalty points.',
        'err'
      );
    } finally {
      setLoyaltyEnrollBusy(false);
    }
  };

  // Online Mall Orders, Vouchers (ORD-XXXX / CLM-XXXX) & POS Chime Polling
  const [posOrders, setPosOrders] = useState<MarketplaceOrder[]>([]);
  const [posOrdersUnread, setPosOrdersUnread] = useState(0);
  const [posOrdersExpanded, setPosOrdersExpanded] = useState(false);
  const [posOrdersLoading, setPosOrdersLoading] = useState(false);
  const [redeemCodeInput, setRedeemCodeInput] = useState('');
  const [redeemCodeBusy, setRedeemCodeBusy] = useState(false);
  const [activeRedeemInfo, setActiveRedeemInfo] = useState<{
    code: string;
    type: 'ORDER' | 'VOUCHER_CLAIM';
    discount_pct: number;
    discount_kes: number;
    label: string;
  } | null>(null);
  const prevUnreadOrdersRef = useRef<number>(0);

  const playNewOrderChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const playNote = (freq: number, start: number, dur: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.06, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur);
      };
      playNote(587.33, now, 0.14);
      playNote(880, now + 0.14, 0.22);
    } catch {
      // Ignore autoplay restrictions
    }
  }, []);

  const refreshPosOrders = useCallback(
    async (silent = true) => {
      if (!isOnline || isReadOnlyFinanceRole) return;
      if (!silent) setPosOrdersLoading(true);
      try {
        const res = await api.listBusinessOrders(session.token);
        const list = res.orders || [];
        const unread = Number(res.unread_new_count || 0);
        if (unread > prevUnreadOrdersRef.current && prevUnreadOrdersRef.current >= 0 && list.length > 0) {
          if (unread > prevUnreadOrdersRef.current) {
            playNewOrderChime();
          }
        }
        prevUnreadOrdersRef.current = unread;
        setPosOrders(list);
        setPosOrdersUnread(unread);
      } catch {
        // Non-blocking polling
      } finally {
        if (!silent) setPosOrdersLoading(false);
      }
    },
    [isOnline, isReadOnlyFinanceRole, playNewOrderChime, session.token]
  );

  useEffect(() => {
    if (tab !== 'sales' || !isOnline || isReadOnlyFinanceRole) return;
    void refreshPosOrders(true);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshPosOrders(true);
      }
    }, 15_000);
    return () => window.clearInterval(id);
  }, [isOnline, isReadOnlyFinanceRole, refreshPosOrders, tab]);

  useEffect(() => {
    try {
      if (
        activeCashier &&
        (activeCashier.role === 'cashier' ||
          activeCashier.role === 'accountant' ||
          activeCashier.role === 'auditor')
      ) {
        sessionStorage.setItem(`maze_cashier_${session.uid}`, JSON.stringify(activeCashier));
      } else {
        sessionStorage.removeItem(`maze_cashier_${session.uid}`);
      }
    } catch {
      // ignore storage restrictions
    }
  }, [activeCashier, session.uid]);

  useEffect(() => {
    if (isCashierLocked && tab !== 'sales') {
      setTab('sales');
    } else if (isReadOnlyFinanceRole && tab !== 'erp' && tab !== 'summary') {
      setTab('erp');
    }
  }, [isCashierLocked, isReadOnlyFinanceRole, tab]);

  const [vendorAds, setVendorAds] = useState<SponsoredAd[]>([]);
  const [pos, setPos] = useState<PosConnectorStatus>({
    configured: false,
    key_prefix: null,
    last_sync: null,
    events: [],
  });

  // Market filter & Safaricom Daraja Ad submission
  const [marketSearch, setMarketSearch] = useState('');
  const [marketCounty, setMarketCounty] = useState('');
  const [adTitle, setAdTitle] = useState('');
  const [adDesc, setAdDesc] = useState('');
  const [adPolicy, setAdPolicy] = useState('');
  const [adPayMethod, setAdPayMethod] = useState('');
  const [adLink, setAdLink] = useState('');
  const [adImage, setAdImage] = useState('');
  const [adPromoSkuId, setAdPromoSkuId] = useState('');
  const [adOriginalPrice, setAdOriginalPrice] = useState('');
  const [adPromoPrice, setAdPromoPrice] = useState('');
  const [mpesaPhone, setMpesaPhone] = useState('');
  const [adTier, setAdTier] = useState<AdTierId>('starter');
  const [editingAdId, setEditingAdId] = useState<string | null>(null);
  const [adStatusNotice, setAdStatusNotice] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const stateVersionRef = useRef<string | null>(null);
  const lastSyncAttemptRef = useRef<number>(0);
  const [liveSyncEnabled, setLiveSyncEnabled] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [syncingNow, setSyncingNow] = useState(false);

  // Shift Management, Blind Close & Anti-Fraud Audit State
  const [activeShift, setActiveShift] = useState<RegisterShift | null>(null);
  const [shifts, setShifts] = useState<RegisterShift[]>([]);
  const [shiftMovements, setShiftMovements] = useState<ShiftCashMovement[]>([]);
  const [posAuditEvents, setPosAuditEvents] = useState<PosAuditEvent[]>([]);
  const [selectedReportShiftId, setSelectedReportShiftId] = useState<string>('live');
  const [shiftModalMode, setShiftModalMode] = useState<'open' | 'movement' | 'close' | null>(null);
  const [justClosedZReport, setJustClosedZReport] = useState<ElaborateZReportSummary | null>(null);
  const posAuditBufferRef = useRef<Partial<PosAuditEvent>[]>([]);

  // Summary state
  const [summaryMode, setSummaryMode] = useState<'business' | 'household'>('business');
  const [sumStart, setSumStart] = useState('');
  const [sumEnd, setSumEnd] = useState('');

  // POS Modal & Vertical Quick Action Modals state
  const [posModalOpen, setPosModalOpen] = useState(false);
  const [briefModalOpen, setBriefModalOpen] = useState(false);
  const [demandAnalytics, setDemandAnalytics] = useState<BusinessDemandAnalytics | null>(null);
  const [revealedPosKey, setRevealedPosKey] = useState<string | null>(null);
  const [manualPosKey, setManualPosKey] = useState('');
  const [csvText, setCsvText] = useState('');

  const [events, setEvents] = useState<LocalEvent[]>([]);
  const [eventPublishModalOpen, setEventPublishModalOpen] = useState(false);
  const [eventPublishForm, setEventPublishForm] = useState({
    title: '',
    category: 'Music & Culture' as EventCategory,
    event_type: 'Concert / Live Show',
    total_seats: '150',
    entry_fee_kes: '1000',
    event_date: todayIsoDate(),
    event_time: '18:00',
    county: session.vendor_profile?.county || 'Nairobi',
    venue: '',
    dress_code: '',
    organizer_name: session.vendor_profile?.shop_name || session.username,
    description: '',
  });
  const [eventTicketsModalOpen, setEventTicketsModalOpen] = useState(false);
  const [eventTicketsForm, setEventTicketsForm] = useState({
    eventId: '',
    tickets_sold: '0',
  });
  const [eventCostModalOpen, setEventCostModalOpen] = useState(false);
  const [eventCostForm, setEventCostForm] = useState({
    item_name: '',
    supplier: '',
    unit_cost: '',
    date: todayIsoDate(),
    payment_status: 'paid' as 'paid' | 'credit',
    note: '',
  });
  const [transportRouteModalOpen, setTransportRouteModalOpen] = useState(false);
  const [transportRouteForm, setTransportRouteForm] = useState({
    sacco_name: session.vendor_profile?.shop_name || session.username,
    route_corridor: '',
    seats_total: '14',
    seats_booked: '0',
    fare_kes: '500',
    est_duration: '3h 15m',
    departure_time: '07:30',
    boarding_stage: '',
    vehicle_class: '14-Seater VIP Shuttle',
  });

  const locationComplete = Boolean(
    profile.county.trim() && profile.town.trim() && profile.exact_location.trim()
  );

  const applyBusinessStateSnapshot = useCallback(
    (
      bizRes: Awaited<ReturnType<typeof businessStore.getBusinessState>>,
      options?: { isDelta?: boolean }
    ) => {
      if (bizRes.unchanged) {
        setLastSyncedAt(
          new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
        return;
      }
      if (bizRes.state_version) {
        stateVersionRef.current = bizRes.state_version;
      }
      if (bizRes.profile) {
        setProfile(bizRes.profile);
      }
      setDemandAnalytics(bizRes.demand_analytics || null);
      const nextSkus = bizRes.skus || [];
      setSkus(nextSkus);
      if (!options?.isDelta) {
        setSkuDrafts(nextSkus.map(toSkuDraft));
        setDeletedSkuIds([]);
      }
      setRestocks(bizRes.restocks || []);
      setB2bRestockOrders(bizRes.b2b_restock_orders || []);
      if (Array.isArray(bizRes.incoming_b2b_orders)) {
        setIncomingB2bOrders(bizRes.incoming_b2b_orders);
        setIncomingB2bUnreadCount(
          typeof bizRes.incoming_b2b_unread_count === 'number'
            ? bizRes.incoming_b2b_unread_count
            : bizRes.incoming_b2b_orders.filter((o) => o.status === 'PENDING_SUPPLIER').length
        );
      }
      setSales(bizRes.sales || []);
      setDispatches(bizRes.dispatches || []);
      setStaff(bizRes.staff || []);
      setVendorAds(bizRes.ads || []);
      if (bizRes.pos) {
        setPos(bizRes.pos);
      }
      if (bizRes.etims_config) {
        setEtimsConfig(bizRes.etims_config);
      }
      setEtimsQueue(bizRes.etims_queue || []);
      if (bizRes.daraja_config) {
        setDarajaConfig(bizRes.daraja_config);
      }
      if (!options?.isDelta && bizRes.pos_stk_attempts && bizRes.pos_stk_attempts.length > 0) {
        setStkAttempt(bizRes.pos_stk_attempts[0]);
      }
      setUnclaimedC2bPool(
        (bizRes.mpesa_c2b_pool || []).filter((tx) => tx.status === 'UNCLAIMED')
      );
      if (bizRes.pos_card_attempts) {
        // hydrated when available
      }
      if (bizRes.active_shift !== undefined) {
        setActiveShift(bizRes.active_shift || null);
      }
      if (bizRes.shifts) {
        setShifts(bizRes.shifts);
      }
      if (bizRes.shift_movements) {
        setShiftMovements(bizRes.shift_movements);
      }
      if (bizRes.pos_audit_events) {
        setPosAuditEvents(bizRes.pos_audit_events);
      }
      if (bizRes.card_ecr_config) {
        setCardEcrConfig(bizRes.card_ecr_config);
        if (!options?.isDelta) {
          const activeTerms = (bizRes.card_ecr_config.terminals || []).filter(
            (t) => t.active !== false
          );
          const defTerm =
            activeTerms.find((t) => t.id === bizRes.card_ecr_config?.default_terminal_id) ||
            activeTerms[0];
          if (defTerm) {
            setSelectedCardTerminalId(defTerm.id);
            setCardAcquirer(defTerm.acquirer_bank);
            setCardScheme(defTerm.default_scheme || 'Visa');
          }
        }
      }
      if (bizRes.offline_license) {
        setOfflineLicense(bizRes.offline_license);
        saveOfflineLicenseCache(session.uid, bizRes.offline_license);
      }
      if (bizRes.subscription_tier) {
        setSubscriptionTier(bizRes.subscription_tier);
      }
      if (bizRes.subscription_billing) {
        setSubscriptionBilling(bizRes.subscription_billing);
      }
      if (bizRes.subscription_paid_until !== undefined) {
        setSubscriptionPaidUntil(bizRes.subscription_paid_until || null);
      }
      if (bizRes.subscription_override !== undefined) {
        setSubscriptionOverride(bizRes.subscription_override || null);
      }
      if (bizRes.subscription_payments) {
        setSubscriptionPayments(bizRes.subscription_payments);
      }
      if (bizRes.entitlements) {
        setServerEntitlements(bizRes.entitlements);
      }
      const serverNow = bizRes.server_now_ms || Date.now();
      setLicenseLastSeenMs((prev) => {
        const nextLastSeen = updateMonotonicLastSeen(
          Math.max(prev, licenseLastSeenMsRef.current),
          serverNow
        );
        licenseLastSeenMsRef.current = nextLastSeen;
        saveLicenseLastSeenMs(session.uid, nextLastSeen);
        return nextLastSeen;
      });
      setLastSyncedAt(
        new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    },
    [session.uid]
  );

  const refreshB2bDirectory = useCallback(async () => {
    if (!isOnline || !session.token) return;
    try {
      const res = await api.fetchVendorMarket(session.token, null, {
        b2bOnly: true,
        limit: 500,
      });
      if (Array.isArray(res.listings)) {
        setB2bDirectoryListings(res.listings);
      }
    } catch {
      // keep existing directory snapshot
    }
  }, [isOnline, session.token]);

  const refreshIncomingB2bOrders = useCallback(async () => {
    if (!isOnline || !session.token) return;
    try {
      const res = await businessStore.listB2bRestockOrders(session.token);
      if (Array.isArray(res.b2b_restock_orders)) {
        setB2bRestockOrders(res.b2b_restock_orders);
      }
      if (Array.isArray(res.incoming_b2b_orders)) {
        setIncomingB2bOrders(res.incoming_b2b_orders);
        setIncomingB2bUnreadCount(
          typeof res.incoming_unread_count === 'number'
            ? res.incoming_unread_count
            : res.incoming_b2b_orders.filter((o) => o.status === 'PENDING_SUPPLIER').length
        );
      }
    } catch {
      // ignore transient polling failures
    }
  }, [isOnline, session.token]);

  const refreshItemModelCatalog = useCallback(
    async (skuId?: string) => {
      if (!isOnline || !session.token) return;
      try {
        const res = await itemModelApi.getCatalog(session.token, {
          sku_id: skuId || undefined,
          vertical_id: profile.business_type || undefined,
        });
        if (!skuId) {
          saveCachedItemModelCatalog(session.uid, res);
          setItemModelBySku(indexItemModelCatalogBySku(res));
        } else {
          const partial = indexItemModelCatalogBySku(res);
          setItemModelBySku((prev) => ({
            ...prev,
            [skuId]: partial[skuId] || {
              profile: null,
              conversions: [],
              variants: [],
              batches: [],
              serials: [],
              rentals: [],
            },
          }));
        }
      } catch {
        // Keep cached item model catalog if offline or unreachable
      }
    },
    [isOnline, profile.business_type, session.token, session.uid]
  );

  const loadState = useCallback(async () => {
    if (!initialLoadDoneRef.current) {
      setLoading(true);
    }
    try {
      lastSyncAttemptRef.current = Date.now();
      const [bizRes, evtRes, priceRes, b2bRes] = await Promise.all([
        businessStore.getBusinessState(session.token),
        api.fetchEvents().catch(() => ({ events: [] as LocalEvent[] })),
        api.getPricing().catch(() => null),
        api.fetchVendorMarket(session.token, null, { b2bOnly: true, limit: 500 }).catch(() => null),
      ]);
      void refreshItemModelCatalog();
      if (priceRes?.pricing) {
        setPlatformPricing(normalizePlatformPricing(priceRes.pricing, priceRes.pricing.updated));
      }
      if (b2bRes && Array.isArray(b2bRes.listings)) {
        setB2bDirectoryListings(b2bRes.listings);
      }
      applyBusinessStateSnapshot(bizRes, { isDelta: false });
      setEvents(evtRes.events || []);
      setSaleRows((cur) => (cur.length > 0 ? cur : [emptySaleRow()]));
      initialLoadDoneRef.current = true;
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load store inventory yet.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [applyBusinessStateSnapshot, onNotify, refreshItemModelCatalog, session.token]);

  const syncBusinessStateDelta = useCallback(
    async (forceFull = false) => {
      if (!isOnline || !session.token) return;
      lastSyncAttemptRef.current = Date.now();
      if (forceFull) setSyncingNow(true);
      try {
        const bizRes = await businessStore.getBusinessState(
          session.token,
          forceFull ? undefined : stateVersionRef.current || undefined
        );
        applyBusinessStateSnapshot(bizRes, { isDelta: !forceFull });
        if (forceFull) {
          onNotify(
            bizRes.unchanged
              ? 'Already up to date with all cashier & manager checkouts'
              : 'Synced latest multi-cashier & manager transactions'
          );
        }
      } catch (err) {
        if (forceFull) {
          onNotify(err instanceof Error ? err.message : 'Unable to sync store state', 'err');
        }
      } finally {
        if (forceFull) setSyncingNow(false);
      }
    },
    [applyBusinessStateSnapshot, isOnline, onNotify, session.token]
  );

  useEffect(() => {
    let active = true;
    setActiveBusinessId(session.uid);
    const unsubscribe = subscribeLocalCacheChange(() => {
      if (!active) return;
      setSyncStatus(getOfflineSyncStatus(session.uid));
    });
    void hydrateBusinessStoreMeta(session.uid).then(() => {
      if (!active) return;
      setV2SyncEnabledState(isV2BusinessSyncEnabled(session.uid));
      setV2UpgradedToTables(isBusinessUpgradedToTables(session.uid));
    });
    void hydrateLocalCacheForUser(session.uid).then(async () => {
      if (!active) return;
      setSyncStatus(getOfflineSyncStatus(session.uid));
      const cachedLic = loadOfflineLicenseCache<SignedOfflineLicense>(session.uid);
      if (cachedLic) {
        setOfflineLicense((prev) => prev || cachedLic);
      }
      const cachedLastSeen = loadLicenseLastSeenMs(session.uid);
      if (cachedLastSeen > 0) {
        setLicenseLastSeenMs((prev) => {
          const next = Math.max(prev, cachedLastSeen);
          licenseLastSeenMsRef.current = next;
          return next;
        });
      }
      const est = await estimateCacheStorageQuota();
      if (active) setStorageQuotaRatio(est.usageRatio);
      void enforceCacheEvictionPolicy();
    });
    void loadCachedPosCatalogAsync(session.uid).then((cached) => {
      if (!active || !cached) return;
      setSkus((prev) => {
        if (prev.length > 0 || cached.skus.length === 0) return prev;
        setSkuDrafts(cached.skus.map(toSkuDraft));
        return cached.skus;
      });
      if (cached.etimsConfig) {
        setEtimsConfig((prev) => (prev.tin || prev.mode !== 'disabled' ? prev : cached.etimsConfig!));
      }
    });
    void loadOfflinePosSalesQueueAsync(session.uid).then((idbQueue) => {
      if (!active || idbQueue.length === 0) return;
      setOfflinePosBatches((prev) => {
        const seen = new Set(prev.map((b) => b.sale_uuid || b.id));
        const merged = [...prev];
        for (const item of idbQueue) {
          const key = item.sale_uuid || item.id;
          if (!seen.has(key)) {
            seen.add(key);
            merged.push(item);
          }
        }
        return merged;
      });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [session.uid]);

  useEffect(() => {
    if (!isOnline || !session.token) return;
    void api
      .registerPosDevice(session.token, {
        device_id: registeredDevice.device_id,
        label: registeredDevice.label,
        branch_id: registeredDevice.branch_id || 'main',
        platform: registeredDevice.platform,
        last_sync_at: syncStatus.lastSyncAt,
        idempotency_key: `devreg_${registeredDevice.device_id}_${new Date().toISOString().slice(0, 13)}`,
      })
      .then((res) => {
        if (res?.device) {
          savePosDeviceRegistration(session.uid, res.device);
        }
      })
      .catch(() => undefined);
  }, [isOnline, registeredDevice.branch_id, registeredDevice.device_id, registeredDevice.label, registeredDevice.platform, session.token, session.uid]);

  useEffect(() => {
    if (!initialLoadDoneRef.current && skus.length === 0) return;
    const customerNames = Array.from(
      new Set(
        sales
          .map((s) => (s.customer_name || '').trim())
          .filter(Boolean)
      )
    ).slice(0, 150);
    saveCachedPosCatalog(session.uid, {
      skus,
      customers: customerNames,
      etimsConfig,
      updatedAt: new Date().toISOString(),
    });
  }, [etimsConfig, sales, session.uid, skus]);

  useEffect(() => {
    loadState();
  }, [loadState]);

  useEffect(() => {
    if (
      isCashierLocked ||
      !liveSyncEnabled ||
      !isOnline ||
      (tab !== 'summary' && tab !== 'sales') ||
      Boolean(editingSale) ||
      Boolean(repaySaleTarget) ||
      Boolean(editingRestock) ||
      staffModalOpen
    ) {
      return;
    }

    if (
      (typeof document === 'undefined' || document.visibilityState === 'visible') &&
      Date.now() - lastSyncAttemptRef.current >= 15_000
    ) {
      void syncBusinessStateDelta(false);
    }

    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      void syncBusinessStateDelta(false);
    }, 45_000);

    const onVisibility = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        Date.now() - lastSyncAttemptRef.current >= 10_000
      ) {
        void syncBusinessStateDelta(false);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      window.clearInterval(intervalId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [
    editingRestock,
    editingSale,
    isCashierLocked,
    isOnline,
    liveSyncEnabled,
    repaySaleTarget,
    staffModalOpen,
    syncBusinessStateDelta,
    tab,
  ]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
      }
      if (stkPollTimerRef.current) {
        window.clearInterval(stkPollTimerRef.current);
      }
      if (cardEcrPollTimerRef.current) {
        window.clearInterval(cardEcrPollTimerRef.current);
      }
      if (subPollTimerRef.current) {
        window.clearInterval(subPollTimerRef.current);
      }
    };
  }, []);

  const activeVerticalId = useMemo<BusinessVerticalId>(
    () => normalizeBusinessVerticalId(profile.business_type),
    [profile.business_type]
  );
  const vertical = useMemo(() => getBusinessVertical(activeVerticalId), [activeVerticalId]);
  const isWholesalerOrSupplier = useMemo(
    () =>
      activeVerticalId === 'Wholesalers & Distributors' ||
      isWholesaleB2bBusiness(profile.business_type, profile.verified_b2b_supplier),
    [activeVerticalId, profile.business_type, profile.verified_b2b_supplier]
  );

  // Live 15-second poll for Direct Zero-Custody B2B Restock Orders & Unread Counter
  useEffect(() => {
    if (isCashierLocked || !isOnline || !session.token) return;
    const hasOpenBuyerOrders = b2bRestockOrders.some(
      (o) => o.status === 'PENDING_SUPPLIER' || o.status === 'ACCEPTED' || o.status === 'COMPLETED'
    );
    if (
      !isWholesalerOrSupplier &&
      incomingB2bOrders.length === 0 &&
      !hasOpenBuyerOrders &&
      tab !== 'b2b_inbox' &&
      tab !== 'purchases'
    ) {
      return;
    }
    const intervalId = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void refreshIncomingB2bOrders();
    }, 15_000);
    return () => window.clearInterval(intervalId);
  }, [
    b2bRestockOrders,
    incomingB2bOrders.length,
    isCashierLocked,
    isOnline,
    isWholesalerOrSupplier,
    refreshIncomingB2bOrders,
    session.token,
    tab,
  ]);

  useEffect(() => {
    if (tab === 'market') {
      void refreshB2bDirectory();
    } else if (tab === 'b2b_inbox' || tab === 'purchases') {
      void refreshIncomingB2bOrders();
    }
  }, [refreshB2bDirectory, refreshIncomingB2bOrders, tab]);
  const [showRowBarcodes, setShowRowBarcodes] = useState(vertical.fields.showBarcode);

  const effectiveEntitlements = useMemo<BusinessEntitlementSummary>(() => {
    return resolveEffectiveBusinessEntitlements({
      uid: session.uid,
      username: session.username,
      admin: session.admin,
      businessType: activeVerticalId,
      storedTier: serverEntitlements?.stored_tier ?? subscriptionTier,
      billing: serverEntitlements?.billing ?? subscriptionBilling,
      paidUntil: subscriptionPaidUntil ?? serverEntitlements?.paid_until ?? null,
      growthTrialStartedAt:
        profile.growth_trial_started_at ?? serverEntitlements?.trial_started_at ?? null,
      growthTrialEndsAt:
        profile.growth_trial_ends_at ?? serverEntitlements?.trial_ends_at ?? null,
      etimsEnabled: serverEntitlements?.etims_enabled,
      etimsExpiresAt: serverEntitlements?.etims_expires_at ?? null,
      etimsSource: serverEntitlements?.etims_source,
      etimsOverrideReason: serverEntitlements?.etims_override_reason ?? null,
      pricing: platformPricing,
      override: subscriptionOverride,
      skuCount: skus.length,
      staff,
    });
  }, [
    activeVerticalId,
    platformPricing,
    profile.growth_trial_ends_at,
    profile.growth_trial_started_at,
    serverEntitlements,
    session.admin,
    session.uid,
    session.username,
    skus.length,
    staff,
    subscriptionBilling,
    subscriptionOverride,
    subscriptionPaidUntil,
    subscriptionTier,
  ]);

  useEffect(() => {
    setShowRowBarcodes(vertical.fields.showBarcode);
  }, [vertical.fields.showBarcode]);

  useEffect(() => {
    setRestockRows((prev) =>
      prev.map((r) =>
        !r.sku_id && !r.item_name.trim()
          ? {
              ...r,
              category: vertical.id,
              unit: vertical.fields.defaultUnit,
              add_to_skus: vertical.fields.purchaseDefaultAddToSkus !== false,
              expense_mode: defaultExpenseModeForVertical(vertical),
            }
          : r
      )
    );
  }, [vertical]);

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
        ...(profile.icon ? { icon: profile.icon } : {}),
        ...(profile.stock_display_mode ? { stock_display_mode: profile.stock_display_mode } : {}),
        ...(typeof profile.stock_safety_buffer === 'number'
          ? { stock_safety_buffer: Math.max(0, Math.floor(profile.stock_safety_buffer)) }
          : {}),
        ...(profile.price_visibility ? { price_visibility: profile.price_visibility } : {}),
        ...(typeof profile.price_radius_km === 'number'
          ? { price_radius_km: Math.max(1, Math.min(250, Math.round(profile.price_radius_km))) }
          : {}),
        ...(profile.erp_connector_type ? { erp_connector_type: profile.erp_connector_type } : {}),
        ...(typeof profile.batch_sync_interval_min === 'number'
          ? { batch_sync_interval_min: Math.max(0, Math.round(profile.batch_sync_interval_min)) }
          : {}),
        ...(profile.trial_plan ? { trial_plan: profile.trial_plan } : {}),
        ...(profile.mpesa_till_or_paybill?.trim()
          ? { mpesa_till_or_paybill: profile.mpesa_till_or_paybill.trim() }
          : {}),
        ...(profile.bank_account_hint?.trim()
          ? { bank_account_hint: profile.bank_account_hint.trim() }
          : {}),
        ...(profile.bank_accounts && profile.bank_accounts.length > 0
          ? {
              bank_accounts: profile.bank_accounts
                .filter((acc) => acc.label?.trim() || acc.bank_name?.trim())
                .map((acc) => ({
                  ...acc,
                  label: (acc.label || acc.bank_name || 'Bank Account').trim(),
                  bank_name: (acc.bank_name || acc.label || 'Bank').trim(),
                  account_number: acc.account_number?.trim() || undefined,
                })),
            }
          : {}),
        business_type: activeVerticalId,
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
      onNotify('Shop location & visibility safeguards saved — your store is active.');
      await onRefreshVendorMarket();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save shop location', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDetectShopGps = async () => {
    setShopGpsLoading(true);
    try {
      const detected = await detectBrowserKenyanLocation();
      setProfile((p) => ({
        ...p,
        county: detected.county,
        town: detected.town || townsForCounty(detected.county)[0] || '',
      }));
      onNotify(`GPS detected ${detected.town}, ${detected.county}. Enter exact street/stall & save.`);
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Could not detect location. Please select County & Town manually.',
        'err'
      );
    } finally {
      setShopGpsLoading(false);
    }
  };

  const handleSaveProfileControls = async (patch: Partial<VendorProfile>, notice: string) => {
    const nextProfile: VendorProfile = {
      ...profile,
      ...patch,
      business_type: activeVerticalId,
    };
    setProfile(nextProfile);
    if (!locationComplete) {
      onNotify(`${notice} (Save your shop location to publish publicly.)`);
      return;
    }
    setSaving(true);
    try {
      const res = await api.updateProfileSettings(session.token, {
        enable_vendor: true,
        vendor_profile: nextProfile,
      });
      const persisted = res.vendor_profile || nextProfile;
      setProfile(persisted);
      onUpdateSessionProfile({
        role: res.role,
        vendor_profile: persisted,
      });
      await onRefreshVendorMarket();
      onNotify(notice);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save store settings', 'err');
    } finally {
      setSaving(false);
    }
  };

  const stockDisplayMode: StockDisplayMode = profile.stock_display_mode || 'exact';

  const handleSelectBusinessType = async (nextType: BusinessVerticalId) => {
    const nextVertical = getBusinessVertical(nextType);
    const nextProfile: VendorProfile = {
      ...profile,
      business_type: nextType,
    };
    setProfile(nextProfile);
    setRestockRows((prev) =>
      prev.map((r) =>
        !r.sku_id && !r.item_name.trim()
          ? {
              ...r,
              category: nextVertical.id,
              unit: nextVertical.fields.defaultUnit,
              add_to_skus: nextVertical.fields.purchaseDefaultAddToSkus !== false,
              expense_mode: defaultExpenseModeForVertical(nextVertical),
            }
          : r
      )
    );
    setSkuDrafts((prev) =>
      prev.map((d) =>
        d.isNew && !d.name.trim()
          ? {
              ...d,
              category: nextVertical.id,
              unit: nextVertical.fields.defaultUnit,
              item_mode: nextVertical.itemModes?.[0] || '',
            }
          : d
      )
    );
    onUpdateSessionProfile({ vendor_profile: nextProfile });

    if (!locationComplete) {
      onNotify(`Switched workspace to ${nextVertical.appTitle}`);
      return;
    }

    setSaving(true);
    try {
      const res = await api.updateProfileSettings(session.token, {
        enable_vendor: true,
        vendor_profile: nextProfile,
      });
      const persisted = res.vendor_profile || nextProfile;
      setProfile(persisted);
      onUpdateSessionProfile({
        role: res.role,
        vendor_profile: persisted,
      });
      onNotify(`Workspace switched to ${nextVertical.appTitle}`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : `Switched workspace locally to ${nextVertical.appTitle}`,
        'err'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStockDisplayMode = async (nextMode: StockDisplayMode) => {
    const nextProfile: VendorProfile = {
      ...profile,
      stock_display_mode: nextMode,
      business_type: activeVerticalId,
    };
    setProfile(nextProfile);
    if (!locationComplete) {
      onNotify(
        nextMode === 'relative'
          ? 'Buyer stock mode set to Relative Availability (save location to publish).'
          : 'Buyer stock mode set to Exact Units Left (save location to publish).'
      );
      return;
    }
    setSaving(true);
    try {
      const res = await api.updateProfileSettings(session.token, {
        enable_vendor: true,
        vendor_profile: nextProfile,
      });
      setProfile(res.vendor_profile || nextProfile);
      onUpdateSessionProfile({
        role: res.role,
        vendor_profile: res.vendor_profile || nextProfile,
      });
      await onRefreshVendorMarket();
      onNotify(
        nextMode === 'relative'
          ? 'Public stock badges switched to Relative Availability'
          : 'Public stock badges switched to Exact Units Left'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update stock display mode', 'err');
    } finally {
      setSaving(false);
    }
  };

  // Bulk SKU Editor handlers
  const handleAddSkuRow = () => {
    const codePrefix = vertical.fields.codePlaceholder.split('-')[0] || 'SKU';
    const etimsDef = getEtimsVerticalDefaults(vertical.id);
    const newId = `new_${makeLocalId()}`;
    setSkuDrafts((prev) => [
      {
        id: newId,
        isNew: true,
        sku_code: `${codePrefix}-${String(prev.length + 1).padStart(3, '0')}`,
        barcode: '',
        name: '',
        brand: '',
        specs: '',
        item_mode: vertical.itemModes?.[0] || '',
        custom_fields: {},
        image_url: '',
        category: vertical.id,
        unit: vertical.fields.defaultUnit,
        cost_price: '0',
        sell_price: '0',
        promo_price: '',
        promo_label: '',
        stock_safety_buffer: '',
        units_remaining: '0',
        initial_stock: 0,
        reorder_level: '5',
        published: true,
        contact_info: profile.contact_info || '',
        tax_ty_cd: etimsConfig.default_tax_ty_cd || etimsDef.defaultTaxTyCd,
        tax_override: false,
        item_cls_cd: etimsDef.itemClsCd,
      },
      ...prev,
    ]);
    setExpandedDesktopSkuIds((prev) => ({ ...prev, [newId]: true }));
  };

  const handleUploadSkuPhoto = async (rowId: string, file: File) => {
    if (!vertical.allowPhotoUpload) return;
    try {
      const result = await compressMediaForStorageMode(file, 'product', mediaStorageMode);
      let finalUrl = result.dataUrl;
      if (isOnline) {
        const draftRow = skuDrafts.find((d) => d.id === rowId);
        const canonKey = draftRow
          ? `${draftRow.sku_code || draftRow.name || rowId}_${session.uid}`.slice(0, 48)
          : `sku_${rowId}`;
        try {
          const uploaded = await api.uploadMedia(session.token, {
            kind: 'product',
            data_url: result.dataUrl,
            canonical_id: canonKey,
            width: result.width,
            height: result.height,
          });
          if (uploaded?.url) finalUrl = uploaded.url;
        } catch {
          // Retain compressed dataUrl fallback when upload route is temporarily unreachable
        }
      }
      setSkuDrafts((prev) =>
        prev.map((d) => (d.id === rowId ? { ...d, image_url: finalUrl } : d))
      );
      onNotify(
        `Product photo compressed (${result.width}×${result.height}, ${Math.max(
          1,
          Math.round(result.bytes / 1024)
        )} KB) — click Save All Changes to sync`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to compress product photo', 'err');
    }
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
      const upserts: Partial<VendorSku>[] = validDrafts.map((d) => {
        const nextUnits = Math.max(0, Number(d.units_remaining || 0));
        const initStock =
          d.isNew || nextUnits > (d.initial_stock ?? 0)
            ? nextUnits
            : d.initial_stock ?? nextUnits;
        const cleanName = d.name.trim();
        const cleanBrand = d.brand.trim();
        const sug = suggestCanonicalTitle(cleanName, cleanBrand, d.unit);
        const cleanSpecs = buildSpecsFromCustomFields(d.custom_fields, d.specs);
        const parsedPromoPrice = Number(d.promo_price);
        const parsedBuffer = Number(d.stock_safety_buffer);
        return {
          ...(d.isNew ? {} : { id: d.id }),
          sku_code: d.sku_code.trim() || cleanName.slice(0, 8).toUpperCase(),
          barcode: d.barcode.trim(),
          name: cleanName,
          brand: cleanBrand,
          ...(sug.canonicalKey ? { canonical_key: sug.canonicalKey } : {}),
          ...(cleanSpecs ? { specs: cleanSpecs } : {}),
          ...(d.item_mode.trim() ? { item_mode: d.item_mode.trim() } : {}),
          ...(Object.keys(d.custom_fields || {}).length > 0 ? { custom_fields: d.custom_fields } : {}),
          ...(vertical.allowPhotoUpload && d.image_url ? { image_url: d.image_url } : {}),
          category: d.category,
          unit: d.unit,
          cost_price: Math.max(0, Number(d.cost_price || 0)),
          sell_price: Math.max(0, Number(d.sell_price || 0)),
          ...(d.promo_price.trim() && Number.isFinite(parsedPromoPrice) && parsedPromoPrice > 0
            ? { promo_price: parsedPromoPrice }
            : {}),
          ...(d.promo_label.trim() ? { promo_label: d.promo_label.trim() } : {}),
          ...(d.stock_safety_buffer.trim() && Number.isFinite(parsedBuffer) && parsedBuffer >= 0
            ? { stock_safety_buffer: Math.floor(parsedBuffer) }
            : {}),
          units_remaining: nextUnits,
          initial_stock: initStock,
          reorder_level: Math.max(0, Number(d.reorder_level || 0)),
          published: d.published,
          contact_info: d.contact_info.trim(),
          tax_ty_cd: d.tax_ty_cd || getEtimsVerticalDefaults(d.category).defaultTaxTyCd,
          tax_override: Boolean(d.tax_override),
          ...(d.item_cls_cd.trim() ? { item_cls_cd: d.item_cls_cd.trim() } : {}),
        };
      });
      const res = await businessStore.bulkSaveSkus(session.token, upserts, deletedSkuIds);
      if (res.state_version) stateVersionRef.current = res.state_version;
      clearCatalogCache();
      const savedSkus = res.skus || [];
      setSkus(savedSkus);
      setSkuDrafts(savedSkus.map(toSkuDraft));
      setDeletedSkuIds([]);
      setSkuQuotaWarning(null);
      if (saleRows.length === 0) {
        setSaleRows([emptySaleRow()]);
      }
      await onRefreshVendorMarket();
      onNotify(`Saved ${savedSkus.length} SKU(s) & updated Kenyan Market verified prices`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save inventory changes';
      if ((err instanceof ApiHttpError && err.status === 402) || /allows up to .* SKUs/i.test(msg)) {
        setSkuQuotaWarning(msg);
      }
      onNotify(msg, 'err');
    } finally {
      setSaving(false);
    }
  };

  const b2bScopedListings = useMemo(() => {
    const source = b2bDirectoryListings.length > 0 ? b2bDirectoryListings : vendorListings;
    return source.filter((v) => isWholesaleB2bListing(v));
  }, [b2bDirectoryListings, vendorListings]);

  const wholesaleOwnerUids = useMemo(() => {
    const set = new Set<string>();
    for (const l of b2bScopedListings) {
      if (l.vendor_uid) set.add(l.vendor_uid);
    }
    if (isWholesalerOrSupplier) {
      set.add(session.uid);
    }
    return set;
  }, [b2bScopedListings, isWholesalerOrSupplier, session.uid]);

  const b2bSponsoredAds = useMemo(
    () =>
      ads.filter(
        (ad) => isWholesaleB2bAd(ad) || (ad.owner_uid ? wholesaleOwnerUids.has(ad.owner_uid) : false)
      ),
    [ads, wholesaleOwnerUids]
  );

  const skuIntelligence = useMemo(
    () => analyzeSkuIntelligence(skus, sales, [], b2bScopedListings),
    [b2bScopedListings, sales, skus]
  );

  const totalReorderCapital = useMemo(
    () =>
      Object.values(skuIntelligence).reduce(
        (acc, intel) => acc + (intel.reorderCapitalNeeded || 0),
        0
      ),
    [skuIntelligence]
  );

  const handleExportInventoryCsv = () => {
    const header = [
      'SKU Code',
      'Barcode',
      'Product',
      'Brand',
      'Specs',
      'Category',
      'Unit',
      'Cost (KES)',
      'Sell Price (KES)',
      'Margin %',
      'Stock Remaining',
      'Reorder Level',
      '30d Sold',
      'Days of Cover',
      'Market Avg (KES)',
      'Reorder Capital (KES)',
      'Tax Band',
      'Tax Rule Mode',
    ];
    const rows = skus.map((s) => {
      const intel = skuIntelligence[s.id];
      const taxDetails = getEffectiveTaxDetailsForSku(s, etimsConfig, todayIsoDate());
      return [
        s.sku_code,
        s.barcode || '',
        s.name,
        s.brand || '',
        s.specs || '',
        s.category,
        s.unit,
        s.cost_price,
        s.sell_price,
        intel ? intel.marginPct : 0,
        s.units_remaining,
        s.reorder_level,
        intel ? intel.sold30d : 0,
        intel && intel.daysOfCover !== null ? intel.daysOfCover : '',
        intel && intel.marketAvgPrice !== null ? intel.marketAvgPrice : '',
        intel ? intel.reorderCapitalNeeded : 0,
        taxDetails.taxTyCd,
        s.tax_override ? 'Override' : 'Inherited',
      ]
        .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
        .join(',');
    });
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maze-inventory-${todayIsoDate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('Inventory Intelligence CSV exported (including KRA Tax Bands)');
  };

  const handleImportInventoryCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!locationComplete) {
      setEditingLocation(true);
      onNotify('Set your Kenyan County, Town, and Exact Location before importing SKUs.', 'err');
      return;
    }
    try {
      const rawText = await file.text();
      const parsed = parseInventoryCsvWithTax(rawText, {
        defaultCategory: vertical.id || 'Shopping',
        defaultUnit: vertical.fields.defaultUnit || 'unit(s)',
      });
      if (parsed.rows.length === 0) {
        onNotify(
          parsed.errors[0]?.message || 'CSV file is empty or has no valid SKU rows.',
          'err'
        );
        return;
      }

      const imported: Partial<VendorSku>[] = parsed.rows.map((row) => {
        const existing = skus.find(
          (s) =>
            (row.sku_code && s.sku_code.toLowerCase() === row.sku_code.toLowerCase()) ||
            s.name.toLowerCase() === row.name.toLowerCase()
        );
        const impCanon = suggestCanonicalTitle(
          row.name,
          row.brand || existing?.brand || '',
          row.unit || existing?.unit || 'unit(s)'
        ).canonicalKey;
        const resolvedTax = row.tax_ty_cd
          ? row.tax_ty_cd
          : getEffectiveTaxDetailsForSku(
              { category: row.category || existing?.category || vertical.id, tax_override: false },
              etimsConfig,
              todayIsoDate()
            ).taxTyCd;
        return {
          ...(existing ? { id: existing.id } : {}),
          sku_code: row.sku_code || existing?.sku_code || row.name.slice(0, 8).toUpperCase(),
          barcode: row.barcode || existing?.barcode || '',
          name: row.name,
          brand: row.brand || existing?.brand || '',
          ...(impCanon ? { canonical_key: impCanon } : {}),
          ...(row.specs || existing?.specs ? { specs: row.specs || existing?.specs } : {}),
          category: row.category || existing?.category || vertical.id,
          unit: row.unit || existing?.unit || vertical.fields.defaultUnit,
          cost_price: row.cost_price,
          sell_price: row.sell_price,
          units_remaining: row.units_remaining,
          initial_stock: row.units_remaining,
          reorder_level: row.reorder_level || existing?.reorder_level || 5,
          published: true,
          contact_info: profile.contact_info || existing?.contact_info || '',
          tax_ty_cd: resolvedTax,
          tax_override: row.tax_override === true,
        };
      });

      setSaving(true);
      const res = await businessStore.bulkSaveSkus(session.token, imported, []);
      const savedSkus = res.skus || [];
      setSkus(savedSkus);
      setSkuDrafts(savedSkus.map(toSkuDraft));
      await onRefreshVendorMarket();
      onNotify(
        `Imported ${imported.length} SKU(s) with Category/CSV Tax Rules${
          parsed.errors.length > 0 ? ` (${parsed.errors.length} skipped)` : ''
        }`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to import inventory CSV', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyBulkTax = async (mode: 'override' | 'inherit', band?: KraTaxTypeCode) => {
    if (selectedSkuIds.length === 0) return;
    const selectedSet = new Set(selectedSkuIds);
    const nextDrafts = skuDrafts.map((d) => {
      if (!selectedSet.has(d.id)) return d;
      if (mode === 'inherit') {
        const inherited = getEffectiveTaxDetailsForSku(
          { category: d.category, tax_override: false },
          etimsConfig,
          todayIsoDate()
        );
        return { ...d, tax_override: false, tax_ty_cd: inherited.taxTyCd };
      }
      const nextBand = band || bulkTaxBand;
      return { ...d, tax_override: true, tax_ty_cd: nextBand };
    });
    setSkuDrafts(nextDrafts);

    const savedTargets = nextDrafts.filter((d) => selectedSet.has(d.id) && !d.isNew);
    if (savedTargets.length > 0 && locationComplete) {
      setSaving(true);
      try {
        const upserts: Partial<VendorSku>[] = savedTargets.map((d) => ({
          id: d.id,
          sku_code: d.sku_code,
          name: d.name,
          category: d.category,
          unit: d.unit,
          cost_price: Math.max(0, Number(d.cost_price || 0)),
          sell_price: Math.max(0, Number(d.sell_price || 0)),
          units_remaining: Math.max(0, Number(d.units_remaining || 0)),
          reorder_level: Math.max(0, Number(d.reorder_level || 0)),
          published: d.published,
          tax_ty_cd: d.tax_ty_cd,
          tax_override: mode === 'override',
        }));
        const res = await businessStore.bulkSaveSkus(session.token, upserts, []);
        if (res.skus) {
          setSkus(res.skus);
          setSkuDrafts(res.skus.map(toSkuDraft));
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Bulk tax update failed', 'err');
      } finally {
        setSaving(false);
      }
    }
    setSelectedSkuIds([]);
    onNotify(
      mode === 'inherit'
        ? `Reset ${selectedSkuIds.length} SKU(s) to inherit Category VAT Rules`
        : `Applied Band ${band || bulkTaxBand} override to ${selectedSkuIds.length} SKU(s)`
    );
  };

  const pendingReceiveOrders = useMemo(
    () =>
      b2bRestockOrders.filter(
        (o) =>
          o.status === 'PENDING_SUPPLIER' ||
          o.status === 'ACCEPTED' ||
          o.status === 'COMPLETED' ||
          o.status === 'DELIVERED' ||
          o.status === 'DISPATCHED' ||
          o.status === 'ORDERED'
      ),
    [b2bRestockOrders]
  );

  const declinedB2bOrders = useMemo(
    () => b2bRestockOrders.filter((o) => o.status === 'DECLINED'),
    [b2bRestockOrders]
  );

  const shortFollowupOrders = useMemo(
    () =>
      b2bRestockOrders.filter(
        (o) =>
          o.short_delivery_flagged &&
          !o.short_delivery_resolved &&
          o.supplier_followup_status !== 'resolved'
      ),
    [b2bRestockOrders]
  );

  const selectOrderForVerify = useCallback(
    (ord: B2bRestockOrder, currentSkus: VendorSku[] = skus) => {
      setSelectedReceiveOrderId(ord.id);
      setReceiveDraftDate(todayIsoDate());
      setReceiveDraftPaymentStatus(ord.payment_status === 'paid' ? 'paid' : 'credit');
      const defTaxCd = getEtimsVerticalDefaults(vertical.id).defaultTaxTyCd;
      setReceiveDraftVatEligible(ord.vat_eligible ?? (defTaxCd === 'B' || defTaxCd === 'E'));
      setReceiveDraftKraPin(ord.supplier_kra_pin || '');
      setReceiveDraftCuInv('');
      setReceiveDraftLines(
        ord.items.map((item) => {
          const matchedSku =
            currentSkus.find((s) => s.id === item.sku_id) ||
            currentSkus.find(
              (s) => s.name.trim().toLowerCase() === item.item_name.trim().toLowerCase()
            );
          return {
            line_id: item.line_id,
            sku_id: matchedSku?.id || item.sku_id || '',
            item_name: item.item_name,
            unit: item.unit || matchedSku?.unit || 'unit(s)',
            ordered_qty: item.ordered_qty,
            actual_qty_received: String(item.ordered_qty),
            damaged_short_qty: '0',
            unit_cost: String(item.unit_cost ?? matchedSku?.cost_price ?? 0),
            sell_price: item.sell_price
              ? String(item.sell_price)
              : matchedSku
                ? String(matchedSku.sell_price)
                : '',
            batch_no: item.batch_no || '',
            expiry_date: item.expiry_date || '',
            short_delivery_note: item.short_delivery_note || '',
          };
        })
      );
    },
    [skus, vertical.id]
  );

  useEffect(() => {
    if (selectedReceiveOrderId) {
      const stillPending = pendingReceiveOrders.find((o) => o.id === selectedReceiveOrderId);
      if (stillPending) return;
    }
    const nextDelivered =
      pendingReceiveOrders.find((o) => o.status === 'COMPLETED') ||
      pendingReceiveOrders.find((o) => o.status === 'DELIVERED') ||
      pendingReceiveOrders[0];
    if (nextDelivered) {
      selectOrderForVerify(nextDelivered, skus);
    } else if (selectedReceiveOrderId) {
      setSelectedReceiveOrderId('');
      setReceiveDraftLines([]);
    }
  }, [pendingReceiveOrders, selectedReceiveOrderId, selectOrderForVerify, skus]);

  const openRestockOrderModal = (listing: VendorListing) => {
    const moqVal = parseLeadingPositiveNumber(listing.custom_fields?.min_order_qty, 1);
    setRestockOrderModalListing(listing);
    setRestockOrderQty(String(moqVal));
    setRestockOrderFulfillment('Depot Pickup');
    setRestockOrderPaymentStatus('credit');
    setRestockOrderNotes('');
  };

  const handleSubmitB2bRestockOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const listing = restockOrderModalListing;
    if (!listing) return;
    if (!locationComplete) {
      setEditingLocation(true);
      onNotify('Complete your shop County, Town, and Exact Location before submitting a B2B restock PO.', 'err');
      return;
    }
    const qtyNum = Number(restockOrderQty);
    const moqVal = parseLeadingPositiveNumber(listing.custom_fields?.min_order_qty, 1);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      onNotify('Enter a valid restock quantity greater than 0.', 'err');
      return;
    }
    if (qtyNum < moqVal) {
      onNotify(`Minimum order quantity (MOQ) for ${listing.product} is ${moqVal} ${listing.unit}.`, 'err');
      return;
    }
    const matchedSku = skus.find(
      (s) =>
        (listing.barcode &&
          s.barcode &&
          normalizeBarcode(s.barcode) === normalizeBarcode(listing.barcode)) ||
        s.name.trim().toLowerCase() === listing.product.trim().toLowerCase()
    );
    const unitCost = Math.max(0, Number(listing.promo_price || listing.price || 0));
    const buyerLoc = [profile.exact_location, profile.town, profile.county]
      .filter(Boolean)
      .join(', ');
    setSaving(true);
    try {
      const defTaxCd = getEtimsVerticalDefaults(vertical.id).defaultTaxTyCd;
      const res = await businessStore.createB2bRestockOrder(session.token, {
        supplier_business_id: listing.vendor_uid,
        supplier_name: listing.shop_name || listing.vendor_username,
        supplier_contact: listing.contact_info || undefined,
        buyer_business_name: profile.shop_name || session.username,
        buyer_location: buyerLoc || undefined,
        buyer_phone: profile.contact_info || undefined,
        fulfillment_type: restockOrderFulfillment,
        notes: restockOrderNotes.trim() || undefined,
        status: 'PENDING_SUPPLIER',
        payment_status: restockOrderPaymentStatus,
        vat_eligible: defTaxCd === 'B' || defTaxCd === 'E',
        expected_date: offsetIsoDays(todayIsoDate(), 2),
        items: [
          {
            sku_id: matchedSku?.id,
            listing_id: listing.id,
            item_name: listing.product,
            brand: listing.brand || '',
            category: listing.category || 'Wholesalers & Distributors',
            unit: listing.unit || 'carton',
            units_per_case: listing.custom_fields?.units_per_case || undefined,
            moq: moqVal,
            ordered_qty: qtyNum,
            unit_cost: unitCost,
            sell_price: matchedSku?.sell_price,
          },
        ],
      });
      setB2bRestockOrders(res.b2b_restock_orders || []);
      setRestockOrderModalListing(null);
      selectOrderForVerify(res.order, skus);
      setPurchasesSubTab('receive');
      selectTab('purchases');
      onNotify(
        `Sent ${res.order.order_code || res.order.po_number} to ${res.order.supplier_name} & logged draft PO in Purchases. Settle payment directly with the supplier.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to submit restock PO', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickConfirmStockReceived = async (ord: B2bRestockOrder) => {
    if (!locationComplete) {
      setEditingLocation(true);
      onNotify('Please complete your shop location first.', 'err');
      return;
    }
    const payMode = ord.payment_status === 'paid' ? 'paid' : 'credit';
    if (
      effectiveEntitlements.feature_gates?.credit_ledger_mode === 'read_only' &&
      payMode === 'credit'
    ) {
      onNotify(
        'Supplier credit creation is paused on the Free tier. Click Verify Counts and mark Paid.',
        'err'
      );
      return;
    }
    setSaving(true);
    try {
      const res = await businessStore.receiveB2bRestockOrder(session.token, {
        order_id: ord.id,
        confirm_all: true,
        received_date: todayIsoDate(),
        payment_status: payMode,
        vat_eligible: ord.vat_eligible ?? false,
        supplier_kra_pin: ord.supplier_kra_pin || undefined,
        verified_by: activeCashier?.name || session.username || 'Purchaser',
      });
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setRestocks(res.restocks || []);
      setB2bRestockOrders(res.b2b_restock_orders || []);
      await onRefreshVendorMarket();
      void refreshB2bDirectory();
      onNotify(
        `Confirmed stock received for ${res.order.order_code || res.order.po_number}. Inventory, WAC & ERP journal updated!`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to confirm stock received', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSupplierB2bAction = async (
    orderId: string,
    action: 'accept' | 'modify' | 'decline' | 'complete',
    extra?: {
      items?: Array<{ line_id: string; ordered_qty: number }>;
      decline_reason?: string;
    }
  ) => {
    setSaving(true);
    try {
      const res = await businessStore.supplierActionB2bRestockOrder(session.token, {
        order_id: orderId,
        action,
        ...(extra?.items ? { items: extra.items } : {}),
        ...(extra?.decline_reason ? { decline_reason: extra.decline_reason } : {}),
      });
      setIncomingB2bOrders(res.incoming_b2b_orders || []);
      setIncomingB2bUnreadCount(res.incoming_unread_count ?? 0);
      setModifyingB2bOrderId(null);
      setDecliningB2bOrderId(null);
      setDeclineB2bReason('');
      onNotify(
        action === 'accept'
          ? `Accepted ${res.order.order_code || res.order.po_number}`
          : action === 'modify'
            ? `Updated quantities & accepted ${res.order.order_code || res.order.po_number}`
            : action === 'decline'
              ? `Declined ${res.order.order_code || res.order.po_number}`
              : `Completed ${res.order.order_code || res.order.po_number}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update B2B order', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadB2bOrderToPos = (ord: B2bRestockOrder) => {
    const matchedRows: SaleDraftRow[] = [];
    const unmatchedNames: string[] = [];
    for (const item of ord.items) {
      const skuMatch =
        skus.find((s) => s.id === item.sku_id) ||
        (item.listing_id
          ? skus.find((s) => item.listing_id?.endsWith(`:${s.id}`))
          : undefined) ||
        skus.find((s) => s.name.trim().toLowerCase() === item.item_name.trim().toLowerCase());
      if (!skuMatch) {
        unmatchedNames.push(item.item_name);
        continue;
      }
      matchedRows.push({
        localId: makeLocalId(),
        sku_id: skuMatch.id,
        qty: String(item.ordered_qty),
        unit_price: String(item.unit_cost > 0 ? item.unit_cost : skuMatch.sell_price),
        note: `B2B ${ord.order_code || ord.po_number} · ${ord.buyer_business_name || 'Retailer'}`,
      });
    }
    if (matchedRows.length === 0) {
      onNotify(
        `Could not match any item from ${ord.order_code || ord.po_number} to an active SKU in your inventory.`,
        'err'
      );
      return;
    }
    setSaleRows(matchedRows);
    setLoadedB2bOrder(ord);
    setCreditCustomer(ord.buyer_business_name || '');
    setCreditCustomerPhone(ord.buyer_phone || '');
    setSalePaymentMethod(ord.payment_status === 'credit' ? 'credit' : 'mpesa');
    selectTab('sales');
    if (unmatchedNames.length > 0) {
      onNotify(
        `Loaded ${matchedRows.length} SKU(s) into POS (${unmatchedNames.length} unlinked item(s) skipped: ${unmatchedNames.join(', ')}).`
      );
    } else {
      onNotify(
        `Loaded ${ord.order_code || ord.po_number} into POS Checkout. Record direct payment & submit to complete.`
      );
    }
  };

  const handleCreateB2bPo = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedItems = newPoItems
      .filter((it) => (it.sku_id || it.item_name.trim()) && Number(it.ordered_qty) > 0)
      .map((it) => {
        const linked = skus.find((s) => s.id === it.sku_id);
        return {
          sku_id: linked?.id || undefined,
          listing_id: it.listing_id || undefined,
          item_name: linked ? linked.name : it.item_name.trim(),
          brand: it.brand.trim() || linked?.brand || '',
          category: it.category || linked?.category || vertical.id || 'Pantry & Kitchen',
          unit: it.unit || linked?.unit || 'unit(s)',
          ordered_qty: Math.max(0.01, Number(it.ordered_qty)),
          unit_cost: Math.max(0, Number(it.unit_cost || 0)),
          sell_price: it.sell_price ? Math.max(0, Number(it.sell_price)) : linked?.sell_price,
        };
      });
    if (!newPoSupplierName.trim() || cleanedItems.length === 0) {
      onNotify('Enter supplier name and at least one PO item with quantity > 0.', 'err');
      return;
    }
    setSaving(true);
    try {
      const defTaxCd = getEtimsVerticalDefaults(vertical.id).defaultTaxTyCd;
      const res = await businessStore.createB2bRestockOrder(
        session.token,
        {
          supplier_name: newPoSupplierName.trim(),
          supplier_contact: newPoSupplierContact.trim() || undefined,
          supplier_kra_pin: newPoSupplierKraPin.trim().toUpperCase() || undefined,
          expected_date: newPoExpectedDate || todayIsoDate(),
          status: newPoStatus,
          payment_status: newPoPaymentStatus,
          vat_eligible: defTaxCd === 'B' || defTaxCd === 'E',
          items: cleanedItems,
          ...(activeApprovalId ? { approval_id: activeApprovalId } : {}),
        },
        staffActorHeaders
      );
      setActiveApprovalId(null);
      setB2bRestockOrders(res.b2b_restock_orders || []);
      setNewPoOpen(false);
      setNewPoSupplierName('');
      setNewPoSupplierContact('');
      setNewPoSupplierKraPin('');
      setNewPoItems([
        {
          localId: makeLocalId(),
          sku_id: '',
          listing_id: '',
          item_name: '',
          brand: '',
          category: vertical.id || 'Pantry & Kitchen',
          unit: 'unit(s)',
          ordered_qty: '10',
          unit_cost: '0',
          sell_price: '',
        },
      ]);
      selectOrderForVerify(res.order, skus);
      onNotify(
        `PO ${res.order.po_number} created (${res.order.status}). Stock remains unchanged until you submit Receive Stock verification.`
      );
    } catch (err) {
      if (err instanceof ApiHttpError && err.code === 'APPROVAL_REQUIRED') {
        setPendingApprovalCount((c) => c + 1);
      }
      onNotify(err instanceof Error ? err.message : 'Unable to create B2B PO', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateB2bPoStatus = async (orderId: string, status: B2bRestockOrderStatus) => {
    setSaving(true);
    try {
      const res = await businessStore.updateB2bRestockOrderStatus(session.token, {
        order_id: orderId,
        status,
      });
      setB2bRestockOrders(res.b2b_restock_orders || []);
      if (status === 'DELIVERED') {
        selectOrderForVerify(res.order, skus);
        onNotify(
          `${res.order.po_number} marked DELIVERED by supplier — inventory will NOT update until you complete physical Receive Stock verification.`
        );
      } else {
        onNotify(`${res.order.po_number} updated to ${status}`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update PO status', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitReceiveVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReceiveOrderId || receiveDraftLines.length === 0) {
      onNotify('Select a B2B restock order to verify.', 'err');
      return;
    }
    if (!locationComplete) {
      setEditingLocation(true);
      onNotify('Please complete your shop location first.', 'err');
      return;
    }
    if (
      effectiveEntitlements.feature_gates?.credit_ledger_mode === 'read_only' &&
      receiveDraftPaymentStatus === 'credit'
    ) {
      onNotify(
        'Supplier credit creation is paused on the Free tier. Mark payment Paid or upgrade on Maze Web.',
        'err'
      );
      return;
    }
    setSaving(true);
    try {
      const res = await businessStore.receiveB2bRestockOrder(session.token, {
        order_id: selectedReceiveOrderId,
        received_date: receiveDraftDate || todayIsoDate(),
        payment_status: receiveDraftPaymentStatus,
        vat_eligible: receiveDraftVatEligible,
        supplier_kra_pin: receiveDraftKraPin.trim().toUpperCase() || undefined,
        etims_cu_invc_no: receiveDraftCuInv.trim() || undefined,
        verified_by: activeCashier?.name || session.username || 'Purchaser',
        lines: receiveDraftLines.map((line) => ({
          line_id: line.line_id,
          sku_id: line.sku_id || undefined,
          actual_qty_received: Math.max(0, Number(line.actual_qty_received || 0)),
          damaged_short_qty: Math.max(0, Number(line.damaged_short_qty || 0)),
          unit_cost: Math.max(0, Number(line.unit_cost || 0)),
          sell_price: line.sell_price ? Math.max(0, Number(line.sell_price)) : undefined,
          batch_no: line.batch_no.trim() || undefined,
          expiry_date: line.expiry_date || undefined,
          short_delivery_note: line.short_delivery_note.trim() || undefined,
          vat_eligible: receiveDraftVatEligible,
          tax_ty_cd: receiveDraftVatEligible ? 'B' : 'D',
        })),
      });
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setRestocks(res.restocks || []);
      setB2bRestockOrders(res.b2b_restock_orders || []);
      await onRefreshVendorMarket();
      if (res.order.short_delivery_flagged) {
        onNotify(
          `Stock-in verified for ${res.order.po_number}. Inventory & WAC updated; short-delivery flagged for supplier follow-up!`
        );
      } else {
        onNotify(
          `Stock-in verified for ${res.order.po_number}. Inventory, WAC & ERP journal (Dr 1300 / Cr ${receiveDraftPaymentStatus === 'credit' ? '2010 AP' : '1010 Cash'}) posted.`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Physical verification failed', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleResolveShortFollowup = async (orderId: string) => {
    setSaving(true);
    try {
      const note = resolvingFollowupNote[orderId]?.trim() || 'Supplier credit / replacement settled';
      const res = await businessStore.resolveB2bShortDeliveryFollowup(session.token, {
        order_id: orderId,
        note,
      });
      setB2bRestockOrders(res.b2b_restock_orders || []);
      setRestocks(res.restocks || []);
      onNotify(`Follow-up resolved for ${res.order.po_number}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to resolve follow-up', 'err');
    } finally {
      setSaving(false);
    }
  };

  // Multi-item Restock / Purchase & Expense handler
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
        const linked = r.add_to_skus ? skus.find((s) => s.id === r.sku_id) : undefined;
        return {
          sku_id: r.add_to_skus ? r.sku_id || undefined : undefined,
          item_name: linked ? linked.name : r.item_name.trim(),
          brand: r.brand.trim() || linked?.brand || '',
          supplier: r.supplier.trim() || 'Direct Supplier',
          category: linked ? linked.category : r.category,
          unit: linked ? linked.unit : r.unit,
          qty: Number(r.qty),
          unit_cost: Math.max(0, Number(r.unit_cost || 0)),
          sell_price:
            r.add_to_skus && r.sell_price ? Math.max(0, Number(r.sell_price)) : undefined,
          payment_status: r.payment_status,
          paid: r.payment_status === 'paid',
          note: r.note.trim(),
          add_to_skus: r.add_to_skus,
          expense_mode: r.add_to_skus ? 'resale_stock' : r.expense_mode,
          tax_ty_cd: r.vat_eligible ? r.tax_ty_cd || 'B' : 'D',
          vat_eligible: r.vat_eligible,
          ...(r.supplier_kra_pin.trim()
            ? { supplier_kra_pin: r.supplier_kra_pin.trim().toUpperCase() }
            : {}),
          ...(r.etims_cu_invc_no.trim() ? { etims_cu_invc_no: r.etims_cu_invc_no.trim() } : {}),
        };
      });
    if (cleaned.length === 0) {
      onNotify('Enter at least one purchase / expense item with quantity > 0.', 'err');
      return;
    }
    if (
      effectiveEntitlements.feature_gates?.credit_ledger_mode === 'read_only' &&
      cleaned.some((c) => c.payment_status === 'credit' && !c.paid)
    ) {
      onNotify(
        'Supplier credit creation is paused on the Free tier. Mark new purchases Paid or upgrade on Maze Web.',
        'err'
      );
      return;
    }
    setSaving(true);
    try {
      const res = await businessStore.recordVendorRestocks(session.token, cleaned, restockDate);
      if (res.state_version) stateVersionRef.current = res.state_version;
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setRestocks(res.restocks || []);
      setRestockRows([emptyRestockRow(vertical)]);
      await onRefreshVendorMarket();
      const anySkuRestocked = cleaned.some((c) => c.add_to_skus);
      onNotify(
        anySkuRestocked
          ? `Logged ${cleaned.length} purchase(s) and updated inventory`
          : `Logged ${cleaned.length} operational expense(s) cleanly`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to log purchases', 'err');
    } finally {
      setSaving(false);
    }
  };

  const resetDispatchForm = () => {
    setEditingDispatchId(null);
    setDispatchForm({
      date: todayIsoDate(),
      departure_time: '07:00',
      eta: '10:30',
      vehicle_plate: '',
      driver_name: '',
      route: '',
      seats_total: '14',
      seats_booked: '12',
      fare_kes: '400',
      fuel_cost_kes: '1800',
      driver_commission_kes: '800',
      driver_commission_mode: 'manual',
      driver_commission_pct: '15',
      maintenance_cost_kes: '0',
      stage_fee_kes: '200',
      status: 'boarding',
      note: '',
    });
  };

  const handleSaveDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchForm.vehicle_plate.trim() || !dispatchForm.driver_name.trim() || !dispatchForm.route.trim()) {
      onNotify('Vehicle plate, driver name, and route are required.', 'err');
      return;
    }
    setSaving(true);
    try {
      const seatsTotalVal = Math.max(1, Number(dispatchForm.seats_total || 14));
      const seatsBookedVal = Math.max(0, Math.min(seatsTotalVal, Number(dispatchForm.seats_booked || 0)));
      const fareKesVal = Math.max(0, Number(dispatchForm.fare_kes || 0));
      const grossTripKes = seatsBookedVal * fareKesVal;
      const commissionMode: 'manual' | 'percent' =
        dispatchForm.driver_commission_mode === 'percent' ? 'percent' : 'manual';
      const commissionPct = Math.max(
        0,
        Math.min(100, Math.round((Number(dispatchForm.driver_commission_pct || 0) || 0) * 100) / 100)
      );
      const driverCommissionKes =
        commissionMode === 'percent'
          ? Math.round(grossTripKes * commissionPct) / 100
          : Math.max(0, Number(dispatchForm.driver_commission_kes || 0));

      const payload = {
        ...(editingDispatchId ? { id: editingDispatchId } : {}),
        date: dispatchForm.date,
        departure_time: dispatchForm.departure_time.trim() || '07:00',
        eta: dispatchForm.eta.trim(),
        vehicle_plate: dispatchForm.vehicle_plate.trim().toUpperCase(),
        driver_name: dispatchForm.driver_name.trim(),
        route: dispatchForm.route.trim(),
        seats_total: seatsTotalVal,
        seats_booked: seatsBookedVal,
        fare_kes: fareKesVal,
        fuel_cost_kes: Math.max(0, Number(dispatchForm.fuel_cost_kes || 0)),
        driver_commission_kes: driverCommissionKes,
        driver_commission_mode: commissionMode,
        ...(commissionMode === 'percent' ? { driver_commission_pct: commissionPct } : {}),
        maintenance_cost_kes: Math.max(0, Number(dispatchForm.maintenance_cost_kes || 0)),
        stage_fee_kes: Math.max(0, Number(dispatchForm.stage_fee_kes || 0)),
        status: dispatchForm.status,
        note: dispatchForm.note.trim() || undefined,
      };
      const res = await api.saveVendorDispatch(session.token, payload);
      if (res.state_version) stateVersionRef.current = res.state_version;
      setDispatches(res.dispatches || []);
      resetDispatchForm();
      onNotify(editingDispatchId ? 'Fleet dispatch updated' : 'Vehicle dispatch & trip costs logged');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save vehicle dispatch', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleEditDispatch = (d: TransportDispatchRecord) => {
    setEditingDispatchId(d.id);
    const gross = d.seats_booked * d.fare_kes;
    const inferredPct =
      d.driver_commission_pct !== undefined
        ? String(d.driver_commission_pct)
        : gross > 0
          ? String(Math.round((d.driver_commission_kes / gross) * 10000) / 100)
          : '15';
    setDispatchForm({
      date: d.date,
      departure_time: d.departure_time,
      eta: d.eta,
      vehicle_plate: d.vehicle_plate,
      driver_name: d.driver_name,
      route: d.route,
      seats_total: String(d.seats_total),
      seats_booked: String(d.seats_booked),
      fare_kes: String(d.fare_kes),
      fuel_cost_kes: String(d.fuel_cost_kes),
      driver_commission_kes: String(d.driver_commission_kes),
      driver_commission_mode: d.driver_commission_mode === 'percent' ? 'percent' : 'manual',
      driver_commission_pct: inferredPct,
      maintenance_cost_kes: String(d.maintenance_cost_kes),
      stage_fee_kes: String(d.stage_fee_kes),
      status: d.status,
      note: d.note || '',
    });
  };

  const handleDeleteDispatch = async (id: string) => {
    setSaving(true);
    try {
      const res = await api.manageVendorDispatch(session.token, { action: 'delete', id });
      if (res.state_version) stateVersionRef.current = res.state_version;
      setDispatches(res.dispatches || []);
      if (editingDispatchId === id) resetDispatchForm();
      onNotify('Fleet dispatch deleted');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete dispatch', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRestockEdit = async (payload: {
    action: 'update';
    id: string;
    qty: number;
    unit_cost: number;
    supplier: string;
    date: string;
    note: string;
    payment_status: 'paid' | 'credit';
    paid: boolean;
  }) => {
    setSaving(true);
    try {
      const res = await businessStore.manageVendorRestock(session.token, payload);
      if (res.state_version) stateVersionRef.current = res.state_version;
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setRestocks(res.restocks || []);
      setEditingRestock(null);
      await onRefreshVendorMarket();
      onNotify('Restock entry updated and stock adjusted');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update restock entry', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRestock = async (id: string) => {
    setSaving(true);
    try {
      const res = await businessStore.manageVendorRestock(session.token, { action: 'delete', id });
      if (res.state_version) stateVersionRef.current = res.state_version;
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setRestocks(res.restocks || []);
      await onRefreshVendorMarket();
      onNotify('Restock entry deleted and stock rolled back');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete restock entry', 'err');
    } finally {
      setSaving(false);
    }
  };

  const ownedEvents = useMemo(
    () =>
      events.filter(
        (ev) => ev.owner_uid === session.uid || session.admin
      ),
    [events, session.admin, session.uid]
  );

  const handleQuickAction = (action: VerticalQuickAction) => {
    if (action.kind === 'pos_checkout') {
      setTab('sales');
      return;
    }
    if (action.kind === 'scan_barcode') {
      setTab('sales');
      setBarcodeScannerState({ open: true, target: 'pos' });
      return;
    }
    if (action.kind === 'transport_dispatch') {
      setTab('purchases');
      return;
    }
    if (action.kind === 'wholesale_bulk_quote') {
      setWholesaleDeskState({ open: true, tab: 'quote' });
      return;
    }
    if (action.kind === 'wholesale_van_load') {
      setWholesaleDeskState({ open: true, tab: 'van' });
      return;
    }
    if (action.kind === 'hardware_erp_desk') {
      setHardwareDeskLink((prev) => ({
        subTab: action.prefill?.sub_tab as HardwareSubTab | undefined,
        nonce: (prev?.nonce || 0) + 1,
      }));
      setTab('erp');
      return;
    }
    if (action.kind === 'quick_sku') {
      const codePrefix = vertical.fields.codePlaceholder.split('-')[0] || 'SKU';
      const etimsDef = getEtimsVerticalDefaults(action.prefill?.category || vertical.id);
      const newId = `new_${makeLocalId()}`;
      setSkuDrafts((prev) => [
        {
          id: newId,
          isNew: true,
          sku_code: `${codePrefix}-${String(prev.length + 1).padStart(3, '0')}`,
          barcode: '',
          name: '',
          brand: '',
          specs: '',
          item_mode: action.prefill?.item_mode || vertical.itemModes?.[0] || '',
          custom_fields: {},
          image_url: '',
          category: action.prefill?.category || vertical.id,
          unit: action.prefill?.unit || vertical.fields.defaultUnit,
          cost_price: '0',
          sell_price: '0',
          promo_price: '',
          promo_label: '',
          stock_safety_buffer: '',
          units_remaining: '0',
          initial_stock: 0,
          reorder_level: '5',
          published: true,
          contact_info: profile.contact_info || '',
          tax_ty_cd: etimsConfig.default_tax_ty_cd || etimsDef.defaultTaxTyCd,
          item_cls_cd: etimsDef.itemClsCd,
        },
        ...prev,
      ]);
      setExpandedDesktopSkuIds((prev) => ({ ...prev, [newId]: true }));
      setTab('inventory');
      onNotify(`Prepared new ${vertical.fields.nameLabel.toLowerCase()} draft — fill details & save.`);
      return;
    }
    if (action.kind === 'quick_expense') {
      const mode = action.prefill?.expense_mode || defaultExpenseModeForVertical(vertical);
      const isResale = mode === 'resale_stock';
      const etimsDef = getEtimsVerticalDefaults(action.prefill?.category || vertical.id);
      setRestockRows((prev) => [
        {
          localId: makeLocalId(),
          sku_id: '',
          item_name: '',
          brand: '',
          supplier: '',
          category: action.prefill?.category || vertical.id,
          unit: action.prefill?.unit || vertical.fields.defaultUnit,
          qty: isResale ? '10' : '1',
          unit_cost: '',
          sell_price: '',
          payment_status: 'paid',
          note: '',
          add_to_skus: isResale,
          expense_mode: mode,
          tax_ty_cd: etimsDef.defaultTaxTyCd,
          vat_eligible: etimsDef.defaultTaxTyCd === 'B' || etimsDef.defaultTaxTyCd === 'E',
          supplier_kra_pin: '',
          etims_cu_invc_no: '',
        },
        ...prev.filter((r) => Boolean(r.sku_id || r.item_name.trim())),
      ]);
      setTab('purchases');
      return;
    }
    if (action.kind === 'transport_add_route') {
      setTransportRouteForm((prev) => ({
        ...prev,
        sacco_name: profile.shop_name || session.username || prev.sacco_name,
        boarding_stage: prev.boarding_stage || profile.exact_location || profile.town || '',
      }));
      setTransportRouteModalOpen(true);
      return;
    }
    if (action.kind === 'event_publish_seats') {
      setEventPublishForm((prev) => ({
        ...prev,
        county: profile.county || prev.county || 'Nairobi',
        venue: prev.venue || profile.exact_location || profile.town || '',
        organizer_name: profile.shop_name || session.username || prev.organizer_name,
        event_date: todayIsoDate(),
      }));
      setEventPublishModalOpen(true);
      return;
    }
    if (action.kind === 'event_log_tickets') {
      const firstEv = ownedEvents.find((e) => (e.total_seats || 0) > 0) || ownedEvents[0];
      setEventTicketsForm({
        eventId: firstEv ? firstEv.id : '',
        tickets_sold: firstEv ? String(firstEv.tickets_sold || 0) : '0',
      });
      setEventTicketsModalOpen(true);
      return;
    }
    if (action.kind === 'event_setup_cost') {
      setEventCostForm({
        item_name: '',
        supplier: '',
        unit_cost: '',
        date: todayIsoDate(),
        payment_status: 'paid',
        note: '',
      });
      setEventCostModalOpen(true);
    }
  };

  const handleSavePublishEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventPublishForm.title.trim() || !eventPublishForm.venue.trim()) {
      onNotify('Event title and venue are required.', 'err');
      return;
    }
    setSaving(true);
    try {
      const seats = Math.max(0, Math.round(Number(eventPublishForm.total_seats) || 0));
      const fee = Math.max(0, Math.round(Number(eventPublishForm.entry_fee_kes) || 0));
      const res = await api.saveEvent(session.token, {
        title: eventPublishForm.title.trim(),
        category: eventPublishForm.category,
        event_type: eventPublishForm.event_type.trim() || undefined,
        total_seats: seats > 0 ? seats : undefined,
        entry_fee_kes: fee,
        event_date: eventPublishForm.event_date || todayIsoDate(),
        event_time: eventPublishForm.event_time.trim() || '18:00',
        county: eventPublishForm.county || 'Nairobi',
        venue: eventPublishForm.venue.trim(),
        dress_code: eventPublishForm.dress_code.trim() || undefined,
        organizer_name:
          eventPublishForm.organizer_name.trim() || profile.shop_name || session.username,
        description: eventPublishForm.description.trim(),
      });
      setEvents((prev) => [res.event, ...prev.filter((ev) => ev.id !== res.event.id)]);
      setEventPublishModalOpen(false);
      setEventPublishForm((prev) => ({
        ...prev,
        title: '',
        description: '',
      }));
      await loadState();
      await onRefreshVendorMarket();
      onNotify(
        seats > 0
          ? `Event published with ${seats} sellable POS tickets (${formatMoney(seats * fee)} est. revenue)`
          : 'Event published to Planner & Community Calendar'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to publish event', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEventTickets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventTicketsForm.eventId) {
      onNotify('Select an event to update ticket sales.', 'err');
      return;
    }
    const target = ownedEvents.find((ev) => ev.id === eventTicketsForm.eventId);
    const cap = Math.max(0, Number(target?.total_seats || 0));
    const sold = Math.max(
      0,
      cap > 0
        ? Math.min(cap, Math.round(Number(eventTicketsForm.tickets_sold) || 0))
        : Math.round(Number(eventTicketsForm.tickets_sold) || 0)
    );
    setSaving(true);
    try {
      const res = await api.logEventTickets(session.token, eventTicketsForm.eventId, {
        tickets_sold: sold,
      });
      setEvents((prev) => prev.map((ev) => (ev.id === res.event.id ? res.event : ev)));
      setEventTicketsModalOpen(false);
      await loadState();
      await onRefreshVendorMarket();
      const remaining = cap > 0 ? Math.max(0, cap - sold) : null;
      onNotify(
        remaining !== null
          ? `Tickets updated & synced to POS/Summary: ${sold} sold · ${remaining} seats left`
          : `Tickets updated & synced to POS/Summary: ${sold} sold`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to log sold tickets', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEventCost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locationComplete) {
      setEventCostModalOpen(false);
      setEditingLocation(true);
      onNotify('Set your Kenyan County, Town, and Exact Location first.', 'err');
      return;
    }
    if (!eventCostForm.item_name.trim()) {
      onNotify('Enter the crew, decor, DJ/MC, or venue expense name.', 'err');
      return;
    }
    setSaving(true);
    try {
      const cost = Math.max(0, Number(eventCostForm.unit_cost || 0));
      const res = await businessStore.recordVendorRestocks(
        session.token,
        [
          {
            item_name: eventCostForm.item_name.trim(),
            supplier: eventCostForm.supplier.trim() || 'Event Crew / Vendor',
            category: 'Events & Planners',
            unit: 'event',
            qty: 1,
            unit_cost: cost,
            payment_status: eventCostForm.payment_status,
            paid: eventCostForm.payment_status === 'paid',
            note: eventCostForm.note.trim(),
            add_to_skus: false,
            expense_mode: 'event_expense',
          },
        ],
        eventCostForm.date || todayIsoDate()
      );
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setRestocks(res.restocks || []);
      setEventCostModalOpen(false);
      onNotify('Event setup cost logged (kept separate from sellable stock)');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to log event setup cost', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTransportRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!locationComplete) {
      setTransportRouteModalOpen(false);
      setEditingLocation(true);
      onNotify('Set your Kenyan County, Town, and Exact Location before publishing routes.', 'err');
      return;
    }
    if (!transportRouteForm.sacco_name.trim() || !transportRouteForm.route_corridor.trim()) {
      onNotify('SACCO/company name and route corridor are required.', 'err');
      return;
    }
    setSaving(true);
    try {
      const seatsTotal = Math.max(1, Math.round(Number(transportRouteForm.seats_total) || 14));
      const seatsBooked = Math.min(
        seatsTotal,
        Math.max(0, Math.round(Number(transportRouteForm.seats_booked) || 0))
      );
      const seatsOpen = Math.max(0, seatsTotal - seatsBooked);
      const fareKes = Math.max(0, Number(transportRouteForm.fare_kes || 0));
      const saccoName = transportRouteForm.sacco_name.trim();
      const routeCorridor = transportRouteForm.route_corridor.trim();
      const estDuration = transportRouteForm.est_duration.trim() || 'Check schedule';
      const depTime = transportRouteForm.departure_time.trim() || '07:30';
      const stage = transportRouteForm.boarding_stage.trim();
      const vClass = transportRouteForm.vehicle_class.trim() || `${seatsTotal}-Seater`;

      const res = await businessStore.bulkSaveSkus(
        session.token,
        [
          {
            sku_code: `RTE-${String(skus.length + 1).padStart(3, '0')}`,
            barcode: '',
            name: routeCorridor,
            brand: saccoName,
            category: 'Travelling & Transport',
            unit: 'seat',
            item_mode: 'Transport Route',
            specs: `${vClass} · Est. ${estDuration} · Dep ${depTime}${stage ? ` · ${stage}` : ''}`,
            custom_fields: {
              sacco_name: saccoName,
              route_corridor: routeCorridor,
              seats_total: String(seatsTotal),
              seats_booked: String(seatsBooked),
              est_duration: estDuration,
              departure_time: depTime,
              boarding_stage: stage,
              vehicle_class: vClass,
            },
            cost_price: 0,
            sell_price: fareKes,
            units_remaining: seatsOpen,
            initial_stock: seatsTotal,
            reorder_level: 2,
            published: true,
            contact_info: profile.contact_info || '',
          },
        ],
        []
      );
      const savedSkus = res.skus || [];
      setSkus(savedSkus);
      setSkuDrafts(savedSkus.map(toSkuDraft));
      setTransportRouteModalOpen(false);
      setTransportRouteForm((prev) => ({ ...prev, route_corridor: '' }));
      await onRefreshVendorMarket();
      onNotify(`Published ${saccoName} route (${seatsOpen}/${seatsTotal} seats left) to Vendor Market`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to publish route', 'err');
    } finally {
      setSaving(false);
    }
  };

  // Quick POS scan / tile add / reference code queue helper
  const addSkuToSaleCart = useCallback(
    (sku: VendorSku) => {
      const bundle = itemModelBySku[sku.id] || null;
      const resolved = resolvePosCartLinePricing({
        sku,
        bundle,
        capabilities: vertical.capabilities,
        qty: 1,
        as_of_date: saleDate,
      });
      setSaleRows((prev) => {
        const existingIdx = prev.findIndex(
          (r) =>
            r.sku_id === sku.id &&
            (!r.sell_unit || r.sell_unit === resolved.sell_unit) &&
            !r.variant_id
        );
        if (existingIdx >= 0) {
          return prev.map((r, i) =>
            i === existingIdx ? { ...r, qty: String(Number(r.qty || 0) + 1) } : r
          );
        }
        const emptyIdx = prev.findIndex((r) => !r.sku_id);
        if (emptyIdx >= 0) {
          return prev.map((r, i) =>
            i === emptyIdx
              ? {
                  ...r,
                  sku_id: sku.id,
                  qty: '1',
                  unit_price: String(resolved.sell_unit_price_kes),
                  sell_unit: resolved.sell_unit,
                  batch_no: resolved.suggested_batch_no || undefined,
                  note: '',
                }
              : r
          );
        }
        return [
          ...prev,
          {
            localId: makeLocalId(),
            sku_id: sku.id,
            qty: '1',
            unit_price: String(resolved.sell_unit_price_kes),
            sell_unit: resolved.sell_unit,
            batch_no: resolved.suggested_batch_no || undefined,
            note: '',
          },
        ];
      });
    },
    [itemModelBySku, saleDate, vertical.capabilities]
  );

  const scanSuggestions = useMemo(() => {
    const q = scanInput.trim().toLowerCase();
    if (!q) return [];
    return skus
      .filter(
        (s) =>
          s.sku_code.toLowerCase().includes(q) ||
          (s.barcode || '').toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [scanInput, skus]);

  const handleScanLookup = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const raw = scanInput.trim();
    const q = raw.toLowerCase();
    if (!q) return;
    const cleanBarcode = normalizeBarcode(raw);
    const exactMatch =
      (cleanBarcode
        ? skus.find((s) => normalizeBarcode(s.barcode) === cleanBarcode)
        : undefined) ||
      skus.find((s) => (s.barcode || '').toLowerCase() === q) ||
      skus.find((s) => s.sku_code.toLowerCase() === q) ||
      skus.find((s) => s.name.toLowerCase() === q) ||
      skus.find(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.sku_code.toLowerCase().includes(q) ||
          (s.barcode || '').toLowerCase().includes(q)
      );
    if (!exactMatch) {
      onNotify(`No SKU matching "${raw}"`, 'err');
      return;
    }
    playPosScanBeep();
    if (instantDeductOnScan && (cleanBarcode || (exactMatch.barcode || '').toLowerCase() === q)) {
      setScanInput('');
      void deductOneUnitFromBarcodeSale(exactMatch, cleanBarcode || raw);
      return;
    }
    addSkuToSaleCart(exactMatch);
    setScanInput('');
    onNotify(
      cleanBarcode && normalizeBarcode(exactMatch.barcode) === cleanBarcode
        ? `Scanned EAN: ${cleanBarcode} — Queued ${exactMatch.name} to cart`
        : `Queued ${exactMatch.name} (${exactMatch.sku_code}) to customer cart`
    );
  };

  const resolveCanonicalProductForBarcode = useCallback(
    (barcode: string) => {
      const clean = normalizeBarcode(barcode) || barcode.trim();
      const matched = compareCatalogAndVendorPrices({
        barcode: clean,
        vendorListings: b2bScopedListings,
        marketPrices: [],
        extraCatalog,
      });
      const header = matched.canonicalHeader;
      const hasKnownName =
        Boolean(header.title) && !header.title.startsWith('Barcode ');
      const catalogItem = matched.catalogMatches[0];
      const defaultProduct = hasKnownName
        ? DEFAULT_PRODUCTS.find(
            ([pName]) => pName.toLowerCase() === header.title.toLowerCase()
          )
        : undefined;
      const rawCat = catalogItem?.department || defaultProduct?.[1] || header.department;
      const resolvedCategory =
        CATEGORIES.find((c) => c !== 'All' && c.toLowerCase() === (rawCat || '').toLowerCase()) ||
        'Pantry & Kitchen';
      const resolvedUnit =
        UNITS.find((u) => u.toLowerCase() === (header.unit || '').toLowerCase()) ||
        'unit(s)';
      return {
        clean,
        hasKnownName,
        name: hasKnownName ? header.title : '',
        brand: header.brand || '',
        category: resolvedCategory,
        unit: resolvedUnit,
        suggestedPrice: header.lowestVendorPrice,
      };
    },
    [b2bScopedListings, extraCatalog]
  );

  const deductOneUnitFromBarcodeSale = useCallback(
    async (match: VendorSku, cleanBarcode: string) => {
      setSaving(true);
      try {
        const cashierName = activeCashier ? activeCashier.name : session.username;
        const res = await businessStore.recordVendorSales(
          session.token,
          [
            {
              sku_id: match.id,
              qty: 1,
              unit_price: Math.max(0, Number(match.sell_price || 0)),
              catalog_unit_price: Math.max(0, Number(match.sell_price || 0)),
              ...(activeShift?.id ? { shift_id: activeShift.id } : {}),
              note: `Barcode Scan (${cleanBarcode})`,
              payment_method: 'cash',
              cashier_id: activeCashier?.id,
              cashier_name: cashierName,
            },
          ],
          saleDate
        );
        const updatedSkus = res.skus || [];
        setSkus(updatedSkus);
        setSkuDrafts(updatedSkus.map(toSkuDraft));
        setSales(res.sales || []);
        if (res.pos_audit_events) setPosAuditEvents(res.pos_audit_events);
        await onRefreshVendorMarket();
        api.fetchEvents().then((ev) => setEvents(ev.events || [])).catch(() => {});
        const updatedSku = updatedSkus.find((s) => s.id === match.id);
        const badge = updatedSku
          ? getStockAvailabilityBadge(
              updatedSku.units_remaining,
              updatedSku.initial_stock,
              stockDisplayMode
            )
          : null;
        onNotify(
          `Scanned EAN: ${cleanBarcode} — Deducted 1 × ${match.name}${
            badge ? ` (${badge.label})` : ''
          }`
        );
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Failed to deduct scanned item',
          'err'
        );
      } finally {
        setSaving(false);
      }
    },
    [
      activeCashier,
      onNotify,
      onRefreshVendorMarket,
      saleDate,
      session.token,
      session.username,
      stockDisplayMode,
    ]
  );

  const linkBarcodeToInventoryRow = useCallback(
    (clean: string, rowId: string) => {
      const canonical = resolveCanonicalProductForBarcode(clean);
      setSkuDrafts((prev) =>
        prev.map((d) => {
          if (d.id !== rowId) return d;
          const shouldFillName = !d.name.trim() && canonical.hasKnownName;
          return {
            ...d,
            barcode: clean,
            ...(shouldFillName
              ? {
                  name: canonical.name,
                  brand: d.brand || canonical.brand,
                  category: canonical.category,
                  unit: canonical.unit,
                  sell_price:
                    Number(d.sell_price || 0) <= 0 && canonical.suggestedPrice
                      ? String(canonical.suggestedPrice)
                      : d.sell_price,
                }
              : {}),
          };
        })
      );
      onNotify(
        canonical.hasKnownName
          ? `Scanned EAN: ${clean} — Linked (${canonical.name})`
          : `Scanned EAN: ${clean} — Linked to SKU row`
      );
    },
    [onNotify, resolveCanonicalProductForBarcode]
  );

  const handleDetectedBarcode = useCallback(
    async (rawCode: string) => {
      const clean = normalizeBarcode(rawCode) || rawCode.trim();
      const target = barcodeScannerState.target;
      const rowId = barcodeScannerState.rowId;
      setBarcodeScannerState((prev) => ({ ...prev, open: false }));
      if (!clean) return;

      playPosScanBeep();

      if (target === 'pos') {
        const match =
          skus.find((s) => normalizeBarcode(s.barcode) === clean) ||
          skus.find((s) => (s.barcode || '').toLowerCase() === clean.toLowerCase()) ||
          skus.find((s) => s.sku_code.toLowerCase() === clean.toLowerCase());

        if (!match) {
          onNotify(`No SKU linked to barcode ${clean}. Link it in Inventory first.`, 'err');
          return;
        }

        if (instantDeductOnScan) {
          await deductOneUnitFromBarcodeSale(match, clean);
          return;
        }

        addSkuToSaleCart(match);
        onNotify(`Scanned EAN: ${clean} — Added ${match.name}`);
        return;
      }

      if (target === 'inventory_row' && rowId) {
        linkBarcodeToInventoryRow(clean, rowId);
        return;
      }

      if (target === 'inventory_new') {
        const canonical = resolveCanonicalProductForBarcode(clean);
        const existing = skuDrafts.find(
          (d) => normalizeBarcode(d.barcode) === clean || d.barcode === clean
        );
        if (existing) {
          setSkuFilter(clean);
          onNotify(`Scanned EAN: ${clean} — Already linked to ${existing.name || existing.sku_code}`);
          return;
        }
        const etimsDef = getEtimsVerticalDefaults(canonical.category);
        setSkuDrafts((prev) => [
          {
            id: `new_${makeLocalId()}`,
            isNew: true,
            sku_code: `SKU-${String(prev.length + 1).padStart(3, '0')}`,
            barcode: clean,
            name: canonical.name,
            brand: canonical.brand,
            category: canonical.category,
            unit: canonical.unit,
            specs: '',
            item_mode: vertical.itemModes?.[0] || '',
            custom_fields: {},
            image_url: '',
            cost_price: '0',
            sell_price: canonical.suggestedPrice ? String(canonical.suggestedPrice) : '0',
            promo_price: '',
            promo_label: '',
            stock_safety_buffer: '',
            units_remaining: '1',
            initial_stock: 1,
            reorder_level: '5',
            published: true,
            contact_info: profile.contact_info || '',
            tax_ty_cd: etimsConfig.default_tax_ty_cd || etimsDef.defaultTaxTyCd,
            item_cls_cd: etimsDef.itemClsCd,
          },
          ...prev,
        ]);
        onNotify(
          canonical.hasKnownName
            ? `Scanned EAN: ${clean} — Added ${canonical.name} (click Save All Changes)`
            : `Scanned EAN: ${clean} — Added SKU row (enter name & Save)`
        );
      }
    },
    [
      addSkuToSaleCart,
      barcodeScannerState.rowId,
      barcodeScannerState.target,
      deductOneUnitFromBarcodeSale,
      instantDeductOnScan,
      linkBarcodeToInventoryRow,
      onNotify,
      profile.contact_info,
      resolveCanonicalProductForBarcode,
      skuDrafts,
      skus,
    ]
  );

  // Global USB / Bluetooth HID Hardware Barcode Scanner Listener (Windows POS & Android tablets)
  const hardwareScannerEnabled =
    (tab === 'sales' || tab === 'inventory') &&
    !barcodeScannerState.open &&
    !pinModalOpen &&
    !staffModalOpen &&
    !posModalOpen &&
    !eventPublishModalOpen &&
    !eventTicketsModalOpen &&
    !eventCostModalOpen &&
    !transportRouteModalOpen &&
    !shiftModalMode &&
    !editingSale &&
    !editingRestock;

  const handleHardwareBarcodeScan = useCallback(
    (
      rawCode: string,
      meta: { source: 'hid_wedge' | 'focused_input'; targetRowId?: string }
    ) => {
      const clean = normalizeBarcode(rawCode) || rawCode.trim();
      if (!clean) return;

      if (tab === 'sales' || isCashierLocked) {
        const match =
          skus.find((s) => normalizeBarcode(s.barcode) === clean) ||
          skus.find((s) => (s.barcode || '').toLowerCase() === clean.toLowerCase()) ||
          skus.find((s) => s.sku_code.toLowerCase() === clean.toLowerCase());

        if (!match) {
          onNotify(`Scanned EAN: ${clean} — No matching SKU found in store inventory`, 'err');
          return;
        }

        if (instantDeductOnScan) {
          void deductOneUnitFromBarcodeSale(match, clean);
          return;
        }

        addSkuToSaleCart(match);
        setScanInput('');
        onNotify(`Scanned EAN: ${clean} — Added ${match.name}`);
        return;
      }

      if (tab === 'inventory') {
        if (meta.targetRowId) {
          linkBarcodeToInventoryRow(clean, meta.targetRowId);
          return;
        }
        const canonical = resolveCanonicalProductForBarcode(clean);
        const existing = skuDrafts.find(
          (d) => normalizeBarcode(d.barcode) === clean || d.barcode === clean
        );
        if (existing) {
          setSkuFilter(clean);
          onNotify(`Scanned EAN: ${clean} — Found ${existing.name || existing.sku_code}`);
          return;
        }
        const etimsDef = getEtimsVerticalDefaults(canonical.category);
        setSkuDrafts((prev) => [
          {
            id: `new_${makeLocalId()}`,
            isNew: true,
            sku_code: `SKU-${String(prev.length + 1).padStart(3, '0')}`,
            barcode: clean,
            name: canonical.name,
            brand: canonical.brand,
            category: canonical.category,
            unit: canonical.unit,
            specs: '',
            item_mode: vertical.itemModes?.[0] || '',
            custom_fields: {},
            image_url: '',
            cost_price: '0',
            sell_price: canonical.suggestedPrice ? String(canonical.suggestedPrice) : '0',
            promo_price: '',
            promo_label: '',
            stock_safety_buffer: '',
            units_remaining: '1',
            initial_stock: 1,
            reorder_level: '5',
            published: true,
            contact_info: profile.contact_info || '',
            tax_ty_cd: etimsConfig.default_tax_ty_cd || etimsDef.defaultTaxTyCd,
            item_cls_cd: etimsDef.itemClsCd,
          },
          ...prev,
        ]);
        onNotify(
          canonical.hasKnownName
            ? `Scanned EAN: ${clean} — Added ${canonical.name} (click Save All Changes)`
            : `Scanned EAN: ${clean} — Added SKU row`
        );
      }
    },
    [
      addSkuToSaleCart,
      deductOneUnitFromBarcodeSale,
      instantDeductOnScan,
      isCashierLocked,
      linkBarcodeToInventoryRow,
      onNotify,
      profile.contact_info,
      resolveCanonicalProductForBarcode,
      skuDrafts,
      skus,
      tab,
    ]
  );

  useHardwareBarcodeScanner({
    enabled: hardwareScannerEnabled,
    onScan: handleHardwareBarcodeScan,
    maxCharIntervalMs: 45,
    minLength: 6,
  });

  // KRA eTIMS & Offline POS Sync helpers
  const dispatchVscuQueueItems = useCallback(
    async (queueItems: EtimsQueueItem[], cfg: EtimsVendorConfig) => {
      if (cfg.mode !== 'vscu' || !cfg.vscu_endpoint_url) {
        return [];
      }
      const pending = queueItems.filter((q) => q.status !== 'synced');
      if (pending.length === 0) return [];
      const endpointBase = cfg.vscu_endpoint_url.trim().replace(/\/+$/, '');
      const acks: Array<{
        queue_id?: string;
        receipt_id?: string;
        cur_rcpt_no?: number;
        tot_rcpt_no?: number;
        intrl_data?: string;
        rcpt_sign?: string;
        sdc_date_time?: string;
        sdc_id?: string;
        last_error?: string;
      }> = [];

      for (const item of pending) {
        try {
          const resp = await fetch(`${endpointBase}/saveTrnsSalesOsdc`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.payload),
          });
          const body = (await resp.json().catch(() => ({}))) as {
            resultCd?: string;
            resultMsg?: string;
            data?: {
              curRcptNo?: number;
              totRcptNo?: number;
              intrlData?: string;
              rcptSign?: string;
              sdcDateTime?: string;
            };
          };
          if (resp.ok && body.resultCd === '000' && body.data?.rcptSign) {
            acks.push({
              queue_id: item.id,
              receipt_id: item.receipt_id,
              cur_rcpt_no: Number(body.data.curRcptNo || item.invc_no),
              tot_rcpt_no: Number(body.data.totRcptNo || item.invc_no),
              intrl_data: body.data.intrlData,
              rcpt_sign: body.data.rcptSign,
              sdc_date_time: body.data.sdcDateTime,
              sdc_id: cfg.dvc_srl_no || 'VSCU-LOCAL',
            });
          } else {
            acks.push({
              queue_id: item.id,
              receipt_id: item.receipt_id,
              last_error: body.resultMsg || `VSCU HTTP ${resp.status}`,
            });
          }
        } catch (err) {
          acks.push({
            queue_id: item.id,
            receipt_id: item.receipt_id,
            last_error: err instanceof Error ? err.message : 'Local VSCU unreachable',
          });
        }
      }
      return acks;
    },
    []
  );

  const handleSaveEtimsConfig = async (payload: {
    mode: EtimsVendorConfig['mode'];
    tax_regime: EtimsVendorConfig['tax_regime'];
    tin: string;
    bhf_id?: string;
    dvc_srl_no?: string;
    env?: 'sandbox' | 'production';
    cmc_key?: string;
    clear_cmc_key?: boolean;
    vscu_endpoint_url?: string;
    default_tax_ty_cd?: KraTaxTypeCode;
    prices_tax_inclusive?: boolean;
    catering_or_levy_pct?: number;
    auto_fiscalize_pos?: boolean;
    category_tax_rules?: Record<string, CategoryTaxRule>;
    scheduled_tax_rules?: ScheduledTaxRule[];
  }) => {
    setSaving(true);
    try {
      const res = await api.saveEtimsConfig(session.token, payload);
      setEtimsConfig(res.etims_config);
      setEtimsQueue(res.etims_queue || []);
      onNotify(`Saved KRA eTIMS settings (${res.etims_config.mode.toUpperCase()})`);
    } finally {
      setSaving(false);
    }
  };

  const handleInitEtimsDevice = async (payload: {
    tin: string;
    bhf_id: string;
    dvc_srl_no: string;
    env: 'sandbox' | 'production';
  }) => {
    const res = await api.initEtimsDevice(session.token, payload);
    if (res.etims_config) {
      setEtimsConfig(res.etims_config);
    }
    onNotify(res.message, res.ok ? 'ok' : 'err');
    return res;
  };

  const handleTestEtimsConnection = async (payload: {
    mode: EtimsVendorConfig['mode'];
    tin: string;
    bhf_id: string;
    env: 'sandbox' | 'production';
    vscu_endpoint_url?: string;
  }) => {
    const res = await api.testEtimsConnection(session.token, payload);
    if (payload.mode === 'oscu') {
      onNotify(res.message, res.ok ? 'ok' : 'err');
    }
    return res;
  };

  const applyActivatedSubscriptionLicense = useCallback(
    (
      license: SignedOfflineLicense,
      tier: SubscriptionTierId,
      billing: 'monthly' | 'annual',
      serverNowMs?: number,
      entitlements?: BusinessEntitlementSummary | null
    ) => {
      setOfflineLicense(license);
      setSubscriptionTier(tier);
      setSubscriptionBilling(billing);
      if (entitlements) {
        setServerEntitlements(entitlements);
        setSubscriptionPaidUntil(entitlements.paid_until ?? null);
      } else if (license?.payload?.expires_at_ms) {
        setSubscriptionPaidUntil(new Date(license.payload.expires_at_ms).toISOString());
      }
      const nextLastSeen = updateMonotonicLastSeen(
        licenseLastSeenMsRef.current,
        serverNowMs || Date.now()
      );
      licenseLastSeenMsRef.current = nextLastSeen;
      setLicenseLastSeenMs(nextLastSeen);
      saveOfflineLicenseCache(session.uid, license);
      saveLicenseLastSeenMs(session.uid, nextLastSeen);
    },
    [session.uid]
  );

  const handleRefreshLicenseToken = async () => {
    setLicenseBusy(true);
    try {
      const res = await api.refreshBusinessLicense(session.token, {
        tier: subscriptionTier,
        billing: subscriptionBilling,
      });
      applyActivatedSubscriptionLicense(
        res.license,
        res.tier,
        res.billing,
        res.server_now_ms,
        res.entitlements
      );
      onNotify('Signed offline license refreshed (5-day grace window active)');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to refresh offline license', 'err');
    } finally {
      setLicenseBusy(false);
    }
  };

  const handleRefreshSubscriptionPayment = useCallback(
    async (paymentId: string) => {
      try {
        const res = await api.getBusinessSubscriptionPaymentStatus(session.token, paymentId);
        if (res.entitlements) {
          setServerEntitlements(res.entitlements);
          setSubscriptionPaidUntil(res.entitlements.paid_until ?? null);
        }
        if (res.payment) {
          setSubscriptionPayments((prev) => [
            res.payment,
            ...prev.filter((p) => p.id !== res.payment.id),
          ]);
        }
        if (res.payment.status === 'paid' && res.license) {
          if (subPollTimerRef.current) {
            window.clearInterval(subPollTimerRef.current);
            subPollTimerRef.current = null;
          }
          setSubPollingPaymentId(null);
          applyActivatedSubscriptionLicense(
            res.license,
            res.payment.tier,
            res.payment.billing,
            Date.now(),
            res.entitlements
          );
          setSubCheckoutTarget(null);
          const msg = `Subscription confirmed (${res.payment.mpesa_receipt || res.payment.reference || res.payment.method.toUpperCase()})! ${res.payment.tier.toUpperCase()} plan is active.`;
          setSubCheckoutNotice({ tone: 'ok', text: msg });
          onNotify(msg);
          return true;
        }
        if (res.payment.status === 'failed' || res.payment.status === 'cancelled') {
          if (subPollTimerRef.current) {
            window.clearInterval(subPollTimerRef.current);
            subPollTimerRef.current = null;
          }
          setSubPollingPaymentId(null);
          setSubCheckoutNotice({
            tone: 'err',
            text: res.payment.notes || 'Payment request was cancelled or rejected.',
          });
          return true;
        }
      } catch {
        // ignore transient poll failures
      }
      return false;
    },
    [applyActivatedSubscriptionLicense, onNotify, session.token]
  );

  const startSubscriptionPaymentPolling = useCallback(
    (paymentId: string) => {
      if (subPollTimerRef.current) {
        window.clearInterval(subPollTimerRef.current);
      }
      setSubPollingPaymentId(paymentId);
      let attempts = 0;
      subPollTimerRef.current = window.setInterval(async () => {
        attempts += 1;
        const done = await handleRefreshSubscriptionPayment(paymentId);
        if (done) return;
        if (attempts >= 30) {
          if (subPollTimerRef.current) {
            window.clearInterval(subPollTimerRef.current);
            subPollTimerRef.current = null;
          }
          setSubPollingPaymentId(null);
          setSubCheckoutNotice({
            tone: 'warn',
            text: 'Waiting for M-Pesa callback confirmation. Click "Check Status" below once you enter your PIN.',
          });
        }
      }, 3000);
    },
    [handleRefreshSubscriptionPayment]
  );

  const handleCheckoutSubscription = async (
    targetTier: SubscriptionTierId,
    billing: 'monthly' | 'annual'
  ) => {
    if (isStoreApp) {
      setSubCheckoutNotice({
        tone: 'warn',
        text: 'To comply with Google Play & Microsoft Store billing policies, Maze® Business subscriptions are paid on the Maze® Web Dashboard.',
      });
      return;
    }
    if (subPayMethod === 'mpesa_stk' && !subPhone.trim()) {
      setSubCheckoutNotice({
        tone: 'err',
        text: 'Enter your Safaricom M-Pesa phone number (e.g. 0712 345 678) for STK Push.',
      });
      return;
    }
    setLicenseBusy(true);
    setSubCheckoutNotice(null);
    try {
      const res = await api.checkoutBusinessSubscription(session.token, {
        tier: targetTier,
        billing,
        method: subPayMethod,
        ...(subPayMethod === 'mpesa_stk' ? { phone: subPhone.trim() } : {}),
        ...(subPayMethod !== 'mpesa_stk' && subReference.trim()
          ? { reference: subReference.trim() }
          : {}),
        ...(subNotes.trim() ? { notes: subNotes.trim() } : {}),
        source_platform: appPlatform,
      });
      if (res.entitlements) {
        setServerEntitlements(res.entitlements);
      }
      if (res.payment) {
        const pay = res.payment;
        setSubscriptionPayments((prev) => [pay, ...prev.filter((p) => p.id !== pay.id)]);
      }
      if (res.pending && res.payment) {
        setSubCheckoutNotice({
          tone: subPayMethod === 'mpesa_stk' ? 'warn' : 'ok',
          text:
            res.customer_message ||
            (subPayMethod === 'mpesa_stk'
              ? `M-Pesa STK Push sent for KES ${formatMoney(res.amount_kes)}. Enter your PIN on phone ${subPhone.trim()}.`
              : `Submitted ${subPayMethod.replace('_', ' ')} invoice for KES ${formatMoney(res.amount_kes)}. Waiting for Admin confirmation.`),
        });
        if (subPayMethod === 'mpesa_stk') {
          startSubscriptionPaymentPolling(res.payment.id);
        } else {
          setSubReference('');
          setSubNotes('');
          setSubCheckoutTarget(null);
        }
        onNotify(
          subPayMethod === 'mpesa_stk'
            ? 'M-Pesa STK prompt sent — enter PIN to activate plan'
            : 'Subscription invoice submitted for Admin approval'
        );
      } else if (res.license) {
        applyActivatedSubscriptionLicense(
          res.license,
          res.tier,
          res.billing,
          res.server_now_ms,
          res.entitlements
        );
        setSubCheckoutTarget(null);
        const okText = `Activated ${targetTier.toUpperCase()} (${billing}) license · KES ${formatMoney(res.amount_kes)}`;
        setSubCheckoutNotice({ tone: 'ok', text: okText });
        onNotify(okText);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Subscription checkout failed';
      setSubCheckoutNotice({ tone: 'err', text: msg });
      onNotify(msg, 'err');
    } finally {
      setLicenseBusy(false);
    }
  };

  const handleCheckoutEtimsAddon = async () => {
    if (isStoreApp) {
      setSubCheckoutNotice({
        tone: 'warn',
        text: 'Manage your KRA eTIMS Add-on billing on the Maze® Web Dashboard, then tap "Refresh License" here.',
      });
      return;
    }
    if (etimsAddonPayMethod === 'mpesa_stk' && !etimsAddonPhone.trim()) {
      setSubCheckoutNotice({
        tone: 'err',
        text: 'Enter your Safaricom M-Pesa phone number (e.g. 0712 345 678) for the eTIMS Add-on STK Push.',
      });
      return;
    }
    setEtimsAddonBusy(true);
    setSubCheckoutNotice(null);
    try {
      const res = await api.checkoutEtimsAddon(session.token, {
        billing: etimsAddonBilling,
        method: etimsAddonPayMethod,
        ...(etimsAddonPayMethod === 'mpesa_stk' ? { phone: etimsAddonPhone.trim() } : {}),
        ...(etimsAddonPayMethod !== 'mpesa_stk' && etimsAddonRef.trim()
          ? { reference: etimsAddonRef.trim() }
          : {}),
        ...(etimsAddonNotes.trim() ? { notes: etimsAddonNotes.trim() } : {}),
        source_platform: appPlatform,
      });
      if (res.entitlements) {
        setServerEntitlements(res.entitlements);
      }
      if (res.payment) {
        const pay = res.payment;
        setSubscriptionPayments((prev) => [pay, ...prev.filter((p) => p.id !== pay.id)]);
      }
      if (res.pending && res.payment) {
        setSubCheckoutNotice({
          tone: etimsAddonPayMethod === 'mpesa_stk' ? 'warn' : 'ok',
          text:
            res.customer_message ||
            `Submitted eTIMS Add-on (${etimsAddonBilling}) invoice for KES ${formatMoney(res.amount_kes)}.`,
        });
        if (etimsAddonPayMethod === 'mpesa_stk') {
          startSubscriptionPaymentPolling(res.payment.id);
        } else {
          setEtimsAddonRef('');
          setEtimsAddonNotes('');
          setEtimsAddonOpen(false);
        }
        onNotify(
          etimsAddonPayMethod === 'mpesa_stk'
            ? 'M-Pesa STK sent for eTIMS Add-on — enter PIN to unlock'
            : 'eTIMS Add-on invoice submitted for Admin approval'
        );
      } else {
        setEtimsAddonOpen(false);
        const okText = res.already_included
          ? 'KRA eTIMS is already included in your current plan!'
          : `KRA eTIMS Add-on activated (${etimsAddonBilling}) · KES ${formatMoney(res.amount_kes)}`;
        setSubCheckoutNotice({ tone: 'ok', text: okText });
        onNotify(okText);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'KRA eTIMS Add-on checkout failed';
      setSubCheckoutNotice({ tone: 'err', text: msg });
      onNotify(msg, 'err');
    } finally {
      setEtimsAddonBusy(false);
    }
  };

  const handleFlushCompactBatchSync = async () => {
    if (offlinePosBatches.length === 0) {
      onNotify('No queued offline POS batches to compress and sync.');
      return;
    }
    setBatchSyncBusy(true);
    try {
      const remaining: OfflinePosBatch[] = [];
      let syncedTotal = 0;
      for (const batch of offlinePosBatches) {
        const receiptNo = `MZ-B-${Date.now().toString(36).toUpperCase().slice(-5)}`;
        const toPmCode = (pm: unknown): string => {
          if (pm === 'mpesa') return 'm';
          if (pm === 'card') return 'k';
          if (pm === 'bank_transfer') return 'b';
          if (pm === 'credit') return 'r';
          if (pm === 'wallet_qr') return 'w';
          if (pm === 'split') return 's';
          return 'c';
        };
        const lines = batch.items.map((it) => {
          const skuId = String(it.sku_id || '');
          const sku = skus.find((s) => s.id === skuId);
          const qty = Math.max(0.01, Number(it.qty || 1));
          const unitPrice = Number(it.unit_price || sku?.sell_price || 0);
          return {
            s: skuId,
            q: qty,
            p: unitPrice,
            m: toPmCode(it.payment_method),
            r: receiptNo,
          };
        });
        const compactPayload: CompactBatchPayload = {
          batch_id: `compact_${batch.id || Date.now().toString(36)}`,
          business_date: batch.date || todayIsoDate(),
          branch_id: 'main',
          lines,
        };
        try {
          const payloadGzB64 = await gzipCompressJsonBase64(compactPayload);
          const res = await businessStore.submitCompactSalesBatch(session.token, {
            payload_gz_b64: payloadGzB64,
          });
          if (res.skus) {
            setSkus(res.skus);
            setSkuDrafts(res.skus.map(toSkuDraft));
          }
          if (res.sales) setSales(res.sales);
          syncedTotal += 1;
        } catch {
          remaining.push(batch);
        }
      }
      setOfflinePosBatches(remaining);
      saveOfflinePosSalesQueue(session.uid, remaining);
      if (syncedTotal > 0) {
        await onRefreshVendorMarket();
        onNotify(`Gzipped & synced ${syncedTotal} compact POS batch(es) to D1`);
      } else {
        onNotify('Compact batch sync failed — check network connection.', 'err');
      }
    } finally {
      setBatchSyncBusy(false);
    }
  };

  const handleExportMazeBackup = async () => {
    if (backupPassword.trim().length < 6) {
      onNotify('Enter an archive password of at least 6 characters.', 'err');
      return;
    }
    setBackupBusy(true);
    try {
      const snapshot = {
        profile,
        skus,
        restocks,
        sales,
        etims_config: etimsConfig,
        exported_at: new Date().toISOString(),
      };
      const envelope = await encryptMazeBackup(snapshot, backupPassword, {
        shop_name: profile.shop_name || session.username,
        sku_count: skus.length,
        sales_count: sales.length,
        restock_count: restocks.length,
      });
      const blob = new Blob([JSON.stringify(envelope, null, 2)], {
        type: 'application/json;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(profile.shop_name || session.username || 'maze')
        .replace(/[^a-z0-9]+/gi, '-')
        .toLowerCase()}-${todayIsoDate()}.mazebackup`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupModalMode(null);
      setBackupPassword('');
      onNotify(`Encrypted .mazebackup downloaded (${skus.length} SKUs, ${sales.length} sales)`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create encrypted backup', 'err');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportMazeBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!backupPassword.trim()) {
      onNotify('Enter the backup decryption password first.', 'err');
      return;
    }
    setBackupBusy(true);
    try {
      const text = await file.text();
      const { data } = await decryptMazeBackup<{
        skus?: VendorSku[];
        etims_config?: EtimsVendorConfig;
      }>(text, backupPassword);
      const restoredSkus = Array.isArray(data?.skus) ? data.skus : [];
      if (restoredSkus.length > 0 && locationComplete) {
        const res = await businessStore.bulkSaveSkus(session.token, restoredSkus, []);
        if (res.skus) {
          setSkus(res.skus);
          setSkuDrafts(res.skus.map(toSkuDraft));
        }
      } else if (restoredSkus.length > 0) {
        setSkus(restoredSkus);
        setSkuDrafts(restoredSkus.map(toSkuDraft));
      }
      setBackupModalMode(null);
      setBackupPassword('');
      onNotify(`Decrypted & restored ${restoredSkus.length} SKU(s) from .mazebackup`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not decrypt backup file', 'err');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSaveDarajaConfig = async (payload: {
    enabled?: boolean;
    env?: DarajaEnv;
    shortcode_type?: DarajaShortcodeType;
    shortcode?: string;
    store_shortcode?: string;
    account_reference_prefix?: string;
    static_qr_image_url?: string;
    consumer_key?: string;
    consumer_secret?: string;
    passkey?: string;
    clear_credentials?: boolean;
  }) => {
    setSaving(true);
    try {
      const res = await api.saveMerchantDarajaConfig(session.token, payload);
      setDarajaConfig(res.config);
      if (res.config.shortcode) {
        setProfile((p) => ({ ...p, mpesa_till_or_paybill: res.config.shortcode }));
      }
      onNotify(
        res.config.enabled
          ? `Shop M-Pesa Daraja STK Push enabled (${res.config.shortcode})`
          : 'Saved shop M-Pesa Till / QR settings'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRefreshStkStatus = useCallback(
    async (checkoutId: string, silent = false) => {
      try {
        const res = await api.getShopStkStatus(session.token, checkoutId);
        setStkAttempt(res.attempt);
        if (res.attempt.status === 'completed') {
          if (stkPollTimerRef.current) {
            window.clearInterval(stkPollTimerRef.current);
            stkPollTimerRef.current = null;
          }
          setSalePaymentProvider('M-Pesa STK');
          if (res.attempt.mpesa_receipt) {
            setSalePaymentReference(res.attempt.mpesa_receipt);
          }
          onNotify(
            `M-Pesa payment received${res.attempt.mpesa_receipt ? ` (${res.attempt.mpesa_receipt})` : ''}! Ready to complete sale.`
          );
        } else if (res.attempt.status === 'failed') {
          if (stkPollTimerRef.current) {
            window.clearInterval(stkPollTimerRef.current);
            stkPollTimerRef.current = null;
          }
          if (!silent) {
            onNotify(res.attempt.result_desc || 'Customer cancelled or declined STK Push', 'err');
          }
        }
      } catch {
        // ignore transient poll errors
      }
    },
    [onNotify, session.token]
  );

  const handleSendPosStkPush = async (amount: number) => {
    if (!stkCustomerPhone.trim()) {
      onNotify('Enter customer M-Pesa phone number (e.g. 0712345678).', 'err');
      return;
    }
    if (amount <= 0) {
      onNotify('Add at least one item to the POS cart first.', 'err');
      return;
    }
    setStkLoading(true);
    try {
      const refHint = salePaymentReference.trim() || `POS-${Date.now().toString(36).toUpperCase().slice(-5)}`;
      const res = await api.initiateShopStkPush(session.token, {
        phone: stkCustomerPhone.trim(),
        amount,
        reference: refHint,
      });
      setStkAttempt(res.attempt);
      onNotify(res.customer_message || 'STK Push sent to customer phone');
      if (stkPollTimerRef.current) {
        window.clearInterval(stkPollTimerRef.current);
      }
      let checks = 0;
      stkPollTimerRef.current = window.setInterval(() => {
        checks += 1;
        void handleRefreshStkStatus(res.attempt.checkout_request_id, true);
        if (checks >= 20 && stkPollTimerRef.current) {
          window.clearInterval(stkPollTimerRef.current);
          stkPollTimerRef.current = null;
        }
      }, 3000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to trigger shop STK Push', 'err');
    } finally {
      setStkLoading(false);
    }
  };

  const handleGeneratePosQr = async (amount: number) => {
    setQrLoading(true);
    try {
      const res = await api.generateShopMpesaQr(session.token, {
        amount: Math.max(0, amount),
        reference: salePaymentReference.trim() || undefined,
      });
      setPosQrResult(res.qr);
      onNotify(
        res.qr.mode === 'dynamic'
          ? 'Generated dynamic Safaricom M-Pesa QR'
          : 'Generated shop Scan-to-Pay CBK KE-QR'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to generate M-Pesa QR', 'err');
    } finally {
      setQrLoading(false);
    }
  };

  const saleCartSummary = useMemo(() => {
    const valid = saleRows.filter((r) => r.sku_id && Number(r.qty) > 0);
    const calcs = valid.map((r) => {
      const sku = skus.find((s) => s.id === r.sku_id);
      const resolved = resolvePosCartLinePricing({
        sku,
        bundle: sku ? itemModelBySku[sku.id] : null,
        capabilities: vertical.capabilities,
        variant_id: r.variant_id,
        sell_unit: r.sell_unit,
        serial_no: r.serial_no,
        batch_no: r.batch_no,
        qty: Math.max(0, Number(r.qty || 0)),
        unit_price_override_kes: r.unit_price !== '' ? Math.max(0, Number(r.unit_price)) : null,
        as_of_date: saleDate,
      });
      const taxTyCd = effectiveTaxTypeForSku(
        sku,
        etimsConfig.tax_regime,
        etimsConfig.default_tax_ty_cd,
        etimsConfig,
        saleDate
      );
      return calculateEtimsLineTax({
        qty: Math.max(0, Number(r.qty || 0)),
        unitPrice: resolved.sell_unit_price_kes,
        taxTyCd,
        taxInclusive: etimsConfig.prices_tax_inclusive !== false,
      });
    });
    return {
      itemCount: valid.length,
      totals: calculateEtimsReceiptTotals(calcs),
    };
  }, [etimsConfig, itemModelBySku, saleDate, saleRows, skus, vertical.capabilities]);

  const saleDraftTotal = saleCartSummary.totals.totAmt;

  const applyC2bPaymentToCheckout = useCallback(
    (tx: C2bPoolTransaction, autoMatched = false) => {
      const targetTotal = Math.round(saleDraftTotal * 100) / 100;
      const payerLabel = tx.payer_name || tx.msisdn || undefined;
      setC2bVerifiedLock({ transId: tx.trans_id, amount: tx.amount, payer: payerLabel });
      setSalePaymentReference(tx.trans_id);

      if (targetTotal > 0 && tx.amount < targetTotal - 0.5) {
        const remaining = Math.max(0, Math.round((targetTotal - tx.amount) * 100) / 100);
        setSalePaymentMethod('split');
        setSalePaymentProvider('M-Pesa C2B + Split');
        setSplitMpesa(String(tx.amount));
        const otherSum =
          Math.max(0, Number(splitCard || 0)) +
          Math.max(0, Number(splitWallet || 0)) +
          Math.max(0, Number(splitBank || 0));
        if (otherSum <= 0) {
          setSplitCash(String(remaining));
        }
        onNotify(
          `Matched KES ${formatMoney(tx.amount)} (${tx.trans_id}) — switched to Split for remaining ${formatMoney(remaining)}.`
        );
      } else {
        setSalePaymentProvider((prev) =>
          prev && salePaymentMethod === 'wallet_qr' ? `${prev} (C2B Verified)` : 'M-Pesa C2B Verified'
        );
        if (salePaymentMethod === 'split') {
          setSplitMpesa(String(tx.amount));
        }
        if (autoMatched) {
          playPosScanBeep();
        }
        onNotify(
          `M-Pesa payment verified${payerLabel ? ` from ${payerLabel}` : ''} (${tx.trans_id} · ${formatMoney(tx.amount)})`
        );
      }
    },
    [onNotify, saleDraftTotal, salePaymentMethod, splitBank, splitCard, splitWallet]
  );

  const fetchUnclaimedC2bPool = useCallback(
    async (allowAutoMatch = false) => {
      if (!isOnline) return;
      try {
        const res = await api.getUnclaimedMpesaC2b(session.token);
        const rows = (res.transactions || []).filter((tx) => tx.status === 'UNCLAIMED');
        setUnclaimedC2bPool(rows);
        if (allowAutoMatch && !c2bVerifiedLock && saleDraftTotal > 0) {
          const refHint = salePaymentReferenceRef.current.trim().toUpperCase();
          const nowMs = Date.now();
          const match = rows.find((tx) => {
            if (Math.abs(tx.amount - saleDraftTotal) > 0.5) return false;
            if (refHint && tx.bill_ref && tx.bill_ref.toUpperCase() === refHint) return true;
            const ageMs = nowMs - new Date(tx.received_at).getTime();
            return ageMs >= 0 && ageMs <= 90_000;
          });
          if (match) {
            applyC2bPaymentToCheckout(match, true);
          }
        }
      } catch {
        // ignore transient polling failure
      }
    },
    [applyC2bPaymentToCheckout, c2bVerifiedLock, isOnline, saleDraftTotal, session.token]
  );

  const handleSimulateSandboxC2b = async (amountOverride?: number) => {
    const amt = Math.round((amountOverride ?? saleDraftTotal) * 100) / 100;
    if (amt <= 0) {
      onNotify('Add items to cart first to simulate a C2B payment.', 'err');
      return;
    }
    setC2bSimulating(true);
    try {
      const res = await api.simulateSandboxC2b(session.token, {
        amount: amt,
        bill_ref: salePaymentReference.trim() || `POS-${Date.now().toString(36).slice(-4).toUpperCase()}`,
      });
      await fetchUnclaimedC2bPool(false);
      if (res.transaction) {
        applyC2bPaymentToCheckout(res.transaction, true);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to simulate C2B payment', 'err');
    } finally {
      setC2bSimulating(false);
    }
  };

  const activeCardTerminals = useMemo(() => {
    const list = (cardEcrConfig.terminals || []).filter((t) => t.active !== false);
    return list.length > 0 ? list : defaultCardTerminals();
  }, [cardEcrConfig.terminals]);

  const activeCardTerminal = useMemo(
    () =>
      activeCardTerminals.find((t) => t.id === selectedCardTerminalId) ||
      activeCardTerminals.find((t) => t.id === cardEcrConfig.default_terminal_id) ||
      activeCardTerminals[0],
    [activeCardTerminals, cardEcrConfig.default_terminal_id, selectedCardTerminalId]
  );

  const effectiveCardMode: CardTerminalMode =
    cardEcrModeOverride === 'manual' ? 'manual' : activeCardTerminal?.mode || 'manual';

  useEffect(() => {
    if (salePaymentMethod !== 'card') return;
    setSalePaymentProvider(formatCardPaymentProvider(cardAcquirer, cardScheme));
    setSalePaymentReference(formatCardPaymentReference(cardRrn, cardLast4));
  }, [cardAcquirer, cardLast4, cardRrn, cardScheme, salePaymentMethod]);

  useEffect(() => {
    if (salePaymentMethod === 'card' && effectiveCardMode === 'manual') {
      const timer = window.setTimeout(() => {
        cardRrnInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [effectiveCardMode, salePaymentMethod, selectedCardTerminalId]);

  const handleSaveCardEcrConfig = async (payload: {
    default_terminal_id?: string;
    terminals?: CardTerminalProfile[];
    cloud_provider?: CloudEcrProviderId;
    cloud_env?: DarajaEnv;
    cloud_endpoint_url?: string;
    local_bridge_url?: string;
    auto_complete_on_approval?: boolean;
    api_key?: string;
    api_secret?: string;
    clear_credentials?: boolean;
  }) => {
    setSaving(true);
    try {
      const res = await api.saveMerchantCardEcrConfig(session.token, payload);
      setCardEcrConfig(res.config);
      const activeTerms = (res.config.terminals || []).filter((t) => t.active !== false);
      const defTerm =
        activeTerms.find((t) => t.id === res.config.default_terminal_id) || activeTerms[0];
      if (defTerm) {
        setSelectedCardTerminalId(defTerm.id);
        setCardAcquirer(defTerm.acquirer_bank);
        setCardScheme(defTerm.default_scheme || 'Visa');
      }
      setCardEcrModeOverride(null);
    } finally {
      setSaving(false);
    }
  };

  const handleSyncEtimsQueue = async () => {
    setSaving(true);
    try {
      const vscuAcks =
        etimsConfig.mode === 'vscu'
          ? await dispatchVscuQueueItems(etimsQueue, etimsConfig)
          : [];
      const res = await api.syncEtimsQueue(
        session.token,
        vscuAcks.length > 0 ? { vscu_acks: vscuAcks } : {}
      );
      setSales(res.sales || []);
      setEtimsConfig(res.etims_config);
      setEtimsQueue(res.etims_queue || []);
      onNotify(
        `eTIMS Queue: ${res.synced} fiscalized${res.failed > 0 ? `, ${res.failed} pending/retry` : ''}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to sync eTIMS queue', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleFiscalizeReceipt = async (receiptId: string) => {
    setSaving(true);
    try {
      const res = await api.fiscalizeReceipt(session.token, { receipt_id: receiptId });
      let latestSales = res.sales || [];
      let latestConfig = res.etims_config;
      let latestQueue = res.etims_queue || [];
      if (latestConfig.mode === 'vscu') {
        const acks = await dispatchVscuQueueItems(
          latestQueue.filter((q) => q.receipt_id === receiptId),
          latestConfig
        );
        if (acks.length > 0) {
          const syncRes = await api.syncEtimsQueue(session.token, { vscu_acks: acks });
          latestSales = syncRes.sales || latestSales;
          latestConfig = syncRes.etims_config;
          latestQueue = syncRes.etims_queue || latestQueue;
        }
      }
      setSales(latestSales);
      setEtimsConfig(latestConfig);
      setEtimsQueue(latestQueue);
      const matched = latestSales.filter((s) => s.receipt_id === receiptId);
      if (matched.length > 0) {
        setReceiptData((prev) =>
          prev && prev.receiptId === receiptId ? { ...prev, etims: matched[0].etims } : prev
        );
      }
      onNotify('Receipt sent to KRA eTIMS');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to fiscalize receipt', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitCreditNote = async (payload: {
    receipt_id: string;
    rfd_rsn_cd: KraRefundReasonCode;
    reason: string;
    refund_payment_method?: SalePaymentMethod;
    items?: Array<{ sale_id?: string; sku_id?: string; qty: number }>;
  }) => {
    setSaving(true);
    try {
      const res = await api.issueEtimsCreditNote(
        session.token,
        {
          ...payload,
          ...(activeApprovalId ? { approval_id: activeApprovalId } : {}),
        },
        staffActorHeaders
      );
      setActiveApprovalId(null);
      const updatedSkus = res.skus || [];
      setSkus(updatedSkus);
      setSkuDrafts(updatedSkus.map(toSkuDraft));
      setSales(res.sales || []);
      setEtimsConfig(res.etims_config);
      setEtimsQueue(res.etims_queue || []);
      await onRefreshVendorMarket();
      api.fetchEvents().then((ev) => setEvents(ev.events || [])).catch(() => {});
      const cnSales = (res.sales || []).filter(
        (s) => s.receipt_id === res.credit_note_receipt_id
      );
      if (cnSales.length > 0) {
        openReceiptForSale(cnSales[0], res.sales || [], updatedSkus);
      }
      onNotify(
        res.refund_restocked === false
          ? 'KRA Credit Note issued (damaged/wasted — stock not restocked)'
          : 'KRA Credit Note issued and stock restored'
      );
    } catch (err) {
      if (err instanceof ApiHttpError && err.code === 'APPROVAL_REQUIRED') {
        setPendingApprovalCount((c) => c + 1);
      }
      onNotify(err instanceof Error ? err.message : 'Failed to issue credit note', 'err');
      throw err;
    } finally {
      setSaving(false);
    }
  };

  const handleIssueCreditNote = async (receiptId: string, reason: string) => {
    await handleSubmitCreditNote({
      receipt_id: receiptId,
      rfd_rsn_cd: '06',
      reason,
    });
  };

  const handleSyncOfflinePosBatches = useCallback(
    async (silent = false) => {
      const currentBatches = offlinePosBatchesRef.current;
      if (currentBatches.length === 0) return;
      if (!silent) setSaving(true);
      const remaining: OfflinePosBatch[] = [];
      let syncedCount = 0;
      let maxAttempts = 0;
      try {
        // Chronological FIFO order (oldest offline receipt first) for KRA invoice sequencing
        const orderedBatches = [...currentBatches].reverse();
        const nowMs = Date.now();
        for (const batch of orderedBatches) {
          if (silent && !isRetryDue(batch, nowMs)) {
            remaining.unshift(batch);
            continue;
          }
          try {
            const batchUuid = batch.sale_uuid || batch.id || generateSaleUuid();
            const stampedItems = batch.items.map((item) => ({
              ...item,
              sale_uuid: String(item.sale_uuid || batchUuid),
              capture_mode: (item.capture_mode as SaleCaptureMode | undefined) || 'OFFLINE_MANUAL',
            }));
            const res = await businessStore.recordVendorSales(
              session.token,
              stampedItems as Parameters<typeof businessStore.recordVendorSales>[1],
              batch.date
            );
            const updatedSkus = res.skus || [];
            setSkus(updatedSkus);
            setSkuDrafts(updatedSkus.map(toSkuDraft));
            setSales(res.sales || []);
            if (res.etims_config) setEtimsConfig(res.etims_config);
            if (res.etims_queue) setEtimsQueue(res.etims_queue);
            markOfflineReceiptSynced(session.uid, batch.id);
            syncedCount += 1;
          } catch (err) {
            const nextAttempts = (batch.attempts || 0) + 1;
            maxAttempts = Math.max(maxAttempts, nextAttempts);
            remaining.unshift({
              ...batch,
              status: 'failed',
              attempts: nextAttempts,
              next_retry_at: computeNextRetryAtIso(Date.now(), nextAttempts),
              last_error: err instanceof Error ? err.message : 'Sync pending',
            });
          }
        }
        if (syncedCount > 0) {
          lastOfflineSyncFailRef.current = 0;
          const syncedAt = new Date().toISOString();
          recordOfflineSyncSuccess(session.uid, syncedAt);
          setOfflinePosBatches(remaining);
          saveOfflinePosSalesQueue(session.uid, remaining);
          void api
            .heartbeatPosDevice(session.token, {
              device_id: registeredDevice.device_id,
              last_sync_at: syncedAt,
            })
            .catch(() => undefined);
          await onRefreshVendorMarket();
          onNotify(`Synced ${syncedCount} offline POS checkout(s) to server`);
        } else {
          lastOfflineSyncFailRef.current = Date.now() + computeOfflineBackoffMs(maxAttempts) - 30_000;
          setOfflinePosBatches(remaining);
          saveOfflinePosSalesQueue(session.uid, remaining);
          if (!silent) {
            onNotify('Could not sync offline checkouts yet — check connection.', 'err');
          }
        }
      } finally {
        if (!silent) setSaving(false);
      }
    },
    [onNotify, onRefreshVendorMarket, registeredDevice.device_id, session.token, session.uid]
  );

  // Background C2B pool polling when QR / M-Pesa checkout is active
  useEffect(() => {
    if (
      !isOnline ||
      saleDraftTotal <= 0 ||
      c2bVerifiedLock ||
      (salePaymentMethod !== 'wallet_qr' && salePaymentMethod !== 'mpesa' && !qrDisplayModalOpen)
    ) {
      return;
    }
    void fetchUnclaimedC2bPool(true);
    const timer = window.setInterval(() => {
      void fetchUnclaimedC2bPool(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [c2bVerifiedLock, fetchUnclaimedC2bPool, isOnline, qrDisplayModalOpen, saleDraftTotal, salePaymentMethod]);

  // Automatic background offline POS sync when connection returns
  useEffect(() => {
    if (!isOnline || offlinePosBatches.length === 0 || autoSyncInFlightRef.current) return;
    if (Date.now() - lastOfflineSyncFailRef.current < 30_000) return;
    autoSyncInFlightRef.current = true;
    void handleSyncOfflinePosBatches(true).finally(() => {
      autoSyncInFlightRef.current = false;
    });
  }, [handleSyncOfflinePosBatches, isOnline, offlinePosBatches.length]);

  useEffect(() => {
    const onBrowserOnline = () => {
      if (offlinePosBatchesRef.current.length > 0 && !autoSyncInFlightRef.current) {
        autoSyncInFlightRef.current = true;
        void handleSyncOfflinePosBatches(true).finally(() => {
          autoSyncInFlightRef.current = false;
        });
      }
    };
    window.addEventListener('online', onBrowserOnline);
    return () => window.removeEventListener('online', onBrowserOnline);
  }, [handleSyncOfflinePosBatches]);

  // Multi-item Sale handler (Combined 1-Receipt Checkout + 7 Kenya Payment Channels + Offline Queue)

  const buildPaymentQrPayload = useCallback(
    (amount: number, refHint?: string) => {
      const till =
        darajaConfig.shortcode?.trim() ||
        profile.mpesa_till_or_paybill?.trim() ||
        profile.contact_info?.trim() ||
        '000000';
      return buildCbkKeQrPayload({
        shortcode: till,
        shortcodeType: darajaConfig.shortcode_type || 'till',
        shopName: profile.shop_name || session.username,
        city: profile.town || profile.county || 'Nairobi',
        amount,
        reference: refHint,
      });
    },
    [
      darajaConfig.shortcode,
      darajaConfig.shortcode_type,
      profile.contact_info,
      profile.county,
      profile.mpesa_till_or_paybill,
      profile.shop_name,
      profile.town,
      session.username,
    ]
  );

  const buildReceiptForSale = useCallback(
    (s: VendorSale, overrideSales?: VendorSale[], overrideSkus?: VendorSku[]): PosReceiptData => {
      const sourceSales = overrideSales || sales;
      const sourceSkus = overrideSkus || skus;
      const grouped = s.receipt_id
        ? sourceSales.filter((row) => row.receipt_id === s.receipt_id)
        : [s];
      const rows = grouped.length > 0 ? grouped : [s];
      const primary = rows[0];
      const payMethod = primary.payment_method || (primary.channel === 'pos' ? 'mpesa' : 'cash');
      const totalAmt = rows.reduce((acc, row) => acc + Number(row.total || 0), 0);
      const totalTaxable = rows.reduce(
        (acc, row) => acc + Number(row.taxable_amount ?? row.total ?? 0),
        0
      );
      const totalTax = rows.reduce((acc, row) => acc + Number(row.tax_amount ?? 0), 0);
      const sumField = (key: 'cash_amount' | 'mpesa_amount' | 'card_amount' | 'wallet_amount' | 'bank_amount') =>
        rows.reduce((acc, row) => acc + Number(row[key] || 0), 0);

      return {
        receiptId: primary.receipt_id,
        receiptNo: primary.receipt_no || primary.id.toUpperCase().slice(0, 10),
        date: primary.date,
        shopName: profile.shop_name || session.username,
        shopPhone: profile.contact_info || undefined,
        kraPin: etimsConfig.tin || profile.kra_pin || undefined,
        location: [
          profile.exact_location,
          profile.town,
          profile.county ? `${profile.county} County` : '',
        ]
          .filter(Boolean)
          .join(', '),
        cashierName: primary.cashier_name || session.username,
        paymentMethod: payMethod,
        captureMode: primary.capture_mode,
        paymentProvider: primary.payment_provider,
        paymentReference: primary.payment_reference,
        bankRail: primary.bank_rail,
        settlementStatus: primary.settlement_status,
        customerName: primary.customer_name,
        customerPhone: primary.customer_phone,
        creditDueDate: primary.credit_due_date,
        customerKraPin: primary.customer_kra_pin,
        cashAmount: payMethod === 'split' ? sumField('cash_amount') : primary.cash_amount,
        mpesaAmount: payMethod === 'split' ? sumField('mpesa_amount') : primary.mpesa_amount,
        cardAmount: payMethod === 'split' ? sumField('card_amount') : primary.card_amount,
        walletAmount: payMethod === 'split' ? sumField('wallet_amount') : primary.wallet_amount,
        bankAmount: payMethod === 'split' ? sumField('bank_amount') : primary.bank_amount,
        total: Math.round(totalAmt * 100) / 100,
        taxableAmount: Math.round(totalTaxable * 100) / 100,
        taxAmount: Math.round(totalTax * 100) / 100,
        rcptTyCd: primary.rcpt_ty_cd || primary.etims?.rcpt_ty_cd || 'S',
        rfdRsnCd: primary.rfd_rsn_cd || primary.etims?.rfd_rsn_cd,
        orgInvcNo: primary.etims?.org_invc_no,
        refundRestocked: primary.refund_restocked,
        etims: primary.etims,
        paymentQrPayload:
          payMethod === 'wallet_qr'
            ? buildPaymentQrPayload(Math.abs(totalAmt), primary.payment_reference)
            : undefined,
        lines: rows.map((row) => {
          const sku = sourceSkus.find((k) => k.id === row.sku_id);
          return {
            saleId: row.id,
            skuId: row.sku_id,
            name: row.sku_name,
            qty: row.qty,
            unit: sku?.unit || 'unit',
            unitPrice: row.unit_price,
            lineTotal: row.total,
            imageUrl: row.image_url || sku?.image_url,
            taxTyCd: row.tax_ty_cd,
            taxableAmount: row.taxable_amount,
            taxAmount: row.tax_amount,
          };
        }),
      };
    },
    [
      buildPaymentQrPayload,
      etimsConfig.tin,
      profile.contact_info,
      profile.county,
      profile.exact_location,
      profile.kra_pin,
      profile.shop_name,
      profile.town,
      sales,
      session.username,
      skus,
    ]
  );

  const openReceiptForSale = useCallback(
    (s: VendorSale, overrideSales?: VendorSale[], overrideSkus?: VendorSku[]) => {
      setReceiptData(buildReceiptForSale(s, overrideSales, overrideSkus));
    },
    [buildReceiptForSale]
  );

  const executeSubmitSales = async (overrides?: {
    paymentProvider?: string;
    paymentReference?: string;
  }) => {
    const validRows = saleRows.filter((r) => r.sku_id && Number(r.qty) > 0);
    if (validRows.length === 0) {
      onNotify('Select or scan at least one SKU and quantity > 0 to record a sale.', 'err');
      return;
    }

    const cleanBuyerPin = saleCustomerKraPin.trim().toUpperCase();
    if (cleanBuyerPin && !isValidKraPin(cleanBuyerPin)) {
      onNotify('Buyer KRA PIN must be 11 characters (e.g. A001234567B).', 'err');
      return;
    }

    const lineSpecs = validRows.map((r) => {
      const sku = skus.find((s) => s.id === r.sku_id);
      const resolved = resolvePosCartLinePricing({
        sku,
        bundle: sku ? itemModelBySku[sku.id] : null,
        capabilities: vertical.capabilities,
        variant_id: r.variant_id,
        sell_unit: r.sell_unit,
        serial_no: r.serial_no,
        batch_no: r.batch_no,
        qty: Number(r.qty),
        unit_price_override_kes: r.unit_price !== '' ? Math.max(0, Number(r.unit_price)) : null,
        as_of_date: saleDate,
      });
      const unitPrice = resolved.sell_unit_price_kes;
      const taxTyCd = effectiveTaxTypeForSku(
        sku,
        etimsConfig.tax_regime,
        etimsConfig.default_tax_ty_cd,
        etimsConfig,
        saleDate
      );
      const taxCalc = calculateEtimsLineTax({
        qty: Number(r.qty),
        unitPrice,
        taxTyCd,
        taxInclusive: etimsConfig.prices_tax_inclusive !== false,
      });
      return { r, sku, resolved, unitPrice, taxTyCd, taxCalc };
    });

    const totalCart = lineSpecs.reduce((acc, x) => acc + x.taxCalc.totAmt, 0);
    const receiptId = `rcpt_${Date.now().toString(36)}_${makeLocalId()}`;
    const receiptNo = `MZ-${Date.now().toString(36).toUpperCase().slice(-6)}`;

    const parsedSplitCash = Math.max(0, Number(splitCash || 0));
    const parsedSplitMpesa = Math.max(0, Number(splitMpesa || 0));
    const parsedSplitCard = Math.max(0, Number(splitCard || 0));
    const parsedSplitWallet = Math.max(0, Number(splitWallet || 0));
    const parsedSplitBank = Math.max(0, Number(splitBank || 0));
    const splitEnteredSum =
      parsedSplitCash + parsedSplitMpesa + parsedSplitCard + parsedSplitWallet + parsedSplitBank;
    const effectiveSplitMpesa =
      splitEnteredSum <= 0 ? totalCart : parsedSplitMpesa;
    const nonCashSplitSum =
      effectiveSplitMpesa + parsedSplitCard + parsedSplitWallet + parsedSplitBank;
    const effectiveSplitSum = parsedSplitCash + nonCashSplitSum;

    if (salePaymentMethod === 'split') {
      if (nonCashSplitSum > totalCart + 2) {
        onNotify(
          `Non-cash split tenders (${formatMoney(nonCashSplitSum)}) cannot exceed Cart Total (${formatMoney(totalCart)}).`,
          'err'
        );
        return;
      }
      if (effectiveSplitSum < totalCart - 2) {
        onNotify(
          `Split tender portions (${formatMoney(effectiveSplitSum)}) are less than Cart Total (${formatMoney(totalCart)}).`,
          'err'
        );
        return;
      }
      if (parsedSplitCash === 0 && effectiveSplitSum > totalCart + 2) {
        onNotify(
          `Split tender portions (${formatMoney(effectiveSplitSum)}) should match Cart Total (${formatMoney(totalCart)}).`,
          'err'
        );
        return;
      }
    }

    const appliedSplitCash =
      salePaymentMethod === 'split'
        ? Math.max(0, Math.min(parsedSplitCash, Math.round((totalCart - nonCashSplitSum) * 100) / 100))
        : 0;
    const splitCashChangeDue =
      salePaymentMethod === 'split' && parsedSplitCash > appliedSplitCash
        ? Math.round((parsedSplitCash - appliedSplitCash) * 100) / 100
        : 0;

    const cashierName = activeCashier ? activeCashier.name : session.username;
    const bankPortionActive =
      salePaymentMethod === 'bank_transfer' ||
      (salePaymentMethod === 'split' && parsedSplitBank > 0.01);
    const resolvedBankName = selectedBankAccount
      ? selectedBankAccount.account_number
        ? `${selectedBankAccount.label} (${selectedBankAccount.bank_name} · ${selectedBankAccount.account_number})`
        : `${selectedBankAccount.label} (${selectedBankAccount.bank_name})`
      : bankAccountLabel.trim() || profile.bank_account_hint?.trim() || 'KCB Bank';
    const defaultBankProvider = `${resolvedBankName} · ${bankTransferRail}`;
    const cleanProvider =
      (overrides?.paymentProvider ?? salePaymentProvider).trim() ||
      (bankPortionActive ? defaultBankProvider : undefined);
    const cleanRef =
      (overrides?.paymentReference ?? salePaymentReference).trim().toUpperCase() || undefined;

    if (salePaymentMethod === 'bank_transfer' && (!cleanRef || cleanRef.length < 3)) {
      onNotify(
        'Enter the Bank Transfer / PesaLink reference number (at least 3 characters) before completing this sale.',
        'err'
      );
      return;
    }
    if (salePaymentMethod === 'split' && parsedSplitBank > 0.01 && (!cleanRef || cleanRef.length < 3)) {
      onNotify(
        'Enter the Bank Transfer / PesaLink reference number for the bank split portion.',
        'err'
      );
      return;
    }
    if (salePaymentMethod === 'credit') {
      if (
        !creditPaid &&
        effectiveEntitlements.feature_gates?.credit_ledger_mode === 'read_only'
      ) {
        onNotify(
          'Credit ledger is read-only on the Free tier. Existing customer repayments remain open, or collect payment now.',
          'err'
        );
        return;
      }
      if (!creditCustomer.trim()) {
        onNotify('Enter or select a Customer Name for Credit sales.', 'err');
        return;
      }
      if (!creditPaid && !creditDueDate) {
        onNotify('Select a Payment Due Date for unpaid Credit sales.', 'err');
        return;
      }
    }

    const resolvedCaptureMode: SaleCaptureMode = !isOnline
      ? 'OFFLINE_MANUAL'
      : (salePaymentMethod === 'mpesa' ||
            salePaymentMethod === 'wallet_qr' ||
            salePaymentMethod === 'split') &&
          (c2bVerifiedLock ||
            (stkAttempt?.status === 'completed' &&
              Boolean(stkAttempt.mpesa_receipt) &&
              stkAttempt.mpesa_receipt?.toUpperCase() === cleanRef))
        ? 'DARAJA_AUTO'
        : (salePaymentMethod === 'card' || salePaymentMethod === 'split') &&
            cardEcrAttempt?.status === 'APPROVED'
          ? cardEcrAttempt.mode === 'ECR_CLOUD'
            ? 'ECR_CLOUD'
            : cardEcrAttempt.mode === 'ECR_LOCAL'
              ? 'ECR_LOCAL'
              : 'MANUAL'
          : 'MANUAL';

    const saleUuid = generateSaleUuid();
    const cleaned = lineSpecs.map(({ r, sku, resolved, unitPrice, taxTyCd, taxCalc }) => {
      const ratio = totalCart > 0 ? taxCalc.totAmt / totalCart : 1 / lineSpecs.length;
      const catalogUnitPrice = Number(sku?.sell_price || resolved.effective_base_unit_price_kes || 0);
      const catalogLinePrice = catalogUnitPrice * resolved.base_qty;
      const discountAmt =
        catalogLinePrice > taxCalc.totAmt + 0.01
          ? Math.round((catalogLinePrice - taxCalc.totAmt) * 100) / 100
          : 0;
      const modelNoteParts = [
        resolved.conversion_factor !== 1 || resolved.sell_unit !== resolved.base_unit
          ? `${r.qty} ${resolved.sell_unit} (${resolved.base_qty} ${resolved.base_unit})`
          : '',
        resolved.variant_label ? `[${resolved.variant_label}]` : '',
        resolved.suggested_batch_no ? `Batch:${resolved.suggested_batch_no}` : '',
        r.serial_no ? `SN:${r.serial_no}` : '',
        r.note.trim(),
      ].filter(Boolean);
      return {
        receipt_id: receiptId,
        receipt_no: receiptNo,
        sale_uuid: saleUuid,
        sku_id: r.sku_id,
        qty: resolved.base_qty,
        unit_price: resolved.effective_base_unit_price_kes,
        catalog_unit_price: catalogUnitPrice,
        ...(discountAmt > 0 ? { discount_amount: discountAmt } : {}),
        ...(activeShift?.id ? { shift_id: activeShift.id } : {}),
        note: modelNoteParts.join(' · '),
        payment_method: salePaymentMethod,
        capture_mode: resolvedCaptureMode,
        ...(c2bVerifiedLock ? { c2b_trans_id: c2bVerifiedLock.transId } : {}),
        ...(cleanProvider ? { payment_provider: cleanProvider } : {}),
        ...(cleanRef ? { payment_reference: cleanRef } : {}),
        ...(bankPortionActive
          ? {
              bank_rail: bankTransferRail,
              ...(selectedBankAccount?.id ? { bank_account_id: selectedBankAccount.id } : {}),
              settlement_status: bankSettlementStatus,
            }
          : {}),
        ...(cleanBuyerPin ? { customer_kra_pin: cleanBuyerPin } : {}),
        ...(salePaymentMethod === 'split'
          ? {
              cash_amount: Math.round(appliedSplitCash * ratio * 100) / 100,
              mpesa_amount: Math.round(effectiveSplitMpesa * ratio * 100) / 100,
              card_amount: Math.round(parsedSplitCard * ratio * 100) / 100,
              wallet_amount: Math.round(parsedSplitWallet * ratio * 100) / 100,
              bank_amount: Math.round(parsedSplitBank * ratio * 100) / 100,
            }
          : {}),
        ...(salePaymentMethod === 'credit'
          ? {
              customer_name: creditCustomer.trim(),
              ...(creditCustomerPhone.trim()
                ? { customer_phone: creditCustomerPhone.trim() }
                : {}),
              ...(creditDueDate ? { credit_due_date: creditDueDate } : {}),
              paid: creditPaid,
            }
          : {}),
        cashier_id: activeCashier?.id,
        cashier_name: cashierName,
        tax_ty_cd: taxTyCd,
        auto_fiscalize: etimsConfig.mode !== 'disabled' && etimsConfig.auto_fiscalize_pos,
      };
    });

    if (isOnline && session.token) {
      for (const spec of lineSpecs) {
        if (spec.resolved.fefo_suggestion && spec.resolved.fefo_suggestion.allocations.length > 0) {
          void itemModelApi
            .fefoPick(session.token, {
              sku_id: spec.r.sku_id,
              qty: spec.resolved.base_qty,
              variant_id: spec.resolved.variant_id,
              vertical_id: vertical.id,
              as_of_date: saleDate,
              commit: true,
            })
            .catch(() => undefined);
        }
      }
    }

    const resetCartInputs = () => {
      setSaleRows([emptySaleRow()]);
      setTenderedCash('');
      setSplitCash('');
      setSplitMpesa('');
      setSplitCard('');
      setSplitWallet('');
      setSplitBank('');
      setSalePaymentProvider('');
      setSalePaymentReference('');
      setSaleCustomerKraPin('');
      setCreditCustomer('');
      setCreditCustomerPhone('');
      setCreditDueDate(offsetIsoDays(saleDate || todayIsoDate(), 14));
      setCreditPaid(false);
      setBankSettlementStatus(
        bankTransferRail === 'EFT' || bankTransferRail === 'RTGS' ? 'pending_clearance' : 'verified'
      );
      setCardRrn('');
      setCardLast4('');
      setCardEcrAttempt(null);
      setCardEcrModeOverride(null);
      setC2bVerifiedLock(null);
      setQrDisplayModalOpen(false);
      setActiveRedeemInfo(null);
      setRedeemCodeInput('');
      setPosLoyaltyCustomerId('');
    };

    const showLocalReceipt = (etimsMeta?: VendorSale['etims']) => {
      const totSummary = calculateEtimsReceiptTotals(lineSpecs.map((x) => x.taxCalc));
      setReceiptData({
        receiptId,
        receiptNo,
        date: saleDate,
        shopName: profile.shop_name || session.username,
        shopPhone: profile.contact_info || undefined,
        kraPin: etimsConfig.tin || profile.kra_pin || undefined,
        location: [
          profile.exact_location,
          profile.town,
          profile.county ? `${profile.county} County` : '',
        ]
          .filter(Boolean)
          .join(', '),
        cashierName,
        paymentMethod: salePaymentMethod,
        captureMode: resolvedCaptureMode,
        paymentProvider: cleanProvider,
        paymentReference: cleanRef,
        bankRail: bankPortionActive ? bankTransferRail : undefined,
        settlementStatus: bankPortionActive ? bankSettlementStatus : undefined,
        customerName:
          salePaymentMethod === 'credit' ? creditCustomer.trim() || 'Walk-in Credit' : undefined,
        customerPhone:
          salePaymentMethod === 'credit' && creditCustomerPhone.trim()
            ? creditCustomerPhone.trim()
            : undefined,
        creditDueDate: salePaymentMethod === 'credit' ? creditDueDate || undefined : undefined,
        customerKraPin: cleanBuyerPin || undefined,
        cashAmount: salePaymentMethod === 'split' ? appliedSplitCash : undefined,
        mpesaAmount: salePaymentMethod === 'split' ? effectiveSplitMpesa : undefined,
        cardAmount: salePaymentMethod === 'split' ? parsedSplitCard : undefined,
        walletAmount: salePaymentMethod === 'split' ? parsedSplitWallet : undefined,
        bankAmount: salePaymentMethod === 'split' ? parsedSplitBank : undefined,
        tenderedCash:
          salePaymentMethod === 'cash' && tenderedCash
            ? Number(tenderedCash)
            : salePaymentMethod === 'split' && splitCashChangeDue > 0
              ? Math.round((totalCart + splitCashChangeDue) * 100) / 100
              : undefined,
        total: totalCart,
        taxableAmount: totSummary.totTaxblAmt,
        taxAmount: totSummary.totTaxAmt,
        rcptTyCd: 'S',
        etims: etimsMeta,
        paymentQrPayload:
          salePaymentMethod === 'wallet_qr'
            ? buildPaymentQrPayload(totalCart, cleanRef)
            : undefined,
        lines: lineSpecs.map(({ r, sku, resolved, unitPrice, taxCalc }) => ({
          skuId: r.sku_id,
          name: resolved.variant_label
            ? `${sku?.name || r.sku_id} (${resolved.variant_label})`
            : sku?.name || r.sku_id,
          qty: Number(r.qty),
          unit: resolved.sell_unit || sku?.unit || 'unit',
          unitPrice,
          lineTotal: taxCalc.totAmt,
          imageUrl: sku?.image_url,
          taxTyCd: taxCalc.taxTyCd,
          taxableAmount: taxCalc.taxblAmt,
          taxAmount: taxCalc.taxAmt,
        })),
      });
    };

    const queueSaleLocally = (noticeMsg: string) => {
      const offlineCleaned = cleaned.map((item) => ({
        ...item,
        capture_mode: 'OFFLINE_MANUAL' as SaleCaptureMode,
      }));
      const nowIso = new Date().toISOString();
      const queuedBatch: OfflinePosBatch = {
        id: receiptId,
        uid: session.uid,
        sale_uuid: saleUuid,
        device_id: registeredDevice.device_id,
        date: saleDate,
        items: offlineCleaned as Array<Record<string, unknown>>,
        payment_method: salePaymentMethod,
        ...(cleanRef ? { payment_reference: cleanRef } : {}),
        ...(creditCustomer.trim() ? { customer_name: creditCustomer.trim() } : {}),
        ...(creditCustomerPhone.trim() ? { customer_phone: creditCustomerPhone.trim() } : {}),
        ...(cleanBuyerPin ? { customer_kra_pin: cleanBuyerPin } : {}),
        provisional_receipt_no: receiptNo,
        total_kes: totalCart,
        status: 'pending',
        attempts: 0,
        next_retry_at: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const { queue: nextQueue } = enqueueOfflineSale(session.uid, queuedBatch);
      setOfflinePosBatches(nextQueue);
      enqueueOfflineReceipt(session.uid, {
        receipt_id: receiptId,
        uid: session.uid,
        sale_uuid: saleUuid,
        receipt_no: receiptNo,
        status: 'pending',
        attempts: 0,
        next_retry_at: null,
        payload: {
          date: saleDate,
          total_kes: totalCart,
          payment_method: salePaymentMethod,
          device_id: registeredDevice.device_id,
        },
        created_at: nowIso,
        updated_at: nowIso,
      });
      showLocalReceipt({
        receipt_id: receiptId,
        receipt_no: receiptNo,
        mode: etimsConfig.mode,
        rcpt_ty_cd: 'S',
        pmt_ty_cd: ETIMS_PAYMENT_LABELS[salePaymentMethod].kraCode,
        status: etimsConfig.mode === 'vscu' ? 'vscu_queued' : 'pending_oscu',
        queued_offline: true,
        error_message: noticeMsg,
      });
      resetCartInputs();
      onNotify(noticeMsg);
    };

    if (!isOnline) {
      queueSaleLocally(`Offline mode: Queued ${cleaned.length} item(s) under 1 receipt (${receiptNo})`);
      return;
    }

    setSaving(true);
    try {
      const pendingAudit = posAuditBufferRef.current.slice(0, 40);
      const res = await businessStore.recordVendorSales(
        session.token,
        cleaned,
        saleDate,
        pendingAudit.length > 0 ? pendingAudit : undefined,
        3000,
        activeRedeemInfo?.code || undefined,
        loadedB2bOrder?.id || undefined,
        activeApprovalId || undefined,
        staffActorHeaders,
        posLoyaltyCustomerId || undefined
      );
      setActiveApprovalId(null);
      if (pendingAudit.length > 0) {
        posAuditBufferRef.current = [];
      }
      if (res.state_version) stateVersionRef.current = res.state_version;
      if (res.pos_audit_events) setPosAuditEvents(res.pos_audit_events);
      const updatedSkus = res.skus || [];
      let updatedSales = res.sales || [];
      let latestConfig = res.etims_config || etimsConfig;
      let latestQueue = res.etims_queue || etimsQueue;

      if (latestConfig.mode === 'vscu' && latestConfig.auto_fiscalize_pos) {
        const pendingForReceipt = latestQueue.filter(
          (q) => q.receipt_id === receiptId && q.status !== 'synced'
        );
        if (pendingForReceipt.length > 0) {
          const acks = await dispatchVscuQueueItems(pendingForReceipt, latestConfig);
          if (acks.length > 0) {
            const syncRes = await api.syncEtimsQueue(session.token, { vscu_acks: acks });
            if (syncRes.state_version) stateVersionRef.current = syncRes.state_version;
            updatedSales = syncRes.sales || updatedSales;
            latestConfig = syncRes.etims_config || latestConfig;
            latestQueue = syncRes.etims_queue || latestQueue;
          }
        }
      }

      setSkus(updatedSkus);
      setSkuDrafts(updatedSkus.map(toSkuDraft));
      setSales(updatedSales);
      setEtimsConfig(latestConfig);
      setEtimsQueue(latestQueue);
      if (c2bVerifiedLock) {
        setUnclaimedC2bPool((prev) =>
          prev.filter((tx) => tx.trans_id !== c2bVerifiedLock.transId)
        );
      }

      const savedReceiptLines = updatedSales.filter((s) => s.receipt_id === receiptId);
      if (savedReceiptLines.length > 0) {
        openReceiptForSale(savedReceiptLines[0], updatedSales, updatedSkus);
      } else {
        showLocalReceipt();
      }

      let loyaltyEarnedPts = Number(res.loyalty_earned_points || 0);
      let loyaltyNewBal = res.loyalty_points_balance;
      if (posLoyaltyCustomerId && res.loyalty_earned_points === undefined) {
        try {
          const awd = await awardLoyaltyPointsForPosSale(
            {
              customer_id: posLoyaltyCustomerId,
              sale_id: res.receipt_id || receiptId,
              sale_uuid: saleUuid,
            },
            session.token,
            staffActorHeaders
          );
          loyaltyEarnedPts = awd.earned_points;
          loyaltyNewBal = awd.points_balance;
        } catch {
          // Non-blocking loyalty award fallback
        }
      }
      if (posLoyaltyCustomerId && loyaltyNewBal !== undefined) {
        setPosLoyaltyCustomers((prev) =>
          prev.map((c) =>
            c.id === posLoyaltyCustomerId
              ? { ...c, points_balance: Number(loyaltyNewBal), enrolled: true }
              : c
          )
        );
      }

      resetCartInputs();
      if (loadedB2bOrder) {
        setLoadedB2bOrder(null);
        void refreshIncomingB2bOrders();
      }
      setStkAttempt(null);
      setPosQrResult(null);
      await onRefreshVendorMarket();
      void refreshB2bDirectory();
      void refreshPosOrders(true);
      api.fetchEvents().then((ev) => setEvents(ev.events || [])).catch(() => {});
      const loyaltySuffix =
        loyaltyEarnedPts > 0
          ? ` · +${loyaltyEarnedPts} loyalty pts (bal ${loyaltyNewBal ?? loyaltyEarnedPts})`
          : '';
      onNotify(
        loadedB2bOrder
          ? `Checked out B2B order ${loadedB2bOrder.order_code || loadedB2bOrder.po_number} (${receiptNo}) & marked COMPLETED.${loyaltySuffix}`
          : `Checked out ${cleaned.length} line(s) on 1 receipt (${receiptNo})${loyaltySuffix}`
      );
    } catch (err) {
      if (err instanceof ApiHttpError && err.status >= 400) {
        if (err.code === 'APPROVAL_REQUIRED') {
          setPendingApprovalCount((c) => c + 1);
        }
        onNotify(err.message, 'err');
      } else {
        queueSaleLocally(
          'Slow/offline connection — checkout saved locally and queued for fiscal sync.'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitSales = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSubmitSales();
  };

  const applyApprovedCardResult = (res: UnifiedCardPaymentResult, allowAutoComplete = true) => {
    setCardEcrAttempt(res);
    const nextBank = res.acquirerBank || activeCardTerminal?.acquirer_bank || cardAcquirer;
    const nextScheme = res.cardScheme || activeCardTerminal?.default_scheme || cardScheme;
    const nextRrn = res.rrn || res.authCode || '';
    const nextLast4 = res.last4 || '';
    setCardAcquirer(nextBank);
    setCardScheme(nextScheme);
    if (nextRrn) setCardRrn(nextRrn);
    if (nextLast4) setCardLast4(nextLast4);
    const providerStr = formatCardPaymentProvider(nextBank, nextScheme);
    const refStr = formatCardPaymentReference(nextRrn, nextLast4);
    setSalePaymentProvider(providerStr);
    setSalePaymentReference(refStr);
    onNotify(`Card payment approved${refStr ? ` (${refStr})` : ''}!`);
    if (allowAutoComplete && cardEcrConfig.auto_complete_on_approval) {
      void executeSubmitSales({ paymentProvider: providerStr, paymentReference: refStr });
    }
  };

  const handleRefreshCardEcrStatus = async (attemptId: string, silent = false) => {
    try {
      const res = await api.getShopCardEcrStatus(session.token, attemptId);
      setCardEcrAttempt(res.result);
      if (res.result.status === 'APPROVED') {
        if (cardEcrPollTimerRef.current) {
          window.clearInterval(cardEcrPollTimerRef.current);
          cardEcrPollTimerRef.current = null;
        }
        applyApprovedCardResult(res.result, true);
      } else if (res.result.status === 'DECLINED' || res.result.status === 'TIMEOUT') {
        if (cardEcrPollTimerRef.current) {
          window.clearInterval(cardEcrPollTimerRef.current);
          cardEcrPollTimerRef.current = null;
        }
        if (!silent) {
          onNotify(
            res.result.statusMessage || `Card terminal ${res.result.status.toLowerCase()}.`,
            'err'
          );
        }
      }
    } catch {
      // ignore transient poll errors
    }
  };

  const handlePushCardCloudEcr = async (amount: number, sandboxSimulate = false) => {
    if (amount <= 0) {
      onNotify('Add at least one item to the POS cart first.', 'err');
      return;
    }
    setCardEcrLoading(true);
    try {
      const res = await api.initiateShopCardEcrPush(session.token, {
        amount,
        terminal_id: activeCardTerminal?.id,
        reference: cardRrn.trim() || `CARD-${Date.now().toString(36).toUpperCase().slice(-5)}`,
        sandbox_simulate: sandboxSimulate,
      });
      if (res.result.status === 'APPROVED') {
        applyApprovedCardResult(res.result, true);
      } else {
        setCardEcrAttempt(res.result);
        onNotify(res.result.statusMessage || 'Sent amount to smart PDQ terminal — waiting for tap/PIN.');
        if (cardEcrPollTimerRef.current) {
          window.clearInterval(cardEcrPollTimerRef.current);
        }
        let checks = 0;
        cardEcrPollTimerRef.current = window.setInterval(() => {
          checks += 1;
          void handleRefreshCardEcrStatus(res.result.attempt_id, true);
          if (checks >= 25 && cardEcrPollTimerRef.current) {
            window.clearInterval(cardEcrPollTimerRef.current);
            cardEcrPollTimerRef.current = null;
          }
        }, 3000);
      }
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `${err.message} You can Switch to Manual Entry anytime.`
          : 'Unable to push amount to Cloud ECR PDQ.',
        'err'
      );
    } finally {
      setCardEcrLoading(false);
    }
  };

  const handlePushCardLocalBridge = async (amount: number, useUsbSerial = false) => {
    if (amount <= 0) {
      onNotify('Add at least one item to the POS cart first.', 'err');
      return;
    }
    const attemptId = `loc_${Date.now().toString(36)}`;
    setCardEcrLoading(true);
    try {
      if (useUsbSerial) {
        const navSerial = (navigator as unknown as {
          serial?: { requestPort?: () => Promise<{ open: (opts: { baudRate: number }) => Promise<void>; close: () => Promise<void>; writable?: WritableStream<Uint8Array>; readable?: ReadableStream<Uint8Array> }> };
        }).serial;
        if (!navSerial?.requestPort) {
          onNotify(
            'Web Serial USB is only supported in Chrome / Edge / Electron Desktop. Use Local Bridge URL or Switch to Manual Entry.',
            'err'
          );
          return;
        }
        const port = await navSerial.requestPort();
        await port.open({ baudRate: 9600 });
        try {
          if (port.writable) {
            const writer = port.writable.getWriter();
            const payload = JSON.stringify({
              cmd: 'SALE',
              amount: Math.round(amount * 100) / 100,
              currency: 'KES',
              attempt_id: attemptId,
            });
            await writer.write(new TextEncoder().encode(`${payload}\n`));
            writer.releaseLock();
          }
          onNotify('Command sent over USB Serial PDQ. Waiting for slip RRN or readback — or Switch to Manual Entry.');
        } finally {
          await port.close().catch(() => {});
        }
        return;
      }

      const rawUrl =
        activeCardTerminal?.local_bridge_url ||
        cardEcrConfig.local_bridge_url ||
        'http://127.0.0.1:9191/ecr/charge';
      const safeUrl = validateLocalBridgeUrl(rawUrl);
      const resp = await fetch(safeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attempt_id: attemptId,
          amount: Math.round(amount * 100) / 100,
          currency: 'KES',
          terminal_id: activeCardTerminal?.terminal_serial || activeCardTerminal?.id,
          kra_payment_code: '04',
        }),
        signal: AbortSignal.timeout(35_000),
      });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok) {
        throw new Error(String(data.error || data.message || `Local PDQ bridge error (${resp.status})`));
      }
      const normalized = normalizeUnifiedCardResult(data, {
        attemptId,
        mode: 'ECR_LOCAL',
        amount,
        acquirerBank: activeCardTerminal?.acquirer_bank || cardAcquirer,
        cardScheme: activeCardTerminal?.default_scheme || cardScheme,
        terminalId: activeCardTerminal?.id,
        terminalLabel: activeCardTerminal?.label,
      });
      if (normalized.status === 'APPROVED') {
        applyApprovedCardResult(normalized, true);
      } else {
        setCardEcrAttempt(normalized);
        onNotify(
          normalized.statusMessage || `Local PDQ status: ${normalized.status}`,
          normalized.status === 'DECLINED' || normalized.status === 'TIMEOUT' ? 'err' : 'ok'
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `Local PDQ bridge unavailable (${err.message}). Click Switch to Manual Entry to type RRN.`
          : 'Local PDQ bridge unavailable. Switch to Manual Entry.',
        'err'
      );
    } finally {
      setCardEcrLoading(false);
    }
  };

  const handleSaveSaleEdit = async (payload: {
    action: 'update';
    id: string;
    qty: number;
    unit_price: number;
    date: string;
    note: string;
    payment_method: SalePaymentMethod;
    cash_amount?: number;
    mpesa_amount?: number;
    card_amount?: number;
    wallet_amount?: number;
    bank_amount?: number;
    payment_provider?: string;
    payment_reference?: string;
    bank_rail?: BankTransferRail;
    settlement_status?: BankSettlementStatus;
    customer_name?: string;
    customer_phone?: string;
    credit_due_date?: string;
    customer_kra_pin?: string;
    paid: boolean;
  }) => {
    setSaving(true);
    try {
      const res = await businessStore.manageVendorSale(session.token, payload);
      if (res.state_version) stateVersionRef.current = res.state_version;
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setSales(res.sales || []);
      setEditingSale(null);
      await onRefreshVendorMarket();
      api.fetchEvents().then((ev) => setEvents(ev.events || [])).catch(() => {});
      onNotify('Sale updated and SKU stock reconciled');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update sale', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmBankClearance = async (sale: VendorSale) => {
    setSaving(true);
    try {
      const res = await businessStore.manageVendorSale(session.token, {
        action: 'confirm_bank_clearance',
        id: sale.id,
      });
      if (res.state_version) stateVersionRef.current = res.state_version;
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setSales(res.sales || []);
      onNotify(
        `Verified bank settlement for ${sale.receipt_no || sale.sku_name}${sale.payment_reference ? ` (${sale.payment_reference})` : ''}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to confirm bank clearance', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenRepayModal = (sale: VendorSale) => {
    const related = sale.receipt_id
      ? sales.filter((row) => row.receipt_id === sale.receipt_id && row.rcpt_ty_cd !== 'R')
      : [sale];
    const totalReceipt = related.reduce((acc, row) => acc + Number(row.total || 0), 0);
    const paidReceipt = related.reduce(
      (acc, row) =>
        acc +
        (row.paid === true
          ? Number(row.total || 0)
          : Math.min(Number(row.total || 0), Math.max(0, Number(row.credit_paid_amount || 0)))),
      0
    );
    const balance = Math.max(0, Math.round((totalReceipt - paidReceipt) * 100) / 100);
    setRepaySaleTarget(sale);
    setRepayAmount(String(balance > 0 ? balance : Math.round(Number(sale.total || 0) * 100) / 100));
    setRepayMethod('mpesa');
    setRepayRef('');
    setRepayNote('');
  };

  const handleSubmitCreditRepayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repaySaleTarget) return;
    const amt = Math.max(0, Number(repayAmount || 0));
    if (amt <= 0) {
      onNotify('Enter a repayment amount greater than KES 0.', 'err');
      return;
    }
    if (repayMethod !== 'cash' && repayRef.trim().length > 0 && repayRef.trim().length < 3) {
      onNotify('Enter a valid M-Pesa / Bank reference (at least 3 characters).', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await businessStore.manageVendorSale(session.token, {
        action: 'record_credit_payment',
        id: repaySaleTarget.id,
        amount: amt,
        method: repayMethod,
        reference: repayRef.trim().toUpperCase() || undefined,
        note: repayNote.trim() || undefined,
      });
      if (res.state_version) stateVersionRef.current = res.state_version;
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setSales(res.sales || []);
      onNotify(
        `Recorded ${formatMoney(amt)} credit repayment for ${repaySaleTarget.customer_name || repaySaleTarget.receipt_no || 'customer'}`
      );
      setRepaySaleTarget(null);
      setRepayRef('');
      setRepayNote('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record credit payment', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSale = async (id: string) => {
    setSaving(true);
    try {
      const operatorName = activeCashier ? activeCashier.name : session.username;
      const res = await businessStore.manageVendorSale(
        session.token,
        {
          action: 'delete',
          id,
          staff_id: activeCashier?.id,
          staff_name: operatorName,
          ...(activeApprovalId ? { approval_id: activeApprovalId } : {}),
        },
        staffActorHeaders
      );
      setActiveApprovalId(null);
      if (res.state_version) stateVersionRef.current = res.state_version;
      setSkus(res.skus || []);
      setSkuDrafts((res.skus || []).map(toSkuDraft));
      setSales(res.sales || []);
      if (res.pos_audit_events) setPosAuditEvents(res.pos_audit_events);
      await onRefreshVendorMarket();
      api.fetchEvents().then((ev) => setEvents(ev.events || [])).catch(() => {});
      onNotify('Sale voided, audit logged, and stock returned to inventory');
    } catch (err) {
      if (err instanceof ApiHttpError && err.code === 'APPROVAL_REQUIRED') {
        setPendingApprovalCount((c) => c + 1);
      }
      onNotify(err instanceof Error ? err.message : 'Failed to delete sale', 'err');
    } finally {
      setSaving(false);
    }
  };

  // Shift Management, Cash Drawer Movements, Blind Close & No-Sale Audit Handlers
  const handleOpenRegisterShift = async (payload: {
    register_name: string;
    opening_float_kes: number;
  }) => {
    setSaving(true);
    try {
      const operatorName = activeCashier ? activeCashier.name : session.username;
      const res = await api.openRegisterShift(session.token, {
        register_name: payload.register_name,
        opening_float_kes: payload.opening_float_kes,
        opened_by_id: activeCashier?.id,
        opened_by_name: operatorName,
      });
      if (res.state_version) stateVersionRef.current = res.state_version;
      setActiveShift(res.shift);
      setShifts(res.shifts || []);
      setShiftMovements(res.shift_movements || []);
      setJustClosedZReport(null);
      setShiftModalMode(null);
      onNotify(`Shift ${res.shift.z_report_seq} (${res.shift.register_name}) opened`);
    } finally {
      setSaving(false);
    }
  };

  const handleRecordShiftMovement = async (payload: {
    type: ShiftCashMovementType;
    amount_kes: number;
    reason: string;
    authorized_by?: string;
  }) => {
    if (!activeShift) return;
    setSaving(true);
    try {
      const operatorName = activeCashier ? activeCashier.name : session.username;
      const res = await api.recordShiftMovement(session.token, {
        shift_id: activeShift.id,
        type: payload.type,
        amount_kes: payload.amount_kes,
        reason: payload.reason,
        recorded_by_id: activeCashier?.id,
        recorded_by_name: operatorName,
        authorized_by: payload.authorized_by,
      });
      if (res.state_version) stateVersionRef.current = res.state_version;
      setShiftMovements(res.shift_movements || []);
      onNotify(`Recorded ${payload.type.replace('_', ' ')} (${formatMoney(payload.amount_kes)})`);
    } finally {
      setSaving(false);
    }
  };

  const handleBlindCloseShift = async (payload: {
    declared_cash_kes: number;
    denominations: CashDenominations;
    closing_notes?: string;
    verified_by_name?: string;
  }) => {
    if (!activeShift) return;
    setSaving(true);
    try {
      const operatorName = activeCashier ? activeCashier.name : session.username;
      const pendingAudit = posAuditBufferRef.current.slice(0, 40);
      const res = await api.closeRegisterShift(session.token, {
        shift_id: activeShift.id,
        declared_cash_kes: payload.declared_cash_kes,
        denominations: payload.denominations,
        closing_notes: payload.closing_notes,
        closed_by_id: activeCashier?.id,
        closed_by_name: operatorName,
        verified_by_name: payload.verified_by_name,
        pending_audit_events: pendingAudit.length > 0 ? pendingAudit : undefined,
      });
      posAuditBufferRef.current = [];
      if (res.state_version) stateVersionRef.current = res.state_version;
      setActiveShift(null);
      setShifts(res.shifts || []);
      setShiftMovements(res.shift_movements || []);
      setPosAuditEvents(res.pos_audit_events || []);
      setJustClosedZReport(res.z_report);
      setSelectedReportShiftId(res.closed_shift.id);
      onNotify(
        `Shift ${res.closed_shift.z_report_seq} closed — Cash ${res.z_report.cash_drawer.variance_status}`
      );
    } finally {
      setSaving(false);
    }
  };

  const handlePopNoSaleDrawer = async () => {
    const operatorName = activeCashier ? activeCashier.name : session.username;
    const localEv: PosAuditEvent = {
      id: `aud_${makeLocalId()}`,
      ...(activeShift?.id ? { shift_id: activeShift.id } : {}),
      event_type: 'NO_SALE_DRAWER_OPEN',
      reason: 'Cashier manual drawer open (No-Sale)',
      staff_id: activeCashier?.id,
      staff_name: operatorName,
      created_at: new Date().toISOString(),
    };
    setPosAuditEvents((prev) => [localEv, ...prev].slice(0, 150));
    if (!isOnline) {
      posAuditBufferRef.current.push(localEv);
      onNotify('No-Sale drawer open queued in offline audit log');
      return;
    }
    try {
      const res = await api.logPosAuditEvents(session.token, {
        events: [localEv],
      });
      if (res.state_version) stateVersionRef.current = res.state_version;
      if (res.pos_audit_events) setPosAuditEvents(res.pos_audit_events);
      onNotify('Cash drawer opened & logged in No-Sale audit trail');
    } catch {
      posAuditBufferRef.current.push(localEv);
      onNotify('Drawer open logged locally — will sync with next sale');
    }
  };

  // Staff & Cashier PIN handlers
  const handleSaveStaff = async (payload: {
    action: 'save' | 'delete';
    id?: string;
    name?: string;
    role?: VendorStaffRole;
    pin?: string;
    active?: boolean;
  }) => {
    setSaving(true);
    try {
      const res = await api.saveStaffMember(session.token, payload);
      if (res.state_version) stateVersionRef.current = res.state_version;
      setStaff(res.staff || []);
      onNotify(payload.action === 'delete' ? 'Staff member removed' : 'Staff PIN saved');
    } finally {
      setSaving(false);
    }
  };

  const handleRedeemCode = async (overrideCode?: string) => {
    const clean = (overrideCode ?? redeemCodeInput).trim().toUpperCase();
    if (!clean) {
      onNotify('Enter an Order code (ORD-XXXX) or Promo Voucher code (CLM-XXXX).', 'err');
      return;
    }
    setRedeemCodeBusy(true);
    try {
      const res = await api.redeemPosCode(session.token, clean);
      playPosScanBeep();
      if (res.type === 'ORDER' && res.items_for_cart.length > 0) {
        const nextRows: SaleDraftRow[] = [];
        for (const item of res.items_for_cart) {
          const matchedSku = skus.find((s) => s.id === item.sku_id);
          if (!matchedSku) continue;
          const effPrice =
            typeof item.promo_price_kes === 'number' && item.promo_price_kes > 0
              ? item.promo_price_kes
              : item.unit_price_kes || matchedSku.sell_price;
          nextRows.push({
            localId: makeLocalId(),
            sku_id: matchedSku.id,
            qty: String(Math.max(1, Number(item.qty || 1))),
            unit_price: String(effPrice),
            note: `Mall Order ${res.code}`,
          });
        }
        if (nextRows.length === 0) {
          onNotify('Order items did not match active SKUs in inventory.', 'err');
          return;
        }
        setSaleRows(nextRows);
        setActiveRedeemInfo({
          code: res.code,
          type: 'ORDER',
          discount_pct: res.discount_pct || 0,
          discount_kes: res.discount_kes || 0,
          label: `Loaded Order ${res.code}${res.order?.shopper_name ? ` · ${res.order.shopper_name}` : ''}`,
        });
        setRedeemCodeInput(res.code);
        onNotify(`Loaded Order ${res.code} (${nextRows.length} SKU line(s)) into POS cart`);
      } else if (res.type === 'VOUCHER_CLAIM' && res.claim) {
        const pct = Number(res.discount_pct || 0);
        const flatKes = Number(res.discount_kes || 0);
        const targetSkuId = res.claim.sku_id;
        setSaleRows((prev) => {
          const hasAnySku = prev.some((r) => Boolean(r.sku_id));
          let updated = [...prev];
          if (!hasAnySku && targetSkuId) {
            const skuMatch = skus.find((s) => s.id === targetSkuId);
            if (skuMatch) {
              updated = [
                {
                  localId: makeLocalId(),
                  sku_id: skuMatch.id,
                  qty: '1',
                  unit_price: String(skuMatch.sell_price || 0),
                  note: `Voucher ${res.code}`,
                },
              ];
            }
          }
          let appliedOnce = false;
          return updated.map((r) => {
            if (!r.sku_id) return r;
            const shouldDiscount = targetSkuId ? r.sku_id === targetSkuId : !appliedOnce;
            if (!shouldDiscount) return r;
            appliedOnce = true;
            const base = Math.max(0, Number(r.unit_price || 0));
            const nextPrice =
              pct > 0
                ? Math.max(0, Math.round(base * (1 - pct / 100) * 100) / 100)
                : flatKes > 0
                  ? Math.max(0, Math.round((base - flatKes) * 100) / 100)
                  : base;
            return {
              ...r,
              unit_price: String(nextPrice),
              note: r.note || `Voucher ${res.code}`,
            };
          });
        });
        setActiveRedeemInfo({
          code: res.code,
          type: 'VOUCHER_CLAIM',
          discount_pct: pct,
          discount_kes: flatKes,
          label: `Voucher ${res.code}${pct > 0 ? ` · ${pct}% off` : flatKes > 0 ? ` · KES ${flatKes} off` : ''}`,
        });
        setRedeemCodeInput(res.code);
        onNotify(`Applied promo voucher ${res.code} to POS cart`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to redeem code', 'err');
    } finally {
      setRedeemCodeBusy(false);
    }
  };

  const handleUpdateOrderStatus = async (
    orderCode: string,
    status: MarketplaceOrderStatus
  ) => {
    try {
      await api.updateBusinessOrderStatus(session.token, { order_code: orderCode, status });
      setPosOrders((prev) =>
        prev.map((o) => (o.order_code === orderCode ? { ...o, status } : o))
      );
      onNotify(`Order ${orderCode} marked ${status}`);
      void refreshPosOrders(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update order status', 'err');
    }
  };

  const handleVerifyPin = async (payload: { pin?: string; password?: string }) => {
    const res = await api.verifyStaffPin(session.token, payload);
    if (res.unlocked_owner || res.staff?.role === 'manager') {
      setActiveCashier(null);
      onNotify(
        res.staff ? `Unlocked by Manager (${res.staff.name})` : 'Owner access restored'
      );
      return;
    }
    if (res.staff && res.staff.role === 'cashier') {
      setActiveCashier(res.staff);
      setTab('sales');
      onNotify(`Counter locked to Cashier: ${res.staff.name}`);
      return;
    }
    if (
      res.staff &&
      (res.staff.role === 'accountant' || res.staff.role === 'auditor')
    ) {
      setActiveCashier(res.staff);
      setTab('erp');
      onNotify(`Switched to Read-Only ${res.staff.role.toUpperCase()} view (${res.staff.name})`);
    }
  };

  // M-Pesa Express Paid Ad submission + polling
  const startAdPolling = useCallback(
    (adId: string) => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
      }
      let attempts = 0;
      pollTimerRef.current = window.setInterval(async () => {
        attempts += 1;
        try {
          const st = await api.getAdStatus(session.token, adId);
          if (st.ad) {
            setVendorAds((prev) => [st.ad!, ...prev.filter((a) => a.id !== st.ad!.id)]);
          }
          if (st.ad?.status === 'published' || st.payment?.status === 'completed') {
            if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
            setAdStatusNotice({
              tone: 'ok',
              text: `M-Pesa payment confirmed${
                st.ad?.mpesa_receipt ? ` (${st.ad.mpesa_receipt})` : ''
              }! Your Store Ad is now LIVE.`,
            });
            await onRefreshVendorMarket();
            onNotify('Store Ad paid & published live!');
            return;
          }
          if (st.payment?.status === 'failed') {
            if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
            setAdStatusNotice({
              tone: 'err',
              text: st.payment.result_desc || 'M-Pesa prompt was cancelled or declined.',
            });
            return;
          }
        } catch {
          // ignore transient poll failure
        }
        if (attempts >= 20) {
          if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
          setAdStatusNotice({
            tone: 'warn',
            text: 'Waiting for M-Pesa callback confirmation. Refresh Store Ads after completing PIN on your phone.',
          });
        }
      }, 3000);
    },
    [onNotify, onRefreshVendorMarket, session.token]
  );

  const handleStartEditAd = (ad: SponsoredAd) => {
    setEditingAdId(ad.id);
    setAdPromoSkuId('');
    setAdTitle(ad.title || '');
    setAdDesc(ad.description || '');
    setAdPolicy(ad.offer_policy || '');
    setAdPayMethod(ad.payment_method || '');
    setAdLink(ad.link_url || '');
    setAdImage(ad.image_url || '');
    setAdOriginalPrice(
      typeof ad.original_price_kes === 'number' && ad.original_price_kes > 0
        ? String(ad.original_price_kes)
        : ''
    );
    setAdPromoPrice(
      typeof ad.promo_price_kes === 'number' && ad.promo_price_kes > 0
        ? String(ad.promo_price_kes)
        : ''
    );
    setAdStatusNotice({
      tone: 'warn',
      text: `Editing promotion "${ad.title}". Save your updates below without re-paying.`,
    });
  };

  const handleCancelEditAd = () => {
    setEditingAdId(null);
    setAdPromoSkuId('');
    setAdTitle('');
    setAdDesc('');
    setAdPolicy('');
    setAdPayMethod('');
    setAdLink('');
    setAdImage('');
    setAdOriginalPrice('');
    setAdPromoPrice('');
    setAdStatusNotice(null);
  };

  const handleAutofillAdFromSku = (skuId: string) => {
    setAdPromoSkuId(skuId);
    if (!skuId) return;
    const draftMatch = skuDrafts.find((d) => d.id === skuId);
    const savedMatch = skus.find((s) => s.id === skuId);
    const productName = (draftMatch?.name || savedMatch?.name || '').trim();
    const unitLabel = (draftMatch?.unit || savedMatch?.unit || 'unit').trim();
    const regularPrice = Number(draftMatch?.sell_price || savedMatch?.sell_price || 0);
    const skuPromo = Number(draftMatch?.promo_price || savedMatch?.promo_price || 0);
    const promoLabel = (draftMatch?.promo_label || savedMatch?.promo_label || '').trim();
    const imgUrl = (draftMatch?.image_url || savedMatch?.image_url || '').trim();

    if (regularPrice > 0) {
      setAdOriginalPrice(String(regularPrice));
    }
    if (skuPromo > 0 && (regularPrice <= 0 || skuPromo < regularPrice)) {
      setAdPromoPrice(String(skuPromo));
    }
    if (!adTitle.trim() && productName) {
      setAdTitle(promoLabel ? `${productName} — ${promoLabel}` : `${productName} Special Promo`);
    }
    if (!adDesc.trim() && productName) {
      setAdDesc(
        `Grab ${productName} (${unitLabel}) at our special promo rate while stocks last!`
      );
    }
    if (!adImage.trim() && imgUrl) {
      setAdImage(imgUrl);
    }
  };

  const handleRefreshAdStatus = async (adId: string) => {
    setSaving(true);
    try {
      const st = await api.getAdStatus(session.token, adId);
      if (st.ad) {
        setVendorAds((prev) => [st.ad!, ...prev.filter((a) => a.id !== st.ad!.id)]);
      }
      if (st.ad?.status === 'published' || st.payment?.status === 'completed') {
        setAdStatusNotice({
          tone: 'ok',
          text: `Payment confirmed${st.ad?.mpesa_receipt ? ` (${st.ad.mpesa_receipt})` : ''}! Your Store Ad is LIVE.`,
        });
        await onRefreshVendorMarket();
        onNotify('Store Ad is live!');
      } else if (st.payment?.status === 'failed') {
        setAdStatusNotice({
          tone: 'err',
          text: st.payment.result_desc || 'M-Pesa payment was cancelled or failed.',
        });
      } else {
        setAdStatusNotice({
          tone: 'warn',
          text: `Status: ${st.ad?.status || 'unpaid'}. Complete the M-Pesa STK prompt or retry below.`,
        });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to check ad status', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteVendorAd = async (adId: string) => {
    setSaving(true);
    try {
      await api.manageVendorAd(session.token, { action: 'delete', id: adId });
      setVendorAds((prev) => prev.filter((a) => a.id !== adId));
      if (editingAdId === adId) {
        handleCancelEditAd();
      }
      await onRefreshVendorMarket();
      onNotify('Store promotion deleted');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete promotion', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handlePayPublishAd = async (e: React.FormEvent, existingDraft?: SponsoredAd) => {
    e.preventDefault();
    const titleVal = existingDraft ? existingDraft.title : adTitle.trim();
    const descVal = existingDraft ? existingDraft.description : adDesc.trim();
    if (!titleVal || !descVal) {
      onNotify('Promotion headline and details are required.', 'err');
      return;
    }

    const parsedFormOriginal = Number(adOriginalPrice);
    const parsedFormPromo = Number(adPromoPrice);
    const formOriginalKes =
      Number.isFinite(parsedFormOriginal) && parsedFormOriginal > 0 ? parsedFormOriginal : null;
    const formPromoKes =
      Number.isFinite(parsedFormPromo) && parsedFormPromo > 0 ? parsedFormPromo : null;

    const effectiveOrigKes = existingDraft
      ? existingDraft.original_price_kes ?? null
      : formOriginalKes;
    const effectivePromoKes = existingDraft
      ? existingDraft.promo_price_kes ?? null
      : formPromoKes;
    const savingsInfo = computePromoSavings(effectiveOrigKes, effectivePromoKes);
    const derivedPromoBadge = existingDraft
      ? existingDraft.promo_badge
      : savingsInfo.hasDiscount
      ? `Save KES ${Math.round(savingsInfo.savedAmount).toLocaleString()}`
      : undefined;

    if (editingAdId && !existingDraft) {
      setSaving(true);
      setAdStatusNotice(null);
      try {
        const res = await api.manageVendorAd(session.token, {
          action: 'update',
          id: editingAdId,
          title: titleVal,
          description: descVal,
          offer_policy: adPolicy.trim(),
          payment_method: adPayMethod.trim(),
          link_url: adLink.trim(),
          image_url: adImage.trim(),
          original_price_kes: formOriginalKes,
          promo_price_kes: formPromoKes,
          ...(derivedPromoBadge ? { promo_badge: derivedPromoBadge } : {}),
        });
        const updatedAd = res.ad;
        if (updatedAd) {
          setVendorAds((prev) => prev.map((a) => (a.id === updatedAd.id ? updatedAd : a)));
        }
        handleCancelEditAd();
        setAdStatusNotice({
          tone: 'ok',
          text: 'Store promotion details updated.',
        });
        await onRefreshVendorMarket();
        onNotify('Store promotion updated');
      } catch (err) {
        setAdStatusNotice({
          tone: 'err',
          text: err instanceof Error ? err.message : 'Failed to update promotion',
        });
        onNotify(err instanceof Error ? err.message : 'Failed to update promotion', 'err');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!editingAdId && isStoreApp) {
      setSaving(true);
      setAdStatusNotice(null);
      try {
        const selectedTierSpec = resolveAdTierSpec(existingDraft?.ad_tier || adTier, platformPricing);
        const res = await api.submitVendorAd(session.token, {
          title: titleVal,
          description: descVal,
          offer_policy: existingDraft ? existingDraft.offer_policy : adPolicy.trim(),
          payment_method: existingDraft ? existingDraft.payment_method : adPayMethod.trim(),
          link_url: existingDraft ? existingDraft.link_url : adLink.trim(),
          image_url: existingDraft ? existingDraft.image_url : adImage.trim(),
          original_price_kes: effectiveOrigKes,
          promo_price_kes: effectivePromoKes,
          ...(derivedPromoBadge ? { promo_badge: derivedPromoBadge } : {}),
          ad_tier: existingDraft?.ad_tier || adTier,
          amount_kes: selectedTierSpec.amount_kes,
        });
        setVendorAds((prev) => [res.ad, ...prev.filter((a) => a.id !== res.ad.id)]);
        if (!existingDraft) {
          setAdPromoSkuId('');
          setAdTitle('');
          setAdDesc('');
          setAdPolicy('');
          setAdPayMethod('');
          setAdLink('');
          setAdImage('');
          setAdOriginalPrice('');
          setAdPromoPrice('');
        }
        setAdStatusNotice({
          tone: 'ok',
          text: `Ad draft saved (${selectedTierSpec.label}). Open your Maze® Web Dashboard in a browser to pay and publish it live.`,
        });
        onNotify('Ad draft saved — publish from the Maze® Web Dashboard');
      } catch (err) {
        setAdStatusNotice({
          tone: 'err',
          text: err instanceof Error ? err.message : 'Failed to save ad draft',
        });
        onNotify(err instanceof Error ? err.message : 'Failed to save ad draft', 'err');
      } finally {
        setSaving(false);
      }
      return;
    }

    const cleanPhone = mpesaPhone.trim();
    if (!cleanPhone) {
      onNotify('Enter an M-Pesa phone number (e.g. 254712345678).', 'err');
      return;
    }
    setSaving(true);
    setAdStatusNotice(null);
    try {
      const selectedTierSpec = resolveAdTierSpec(existingDraft?.ad_tier || adTier, platformPricing);
      const res = await api.requestAdPublish(session.token, {
        ...(existingDraft ? { id: existingDraft.id } : {}),
        title: titleVal,
        description: descVal,
        offer_policy: existingDraft ? existingDraft.offer_policy : adPolicy.trim(),
        payment_method: existingDraft ? existingDraft.payment_method : adPayMethod.trim(),
        link_url: existingDraft ? existingDraft.link_url : adLink.trim(),
        image_url: existingDraft ? existingDraft.image_url : adImage.trim(),
        original_price_kes: effectiveOrigKes,
        promo_price_kes: effectivePromoKes,
        ...(derivedPromoBadge ? { promo_badge: derivedPromoBadge } : {}),
        ad_tier: existingDraft?.ad_tier || adTier,
        phone: cleanPhone,
      });
      setVendorAds((prev) => [res.ad, ...prev.filter((a) => a.id !== res.ad.id)]);
      if (!existingDraft) {
        setAdPromoSkuId('');
        setAdTitle('');
        setAdDesc('');
        setAdPolicy('');
        setAdPayMethod('');
        setAdLink('');
        setAdImage('');
        setAdOriginalPrice('');
        setAdPromoPrice('');
      }
      setAdStatusNotice({
        tone: 'ok',
        text:
          res.customer_message ||
          `M-Pesa STK Push sent to ${cleanPhone} for KES ${res.amount_kes} (${selectedTierSpec.label}). Enter your M-Pesa PIN to publish automatically.`,
      });
      startAdPolling(res.ad.id);
    } catch (err) {
      if (err instanceof ApiHttpError && (err.status === 503 || err.code === 'mpesa_not_configured')) {
        await loadState();
        setAdStatusNotice({
          tone: 'warn',
          text: 'Ad saved as Unpaid Draft. Configure Safaricom Daraja M-Pesa keys on server to process live ad tier STK Push prompts.',
        });
        onNotify('Ad saved as Unpaid Draft (Daraja M-Pesa not yet configured)');
      } else {
        setAdStatusNotice({
          tone: 'err',
          text: err instanceof Error ? err.message : 'Failed to initiate M-Pesa STK Push',
        });
        onNotify(err instanceof Error ? err.message : 'Failed to publish ad', 'err');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAdImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressMediaForStorageMode(file, 'banner', mediaStorageMode);
      let finalUrl = compressed.dataUrl;
      if (isOnline) {
        try {
          const uploaded = await api.uploadMedia(session.token, {
            kind: 'banner',
            data_url: compressed.dataUrl,
            canonical_id: `ad_${session.uid}_${Date.now().toString(36)}`,
            width: compressed.width,
            height: compressed.height,
          });
          if (uploaded?.url) finalUrl = uploaded.url;
        } catch {
          // Retain compressed dataUrl fallback offline
        }
      }
      setAdImage(finalUrl);
      onNotify('Banner image attached & compressed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to attach banner image', 'err');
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
        s.brand.toLowerCase().includes(q) ||
        s.barcode.toLowerCase().includes(q)
      );
    });
  }, [lowStockOnly, skuDrafts, skuFilter]);

  const filteredListings = useMemo(() => {
    const q = marketSearch.trim().toLowerCase();
    return b2bScopedListings.filter((v) => {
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
  }, [b2bScopedListings, marketCounty, marketSearch]);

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
    () =>
      summarizeBusiness(skus, filteredRestocks, filteredSales, new Date(), {
        etimsConfig,
        events: ownedEvents,
      }),
    [etimsConfig, filteredRestocks, filteredSales, ownedEvents, skus]
  );

  const shiftSummary = useMemo(
    () => summarizeShiftPayments(filteredSales),
    [filteredSales]
  );

  const wholesaleExposure = useMemo(() => summarizeWholesaleExposure(sales), [sales]);

  const selectedReportShift = useMemo(() => {
    if (selectedReportShiftId === 'live') return activeShift;
    return shifts.find((s) => s.id === selectedReportShiftId) || activeShift || null;
  }, [activeShift, selectedReportShiftId, shifts]);

  const elaborateZReport = useMemo(
    () =>
      summarizeElaborateZReport({
        skus,
        restocks: filteredRestocks,
        sales: selectedReportShiftId === 'live' ? filteredSales : sales,
        allSalesForDebtCollections: sales,
        shift: selectedReportShift,
        movements: shiftMovements,
        auditEvents: posAuditEvents,
        unclaimedMpesaPool: unclaimedC2bPool,
        etimsConfig,
        startIso: selectedReportShiftId === 'live' ? sumStart || null : null,
        endIso: selectedReportShiftId === 'live' ? sumEnd || null : null,
        reportType: selectedReportShift?.status === 'CLOSED' ? 'Z' : 'X',
        printedBy: activeCashier ? activeCashier.name : session.username,
      }),
    [
      activeCashier,
      etimsConfig,
      filteredRestocks,
      filteredSales,
      posAuditEvents,
      sales,
      selectedReportShift,
      selectedReportShiftId,
      session.username,
      shiftMovements,
      skus,
      sumEnd,
      sumStart,
      unclaimedC2bPool,
    ]
  );

  const activeShiftLiveReport = useMemo(
    () =>
      summarizeElaborateZReport({
        skus,
        restocks,
        sales,
        allSalesForDebtCollections: sales,
        shift: activeShift,
        movements: shiftMovements,
        auditEvents: posAuditEvents,
        unclaimedMpesaPool: unclaimedC2bPool,
        etimsConfig,
        reportType: 'X',
        printedBy: activeCashier ? activeCashier.name : session.username,
      }),
    [
      activeCashier,
      activeShift,
      etimsConfig,
      posAuditEvents,
      restocks,
      sales,
      session.username,
      shiftMovements,
      skus,
      unclaimedC2bPool,
    ]
  );

  const configuredBankAccounts = useMemo<VendorBankAccount[]>(
    () => (profile.bank_accounts || []).filter((acc) => acc.active !== false),
    [profile.bank_accounts]
  );

  const selectedBankAccount = useMemo(() => {
    if (configuredBankAccounts.length === 0) return null;
    return (
      configuredBankAccounts.find((a) => a.id === bankAccountId) || configuredBankAccounts[0]
    );
  }, [bankAccountId, configuredBankAccounts]);

  const savedCreditCustomers = useMemo(() => {
    const todayIso = todayIsoDate();
    const map = new Map<
      string,
      {
        name: string;
        phone?: string;
        kraPin?: string;
        totalCredit: number;
        paidAmount: number;
        outstandingBalance: number;
        overdueBalance: number;
        earliestDueDate?: string;
        targetSale?: VendorSale;
      }
    >();
    for (const s of sales) {
      if (s.payment_method !== 'credit' || s.rcpt_ty_cd === 'R') continue;
      const rawName = (s.customer_name || '').trim();
      if (!rawName || rawName === 'Walk-in Credit') continue;
      const key = rawName.toLowerCase();
      const total = Math.max(0, Number(s.total || 0));
      const paid =
        s.paid === true ? total : Math.min(total, Math.max(0, Number(s.credit_paid_amount || 0)));
      const balance = Math.max(0, Math.round((total - paid) * 100) / 100);
      const isOverdue =
        balance > 0.01 && Boolean(s.credit_due_date) && String(s.credit_due_date) < todayIso;
      const existing = map.get(key) || {
        name: rawName,
        phone: s.customer_phone,
        kraPin: s.customer_kra_pin,
        totalCredit: 0,
        paidAmount: 0,
        outstandingBalance: 0,
        overdueBalance: 0,
        earliestDueDate: undefined,
        targetSale: undefined,
      };
      existing.totalCredit = Math.round((existing.totalCredit + total) * 100) / 100;
      existing.paidAmount = Math.round((existing.paidAmount + paid) * 100) / 100;
      existing.outstandingBalance =
        Math.round((existing.outstandingBalance + balance) * 100) / 100;
      if (isOverdue) {
        existing.overdueBalance = Math.round((existing.overdueBalance + balance) * 100) / 100;
      }
      if (!existing.phone && s.customer_phone) existing.phone = s.customer_phone;
      if (!existing.kraPin && s.customer_kra_pin) existing.kraPin = s.customer_kra_pin;
      if (balance > 0.01) {
        if (
          s.credit_due_date &&
          (!existing.earliestDueDate || s.credit_due_date < existing.earliestDueDate)
        ) {
          existing.earliestDueDate = s.credit_due_date;
        }
        if (!existing.targetSale) existing.targetSale = s;
      }
      map.set(key, existing);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.outstandingBalance - a.outstandingBalance || a.name.localeCompare(b.name)
    );
  }, [sales]);

  const pendingBankCount = useMemo(
    () =>
      sales.filter(
        (s) =>
          s.rcpt_ty_cd !== 'R' &&
          (s.payment_method === 'bank_transfer' ||
            (s.payment_method === 'split' && Number(s.bank_amount || 0) > 0.01)) &&
          s.settlement_status === 'pending_clearance'
      ).length,
    [sales]
  );

  const creditLedgerRowCount = useMemo(
    () =>
      sales.filter(
        (s) => s.rcpt_ty_cd !== 'R' && s.payment_method === 'credit' && s.paid !== true
      ).length,
    [sales]
  );

  const ledgerFilteredSales = useMemo(() => {
    if (ledgerFilter === 'pending_bank') {
      return sales.filter(
        (s) =>
          s.rcpt_ty_cd !== 'R' &&
          (s.payment_method === 'bank_transfer' ||
            (s.payment_method === 'split' && Number(s.bank_amount || 0) > 0.01)) &&
          s.settlement_status === 'pending_clearance'
      );
    }
    if (ledgerFilter === 'credit_ledger') {
      return sales.filter((s) => s.rcpt_ty_cd !== 'R' && s.payment_method === 'credit');
    }
    return sales;
  }, [ledgerFilter, sales]);

  const restockDraftTotal = useMemo(
    () =>
      restockRows.reduce(
        (acc, r) => acc + Math.max(0, Number(r.qty || 0)) * Math.max(0, Number(r.unit_cost || 0)),
        0
      ),
    [restockRows]
  );

  const navLabels = useMemo(() => {
    switch (vertical.id) {
      case 'Travelling & Transport':
        return {
          purchases: 'Fleet & Fuel',
          inventory: 'Routes & Fares',
          sales: 'Ticketing',
          market: 'Live Routes',
        };
      case 'Events & Planners':
        return {
          purchases: 'Crew & Setup',
          inventory: 'Events & Hire',
          sales: 'Ticket Gate',
          market: 'Events Market',
        };
      case 'Services':
        return {
          purchases: 'Supplies',
          inventory: 'Service Menu',
          sales: 'Chair POS',
          market: 'Service Market',
        };
      case 'Food':
        return {
          purchases: 'Ingredients',
          inventory: 'Menu Board',
          sales: 'Order POS',
          market: 'Food Market',
        };
      case 'Groceries':
        return {
          purchases: 'Farm Intake',
          inventory: 'Produce Stock',
          sales: 'Stall POS',
          market: 'Fresh Market',
        };
      case 'Wholesalers & Distributors':
        return {
          purchases: 'Factory & Depot',
          inventory: 'Cartons & Tiers',
          sales: 'B2B / Van POS',
          market: 'B2B Market',
        };
      default:
        return {
          purchases: 'Purchases',
          inventory: 'Inventory',
          sales: 'Quick POS',
          market: 'Vendor Market',
        };
    }
  }, [vertical.id]);

  const DESKTOP_NAV_ITEMS: Array<{
    id: BizTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = isReadOnlyFinanceRole
    ? [
        { id: 'erp', label: 'Accounting & ERP', icon: <Landmark className="w-4 h-4" /> },
        { id: 'summary', label: 'Summary', icon: <BarChart3 className="w-4 h-4" /> },
      ]
    : [
        { id: 'purchases', label: navLabels.purchases, icon: <Receipt className="w-4 h-4" /> },
        { id: 'inventory', label: navLabels.inventory, icon: <Package className="w-4 h-4" /> },
        { id: 'sales', label: navLabels.sales, icon: <ShoppingBag className="w-4 h-4" /> },
        { id: 'market', label: navLabels.market, icon: <Store className="w-4 h-4" /> },
        ...(isWholesalerOrSupplier || incomingB2bOrders.length > 0
          ? [
              {
                id: 'b2b_inbox' as BizTab,
                label: 'Incoming B2B Orders',
                icon: <Inbox className="w-4 h-4" />,
                badge: incomingB2bUnreadCount,
              },
            ]
          : []),
        { id: 'summary', label: 'Summary', icon: <BarChart3 className="w-4 h-4" /> },
        { id: 'erp', label: 'ERP', icon: <Landmark className="w-4 h-4" /> },
        { id: 'more', label: 'More', icon: <LayoutGrid className="w-4 h-4" /> },
      ];

  const MOBILE_NAV_ITEMS: Array<{ id: BizTab; label: string; icon: React.ReactNode }> = isReadOnlyFinanceRole
    ? [
        { id: 'erp', label: 'ERP', icon: <Landmark className="w-4 h-4" /> },
        { id: 'summary', label: 'Summary', icon: <BarChart3 className="w-4 h-4" /> },
      ]
    : [
        { id: 'purchases', label: navLabels.purchases, icon: <Receipt className="w-4 h-4" /> },
        { id: 'inventory', label: navLabels.inventory, icon: <Package className="w-4 h-4" /> },
        { id: 'sales', label: navLabels.sales, icon: <ShoppingBag className="w-4 h-4" /> },
        { id: 'erp', label: 'ERP', icon: <Landmark className="w-4 h-4" /> },
        { id: 'more', label: 'More', icon: <LayoutGrid className="w-4 h-4" /> },
      ];

  const cashChangeDue =
    salePaymentMethod === 'cash' &&
    tenderedCash !== '' &&
    Number(tenderedCash) >= saleDraftTotal
      ? Number(tenderedCash) - saleDraftTotal
      : 0;

  return (
    <div className="min-h-screen warm-bento-canvas text-[#111827] flex flex-col pb-[calc(5.75rem+env(safe-area-inset-bottom,0px))] lg:pb-8">
      {/* Top Bar: Flat 1px-bordered 3-Zone Navigation (Proportional, zero right-edge clipping) */}
      <header className="sticky top-0 z-30 safe-top maze-header-shell bg-[#FFFFFF] border-b border-[#E2E8F0]">
        <div className="maze-header-inner">
          {/* Zone 1: Brand Left */}
          <div className="flex items-center gap-2 min-w-0 flex-1 lg:flex-none">
            {profile.icon ? (
              <StoreAvatar
                icon={profile.icon}
                name={profile.shop_name || session.username}
                size="sm"
                verified
                role="vendor"
              />
            ) : (
              <img
                src="/business-icon.png"
                alt="Maze® Business"
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-[6px] border border-[#E2E8F0] object-cover shrink-0"
                referrerPolicy="no-referrer"
              />
            )}
            <div className="min-w-0 flex-1">
              <span className="text-[13px] sm:text-base font-semibold tracking-tight text-[#0F172A] truncate block leading-tight">
                {vertical.appTitle}
              </span>
              <span className="hidden xl:block text-[11px] text-[#64748B] leading-none truncate max-w-[175px]">
                {profile.shop_name ||
                  (locationComplete
                    ? `${profile.town}, ${profile.county}`
                    : vertical.businessSubtitle)}
              </span>
            </div>
          </div>

          {/* Zone 2: Flexible / Scrollable Center Nav */}
          {!isCashierLocked && (
            <div className="hidden lg:flex maze-header-center">
              <nav
                className="mx-auto flex items-center gap-1 rounded-[8px] p-1 w-max bg-[#F5F5F4] border border-[#E2E8F0]"
                aria-label="Business navigation"
              >
                {DESKTOP_NAV_ITEMS.map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      style={
                        active
                          ? { backgroundColor: vertical.theme.primaryHex }
                          : undefined
                      }
                      className={`maze-nav-pill inline-flex items-center rounded-[6px] font-medium transition-colors duration-150 min-h-[36px] ${
                        active
                          ? 'text-white'
                          : 'text-[#0F172A] hover:bg-[#FFFFFF]'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                      {typeof item.badge === 'number' && item.badge > 0 && (
                        <span className="ml-1 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-[4px] bg-[#E85D04] text-white text-[10px] font-mono font-semibold tabular-nums">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>
          )}

          {/* Zone 3: Crisp Action Buttons */}
          <div className="maze-header-right">
            <SyncBadge
              status={syncStatus}
              isOnline={isOnline}
              syncing={saving || batchSyncBusy}
              quotaRatio={storageQuotaRatio}
              deviceLabel={registeredDevice.label}
              onSyncNow={
                offlinePosBatches.length > 0
                  ? () => void handleSyncOfflinePosBatches()
                  : undefined
              }
            />

            {isCashierLocked || isReadOnlyFinanceRole ? (
              <button
                type="button"
                onClick={() => setPinModalOpen(true)}
                className="maze-action-pill shrink-0 inline-flex items-center rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132] hover:bg-[#D1FAE5] font-semibold min-h-[36px] transition-colors max-w-[165px] sm:max-w-none"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {isReadOnlyFinanceRole ? `${activeCashier?.role.toUpperCase()}: ` : 'Till: '}
                  {activeCashier?.name}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setPinModalOpen(true)}
                  aria-label="Lock Counter to Cashier PIN"
                  title="Lock Counter to Cashier PIN"
                  style={{
                    backgroundColor: vertical.theme.tintBgCss,
                    borderColor: vertical.theme.tintBorderCss,
                    color: vertical.theme.tintTextHex,
                  }}
                  className="maze-action-pill inline-flex items-center rounded-[6px] border font-medium hover:opacity-90 min-h-[36px] transition-opacity"
                >
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden xl:inline">Till Lock</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPosModalOpen(true)}
                  aria-label="POS Sync"
                  title="POS & CSV Sync"
                  className="hidden sm:inline-flex maze-action-pill items-center rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] font-medium text-[#0F172A] hover:bg-[#F5F5F4] min-h-[36px] transition-colors"
                >
                  <Database className="w-3.5 h-3.5 shrink-0" style={{ color: vertical.theme.primaryHex }} />
                  <span className="hidden 2xl:inline">POS Sync</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenChat()}
                  aria-label="Messages"
                  title="Customer & Support Messages"
                  className="relative maze-action-pill inline-flex items-center rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] font-medium text-[#0F172A] hover:bg-[#F5F5F4] min-h-[36px] transition-colors"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" style={{ color: vertical.theme.primaryHex }} />
                  <span className="hidden 2xl:inline">Messages</span>
                  {unreadChat && <span className="w-2 h-2 rounded-[2px] bg-[#DC2626] shrink-0" />}
                </button>

                {IS_UNIFIED_FLAVOR && onSwitchToHousehold && (
                  <button
                    type="button"
                    onClick={onSwitchToHousehold}
                    title="Switch to Maze® Household"
                    className="hidden sm:inline-flex maze-action-pill items-center rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] font-medium text-[#0F172A] hover:bg-[#F5F5F4] min-h-[36px] transition-colors"
                  >
                    <Home className="w-3.5 h-3.5 text-[#0F5132] shrink-0" />
                    <span className="hidden xl:inline">Household</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onOpenAccount('account')}
                  title={session.admin ? 'Admin & Account Settings' : 'Account Settings'}
                  className="maze-action-pill shrink-0 inline-flex items-center rounded-[6px] bg-[#0F172A] text-white font-medium hover:bg-[#1E293B] min-h-[36px] transition-colors"
                >
                  {session.admin ? (
                    <ShieldCheck className="w-3.5 h-3.5 text-[#6EE7B7] shrink-0" />
                  ) : (
                    <User className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="max-w-[56px] sm:max-w-[96px] truncate">{session.username}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Minimal Location & Type Info Bar (rolls up smoothly when scrolling down on mobile) */}
      <div
        className={`bg-[#FFFFFF] text-xs text-[#64748B] transition-all duration-200 overflow-hidden ${
          locationBannerCollapsed && !editingLocation && locationComplete
            ? 'max-h-0 opacity-0 py-0 border-b-0 lg:max-h-24 lg:opacity-100 lg:py-2 lg:border-b lg:border-[#E2E8F0]'
            : 'max-h-28 opacity-100 px-3 sm:px-4 py-1.5 sm:py-2 border-b border-[#E2E8F0]'
        }`}
      >
        <div className="maze-container flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 min-w-0 flex-1">
            <MapPin className="w-3.5 h-3.5 shrink-0" style={{ color: vertical.theme.primaryHex }} />
            <span
              className="px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-semibold border bg-[#F8FAFC] shrink-0"
              style={{
                borderColor: vertical.theme.tintBorderCss,
                color: vertical.theme.tintTextHex,
              }}
            >
              {vertical.gridLabel}
            </span>
            {locationComplete ? (
              <span className="truncate text-[#334155]">
                <strong className="text-[#0F172A]">{profile.shop_name || session.username}</strong>
                <span className="hidden sm:inline">
                  {' '}
                  — {profile.exact_location}, {profile.town}, {profile.county}
                </span>
                <span className="sm:hidden"> · {profile.town || profile.county}</span>
              </span>
            ) : (
              <span className="text-[#B45309] font-semibold truncate">
                Set shop location to list on Prices.
              </span>
            )}
          </div>
          {!isCashierLocked && (
            <div className="flex items-center gap-1.5 shrink-0">
              {IS_UNIFIED_FLAVOR && onSwitchToHousehold && (
                <button
                  type="button"
                  onClick={onSwitchToHousehold}
                  className="sm:hidden inline-flex items-center gap-1 px-2 py-1 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[11px] font-semibold text-[#334155]"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  Home
                </button>
              )}
              <button
                type="button"
                onClick={() => selectTab('more')}
                className="px-2 py-1 rounded-[6px] border bg-[#FFFFFF] hover:bg-[#F8FAFC] font-semibold text-[11px] transition-colors"
                style={{
                  borderColor: vertical.theme.tintBorderCss,
                  color: vertical.theme.tintTextHex,
                }}
              >
                Type
              </button>
              <button
                type="button"
                onClick={() => setEditingLocation((v) => !v)}
                style={{ background: vertical.theme.primaryHex }}
                className="px-2.5 py-1 rounded-[6px] hover:opacity-90 text-white font-semibold text-[11px] transition-opacity"
              >
                {editingLocation ? 'Close' : locationComplete ? 'Edit Shop' : 'Set Location'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Content */}
      <main className="maze-container px-3 sm:px-6 pt-5 flex-1 space-y-5">
        {/* Mandatory Shop Location Card (Hidden in Cashier Lock Mode) */}
        {!isCashierLocked && (!locationComplete || editingLocation) && (
          <section className="bento-glass border-[#BCE6C6] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Shop Location &amp; Store Identity (Kenya)
                </h2>
                <p className="text-xs text-slate-600">
                  Required so buyers on Vendor Prices know exactly which county, town, and street/building your store operates from.
                </p>
              </div>
              <button
                type="button"
                disabled={shopGpsLoading}
                onClick={handleDetectShopGps}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <LocateFixed className="w-3.5 h-3.5 shrink-0" />
                <span>{shopGpsLoading ? 'Detecting GPS...' : 'Use GPS Location'}</span>
              </button>
            </div>

            <form onSubmit={handleSaveLocation} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  County (Required)
                </label>
                <select
                  value={profile.county}
                  onChange={(e) => {
                    const nextCounty = e.target.value;
                    const list = townsForCounty(nextCounty);
                    setProfile((p) => ({
                      ...p,
                      county: nextCounty,
                      town:
                        list.length > 0 && !list.some((t) => t.toLowerCase() === p.town.trim().toLowerCase())
                          ? list[0]
                          : p.town,
                    }));
                  }}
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
                <LocationSearchSelect
                  value={profile.town}
                  county={profile.county}
                  onChange={(nextTown, matchedCounty) =>
                    setProfile((p) => ({
                      ...p,
                      town: nextTown,
                      ...(matchedCounty && !p.county ? { county: matchedCounty } : {}),
                    }))
                  }
                  allowCustom
                  required
                  placeholder="Search town or estate..."
                  ariaLabel="Shop Town or Estate"
                />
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

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  M-Pesa Till / Paybill (Optional for QR)
                </label>
                <input
                  type="text"
                  value={profile.mpesa_till_or_paybill || ''}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, mpesa_till_or_paybill: e.target.value }))
                  }
                  placeholder="e.g. Till 542100 or Paybill 247247"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bank / PesaLink Account Hint (Optional)
                </label>
                <input
                  type="text"
                  value={profile.bank_account_hint || ''}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, bank_account_hint: e.target.value }))
                  }
                  placeholder="e.g. KCB 1102345678 / Equity"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm min-h-[42px]"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      Receiving Bank Accounts (POS Dropdown)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Configure standard receiving accounts &amp; default rail (PesaLink, EFT, RTGS) so cashiers pick cleanly instead of typing free-text names.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setProfile((p) => ({
                        ...p,
                        bank_accounts: [
                          ...(p.bank_accounts || []),
                          {
                            id: `bank_${makeLocalId()}`,
                            label: 'Main Business Account',
                            bank_name: 'KCB Bank',
                            account_number: '',
                            default_rail: 'PesaLink',
                            active: true,
                          },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Bank Account
                  </button>
                </div>
                {(profile.bank_accounts || []).length > 0 && (
                  <div className="space-y-2">
                    {(profile.bank_accounts || []).map((acc, idx) => (
                      <div
                        key={acc.id || idx}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-lg border border-slate-200 bg-white p-2 text-xs"
                      >
                        <input
                          type="text"
                          value={acc.label}
                          onChange={(e) =>
                            setProfile((p) => ({
                              ...p,
                              bank_accounts: (p.bank_accounts || []).map((row, rIdx) =>
                                rIdx === idx ? { ...row, label: e.target.value } : row
                              ),
                            }))
                          }
                          placeholder="Label (e.g. KCB Wholesale)"
                          className="sm:col-span-3 rounded-lg border border-slate-300 px-2.5 py-1.5"
                        />
                        <select
                          aria-label={`Bank institution ${idx + 1}`}
                          value={
                            KENYA_DEFAULT_BANKS.includes(
                              acc.bank_name as (typeof KENYA_DEFAULT_BANKS)[number]
                            )
                              ? acc.bank_name
                              : 'Other'
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            setProfile((p) => ({
                              ...p,
                              bank_accounts: (p.bank_accounts || []).map((row, rIdx) =>
                                rIdx === idx
                                  ? { ...row, bank_name: val === 'Other' ? row.bank_name || 'Bank' : val }
                                  : row
                              ),
                            }));
                          }}
                          className="sm:col-span-3 rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white"
                        >
                          {KENYA_DEFAULT_BANKS.map((bk) => (
                            <option key={bk} value={bk}>
                              {bk}
                            </option>
                          ))}
                          <option value="Other">Other Bank</option>
                        </select>
                        <input
                          type="text"
                          value={acc.account_number || ''}
                          onChange={(e) =>
                            setProfile((p) => ({
                              ...p,
                              bank_accounts: (p.bank_accounts || []).map((row, rIdx) =>
                                rIdx === idx ? { ...row, account_number: e.target.value } : row
                              ),
                            }))
                          }
                          placeholder="Account / Till No."
                          className="sm:col-span-3 rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono"
                        />
                        <select
                          aria-label={`Default transfer rail ${idx + 1}`}
                          value={acc.default_rail || 'PesaLink'}
                          onChange={(e) =>
                            setProfile((p) => ({
                              ...p,
                              bank_accounts: (p.bank_accounts || []).map((row, rIdx) =>
                                rIdx === idx
                                  ? { ...row, default_rail: e.target.value as BankTransferRail }
                                  : row
                              ),
                            }))
                          }
                          className="sm:col-span-2 rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
                        >
                          {BANK_TRANSFER_RAILS.map((rail) => (
                            <option key={rail.id} value={rail.id}>
                              {rail.id}
                            </option>
                          ))}
                        </select>
                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setProfile((p) => ({
                                ...p,
                                bank_accounts: (p.bank_accounts || []).filter(
                                  (_, rIdx) => rIdx !== idx
                                ),
                              }))
                            }
                            aria-label="Remove receiving bank account"
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-[#D92B2B]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="sm:col-span-2 lg:col-span-3">
                <StoreIconPicker
                  value={profile.icon}
                  shopName={profile.shop_name || session.username}
                  onChange={(nextIcon) => setProfile((p) => ({ ...p, icon: nextIcon }))}
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div>
                  <p className="text-xs font-bold text-slate-900">Buyer Stock Display Mode</p>
                  <p className="text-[11px] text-slate-500">
                    Choose whether shoppers see exact units or hybrid tiers (In Stock / Low Stock / Only X left).
                  </p>
                </div>
                <div className="inline-flex rounded-xl border border-slate-300 bg-white p-1 shrink-0">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleToggleStockDisplayMode('exact')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      stockDisplayMode === 'exact'
                        ? 'bg-[#2EAB48] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Exact Units Left
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleToggleStockDisplayMode('relative')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      stockDisplayMode === 'relative'
                        ? 'bg-[#2EAB48] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Relative Availability
                  </button>
                </div>
              </div>

              {/* Phantom Inventory Safety Buffer & Anti-Scraping Price Controls */}
              <div className="sm:col-span-2 lg:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-900 mb-1">
                    Phantom Inventory Safety Buffer (Storewide)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      max="500"
                      value={profile.stock_safety_buffer ?? 0}
                      onChange={(e) =>
                        setProfile((p) => ({
                          ...p,
                          stock_safety_buffer: Math.max(0, Math.floor(Number(e.target.value || 0))),
                        }))
                      }
                      className="w-24 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold tabular-nums"
                    />
                    <span className="text-[11px] text-slate-600">
                      units held back from public stock counts to prevent damaged/trolley shelf misses.
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-900 mb-1">
                    Anti-Price-Scraping Visibility
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={profile.price_visibility || 'public'}
                      onChange={(e) =>
                        setProfile((p) => ({
                          ...p,
                          price_visibility: e.target.value as PriceVisibilityMode,
                        }))
                      }
                      className="flex-1 min-w-[180px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
                    >
                      <option value="public">Public Prices (All Shoppers)</option>
                      <option value="promo_only">Stock + Promo Offers Only (Hide Shelf Prices)</option>
                      <option value="geo_radius">Local Radius Only (Hide Outside Catchment)</option>
                    </select>
                    {(profile.price_visibility || 'public') === 'geo_radius' && (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min="1"
                          max="250"
                          value={profile.price_radius_km ?? 15}
                          onChange={(e) =>
                            setProfile((p) => ({
                              ...p,
                              price_radius_km: Math.max(1, Math.min(250, Number(e.target.value || 15))),
                            }))
                          }
                          className="w-16 rounded-xl border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold tabular-nums"
                        />
                        <span className="text-[11px] text-slate-600 font-semibold">km</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-end sm:col-span-2 lg:col-span-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2.5 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-sm font-semibold min-h-[42px]"
                >
                  {saving ? 'Saving...' : 'Save Shop Location & Store Identity'}
                </button>
              </div>
            </form>
          </section>
        )}

        {loading ? (
          <div className="bg-white/95 rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500 shadow-sm">
            Loading store workspace...
          </div>
        ) : (
          <>
            {/* Legacy account onboarding: prompt business type if none saved yet */}
            {!isCashierLocked && !profile.business_type && (
              <BusinessTypeSelectorGrid
                activeType=""
                saving={saving}
                title="Choose Your Default Business Type"
                subtitle="Pick your industry mini-app so your account defaults directly to its dedicated interface."
                onSelect={handleSelectBusinessType}
              />
            )}

            {/* Owner-Only 3-Stage Subscription / Trial Lifecycle Banner (never shown to Cashier Lock Mode) */}
            {!isCashierLocked &&
              !effectiveEntitlements.exempt &&
              (effectiveEntitlements.downgrade_stage === 'soft_warning' ||
                effectiveEntitlements.downgrade_stage === 'grace_period' ||
                effectiveEntitlements.downgrade_stage === 'downgraded') && (
                <div
                  role="status"
                  className={`rounded-2xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 shadow-xs ${
                    effectiveEntitlements.downgrade_stage === 'grace_period'
                      ? 'border-red-300 bg-red-50 text-red-950'
                      : effectiveEntitlements.downgrade_stage === 'soft_warning'
                        ? 'border-amber-300 bg-amber-50 text-amber-950'
                        : 'border-slate-300 bg-slate-50 text-slate-900'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        effectiveEntitlements.downgrade_stage === 'grace_period'
                          ? 'text-[#D92B2B]'
                          : effectiveEntitlements.downgrade_stage === 'soft_warning'
                            ? 'text-amber-600'
                            : 'text-slate-600'
                      }`}
                    />
                    <div className="space-y-0.5">
                      <p className="font-bold">
                        {effectiveEntitlements.downgrade_stage === 'soft_warning'
                          ? effectiveEntitlements.on_growth_trial
                            ? `Growth Trial Ending Soon (${effectiveEntitlements.trial_days_remaining}d remaining)`
                            : `Subscription Expiring Soon (${
                                effectiveEntitlements.paid_until
                                  ? Math.max(
                                      0,
                                      Math.ceil(
                                        (Date.parse(effectiveEntitlements.paid_until) - Date.now()) /
                                          86_400_000
                                      )
                                    )
                                  : 0
                              }d remaining)`
                          : effectiveEntitlements.downgrade_stage === 'grace_period'
                            ? `Grace Period Active (${effectiveEntitlements.grace_days_remaining}d left before Free downgrade)`
                            : 'Account Downgraded to Free Plan (Non-Destructive)'}
                      </p>
                      <p className="text-[11px] opacity-90">
                        {effectiveEntitlements.downgrade_stage === 'downgraded'
                          ? `Existing SKUs remain sellable & editable and customer Deni repayments remain open. Adding new SKUs past ${effectiveEntitlements.max_skus ?? 120}, extra staff tills, new credit, KRA eTIMS, and Shop Daraja STK Push are paused.${
                              isStoreApp
                                ? ' Manage your subscription in your Maze® Web account.'
                                : ''
                            }`
                          : effectiveEntitlements.downgrade_stage === 'grace_period'
                            ? `All paid features stay online during your ${effectiveEntitlements.grace_days_remaining}-day grace window. Excess staff and gated tools will pause automatically when grace ends.${
                                isStoreApp
                                  ? ' Manage your subscription in your Maze® Web account.'
                                  : ''
                              }`
                            : `Renew or choose a paid plan to keep unlimited tills, credit sales, eTIMS, and Shop Daraja STK uninterrupted.${
                                isStoreApp
                                  ? ' Manage your subscription in your Maze® Web account.'
                                  : ''
                              }`}
                      </p>
                    </div>
                  </div>
                  {!isStoreApp && (
                    <button
                      type="button"
                      onClick={() => selectTab('more')}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-bold shrink-0 ${
                        effectiveEntitlements.downgrade_stage === 'grace_period'
                          ? 'bg-[#D92B2B] text-white hover:opacity-90'
                          : 'bg-slate-900 text-white hover:bg-slate-800'
                      }`}
                    >
                      Manage Plan
                    </button>
                  )}
                </div>
              )}

            {/* Flat Merchant Shop Header Bar */}
            {!isCashierLocked && (tab === 'inventory' || tab === 'purchases' || tab === 'sales') && (
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] border-b border-[#E5E7EB] rounded-[8px] px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="min-w-0 flex items-center gap-3">
                  <StoreAvatar
                    icon={profile.icon || 'icon:mart-bag'}
                    name={profile.shop_name || session.username}
                    size="md"
                    verified
                    role="vendor"
                  />
                  <div className="min-w-0">
                    <h2 className="text-lg sm:text-xl font-semibold text-[#111827] tracking-tight truncate">
                      {profile.shop_name || session.username}
                      {profile.town ? ` · ${profile.town}` : ''}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#6B7280] font-mono tabular-nums">
                      {bizSummary.sku_count} active {vertical.fields.stockLabel.toLowerCase()} ·{' '}
                      {bizSummary.low_stock_count} alerts · Valuation{' '}
                      {formatMoney(bizSummary.stock_valuation_retail)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => selectTab('sales')}
                    style={{
                      backgroundColor: tab === 'sales' ? vertical.theme.primaryHex : '#0F5132',
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] text-xs font-semibold text-white hover:opacity-95 min-h-[38px] transition-opacity"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    {navLabels.sales}
                  </button>
                  <button
                    type="button"
                    onClick={() => selectTab('purchases')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] text-xs font-semibold min-h-[38px] border transition-colors ${
                      tab === 'purchases'
                        ? 'bg-[#0F5132] border-[#0F5132] text-white'
                        : 'bg-[#FFFFFF] border-[#E5E7EB] text-[#111827] hover:bg-[#F6F6F4]'
                    }`}
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    <span>{navLabels.purchases}</span>
                    {(pendingReceiveOrders.length > 0 || shortFollowupOrders.length > 0) && (
                      <span className="ml-0.5 px-1.5 py-0.5 rounded-[4px] bg-[#E85D04] text-white text-[10px] font-mono font-semibold tabular-nums">
                        {pendingReceiveOrders.length + shortFollowupOrders.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => selectTab('market')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] text-xs font-semibold hover:bg-[#F6F6F4] min-h-[38px] transition-colors"
                  >
                    <Store className="w-3.5 h-3.5 text-[#6B7280]" />
                    {navLabels.market}
                  </button>
                  {(isWholesalerOrSupplier || incomingB2bOrders.length > 0) && (
                    <button
                      type="button"
                      onClick={() => selectTab('b2b_inbox')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] text-xs font-semibold hover:bg-[#F6F6F4] min-h-[38px] transition-colors"
                    >
                      <Inbox className="w-3.5 h-3.5 text-[#0F5132]" />
                      <span>Incoming B2B Orders</span>
                      {incomingB2bUnreadCount > 0 && (
                        <span className="ml-0.5 px-1.5 py-0.5 rounded-[4px] bg-[#E85D04] text-white text-[10px] font-mono font-semibold tabular-nums">
                          {incomingB2bUnreadCount}
                        </span>
                      )}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Category Quick Actions Strip */}
            {!isCashierLocked &&
              (tab === 'inventory' || tab === 'purchases' || tab === 'sales') &&
              vertical.quickActions &&
              vertical.quickActions.length > 0 && (
                <section
                  aria-label="Category quick actions"
                  className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-[8px] p-3 sm:p-4 space-y-2.5"
                >
                  <div className="px-0.5">
                    <h3 className="text-xs font-semibold text-[#111827]">
                      {vertical.shortLabel} Quick Actions
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {vertical.quickActions.map((qa) => {
                      const isPrimary = qa.accent === 'primary';
                      const isAmber = qa.accent === 'amber';
                      return (
                        <button
                          key={qa.id}
                          type="button"
                          onClick={() => handleQuickAction(qa)}
                          style={
                            isPrimary
                              ? { backgroundColor: vertical.theme.primaryHex }
                              : undefined
                          }
                          className={`group rounded-[6px] border p-3 text-left transition-colors flex items-center justify-between gap-2.5 min-w-0 ${
                            isPrimary
                              ? 'border-transparent text-white hover:opacity-95'
                              : isAmber
                                ? 'bg-[#FFF7ED] border-[#FED7AA] text-[#9A3412] hover:bg-[#FFEDD5]'
                                : 'bg-[#FFFFFF] border-[#E5E7EB] text-[#111827] hover:bg-[#F6F6F4]'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate">{qa.label}</p>
                            <p
                              className={`text-[11px] truncate ${
                                isPrimary
                                  ? 'text-white/85'
                                  : isAmber
                                    ? 'text-[#9A3412]/80'
                                    : 'text-[#6B7280]'
                              }`}
                            >
                              {qa.subtitle}
                            </p>
                          </div>
                          <span
                            className={`w-7 h-7 rounded-[4px] flex items-center justify-center shrink-0 ${
                              isPrimary
                                ? 'bg-white/15 text-white'
                                : isAmber
                                  ? 'bg-[#FFEDD5] text-[#E85D04]'
                                  : 'bg-[#F6F6F4] text-[#6B7280]'
                            }`}
                          >
                            {qa.kind === 'scan_barcode' ? (
                              <ScanBarcode className="w-3.5 h-3.5" />
                            ) : qa.kind === 'pos_checkout' ? (
                              <ShoppingBag className="w-3.5 h-3.5" />
                            ) : qa.kind === 'event_publish_seats' ? (
                              <CalendarDays className="w-3.5 h-3.5" />
                            ) : qa.kind === 'event_log_tickets' ? (
                              <Ticket className="w-3.5 h-3.5" />
                            ) : qa.kind === 'transport_dispatch' ||
                              qa.kind === 'transport_add_route' ||
                              qa.kind === 'wholesale_van_load' ? (
                              <Truck className="w-3.5 h-3.5" />
                            ) : qa.kind === 'wholesale_bulk_quote' ||
                              qa.kind === 'hardware_erp_desk' ? (
                              <BarChart3 className="w-3.5 h-3.5" />
                            ) : (
                              <Plus className="w-3.5 h-3.5" />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

            {/* PURCHASES / RECEIVE STOCK VERIFICATION / RESTOCK & EXPENSE LEDGER */}
            {tab === 'purchases' && !isCashierLocked && (
              <div className="space-y-5">
                {/* Sub-Tab Bar inside Purchases */}
                <div className="bento-glass p-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPurchasesSubTab('receive')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors min-h-[38px] ${
                        purchasesSubTab === 'receive'
                          ? 'bg-[#059669] text-white shadow-sm'
                          : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Package className="w-3.5 h-3.5" />
                      <span>Receive Stock (B2B Verify)</span>
                      {pendingReceiveOrders.length > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums ${
                            purchasesSubTab === 'receive'
                              ? 'bg-white text-[#059669]'
                              : 'bg-[#F97316] text-white'
                          }`}
                        >
                          {pendingReceiveOrders.length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPurchasesSubTab('followup')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors min-h-[38px] ${
                        purchasesSubTab === 'followup'
                          ? 'bg-[#DC2626] text-white shadow-sm'
                          : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>Supplier Follow-Up</span>
                      {shortFollowupOrders.length > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums ${
                            purchasesSubTab === 'followup'
                              ? 'bg-white text-[#DC2626]'
                              : 'bg-[#DC2626] text-white'
                          }`}
                        >
                          {shortFollowupOrders.length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPurchasesSubTab('direct')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors min-h-[38px] ${
                        purchasesSubTab === 'direct'
                          ? 'bg-slate-900 text-white shadow-sm'
                          : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>Direct Log &amp; Expenses</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPurchasesSubTab('history')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors min-h-[38px] ${
                        purchasesSubTab === 'history'
                          ? 'bg-slate-900 text-white shadow-sm'
                          : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>History ({restocks.length})</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPurchasesSubTab('receive');
                      setNewPoOpen((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-bold min-h-[38px]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {newPoOpen ? 'Close New PO' : 'New B2B Restock PO'}
                  </button>
                </div>

                {/* RECEIVE STOCK (MANUAL PURCHASER VERIFICATION WORKFLOW) */}
                {purchasesSubTab === 'receive' && (
                  <section className="bento-glass p-5 space-y-5">
                    <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 flex items-start gap-3 text-xs text-amber-950">
                      <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold">
                          Manual Purchaser Verification Required (B2B Restock Error Prevention)
                        </p>
                        <p className="text-amber-900/90 mt-0.5">
                          When a wholesaler marks a B2B restock order <strong>DELIVERED</strong>, stock is never added automatically. Verify physical quantities, unit buying cost, and batch/expiry below to update inventory, recalculate <strong>Weighted Average Cost (WAC)</strong>, and post ERP journal <strong>Dr 1300 Inventory Asset / Cr 2010 AP or 1010 Cash</strong>.
                        </p>
                      </div>
                    </div>

                    {newPoOpen && (
                      <form
                        onSubmit={handleCreateB2bPo}
                        className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-slate-900">
                              Create B2B Purchase Order / Log Supplier Delivery
                            </h3>
                            <p className="text-[11px] text-slate-500">
                              Stock remains at 0 change until the physical Receive Stock verification form is submitted.
                            </p>
                          </div>
                          {b2bScopedListings.length > 0 && (
                            <select
                              aria-label="Quick-add from Maze Wholesaler listing"
                              defaultValue=""
                              onChange={(e) => {
                                const listing = b2bScopedListings.find((l) => l.id === e.target.value);
                                if (!listing) return;
                                if (!newPoSupplierName) {
                                  setNewPoSupplierName(listing.shop_name);
                                }
                                if (!newPoSupplierContact && listing.contact_info) {
                                  setNewPoSupplierContact(listing.contact_info);
                                }
                                setNewPoItems((prev) => [
                                  ...prev.filter((r) => r.item_name.trim() || r.sku_id),
                                  {
                                    localId: makeLocalId(),
                                    sku_id:
                                      skus.find(
                                        (s) =>
                                          s.name.toLowerCase() === listing.product.toLowerCase()
                                      )?.id || '',
                                    listing_id: listing.id,
                                    item_name: listing.product,
                                    brand: '',
                                    category: listing.category || vertical.id || 'Pantry & Kitchen',
                                    unit: listing.unit || 'unit(s)',
                                    ordered_qty: String(
                                      parseLeadingPositiveNumber(listing.custom_fields?.min_order_qty, 10)
                                    ),
                                    unit_cost: String(listing.promo_price || listing.price || 0),
                                    sell_price: String(
                                      Math.round((listing.promo_price || listing.price || 0) * 1.2)
                                    ),
                                  },
                                ]);
                                e.target.value = '';
                              }}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs max-w-[280px]"
                            >
                              <option value="">+ Quick-add from Verified Wholesalers...</option>
                              {b2bScopedListings.slice(0, 60).map((l) => (
                                <option key={l.id} value={l.id}>
                                  {l.product} — {l.shop_name} (KES {l.promo_price || l.price})
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
                          <div>
                            <label className="block font-semibold text-slate-600 mb-1">
                              Wholesaler / Supplier *
                            </label>
                            <input
                              type="text"
                              required
                              value={newPoSupplierName}
                              onChange={(e) => setNewPoSupplierName(e.target.value)}
                              placeholder="e.g. Kamukunji Wholesale Hub"
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 min-h-[38px]"
                            />
                          </div>
                          <div>
                            <label className="block font-semibold text-slate-600 mb-1">
                              Supplier Phone / Contact
                            </label>
                            <input
                              type="text"
                              value={newPoSupplierContact}
                              onChange={(e) => setNewPoSupplierContact(e.target.value)}
                              placeholder="07XXXXXXXX"
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 min-h-[38px]"
                            />
                          </div>
                          <div>
                            <label className="block font-semibold text-slate-600 mb-1">
                              Delivery Stage
                            </label>
                            <select
                              value={newPoStatus}
                              onChange={(e) =>
                                setNewPoStatus(
                                  e.target.value as 'ORDERED' | 'DISPATCHED' | 'DELIVERED'
                                )
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 min-h-[38px]"
                            >
                              <option value="ORDERED">Ordered (Sent to Wholesaler)</option>
                              <option value="DISPATCHED">Dispatched (In Transit)</option>
                              <option value="DELIVERED">Delivered (Ready to Verify)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block font-semibold text-slate-600 mb-1">
                              Expected Payment Terms
                            </label>
                            <select
                              value={newPoPaymentStatus}
                              onChange={(e) =>
                                setNewPoPaymentStatus(e.target.value as 'paid' | 'credit')
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 min-h-[38px]"
                            >
                              <option value="credit">Supplier Credit (AP 2010)</option>
                              <option value="paid">Paid Cash / M-Pesa (1010)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block font-semibold text-slate-600 mb-1">
                              Expected Date
                            </label>
                            <input
                              type="date"
                              value={newPoExpectedDate}
                              onChange={(e) => setNewPoExpectedDate(e.target.value)}
                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 min-h-[38px]"
                            />
                          </div>
                        </div>

                        <div className="space-y-2">
                          {newPoItems.map((it) => (
                            <div
                              key={it.localId}
                              className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end bg-white p-2.5 rounded-lg border border-slate-200 text-xs"
                            >
                              <div className="md:col-span-4">
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Link Existing SKU (optional)
                                </label>
                                <select
                                  value={it.sku_id}
                                  onChange={(e) => {
                                    const picked = skus.find((s) => s.id === e.target.value);
                                    setNewPoItems((prev) =>
                                      prev.map((row) =>
                                        row.localId === it.localId
                                          ? {
                                              ...row,
                                              sku_id: e.target.value,
                                              item_name: picked ? picked.name : row.item_name,
                                              unit: picked ? picked.unit : row.unit,
                                              category: picked ? picked.category : row.category,
                                              unit_cost: picked
                                                ? String(picked.cost_price)
                                                : row.unit_cost,
                                              sell_price: picked
                                                ? String(picked.sell_price)
                                                : row.sell_price,
                                            }
                                          : row
                                      )
                                    );
                                  }}
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 min-h-[36px]"
                                >
                                  <option value="">-- New / Unlinked Item --</option>
                                  {skus.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.name} ({s.units_remaining} {s.unit})
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="md:col-span-3">
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Item Name *
                                </label>
                                <input
                                  type="text"
                                  required
                                  value={it.item_name}
                                  onChange={(e) =>
                                    setNewPoItems((prev) =>
                                      prev.map((row) =>
                                        row.localId === it.localId
                                          ? { ...row, item_name: e.target.value }
                                          : row
                                      )
                                    )
                                  }
                                  placeholder="Product name"
                                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 min-h-[36px]"
                                />
                              </div>
                              <div className="md:col-span-2">
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Ordered Qty
                                </label>
                                <input
                                  type="number"
                                  min="0.01"
                                  step="0.01"
                                  value={it.ordered_qty}
                                  onChange={(e) =>
                                    setNewPoItems((prev) =>
                                      prev.map((row) =>
                                        row.localId === it.localId
                                          ? { ...row, ordered_qty: e.target.value }
                                          : row
                                      )
                                    )
                                  }
                                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 tabular-nums min-h-[36px]"
                                />
                              </div>
                              <div className="md:col-span-2">
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  PO Unit Cost (KES)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={it.unit_cost}
                                  onChange={(e) =>
                                    setNewPoItems((prev) =>
                                      prev.map((row) =>
                                        row.localId === it.localId
                                          ? { ...row, unit_cost: e.target.value }
                                          : row
                                      )
                                    )
                                  }
                                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 tabular-nums min-h-[36px]"
                                />
                              </div>
                              <div className="md:col-span-1 flex justify-end">
                                <button
                                  type="button"
                                  disabled={newPoItems.length <= 1}
                                  onClick={() =>
                                    setNewPoItems((prev) =>
                                      prev.filter((row) => row.localId !== it.localId)
                                    )
                                  }
                                  className="p-2 rounded-lg border border-slate-200 text-slate-400 hover:text-[#DC2626] disabled:opacity-40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() =>
                              setNewPoItems((prev) => [
                                ...prev,
                                {
                                  localId: makeLocalId(),
                                  sku_id: '',
                                  listing_id: '',
                                  item_name: '',
                                  brand: '',
                                  category: vertical.id || 'Pantry & Kitchen',
                                  unit: 'unit(s)',
                                  ordered_qty: '10',
                                  unit_cost: '0',
                                  sell_price: '',
                                },
                              ])
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add PO Line
                          </button>
                          <button
                            type="submit"
                            disabled={saving}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold min-h-[38px]"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Save Purchase Order
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Incoming Orders Awaiting Verification */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900">
                          Incoming B2B Deliveries &amp; Open POs ({pendingReceiveOrders.length})
                        </h3>
                        <span className="text-[11px] text-slate-500">
                          Click an order to verify received quantities
                        </span>
                      </div>

                      {pendingReceiveOrders.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center space-y-2">
                          <p className="text-sm font-semibold text-slate-800">
                            No B2B deliveries waiting for physical stock-in
                          </p>
                          <p className="text-xs text-slate-500 max-w-lg mx-auto">
                            Orders placed with Maze Wholesalers marked DELIVERED appear here automatically, or click <strong>New B2B Restock PO</strong> above to log a wholesale delivery.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                          {pendingReceiveOrders.map((ord) => {
                            const selected = selectedReceiveOrderId === ord.id;
                            const isReadyToConfirm =
                              ord.status === 'COMPLETED' || ord.status === 'DELIVERED';
                            const statusLabel =
                              ord.status === 'PENDING_SUPPLIER'
                                ? 'Pending Supplier'
                                : ord.status === 'ACCEPTED'
                                  ? 'Accepted by Wholesaler'
                                  : ord.status === 'COMPLETED'
                                    ? 'Completed by Wholesaler'
                                    : ord.status === 'DELIVERED'
                                      ? 'Delivered · Unverified'
                                      : ord.status;
                            const statusClass =
                              ord.status === 'COMPLETED' || ord.status === 'DELIVERED'
                                ? 'bg-emerald-100 text-[#059669]'
                                : ord.status === 'ACCEPTED'
                                  ? 'bg-blue-100 text-[#1F5FCF]'
                                  : ord.status === 'PENDING_SUPPLIER' || ord.status === 'DISPATCHED'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-100 text-slate-700';
                            return (
                              <div
                                key={ord.id}
                                className={`rounded-xl border p-3.5 space-y-2.5 transition-all ${
                                  selected
                                    ? 'border-[#059669] bg-emerald-50/50 ring-1 ring-[#059669]'
                                    : 'border-slate-200 bg-white hover:border-slate-300'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="font-mono text-xs font-bold text-slate-900 truncate">
                                        {ord.order_code || ord.po_number}
                                      </p>
                                      {ord.order_code && ord.po_number && ord.order_code !== ord.po_number && (
                                        <span className="font-mono text-[10px] text-slate-500">
                                          ({ord.po_number})
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-sm font-bold text-slate-900 truncate">
                                      {ord.supplier_name}
                                    </p>
                                    <p className="text-[11px] text-slate-500 tabular-nums">
                                      {ord.items.length} SKU(s) · Est.{' '}
                                      {formatMoney(ord.total_ordered_kes)}
                                      {ord.fulfillment_type ? ` · ${ord.fulfillment_type}` : ''}
                                    </p>
                                  </div>
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase shrink-0 ${statusClass}`}
                                  >
                                    {statusLabel}
                                  </span>
                                </div>

                                <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-2.5 py-1.5 text-[10px] text-slate-600 leading-snug">
                                  <strong className="text-slate-800">Zero-Custody Direct Pay:</strong>{' '}
                                  {ord.supplier_payment_instructions ||
                                    'Pay directly to supplier via M-Pesa Till/Paybill, Bank Transfer, or Cash on Delivery.'}
                                  {ord.pos_receipt_no && (
                                    <span className="block font-mono text-[#059669] font-semibold mt-0.5">
                                      Supplier Receipt: {ord.pos_receipt_no}
                                    </span>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
                                  {ord.status === 'ORDERED' && (
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() =>
                                        void handleUpdateB2bPoStatus(ord.id, 'DISPATCHED')
                                      }
                                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                    >
                                      Mark Dispatched
                                    </button>
                                  )}
                                  {ord.status === 'DISPATCHED' && (
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() =>
                                        void handleUpdateB2bPoStatus(ord.id, 'DELIVERED')
                                      }
                                      className="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                                    >
                                      Wholesaler Delivered
                                    </button>
                                  )}
                                  {isReadyToConfirm && (
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => void handleQuickConfirmStockReceived(ord)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-[11px] font-bold shadow-xs"
                                    >
                                      <CheckCircle2 className="w-3 h-3" />
                                      Confirm Stock Received
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => selectOrderForVerify(ord, skus)}
                                    className={`ml-auto px-3 py-1 rounded-lg text-[11px] font-bold ${
                                      selected
                                        ? 'bg-slate-900 text-white'
                                        : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                                    }`}
                                  >
                                    {selected ? 'Verifying Below' : 'Verify Counts'}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {declinedB2bOrders.length > 0 && (
                        <div className="rounded-xl border border-red-200 bg-red-50/70 p-3 space-y-1.5 text-xs">
                          <p className="font-bold text-[#D92B2B]">
                            Declined Restock POs ({declinedB2bOrders.length})
                          </p>
                          <div className="space-y-1">
                            {declinedB2bOrders.slice(0, 5).map((ord) => (
                              <p key={ord.id} className="text-[11px] text-slate-700">
                                <span className="font-mono font-bold text-slate-900">
                                  {ord.order_code || ord.po_number}
                                </span>{' '}
                                · {ord.supplier_name}
                                {ord.decline_reason ? ` — Reason: ${ord.decline_reason}` : ''}
                              </p>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Side-by-Side Physical Verification Form */}
                    {selectedReceiveOrderId &&
                      (() => {
                        const activeOrd = b2bRestockOrders.find(
                          (o) => o.id === selectedReceiveOrderId
                        );
                        if (!activeOrd) return null;
                        const netTotal = receiveDraftLines.reduce(
                          (sum, l) =>
                            sum +
                            Math.max(0, Number(l.actual_qty_received || 0)) *
                              Math.max(0, Number(l.unit_cost || 0)),
                          0
                        );
                        const vatAmount = receiveDraftVatEligible
                          ? Math.round((netTotal - netTotal / 1.16) * 100) / 100
                          : 0;
                        const inventoryDebit =
                          Math.round((netTotal - vatAmount) * 100) / 100;
                        const anyDiscrepancy = receiveDraftLines.some((l) => {
                          const act = Math.max(0, Number(l.actual_qty_received || 0));
                          const dmg = Math.max(0, Number(l.damaged_short_qty || 0));
                          return act < l.ordered_qty || dmg > 0;
                        });
                        return (
                          <form
                            onSubmit={handleSubmitReceiveVerification}
                            className="rounded-2xl border-2 border-[#059669]/30 bg-white p-4 sm:p-5 space-y-4 shadow-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-emerald-100 text-[#059669]">
                                    {activeOrd.po_number}
                                  </span>
                                  <h3 className="text-base font-bold text-slate-900">
                                    Physical Verification — {activeOrd.supplier_name}
                                  </h3>
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  Count delivered crates/units side-by-side before updating inventory, WAC &amp; ERP ledger.
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <label className="text-xs font-semibold text-slate-600">
                                  Received Date
                                </label>
                                <input
                                  type="date"
                                  value={receiveDraftDate}
                                  onChange={(e) => setReceiveDraftDate(e.target.value)}
                                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs min-h-[36px]"
                                />
                              </div>
                            </div>

                            <div className="space-y-3">
                              {receiveDraftLines.map((line) => {
                                const linkedSku = skus.find((s) => s.id === line.sku_id);
                                const actualNum = Math.max(
                                  0,
                                  Number(line.actual_qty_received || 0)
                                );
                                const dmgNum = Math.max(0, Number(line.damaged_short_qty || 0));
                                const unitCostNum = Math.max(0, Number(line.unit_cost || 0));
                                const isShortOrDamaged =
                                  actualNum < line.ordered_qty || dmgNum > 0;
                                const nextWac = computeWeightedAverageCost(
                                  linkedSku?.units_remaining || 0,
                                  linkedSku?.cost_price || 0,
                                  actualNum,
                                  unitCostNum
                                );
                                return (
                                  <div
                                    key={line.line_id}
                                    className={`rounded-xl border p-3.5 space-y-3 ${
                                      isShortOrDamaged
                                        ? 'border-red-300 bg-red-50/40'
                                        : 'border-slate-200 bg-slate-50/70'
                                    }`}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                                        <span className="text-sm font-bold text-slate-900">
                                          {line.item_name}
                                        </span>
                                        <span className="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 text-[11px] font-bold tabular-nums">
                                          Ordered: {formatQty(line.ordered_qty)} {line.unit}
                                        </span>
                                        {isShortOrDamaged ? (
                                          <span className="px-2 py-0.5 rounded-full bg-[#DC2626] text-white text-[10px] font-extrabold uppercase">
                                            Short / Damaged Flag
                                          </span>
                                        ) : (
                                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-[#059669] text-[10px] font-extrabold uppercase">
                                            Full Count Match
                                          </span>
                                        )}
                                      </div>
                                      <select
                                        aria-label={`Map ${line.item_name} to Inventory SKU`}
                                        value={line.sku_id}
                                        onChange={(e) =>
                                          setReceiveDraftLines((prev) =>
                                            prev.map((row) =>
                                              row.line_id === line.line_id
                                                ? { ...row, sku_id: e.target.value }
                                                : row
                                            )
                                          )
                                        }
                                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs max-w-[260px]"
                                      >
                                        <option value="">+ Create / Match Inventory SKU</option>
                                        {skus.map((s) => (
                                          <option key={s.id} value={s.id}>
                                            {s.name} ({s.units_remaining} {s.unit} @ KES{' '}
                                            {s.cost_price})
                                          </option>
                                        ))}
                                      </select>
                                    </div>

                                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                                      <div>
                                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                          Actual Qty Received *
                                        </label>
                                        <input
                                          type="number"
                                          min="0"
                                          step="0.01"
                                          required
                                          value={line.actual_qty_received}
                                          onChange={(e) => {
                                            const rawVal = e.target.value;
                                            const numVal = Math.max(0, Number(rawVal || 0));
                                            const autoShort = Math.max(
                                              0,
                                              Math.round((line.ordered_qty - numVal) * 100) / 100
                                            );
                                            setReceiveDraftLines((prev) =>
                                              prev.map((row) =>
                                                row.line_id === line.line_id
                                                  ? {
                                                      ...row,
                                                      actual_qty_received: rawVal,
                                                      damaged_short_qty: String(autoShort),
                                                    }
                                                  : row
                                              )
                                            );
                                          }}
                                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-bold tabular-nums min-h-[38px]"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                          Damaged / Short Qty
                                        </label>
                                        <input
                                          type="number"
                                          min="0"
                                          step="0.01"
                                          value={line.damaged_short_qty}
                                          onChange={(e) =>
                                            setReceiveDraftLines((prev) =>
                                              prev.map((row) =>
                                                row.line_id === line.line_id
                                                  ? { ...row, damaged_short_qty: e.target.value }
                                                  : row
                                              )
                                            )
                                          }
                                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 tabular-nums min-h-[38px]"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                                          Unit Buying Cost (KES)
                                        </label>
                                        <input
                                          type="number"
                                          min="0"
                                          step="0.01"
                                          required
                                          value={line.unit_cost}
                                          onChange={(e) =>
                                            setReceiveDraftLines((prev) =>
                                              prev.map((row) =>
                                                row.line_id === line.line_id
                                                  ? { ...row, unit_cost: e.target.value }
                                                  : row
                                              )
                                            )
                                          }
                                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 tabular-nums min-h-[38px]"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                          Batch No. (opt.)
                                        </label>
                                        <input
                                          type="text"
                                          value={line.batch_no}
                                          onChange={(e) =>
                                            setReceiveDraftLines((prev) =>
                                              prev.map((row) =>
                                                row.line_id === line.line_id
                                                  ? { ...row, batch_no: e.target.value }
                                                  : row
                                              )
                                            )
                                          }
                                          placeholder="e.g. B-2026-12"
                                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono min-h-[38px]"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                          Expiry Date (opt.)
                                        </label>
                                        <input
                                          type="date"
                                          value={line.expiry_date}
                                          onChange={(e) =>
                                            setReceiveDraftLines((prev) =>
                                              prev.map((row) =>
                                                row.line_id === line.line_id
                                                  ? { ...row, expiry_date: e.target.value }
                                                  : row
                                              )
                                            )
                                          }
                                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 min-h-[38px]"
                                        />
                                      </div>
                                      <div className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 flex flex-col justify-center">
                                        <span className="text-[10px] font-semibold text-slate-500">
                                          New WAC Preview
                                        </span>
                                        <span className="text-xs font-extrabold text-[#059669] tabular-nums">
                                          {linkedSku
                                            ? `${formatMoney(linkedSku.cost_price)} -> ${formatMoney(nextWac)}`
                                            : formatMoney(nextWac)}
                                        </span>
                                      </div>
                                    </div>

                                    {isShortOrDamaged && (
                                      <div>
                                        <input
                                          type="text"
                                          value={line.short_delivery_note}
                                          onChange={(e) =>
                                            setReceiveDraftLines((prev) =>
                                              prev.map((row) =>
                                                row.line_id === line.line_id
                                                  ? {
                                                      ...row,
                                                      short_delivery_note: e.target.value,
                                                    }
                                                  : row
                                              )
                                            )
                                          }
                                          placeholder="Discrepancy note for supplier follow-up (e.g. 2 cartons damaged in transit)"
                                          className="w-full rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs text-red-900"
                                        />
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>

                            {/* Settlement & Double-Entry ERP Journal Preview */}
                            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-slate-200 text-xs">
                              <div>
                                <label className="block font-semibold text-slate-600 mb-1">
                                  ERP Settlement Account
                                </label>
                                <select
                                  value={receiveDraftPaymentStatus}
                                  onChange={(e) =>
                                    setReceiveDraftPaymentStatus(
                                      e.target.value as 'paid' | 'credit'
                                    )
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 min-h-[38px]"
                                >
                                  <option
                                    value="credit"
                                    disabled={
                                      effectiveEntitlements.feature_gates?.credit_ledger_mode ===
                                      'read_only'
                                    }
                                  >
                                    Accounts Payable (Cr 2010 AP)
                                  </option>
                                  <option value="paid">Cash / M-Pesa Paid (Cr 1010 Cash)</option>
                                </select>
                              </div>
                              <div>
                                <label className="block font-semibold text-slate-600 mb-1">
                                  Supplier KRA PIN (opt.)
                                </label>
                                <input
                                  type="text"
                                  value={receiveDraftKraPin}
                                  onChange={(e) =>
                                    setReceiveDraftKraPin(e.target.value.toUpperCase())
                                  }
                                  placeholder="P051..."
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono uppercase min-h-[38px]"
                                />
                              </div>
                              <div>
                                <label className="block font-semibold text-slate-600 mb-1">
                                  eTIMS CU Invoice # (opt.)
                                </label>
                                <input
                                  type="text"
                                  value={receiveDraftCuInv}
                                  onChange={(e) => setReceiveDraftCuInv(e.target.value)}
                                  placeholder="CU00..."
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono min-h-[38px]"
                                />
                              </div>
                              <div className="flex items-end pb-2">
                                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={receiveDraftVatEligible}
                                    onChange={(e) =>
                                      setReceiveDraftVatEligible(e.target.checked)
                                    }
                                    className="rounded border-slate-300 accent-[#059669]"
                                  />
                                  Claim 16% Input VAT (Dr 1350)
                                </label>
                              </div>
                            </div>

                            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                              <div className="space-y-0.5 text-xs tabular-nums">
                                <p className="font-bold text-slate-900">
                                  ERP Journal Preview: Dr 1300 Inventory ({formatMoney(inventoryDebit)})
                                  {vatAmount > 0 ? ` + Dr 1350 Input VAT (${formatMoney(vatAmount)})` : ''}{' '}
                                  / Cr{' '}
                                  {receiveDraftPaymentStatus === 'credit'
                                    ? '2010 Accounts Payable'
                                    : '1010 Cash'}{' '}
                                  ({formatMoney(netTotal)})
                                </p>
                                {anyDiscrepancy && (
                                  <p className="text-[#DC2626] font-semibold">
                                    Short-delivery detected — this order will be flagged for supplier follow-up.
                                  </p>
                                )}
                              </div>
                              <button
                                type="submit"
                                disabled={saving}
                                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-sm font-bold min-h-[42px]"
                              >
                                <ShieldCheck className="w-4 h-4" />
                                {saving ? 'Posting Stock-In...' : 'Verify & Post Stock-In'}
                              </button>
                            </div>
                          </form>
                        );
                      })()}
                  </section>
                )}

                {/* SUPPLIER FOLLOW-UP TAB (SHORT-DELIVERIES) */}
                {purchasesSubTab === 'followup' && (
                  <section className="bento-glass p-5 space-y-4">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900">
                        Short-Delivery &amp; Damaged Stock Supplier Follow-Up
                      </h2>
                      <p className="text-xs text-slate-500">
                        Orders where actual physically verified units were lower than ordered or contained damaged goods.
                      </p>
                    </div>
                    {shortFollowupOrders.length === 0 ? (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
                        No open short-delivery discrepancies require supplier follow-up.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {shortFollowupOrders.map((ord) => (
                          <div
                            key={ord.id}
                            className="rounded-xl border border-red-200 bg-white p-4 space-y-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-red-100 text-[#DC2626]">
                                    {ord.po_number}
                                  </span>
                                  <h3 className="text-sm font-bold text-slate-900">
                                    {ord.supplier_name}
                                  </h3>
                                  {ord.supplier_contact && (
                                    <span className="text-xs text-slate-500">
                                      ({ord.supplier_contact})
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-600 mt-1">
                                  {ord.short_delivery_note ||
                                    ord.supplier_followup_note ||
                                    'Short or damaged delivery recorded during Receive Stock verification.'}
                                </p>
                              </div>
                              <span className="text-xs font-bold text-[#DC2626] tabular-nums">
                                Variance: Ordered {formatMoney(ord.total_ordered_kes)} vs Verified{' '}
                                {formatMoney(ord.total_received_kes || 0)}
                              </span>
                            </div>
                            <div className="space-y-1 text-xs">
                              {ord.items
                                .filter(
                                  (it) =>
                                    (it.actual_qty_received ?? it.ordered_qty) < it.ordered_qty ||
                                    (it.damaged_short_qty || 0) > 0
                                )
                                .map((it) => (
                                  <div
                                    key={it.line_id}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50/70 px-3 py-1.5"
                                  >
                                    <span className="font-semibold text-slate-900">
                                      {it.item_name}
                                    </span>
                                    <span className="tabular-nums text-red-900">
                                      Ordered {it.ordered_qty} · Received{' '}
                                      {it.actual_qty_received ?? 0} · Damaged/Short{' '}
                                      {it.damaged_short_qty ?? 0}
                                      {it.short_delivery_note ? ` — "${it.short_delivery_note}"` : ''}
                                    </span>
                                  </div>
                                ))}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <input
                                type="text"
                                value={resolvingFollowupNote[ord.id] || ''}
                                onChange={(e) =>
                                  setResolvingFollowupNote((prev) => ({
                                    ...prev,
                                    [ord.id]: e.target.value,
                                  }))
                                }
                                placeholder="Resolution note (e.g. Credit note #CN-402 issued / replacement delivered)"
                                className="flex-1 min-w-[220px] rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleResolveShortFollowup(ord.id)}
                                className="px-3.5 py-2 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-xs font-bold"
                              >
                                Mark Follow-Up Resolved
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {purchasesSubTab === 'direct' && vertical.purchaseMode === 'fleet' && (
                  <section className="bento-glass p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div
                          className="w-9 h-9 rounded-xl flex items-center justify-center border"
                          style={{
                            background: vertical.theme.tintBgCss,
                            borderColor: vertical.theme.tintBorderCss,
                            color: vertical.theme.primaryHex,
                          }}
                        >
                          <Truck className="w-4 h-4" />
                        </div>
                        <div>
                          <h2 className="text-lg font-bold text-slate-900">
                            SACCO Fleet Dispatch &amp; Trip Expense Tracker
                          </h2>
                          <p className="text-xs text-slate-500">
                            Track which car left, plate number, driver, route, departure/ETA, fuel, driver commission, maintenance, and stage subscriptions.
                          </p>
                        </div>
                      </div>
                      {editingDispatchId && (
                        <button
                          type="button"
                          onClick={resetDispatchForm}
                          className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>

                    <form onSubmit={handleSaveDispatch} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Plate Number *</label>
                        <input
                          type="text"
                          value={dispatchForm.vehicle_plate}
                          onChange={(e) => setDispatchForm((f) => ({ ...f, vehicle_plate: e.target.value }))}
                          placeholder="e.g. KDM 412J"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono uppercase min-h-[38px]"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Driver Name *</label>
                        <input
                          type="text"
                          value={dispatchForm.driver_name}
                          onChange={(e) => setDispatchForm((f) => ({ ...f, driver_name: e.target.value }))}
                          placeholder="e.g. Peter Kamau"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 min-h-[38px]"
                          required
                        />
                      </div>
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Route Corridor *</label>
                        <input
                          type="text"
                          value={dispatchForm.route}
                          onChange={(e) => setDispatchForm((f) => ({ ...f, route: e.target.value }))}
                          placeholder="e.g. Nairobi CBD -> Nakuru Stage"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 min-h-[38px]"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Departure</label>
                        <input
                          type="text"
                          value={dispatchForm.departure_time}
                          onChange={(e) => setDispatchForm((f) => ({ ...f, departure_time: e.target.value }))}
                          placeholder="07:00"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 min-h-[38px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">ETA &amp; Status</label>
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="text"
                            value={dispatchForm.eta}
                            onChange={(e) => setDispatchForm((f) => ({ ...f, eta: e.target.value }))}
                            placeholder="10:30"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 min-h-[38px]"
                          />
                          <select
                            value={dispatchForm.status}
                            onChange={(e) =>
                              setDispatchForm((f) => ({
                                ...f,
                                status: e.target.value as 'boarding' | 'en_route' | 'arrived',
                              }))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 min-h-[38px]"
                          >
                            <option value="boarding">Boarding</option>
                            <option value="en_route">En Route</option>
                            <option value="arrived">Arrived</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Booked / Seats</label>
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="number"
                            min="0"
                            value={dispatchForm.seats_booked}
                            onChange={(e) => setDispatchForm((f) => ({ ...f, seats_booked: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 tabular-nums min-h-[38px]"
                          />
                          <input
                            type="number"
                            min="1"
                            value={dispatchForm.seats_total}
                            onChange={(e) => setDispatchForm((f) => ({ ...f, seats_total: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 tabular-nums min-h-[38px]"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Fare / Seat</label>
                        <input
                          type="number"
                          min="0"
                          value={dispatchForm.fare_kes}
                          onChange={(e) => setDispatchForm((f) => ({ ...f, fare_kes: e.target.value }))}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 tabular-nums min-h-[38px]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Fuel (KES)</label>
                        <input
                          type="number"
                          min="0"
                          value={dispatchForm.fuel_cost_kes}
                          onChange={(e) => setDispatchForm((f) => ({ ...f, fuel_cost_kes: e.target.value }))}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 tabular-nums min-h-[38px]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label className="block text-[11px] font-semibold text-slate-600">
                            Driver Commission
                          </label>
                          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-semibold">
                            <button
                              type="button"
                              onClick={() =>
                                setDispatchForm((f) => ({ ...f, driver_commission_mode: 'manual' }))
                              }
                              className={`px-2 py-0.5 rounded-md transition-colors ${
                                dispatchForm.driver_commission_mode !== 'percent'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Manual (KES)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDispatchForm((f) => ({ ...f, driver_commission_mode: 'percent' }))
                              }
                              className={`px-2 py-0.5 rounded-md transition-colors ${
                                dispatchForm.driver_commission_mode === 'percent'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              % of Trip
                            </button>
                          </div>
                        </div>
                        {dispatchForm.driver_commission_mode === 'percent' ? (
                          (() => {
                            const seatsB = Math.max(0, Number(dispatchForm.seats_booked || 0));
                            const fareK = Math.max(0, Number(dispatchForm.fare_kes || 0));
                            const grossTrip = seatsB * fareK;
                            const pctVal = Math.max(
                              0,
                              Math.min(100, Number(dispatchForm.driver_commission_pct || 0) || 0)
                            );
                            const calculatedKes = Math.round(grossTrip * pctVal) / 100;
                            return (
                              <div className="flex items-center gap-2">
                                <div className="relative w-28 shrink-0">
                                  <input
                                    type="number"
                                    min="0"
                                    max="100"
                                    step="0.5"
                                    aria-label="Driver commission percentage"
                                    value={dispatchForm.driver_commission_pct}
                                    onChange={(e) =>
                                      setDispatchForm((f) => ({
                                        ...f,
                                        driver_commission_pct: e.target.value,
                                      }))
                                    }
                                    className="w-full rounded-lg border border-slate-300 bg-white pl-2.5 pr-6 py-2 tabular-nums min-h-[38px]"
                                  />
                                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                                    %
                                  </span>
                                </div>
                                <div className="flex-1 rounded-lg border border-sky-200/80 bg-sky-50/70 px-2.5 py-1.5 text-[11px] text-sky-900 tabular-nums leading-tight">
                                  <span className="font-bold">{formatMoney(calculatedKes)}</span>
                                  <span className="text-sky-700">
                                    {' '}
                                    ({pctVal}% of {formatMoney(grossTrip)} trip revenue)
                                  </span>
                                </div>
                              </div>
                            );
                          })()
                        ) : (
                          <input
                            type="number"
                            min="0"
                            aria-label="Driver commission in KES"
                            value={dispatchForm.driver_commission_kes}
                            onChange={(e) =>
                              setDispatchForm((f) => ({
                                ...f,
                                driver_commission_kes: e.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 tabular-nums min-h-[38px]"
                          />
                        )}
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Maint. / Stage Fee</label>
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="number"
                            min="0"
                            value={dispatchForm.maintenance_cost_kes}
                            onChange={(e) => setDispatchForm((f) => ({ ...f, maintenance_cost_kes: e.target.value }))}
                            placeholder="Maint"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 tabular-nums min-h-[38px]"
                          />
                          <input
                            type="number"
                            min="0"
                            value={dispatchForm.stage_fee_kes}
                            onChange={(e) => setDispatchForm((f) => ({ ...f, stage_fee_kes: e.target.value }))}
                            placeholder="Stage"
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 tabular-nums min-h-[38px]"
                          />
                        </div>
                      </div>
                      <div className="flex items-end">
                        <button
                          type="submit"
                          disabled={saving}
                          style={{ background: vertical.theme.primaryHex }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-white font-semibold min-h-[38px] hover:opacity-90"
                        >
                          <Check className="w-4 h-4" />
                          {editingDispatchId ? 'Update Trip' : 'Log Dispatch'}
                        </button>
                      </div>
                    </form>

                    {dispatches.length > 0 && (
                      <div className="space-y-2">
                        {dispatches.slice(0, 20).map((d) => {
                          const gross = d.seats_booked * d.fare_kes;
                          const expenses =
                            d.fuel_cost_kes +
                            d.driver_commission_kes +
                            d.maintenance_cost_kes +
                            d.stage_fee_kes;
                          const net = gross - expenses;
                          return (
                            <div
                              key={d.id}
                              className="rounded-xl border border-slate-200 bg-white/90 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                                    {d.vehicle_plate}
                                  </span>
                                  <span className="font-bold text-slate-900">{d.route}</span>
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                      d.status === 'arrived'
                                        ? 'bg-[#ECF9F0] text-[#248F3B]'
                                        : d.status === 'en_route'
                                          ? 'bg-sky-50 text-sky-700'
                                          : 'bg-amber-50 text-[#D97706]'
                                    }`}
                                  >
                                    {d.status.replace('_', ' ')}
                                  </span>
                                </div>
                                <p className="text-slate-600">
                                  Driver: <strong>{d.driver_name}</strong> · Dep {d.departure_time}
                                  {d.eta ? ` -> ETA ${d.eta}` : ''} · {d.seats_booked}/{d.seats_total} seats @ {formatMoney(d.fare_kes)}
                                  <span className="text-slate-500"> (Gross {formatMoney(gross)})</span>
                                </p>
                                <p className="text-[11px] text-slate-500 tabular-nums">
                                  Fuel {formatMoney(d.fuel_cost_kes)} · Driver {formatMoney(d.driver_commission_kes)}
                                  {d.driver_commission_mode === 'percent' && d.driver_commission_pct !== undefined
                                    ? ` (${d.driver_commission_pct}% of trip)`
                                    : ''}{' '}
                                  · Maint {formatMoney(d.maintenance_cost_kes)} · Stage {formatMoney(d.stage_fee_kes)}
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <span
                                  className={`font-bold tabular-nums ${
                                    net >= 0 ? 'text-[#2EAB48]' : 'text-[#D92B2B]'
                                  }`}
                                >
                                  Net {formatMoney(net)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleEditDispatch(d)}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteDispatch(d.id)}
                                  disabled={saving}
                                  aria-label={`Delete dispatch ${d.vehicle_plate}`}
                                  className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-400 hover:text-[#D92B2B]"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

                {purchasesSubTab === 'direct' && (
                <section className="bento-glass p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900">
                        {vertical.fields.restockHeading}
                      </h2>
                      <p className="text-xs text-slate-500">
                        {vertical.fields.restockSubheading}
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
                          className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-200/70">
                            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={row.add_to_skus}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setRestockRows((prev) =>
                                    prev.map((r) =>
                                      r.localId === row.localId
                                        ? {
                                            ...r,
                                            add_to_skus: checked,
                                            sku_id: checked ? r.sku_id : '',
                                            expense_mode: checked
                                              ? 'resale_stock'
                                              : defaultExpenseModeForVertical(vertical) === 'resale_stock'
                                                ? 'ingredient_supply'
                                                : defaultExpenseModeForVertical(vertical),
                                          }
                                        : r
                                    )
                                  );
                                }}
                                className="rounded border-slate-300"
                                style={{ accentColor: vertical.theme.primaryHex }}
                              />
                              <span>
                                Also add / restock customer-facing {vertical.fields.nameLabel.toLowerCase()}
                              </span>
                            </label>
                            {!row.add_to_skus && (
                              <select
                                value={row.expense_mode}
                                onChange={(e) =>
                                  setRestockRows((prev) =>
                                    prev.map((r) =>
                                      r.localId === row.localId
                                        ? { ...r, expense_mode: e.target.value as VendorExpenseMode }
                                        : r
                                    )
                                  )
                                }
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700"
                              >
                                <option value="ingredient_supply">Kitchen Ingredients / LPG / Gas</option>
                                <option value="service_consumable">Service Consumables &amp; Tools</option>
                                <option value="fleet_expense">Fuel, Stage &amp; Maintenance</option>
                                <option value="event_expense">Event Crew &amp; Operations</option>
                              </select>
                            )}
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                            <div className="md:col-span-3">
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                {row.add_to_skus
                                  ? vertical.fields.purchaseItemLabel || 'Existing SKU or New Item'
                                  : vertical.fields.purchaseItemLabel || 'Supply / Expense Name'}
                              </label>
                              {row.add_to_skus && (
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
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs min-h-[38px] mb-1.5"
                                >
                                  <option value="">+ New Item Name</option>
                                  {skus.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.name} ({s.sku_code})
                                    </option>
                                  ))}
                                </select>
                              )}
                              {(!row.add_to_skus || !row.sku_id) && (
                                <input
                                  type="text"
                                  placeholder={
                                    row.add_to_skus
                                      ? 'Item name'
                                      : 'e.g. Cooking Oil 20L, Beef 10kg, LPG Refill'
                                  }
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
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs min-h-[38px]"
                                />
                              )}
                            </div>

                            <div className="md:col-span-2">
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                {vertical.fields.purchaseSupplierLabel || 'Supplier'}
                              </label>
                              <input
                                type="text"
                                placeholder="Distributor / Market"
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
                                disabled={Boolean(row.add_to_skus && row.sku_id)}
                                onChange={(e) =>
                                  setRestockRows((prev) =>
                                    prev.map((r) =>
                                      r.localId === row.localId ? { ...r, category: e.target.value } : r
                                    )
                                  )
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs min-h-[38px] disabled:bg-slate-100"
                              >
                                {ALL_VENDOR_CATEGORIES.map((c) => (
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

                            <div className="md:col-span-2 grid grid-cols-2 gap-1.5">
                              {row.add_to_skus ? (
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    New Sell
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    placeholder="Opt."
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
                              ) : (
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    Note
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="Expense note"
                                    value={row.note}
                                    onChange={(e) =>
                                      setRestockRows((prev) =>
                                        prev.map((r) =>
                                          r.localId === row.localId ? { ...r, note: e.target.value } : r
                                        )
                                      )
                                    }
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs min-h-[38px]"
                                  />
                                </div>
                              )}
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Terms
                                </label>
                                <select
                                  value={row.payment_status}
                                  onChange={(e) =>
                                    setRestockRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === row.localId
                                          ? { ...r, payment_status: e.target.value as 'paid' | 'credit' }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-xs min-h-[38px]"
                                >
                                  <option value="paid">Paid</option>
                                  <option
                                    value="credit"
                                    disabled={
                                      effectiveEntitlements.feature_gates?.credit_ledger_mode ===
                                      'read_only'
                                    }
                                  >
                                    {effectiveEntitlements.feature_gates?.credit_ledger_mode ===
                                    'read_only'
                                      ? 'Credit (Starter+)'
                                      : 'Credit'}
                                  </option>
                                </select>
                              </div>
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
                                className="p-2 rounded-xl border border-slate-300 bg-white text-slate-500 hover:text-[#D92B2B] disabled:opacity-40 min-h-[38px]"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1.5 border-t border-slate-200/70 text-[11px]">
                            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={row.vat_eligible}
                                onChange={(e) =>
                                  setRestockRows((prev) =>
                                    prev.map((r) =>
                                      r.localId === row.localId
                                        ? {
                                            ...r,
                                            vat_eligible: e.target.checked,
                                            tax_ty_cd: e.target.checked ? 'B' : 'D',
                                          }
                                        : r
                                    )
                                  )
                                }
                                className="rounded border-slate-300"
                                style={{ accentColor: vertical.theme.primaryHex }}
                              />
                              Claim Input VAT (16% KRA Tax Invoice)
                            </label>
                            <input
                              type="text"
                              value={row.supplier_kra_pin}
                              onChange={(e) =>
                                setRestockRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId
                                      ? { ...r, supplier_kra_pin: e.target.value.toUpperCase() }
                                      : r
                                  )
                                )
                              }
                              placeholder="Supplier KRA PIN (opt.)"
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono uppercase"
                            />
                            <input
                              type="text"
                              value={row.etims_cu_invc_no}
                              onChange={(e) =>
                                setRestockRows((prev) =>
                                  prev.map((r) =>
                                    r.localId === row.localId
                                      ? { ...r, etims_cu_invc_no: e.target.value }
                                      : r
                                  )
                                )
                              }
                              placeholder="Supplier eTIMS CU Inv # (opt.)"
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono"
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => setRestockRows((prev) => [...prev, emptyRestockRow(vertical)])}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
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
                          style={{ background: vertical.theme.primaryHex }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hover:opacity-90 text-white text-sm font-semibold min-h-[42px]"
                        >
                          <Check className="w-4 h-4" />
                          {saving ? 'Logging...' : 'Save Purchase Log'}
                        </button>
                      </div>
                    </div>
                  </form>
                </section>
                )}

                {(purchasesSubTab === 'history' || purchasesSubTab === 'direct') && (
                <section className="bento-glass p-5">
                  <h3 className="text-base font-bold text-slate-900 mb-3">
                    Purchase &amp; Operational Expense History ({restocks.length})
                  </h3>
                  {restocks.length === 0 ? (
                    <p className="text-sm text-slate-500">No restock or supply purchases recorded yet.</p>
                  ) : (
                    <>
                      <div className="md:hidden space-y-2.5">
                        {restocks.slice(0, 60).map((r) => {
                          const isCreditUnpaid = r.payment_status === 'credit' && !r.paid;
                          const linkedImg = r.sku_id ? skus.find((s) => s.id === r.sku_id)?.image_url : undefined;
                          const modeLabel =
                            r.expense_mode && r.expense_mode !== 'resale_stock'
                              ? r.expense_mode.replace('_', ' ')
                              : '';
                          return (
                            <div
                              key={r.id}
                              className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <ProductThumbnail
                                    title={r.item_name}
                                    department={r.category}
                                    imageUrl={linkedImg}
                                    size="sm"
                                  />
                                  <div className="min-w-0">
                                    <p className="text-sm font-bold text-slate-900 leading-snug truncate">{r.item_name}</p>
                                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                                      {formatDisplayDate(r.date)} · {r.supplier}
                                      {r.po_number ? ` · ${r.po_number}` : ''}
                                      {modeLabel ? ` · ${modeLabel}` : ''}
                                    </p>
                                    {(r.batch_no || r.expiry_date || r.short_delivery_flagged) && (
                                      <div className="flex flex-wrap items-center gap-1 mt-1">
                                        {r.batch_no && (
                                          <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-[10px] font-mono text-slate-700">
                                            Batch {r.batch_no}
                                          </span>
                                        )}
                                        {r.expiry_date && (
                                          <span className="px-1.5 py-0.5 rounded bg-sky-50 text-[10px] text-sky-800">
                                            Exp {r.expiry_date}
                                          </span>
                                        )}
                                        {r.short_delivery_flagged && (
                                          <span className="px-1.5 py-0.5 rounded bg-red-100 text-[#DC2626] text-[10px] font-bold">
                                            Short/Damaged ({r.damaged_short_qty || 0})
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded-xl text-[10px] font-bold uppercase shrink-0 ${
                                    isCreditUnpaid
                                      ? 'bg-amber-50 text-[#D97706]'
                                      : 'bg-[#ECF9F0] text-[#248F3B]'
                                  }`}
                                >
                                  {isCreditUnpaid ? 'Supplier Credit' : 'Paid'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                                <div className="text-xs text-slate-700 tabular-nums">
                                  <span className="font-semibold">{formatQty(r.qty)}</span> × {formatMoney(r.unit_cost)} ={' '}
                                  <strong className="text-slate-900">{formatMoney(r.total_cost)}</strong>
                                </div>
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingRestock(r)}
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteRestock(r.id)}
                                    disabled={saving}
                                    aria-label={`Delete restock ${r.item_name}`}
                                    className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-400 hover:text-[#D92B2B]"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                              <th className="py-2 pr-3">Date</th>
                              <th className="py-2 pr-3">Item</th>
                              <th className="py-2 pr-3">Supplier</th>
                              <th className="py-2 pr-3">Terms</th>
                              <th className="py-2 pr-3 text-right">Qty</th>
                              <th className="py-2 pr-3 text-right">Unit Cost</th>
                              <th className="py-2 pr-3 text-right">Total Cost</th>
                              <th className="py-2 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {restocks.slice(0, 60).map((r) => {
                              const isCreditUnpaid = r.payment_status === 'credit' && !r.paid;
                              const linkedImg = r.sku_id ? skus.find((s) => s.id === r.sku_id)?.image_url : undefined;
                              return (
                                <tr key={r.id}>
                                  <td className="py-2 pr-3 text-slate-600">{formatDisplayDate(r.date)}</td>
                                  <td className="py-2 pr-3 font-medium text-slate-900">
                                    <div className="flex items-center gap-2">
                                      <ProductThumbnail
                                        title={r.item_name}
                                        department={r.category}
                                        imageUrl={linkedImg}
                                        size="sm"
                                      />
                                      <div>
                                        <span>{r.item_name}</span>
                                        {r.expense_mode && r.expense_mode !== 'resale_stock' && (
                                          <span className="block text-[10px] font-semibold uppercase text-slate-500">
                                            {r.expense_mode.replace('_', ' ')}
                                          </span>
                                        )}
                                        {(r.po_number || r.batch_no || r.expiry_date || typeof r.wac_after === 'number' || r.short_delivery_flagged) && (
                                          <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px]">
                                            {r.po_number && (
                                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-[#059669] font-mono font-semibold">
                                                {r.po_number}
                                              </span>
                                            )}
                                            {r.batch_no && (
                                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono">
                                                Batch {r.batch_no}
                                              </span>
                                            )}
                                            {r.expiry_date && (
                                              <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800">
                                                Exp {r.expiry_date}
                                              </span>
                                            )}
                                            {typeof r.wac_after === 'number' && (
                                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 tabular-nums">
                                                WAC {formatMoney(r.wac_after)}
                                              </span>
                                            )}
                                            {r.short_delivery_flagged && (
                                              <span className="px-1.5 py-0.5 rounded bg-red-100 text-[#DC2626] font-bold">
                                                Short ({r.damaged_short_qty || 0})
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-2 pr-3 text-slate-600">{r.supplier}</td>
                                  <td className="py-2 pr-3">
                                    <span
                                      className={`inline-block px-2 py-0.5 rounded-xl text-[10px] font-bold uppercase ${
                                        isCreditUnpaid
                                          ? 'bg-amber-50 text-[#D97706]'
                                          : 'bg-[#ECF9F0] text-[#248F3B]'
                                      }`}
                                    >
                                      {isCreditUnpaid ? 'Supplier Credit' : 'Paid'}
                                    </span>
                                  </td>
                                  <td className="py-2 pr-3 text-right tabular-nums">{formatQty(r.qty)}</td>
                                  <td className="py-2 pr-3 text-right tabular-nums">
                                    {formatMoney(r.unit_cost)}
                                  </td>
                                  <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                                    {formatMoney(r.total_cost)}
                                  </td>
                                  <td className="py-2 text-right">
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setEditingRestock(r)}
                                        className="px-2 py-1 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                      >
                                        Edit
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteRestock(r.id)}
                                        disabled={saving}
                                        aria-label={`Delete restock ${r.item_name}`}
                                        className="p-1.5 rounded-xl border border-slate-200 text-slate-400 hover:text-[#D92B2B]"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </section>
                )}
              </div>
            )}

            {/* INVENTORY & BULK SKU EDITOR */}
            {tab === 'inventory' && !isCashierLocked && (
              <div className="space-y-4">
                {/* Flat 1px-Divided KPI Summary Strip */}
                <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-[8px] grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E5E7EB]">
                  <div className="p-4">
                    <p className="text-xs font-medium text-[#6B7280]">Tracked SKUs</p>
                    <p className="text-xl font-mono font-semibold text-[#111827] mt-1 tabular-nums">
                      {bizSummary.sku_count}
                    </p>
                    <p className="text-[11px] font-mono text-[#6B7280] mt-0.5 tabular-nums">
                      {formatQty(bizSummary.total_units)} units on hand
                    </p>
                  </div>
                  <div className="p-4">
                    <p className="text-xs font-medium text-[#6B7280]">Low Stock Alerts</p>
                    <p className="text-xl font-mono font-semibold text-[#E85D04] mt-1 tabular-nums">
                      {bizSummary.low_stock_count}
                    </p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">
                      At or below reorder level
                    </p>
                  </div>
                  <div className="p-4">
                    <p className="text-xs font-medium text-[#6B7280]">Reorder Capital</p>
                    <p className="text-xl font-mono font-semibold text-[#111827] mt-1 tabular-nums">
                      {formatMoney(totalReorderCapital)}
                    </p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">
                      Restore 2× safety stock
                    </p>
                  </div>
                  <div className="p-4">
                    <p className="text-xs font-medium text-[#6B7280]">Stock Valuation</p>
                    <p className="text-xl font-mono font-semibold text-[#0F5132] mt-1 tabular-nums">
                      {formatMoney(bizSummary.stock_valuation_retail)}
                    </p>
                    <p className="text-[11px] font-mono text-[#6B7280] mt-0.5 tabular-nums">
                      Cost: {formatMoney(bizSummary.stock_valuation_cost)}
                    </p>
                  </div>
                </div>

                {vertical.id === 'Wholesalers & Distributors' && (
                  <section
                    aria-label="Wholesale depot operations"
                    className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-[8px] p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-semibold text-[#111827]">
                        Wholesale Depot &amp; Dispatch
                      </p>
                      <p className="text-xs text-[#6B7280] font-mono tabular-nums">
                        {wholesaleExposure.pendingBankClearanceCount > 0
                          ? `${wholesaleExposure.pendingBankClearanceCount} pending bank clearance hold(s) (${formatMoney(wholesaleExposure.pendingBankClearanceTotal)}) · `
                          : 'All bank transfers cleared · '}
                        Open B2B Credit: <strong className="text-[#111827]">{formatMoney(wholesaleExposure.creditOutstandingTotal)}</strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {wholesaleExposure.pendingBankClearanceCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setLedgerFilter('pending_bank');
                            setTab('sales');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] text-[#9A3412] text-xs font-semibold hover:bg-[#FFEDD5]"
                        >
                          <ShieldAlert className="w-3.5 h-3.5 text-[#E85D04]" />
                          Verify EFT Holds
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setWholesaleDeskState({ open: true, tab: 'quote' })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937]"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                        Bulk Tier Quote
                      </button>
                      <button
                        type="button"
                        onClick={() => setWholesaleDeskState({ open: true, tab: 'van' })}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] text-xs font-semibold hover:bg-[#F6F6F4]"
                      >
                        <Truck className="w-3.5 h-3.5" />
                        Van Route Loadouts
                      </button>
                    </div>
                  </section>
                )}

                {vertical.id === 'Building & Construction' && (
                  <HardwareQuickAccessBar
                    onOpenDesk={(subTab) => {
                      setHardwareDeskLink((prev) => ({
                        subTab,
                        nonce: (prev?.nonce || 0) + 1,
                      }));
                      selectTab('erp');
                    }}
                  />
                )}

                <section className="bento-glass p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-semibold text-[#111827]">
                          {vertical.fields.inventoryHeading}
                        </h2>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-[4px] border border-[#E5E7EB] bg-[#F6F6F4] text-[#6B7280] text-[11px] font-medium">
                          {vertical.fields.showBarcode
                            ? 'USB / Bluetooth Scanner Ready'
                            : `${vertical.shortLabel} Mode`}
                        </span>
                      </div>
                      <p className="text-xs text-[#6B7280] mt-0.5">
                        {vertical.fields.inventorySubheading}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-xs font-medium text-[#111827] hover:bg-[#F6F6F4] min-h-[40px] cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        Import CSV
                        <input
                          type="file"
                          accept=".csv,text/csv"
                          onChange={handleImportInventoryCsv}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={handleExportInventoryCsv}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-xs font-medium text-[#111827] hover:bg-[#F6F6F4] min-h-[40px]"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export CSV
                      </button>
                      {!vertical.fields.showBarcode && (
                        <button
                          type="button"
                          onClick={() => setShowRowBarcodes((v) => !v)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-xs font-medium text-[#6B7280] hover:bg-[#F6F6F4] min-h-[40px]"
                        >
                          <Barcode className="w-3.5 h-3.5" />
                          {showRowBarcodes ? 'Hide Barcodes' : 'Optional Barcode'}
                        </button>
                      )}
                      {(vertical.fields.showBarcode || showRowBarcodes) && (
                        <button
                          type="button"
                          onClick={() =>
                            setBarcodeScannerState({ open: true, target: 'inventory_new' })
                          }
                          style={{
                            backgroundColor: vertical.theme.tintBgCss,
                            borderColor: vertical.theme.tintBorderCss,
                            color: vertical.theme.tintTextHex,
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border text-xs font-semibold hover:opacity-90 min-h-[40px]"
                        >
                          <ScanBarcode className="w-4 h-4" />
                          {vertical.fields.barcodeToggleLabel}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setItemModelModalState({
                            open: true,
                            skuId: skus[0]?.id || null,
                            tab: 'units',
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-xs font-semibold text-[#0F5132] hover:bg-[#ECFDF5] min-h-[40px]"
                      >
                        <Boxes className="w-4 h-4" />
                        Variants &amp; Units
                      </button>
                      <button
                        type="button"
                        onClick={handleAddSkuRow}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-xs font-semibold text-[#111827] hover:bg-[#F6F6F4] min-h-[40px]"
                      >
                        <Plus className="w-4 h-4" />
                        {vertical.fields.addButtonLabel}
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveBulkSkus}
                        disabled={saving}
                        style={{ background: vertical.theme.primaryHex }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hover:opacity-90 text-white text-xs font-semibold min-h-[40px]"
                      >
                        <Save className="w-4 h-4" />
                        {saving ? 'Saving...' : 'Save All Changes'}
                      </button>
                    </div>
                  </div>

                  {/* Dynamic Subscription SKU Quota Bar */}
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                      effectiveEntitlements.exempt
                        ? 'border-[#BCE6C6] bg-[#ECF9F0]/80 text-[#248F3B]'
                        : effectiveEntitlements.at_sku_cap
                        ? 'border-red-300 bg-red-50 text-[#D92B2B]'
                        : effectiveEntitlements.near_sku_cap
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-slate-50/80 text-slate-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-bold uppercase tracking-wide text-[10px] px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-800">
                        {effectiveEntitlements.exempt
                          ? 'EXEMPT'
                          : effectiveEntitlements.effective_tier.toUpperCase()}
                      </span>
                      {effectiveEntitlements.exempt ? (
                        <span className="font-semibold">
                          Unlimited SKUs &amp; Tills ({effectiveEntitlements.exempt_reason === 'admin' ? 'Admin' : 'Test Account'})
                        </span>
                      ) : (
                        <>
                          <span className="font-mono font-semibold tabular-nums">
                            SKUs: {skus.length} /{' '}
                            {effectiveEntitlements.max_skus === null
                              ? 'Unlimited'
                              : effectiveEntitlements.max_skus.toLocaleString()}
                          </span>
                          <span className="text-[11px] opacity-80">
                            · {vertical.shortLabel} quota
                            {effectiveEntitlements.comped ? ' · Promotional Free Override' : ''}
                            {effectiveEntitlements.discount_pct > 0
                              ? ` · ${effectiveEntitlements.discount_pct}% Founding Discount`
                              : ''}
                          </span>
                        </>
                      )}
                    </div>
                    {!effectiveEntitlements.exempt &&
                      (effectiveEntitlements.near_sku_cap ||
                        effectiveEntitlements.at_sku_cap ||
                        skuQuotaWarning) && (
                        <button
                          type="button"
                          onClick={() => selectTab('more')}
                          className="px-3 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-800 shrink-0"
                        >
                          {effectiveEntitlements.at_sku_cap ? 'Upgrade to Add More SKUs' : 'Upgrade Plan'}
                        </button>
                      )}
                  </div>

                  {skuQuotaWarning && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-[#D92B2B] flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{skuQuotaWarning}</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => selectTab('more')}
                          className="px-2.5 py-1 rounded-lg bg-[#D92B2B] text-white text-[11px] font-bold hover:opacity-90"
                        >
                          View Plans
                        </button>
                        <button
                          type="button"
                          onClick={() => setSkuQuotaWarning(null)}
                          className="text-[11px] font-semibold underline"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
                      <div className="relative w-full min-w-0 sm:flex-1">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={skuFilter}
                          onChange={(e) => setSkuFilter(e.target.value)}
                          placeholder={`Filter ${vertical.fields.nameLabel.toLowerCase()} by name, code, details...`}
                          className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm min-h-[40px]"
                        />
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={lowStockOnly}
                          onChange={(e) => setLowStockOnly(e.target.checked)}
                          className="rounded border-slate-300"
                          style={{ accentColor: vertical.theme.primaryHex }}
                        />
                        {vertical.fields.alertLabel}s only ({bizSummary.low_stock_count})
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        Shelf Publish Mode:
                      </span>
                      <div className="inline-flex rounded-xl border border-slate-300 bg-slate-50 p-0.5">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleToggleStockDisplayMode('exact')}
                          style={
                            stockDisplayMode === 'exact'
                              ? { background: vertical.theme.primaryHex }
                              : undefined
                          }
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                            stockDisplayMode === 'exact'
                              ? 'text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Exact Units Left
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleToggleStockDisplayMode('relative')}
                          style={
                            stockDisplayMode === 'relative'
                              ? { background: vertical.theme.primaryHex }
                              : undefined
                          }
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                            stockDisplayMode === 'relative'
                              ? 'text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Relative Tiers
                        </button>
                      </div>
                    </div>
                  </div>

                  {selectedSkuIds.length > 0 && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/80 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-indigo-950">
                        {selectedSkuIds.length} SKU(s) selected for bulk KRA tax action
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={bulkTaxBand}
                          onChange={(e) => setBulkTaxBand(e.target.value as KraTaxTypeCode)}
                          aria-label="Bulk KRA Tax Band"
                          className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
                        >
                          {Object.values(ETIMS_TAX_TYPE_LABELS).map((t) => (
                            <option key={t.code} value={t.code}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleApplyBulkTax('override', bulkTaxBand)}
                          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                        >
                          Apply Band {bulkTaxBand} Override
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleApplyBulkTax('inherit')}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50"
                        >
                          Reset to Inherited Rule
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedSkuIds([])}
                          className="px-2 py-1 text-slate-500 hover:text-slate-900 font-medium"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  )}

                  {filteredSkus.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
                      {vertical.fields.emptyStateCopy}
                    </div>
                  ) : (
                    <>
                      {/* Mobile Stacked Inventory Cards (< 768px) */}
                      <div className="md:hidden space-y-3">
                        {filteredSkus.map((row) => {
                          const liveUnits = Math.max(0, Number(row.units_remaining || 0));
                          const low = liveUnits <= Number(row.reorder_level || 0);
                          const intel = skuIntelligence[row.id];
                          const liveCost = Number(row.cost_price || 0);
                          const liveSell = Number(row.sell_price || 0);
                          const liveMargin =
                            liveSell > 0
                              ? Math.round(((liveSell - liveCost) / liveSell) * 1000) / 10
                              : 0;
                          const badge = getStockAvailabilityBadge(
                            liveUnits,
                            row.initial_stock,
                            stockDisplayMode
                          );
                          const badgeClass = badge.badgeClass;
                          return (
                            <div
                              key={row.id}
                              className={`rounded-2xl border p-3.5 space-y-3 shadow-xs ${
                                low
                                  ? 'border-amber-300 bg-amber-50/45'
                                  : 'border-slate-200 bg-white'
                              }`}
                            >
                              {/* Top Row: Thumbnail (+ HD Photo Upload if supported) + Name & Status */}
                              <div className="flex items-start gap-3">
                                <div className="flex flex-col items-center gap-1 shrink-0">
                                  <ProductThumbnail
                                    title={row.name || 'SKU item'}
                                    department={row.category}
                                    imageUrl={row.image_url}
                                    size="card"
                                  />
                                  {vertical.allowPhotoUpload && (
                                    <div className="flex items-center gap-1">
                                      <label
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[10px] font-semibold text-slate-700 cursor-pointer hover:bg-slate-50"
                                        title="Upload HD product photo (auto-compressed)"
                                      >
                                        <Camera className="w-3 h-3" />
                                        <span>{row.image_url ? 'Swap' : 'Photo'}</span>
                                        <input
                                          type="file"
                                          accept="image/*"
                                          capture="environment"
                                          onChange={(e) => {
                                            const f = e.target.files?.[0];
                                            e.target.value = '';
                                            if (f) void handleUploadSkuPhoto(row.id, f);
                                          }}
                                          className="hidden"
                                        />
                                      </label>
                                      {row.image_url && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSkuDrafts((prev) =>
                                              prev.map((d) =>
                                                d.id === row.id ? { ...d, image_url: '' } : d
                                              )
                                            )
                                          }
                                          title="Revert to native thumbnail"
                                          aria-label="Remove product photo"
                                          className="p-0.5 rounded border border-slate-300 bg-white text-slate-500 hover:text-[#D92B2B]"
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <input
                                      type="text"
                                      value={row.name}
                                      placeholder={vertical.fields.namePlaceholder}
                                      onChange={(e) =>
                                        setSkuDrafts((prev) =>
                                          prev.map((d) =>
                                            d.id === row.id ? { ...d, name: e.target.value } : d
                                          )
                                        )
                                      }
                                      className="w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (!row.isNew) {
                                          setDeletedSkuIds((prev) => [...prev, row.id]);
                                        }
                                        setSkuDrafts((prev) => prev.filter((d) => d.id !== row.id));
                                      }}
                                      aria-label={`Delete ${row.name || row.sku_code}`}
                                      className="p-2 text-slate-400 hover:text-[#D92B2B] shrink-0"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={selectedSkuIds.includes(row.id)}
                                        onChange={(e) =>
                                          setSelectedSkuIds((prev) =>
                                            e.target.checked
                                              ? Array.from(new Set([...prev, row.id]))
                                              : prev.filter((id) => id !== row.id)
                                          )
                                        }
                                        className="rounded border-slate-300"
                                      />
                                      Select
                                    </label>
                                    <span className="font-mono text-[11px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                                      {row.sku_code || vertical.fields.codePlaceholder}
                                    </span>
                                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${badgeClass}`}>
                                      {badge.label}
                                    </span>
                                    {(() => {
                                      const taxInfo = getEffectiveTaxDetailsForSku(
                                        {
                                          category: row.category,
                                          tax_ty_cd: row.tax_ty_cd,
                                          tax_override: row.tax_override,
                                        },
                                        etimsConfig,
                                        todayIsoDate()
                                      );
                                      return (
                                        <span
                                          title={taxInfo.ruleLabel}
                                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                                            taxInfo.source === 'sku_override'
                                              ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                          }`}
                                        >
                                          Band {taxInfo.taxTyCd} ·{' '}
                                          {taxInfo.source === 'sku_override' ? 'Override' : 'Inherited'}
                                        </span>
                                      );
                                    })()}
                                    <span
                                      className={`text-[11px] font-bold tabular-nums ${
                                        liveMargin >= 15
                                          ? 'text-[#2EAB48]'
                                          : liveMargin > 0
                                          ? 'text-slate-700'
                                          : 'text-[#D92B2B]'
                                      }`}
                                    >
                                      {liveMargin.toFixed(1)}% margin
                                    </span>
                                    {(vertical.fields.showBarcode || showRowBarcodes) && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setBarcodeScannerState({
                                            open: true,
                                            target: 'inventory_row',
                                            rowId: row.id,
                                          })
                                        }
                                        style={{
                                          background: vertical.theme.tintBgCss,
                                          borderColor: vertical.theme.tintBorderCss,
                                          color: vertical.theme.tintTextHex,
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold"
                                      >
                                        <ScanBarcode className="w-3 h-3" />
                                        {row.barcode ? row.barcode : 'Scan Barcode'}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {row.name.trim() && (
                                <p
                                  className="text-[10px] font-medium border rounded-lg px-2 py-1"
                                  style={{
                                    background: vertical.theme.tintBgCss,
                                    borderColor: vertical.theme.tintBorderCss,
                                    color: vertical.theme.tintTextHex,
                                  }}
                                >
                                  Canonical Group:{' '}
                                  <strong>{suggestCanonicalTitle(row.name, row.brand, row.unit).suggestedTitle}</strong>
                                </p>
                              )}

                              {/* Editable Fields Grid (Tailored per Business Mini-App, No Horizontal Overflow) */}
                              <div className="grid grid-cols-2 gap-2 text-xs">
                                {vertical.itemModes && vertical.itemModes.length > 0 && (
                                  <div className="col-span-2">
                                    <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                      Listing Mode
                                    </label>
                                    <select
                                      value={row.item_mode || vertical.itemModes[0]}
                                      onChange={(e) =>
                                        setSkuDrafts((prev) =>
                                          prev.map((d) =>
                                            d.id === row.id ? { ...d, item_mode: e.target.value } : d
                                          )
                                        )
                                      }
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold"
                                    >
                                      {vertical.itemModes.map((modeOpt) => (
                                        <option key={modeOpt} value={modeOpt}>
                                          {modeOpt}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                )}

                                {getVerticalCustomFieldsForItem(vertical, row.item_mode || vertical.itemModes?.[0]).map((field) => (
                                  <div key={field.key}>
                                    <label className="block text-[10px] font-semibold text-slate-500 mb-0.5 truncate">
                                      {field.label}
                                    </label>
                                    {field.type === 'select' && field.options ? (
                                      <select
                                        value={row.custom_fields[field.key] || ''}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setSkuDrafts((prev) =>
                                            prev.map((d) =>
                                              d.id === row.id
                                                ? {
                                                    ...d,
                                                    custom_fields: { ...d.custom_fields, [field.key]: val },
                                                  }
                                                : d
                                            )
                                          );
                                        }}
                                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                                      >
                                        <option value="">Select...</option>
                                        {field.options.map((opt) => (
                                          <option key={opt} value={opt}>
                                            {opt}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      <input
                                        type={field.type === 'number' ? 'number' : 'text'}
                                        value={row.custom_fields[field.key] || ''}
                                        placeholder={field.placeholder || field.label}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setSkuDrafts((prev) =>
                                            prev.map((d) =>
                                              d.id === row.id
                                                ? {
                                                    ...d,
                                                    custom_fields: { ...d.custom_fields, [field.key]: val },
                                                  }
                                                : d
                                            )
                                          );
                                        }}
                                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                                      />
                                    )}
                                  </div>
                                ))}

                                <div className="col-span-2">
                                  <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                    {vertical.fields.specsLabel}
                                  </label>
                                  <input
                                    type="text"
                                    value={row.specs}
                                    onChange={(e) =>
                                      setSkuDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === row.id ? { ...d, specs: e.target.value } : d
                                        )
                                      )
                                    }
                                    placeholder={vertical.fields.specsPlaceholder}
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                                  />
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    {vertical.fields.specSuggestions.map((tag) => (
                                      <button
                                        key={tag}
                                        type="button"
                                        onClick={() =>
                                          setSkuDrafts((prev) =>
                                            prev.map((d) =>
                                              d.id === row.id
                                                ? {
                                                    ...d,
                                                    specs: d.specs.trim()
                                                      ? `${d.specs.trim()} · ${tag}: `
                                                      : `${tag}: `,
                                                  }
                                                : d
                                            )
                                          )
                                        }
                                        className="px-2 py-0.5 rounded-[4px] border border-[#E5E7EB] bg-[#F6F6F4] hover:bg-[#E5E7EB] text-[10px] font-medium text-[#111827]"
                                      >
                                        + {tag}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                    Category
                                  </label>
                                  <select
                                    value={row.category}
                                    onChange={(e) =>
                                      setSkuDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === row.id ? { ...d, category: e.target.value } : d
                                        )
                                      )
                                    }
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                                  >
                                    {ALL_VENDOR_CATEGORIES.map((c) => (
                                      <option key={c} value={c}>
                                        {c}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                    Unit
                                  </label>
                                  <select
                                    value={row.unit}
                                    onChange={(e) =>
                                      setSkuDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === row.id ? { ...d, unit: e.target.value } : d
                                        )
                                      )
                                    }
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                                  >
                                    {buildVerticalUnitOptions(vertical, row.unit).map((u) => (
                                      <option key={u} value={u}>
                                        {u}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                    {vertical.fields.costLabel}
                                  </label>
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
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                    {vertical.fields.priceLabel}
                                  </label>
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
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold tabular-nums"
                                  />
                                </div>
                                <div className="col-span-2">
                                  <div className="flex items-center justify-between gap-2 mb-0.5">
                                    <label className="block text-[10px] font-semibold text-slate-500">
                                      KRA eTIMS Tax Band ({row.tax_override ? 'SKU Override' : 'Category Inherited'})
                                    </label>
                                    {row.tax_override && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSkuDrafts((prev) =>
                                            prev.map((d) =>
                                              d.id === row.id
                                                ? {
                                                    ...d,
                                                    tax_override: false,
                                                    tax_ty_cd: getEffectiveTaxDetailsForSku(
                                                      { category: d.category, tax_override: false },
                                                      etimsConfig,
                                                      todayIsoDate()
                                                    ).taxTyCd,
                                                  }
                                                : d
                                            )
                                          )
                                        }
                                        className="text-[10px] font-semibold text-[#1F5FCF] hover:underline"
                                      >
                                        Reset to Inherited
                                      </button>
                                    )}
                                  </div>
                                  <select
                                    value={row.tax_ty_cd}
                                    onChange={(e) =>
                                      setSkuDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === row.id
                                            ? {
                                                ...d,
                                                tax_ty_cd: e.target.value as KraTaxTypeCode,
                                                tax_override: true,
                                              }
                                            : d
                                        )
                                      )
                                    }
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                                  >
                                    {Object.values(ETIMS_TAX_TYPE_LABELS).map((t) => (
                                      <option key={t.code} value={t.code}>
                                        {t.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <div className="flex items-center justify-between gap-1 mb-0.5">
                                    <label className="block text-[10px] font-semibold text-amber-700">
                                      Promo Price (Optional)
                                    </label>
                                    {Number(row.sell_price || 0) > 0 && (
                                      <div className="flex items-center gap-1">
                                        {[10, 15, 20].map((pct) => (
                                          <button
                                            key={pct}
                                            type="button"
                                            onClick={() => {
                                              const base = Number(row.sell_price || 0);
                                              if (base <= 0) return;
                                              const discounted = Math.max(1, Math.round(base * (1 - pct / 100)));
                                              setSkuDrafts((prev) =>
                                                prev.map((d) =>
                                                  d.id === row.id
                                                    ? { ...d, promo_price: String(discounted) }
                                                    : d
                                                )
                                              );
                                            }}
                                            className="px-1 py-0.5 rounded bg-orange-100 hover:bg-orange-200 text-[#DC2626] text-[9px] font-extrabold tabular-nums"
                                            title={`Auto-fill -${pct}% off ${row.sell_price}`}
                                          >
                                            -{pct}%
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    placeholder="Offer price"
                                    value={row.promo_price}
                                    onChange={(e) =>
                                      setSkuDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === row.id ? { ...d, promo_price: e.target.value } : d
                                        )
                                      )
                                    }
                                    className="w-full rounded-lg border border-amber-300 bg-amber-50/40 px-2.5 py-1.5 tabular-nums"
                                  />
                                  {(() => {
                                    const s = computePromoSavings(row.sell_price, row.promo_price);
                                    if (!s.hasDiscount) return null;
                                    return (
                                      <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-mono tabular-nums">
                                        <span className="text-[#6B7280] line-through">
                                          {formatMoney(s.original)}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#DC2626] text-white font-semibold">
                                          {formatMoney(s.current)}
                                        </span>
                                        <span className="font-semibold text-[#0F5132]">
                                          Save {formatMoney(s.savedAmount)} (-{s.discountPct}%)
                                        </span>
                                      </div>
                                    );
                                  })()}
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold text-amber-700 mb-0.5">
                                    Offer Tag / Buffer
                                  </label>
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="text"
                                      placeholder="Weekend Deal"
                                      value={row.promo_label}
                                      onChange={(e) =>
                                        setSkuDrafts((prev) =>
                                          prev.map((d) =>
                                            d.id === row.id ? { ...d, promo_label: e.target.value } : d
                                          )
                                        )
                                      }
                                      className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px]"
                                    />
                                    <input
                                      type="number"
                                      min="0"
                                      title="Per-SKU Safety Buffer"
                                      placeholder={String(profile.stock_safety_buffer ?? 0)}
                                      value={row.stock_safety_buffer}
                                      onChange={(e) =>
                                        setSkuDrafts((prev) =>
                                          prev.map((d) =>
                                            d.id === row.id
                                              ? { ...d, stock_safety_buffer: e.target.value }
                                              : d
                                          )
                                        )
                                      }
                                      className="w-14 rounded-lg border border-slate-300 bg-white px-1.5 py-1.5 text-[11px] tabular-nums"
                                    />
                                  </div>
                                </div>
                              </div>

                              {/* Bottom Row: Velocity Metric Left + Thumb-Friendly Stepper Right */}
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                                <div className="space-y-1 min-w-0">
                                  <p className="text-[11px] font-medium text-slate-600 tabular-nums">
                                    {intel
                                      ? `${formatQty(intel.sold30d)} sold/30d · ${
                                          intel.daysOfCover !== null ? `${intel.daysOfCover}d cover` : '—'
                                        }`
                                      : '0 sold/30d · —'}
                                  </p>
                                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={row.published}
                                      onChange={(e) =>
                                        setSkuDrafts((prev) =>
                                          prev.map((d) =>
                                            d.id === row.id ? { ...d, published: e.target.checked } : d
                                          )
                                        )
                                      }
                                      className="rounded border-slate-300"
                                      style={{ accentColor: vertical.theme.primaryHex }}
                                    />
                                    {vertical.fields.publishLabel}
                                  </label>
                                </div>

                                <div className="inline-flex items-center rounded-xl border border-slate-300 bg-slate-50 overflow-hidden shrink-0">
                                  <button
                                    type="button"
                                    aria-label={`Decrease stock for ${row.name || row.sku_code}`}
                                    onClick={() =>
                                      setSkuDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === row.id
                                            ? {
                                                ...d,
                                                units_remaining: String(
                                                  Math.max(0, Number(d.units_remaining || 0) - 1)
                                                ),
                                              }
                                            : d
                                        )
                                      )
                                    }
                                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-base font-bold text-slate-700 hover:bg-slate-200/70"
                                  >
                                    −
                                  </button>
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    aria-label={`${vertical.fields.stockLabel} for ${row.name || row.sku_code}`}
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
                                    className="w-16 min-h-[40px] border-x border-slate-300 bg-white px-1 text-center font-bold text-slate-900 tabular-nums"
                                  />
                                  <button
                                    type="button"
                                    aria-label={`Increase stock for ${row.name || row.sku_code}`}
                                    onClick={() =>
                                      setSkuDrafts((prev) =>
                                        prev.map((d) =>
                                          d.id === row.id
                                            ? {
                                                ...d,
                                                units_remaining: String(
                                                  Math.max(0, Number(d.units_remaining || 0) + 1)
                                                ),
                                              }
                                            : d
                                        )
                                      )
                                    }
                                    style={{ color: vertical.theme.primaryHex }}
                                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-base font-bold hover:bg-slate-100"
                                  >
                                    +
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Desktop Inventory Table (>= 768px) */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 text-left text-slate-500">
                              <th className="py-2 pr-2">
                                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    aria-label="Select all visible SKUs"
                                    checked={
                                      filteredSkus.length > 0 &&
                                      filteredSkus.every((s) => selectedSkuIds.includes(s.id))
                                    }
                                    onChange={(e) =>
                                      setSelectedSkuIds(
                                        e.target.checked ? filteredSkus.map((s) => s.id) : []
                                      )
                                    }
                                    className="rounded border-slate-300"
                                  />
                                  <span>{vertical.fields.codeLabel}</span>
                                </label>
                              </th>
                              <th className="py-2 pr-2">{vertical.fields.nameLabel}</th>
                              <th className="py-2 pr-2">Category &amp; Unit</th>
                              <th className="py-2 pr-2 text-right">{vertical.fields.costLabel}</th>
                              <th className="py-2 pr-2 text-right">{vertical.fields.priceLabel}</th>
                              <th className="py-2 pr-2 text-right">Margin &amp; Benchmark</th>
                              <th className="py-2 pr-2 text-right">{vertical.fields.stockLabel} &amp; Velocity</th>
                              <th className="py-2 pr-2 text-right">{vertical.fields.alertLabel}</th>
                              <th className="py-2 pr-1 text-center">Pub</th>
                              <th className="py-2 text-right w-8"><span className="sr-only">Remove</span></th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredSkus.map((row) => {
                              const low =
                                Number(row.units_remaining || 0) <= Number(row.reorder_level || 0);
                              const intel = skuIntelligence[row.id];
                              const liveCost = Number(row.cost_price || 0);
                              const liveSell = Number(row.sell_price || 0);
                              const liveMargin =
                                liveSell > 0
                                  ? Math.round(((liveSell - liveCost) / liveSell) * 1000) / 10
                                  : 0;
                              const desktopExpanded = Boolean(expandedDesktopSkuIds[row.id]);
                              const activeBadges = formatCustomFieldBadges(
                                row.custom_fields,
                                vertical.id,
                                6
                              );
                              return (
                                <React.Fragment key={row.id}>
                                  <tr className={low ? 'bg-amber-50/50' : ''}>
                                    <td className="py-1.5 pr-2 space-y-1">
                                      <div className="flex items-center gap-1.5">
                                        <input
                                          type="checkbox"
                                          aria-label={`Select ${row.name || row.sku_code}`}
                                          checked={selectedSkuIds.includes(row.id)}
                                          onChange={(e) =>
                                            setSelectedSkuIds((prev) =>
                                              e.target.checked
                                                ? Array.from(new Set([...prev, row.id]))
                                                : prev.filter((id) => id !== row.id)
                                            )
                                          }
                                          className="rounded border-slate-300"
                                        />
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
                                          placeholder={vertical.fields.codePlaceholder}
                                          className="w-20 rounded border border-slate-300 px-1.5 py-1 bg-white font-mono"
                                        />
                                      </div>
                                      {(vertical.fields.showBarcode || showRowBarcodes) && (
                                        <div className="flex items-center gap-1">
                                          <input
                                            type="text"
                                            data-barcode-scan-input="sku"
                                            data-barcode-row-id={row.id}
                                            value={row.barcode}
                                            onChange={(e) =>
                                              setSkuDrafts((prev) =>
                                                prev.map((d) =>
                                                  d.id === row.id ? { ...d, barcode: e.target.value } : d
                                                )
                                              )
                                            }
                                            placeholder="Barcode"
                                            className="w-24 rounded border border-slate-200 px-1.5 py-0.5 bg-white text-[10px] font-mono text-slate-600"
                                          />
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setBarcodeScannerState({
                                                open: true,
                                                target: 'inventory_row',
                                                rowId: row.id,
                                              })
                                            }
                                            title={vertical.fields.barcodeToggleLabel}
                                            aria-label={`Scan barcode for ${row.name || row.sku_code}`}
                                            style={{
                                              background: vertical.theme.tintBgCss,
                                              borderColor: vertical.theme.tintBorderCss,
                                              color: vertical.theme.tintTextHex,
                                            }}
                                            className="p-1 rounded border hover:opacity-90"
                                          >
                                            <ScanBarcode className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-1.5 pr-2 space-y-1">
                                      <div className="flex items-center gap-2">
                                        <ProductThumbnail
                                          title={row.name || 'SKU item'}
                                          department={row.category}
                                          imageUrl={row.image_url}
                                          size="sm"
                                        />
                                        <input
                                          type="text"
                                          value={row.name}
                                          placeholder={vertical.fields.namePlaceholder}
                                          onChange={(e) =>
                                            setSkuDrafts((prev) =>
                                              prev.map((d) =>
                                                d.id === row.id ? { ...d, name: e.target.value } : d
                                              )
                                            )
                                          }
                                          className="w-36 xl:w-44 rounded border border-slate-300 px-2 py-1.5 bg-white font-medium"
                                        />
                                      </div>
                                      <input
                                        type="text"
                                        value={row.specs}
                                        placeholder={vertical.fields.specsPlaceholder}
                                        onChange={(e) =>
                                          setSkuDrafts((prev) =>
                                            prev.map((d) =>
                                              d.id === row.id ? { ...d, specs: e.target.value } : d
                                            )
                                          )
                                        }
                                        className="w-full min-w-[160px] rounded border border-slate-200 px-2 py-0.5 bg-white text-[10px] text-slate-600"
                                      />
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setExpandedDesktopSkuIds((prev) => ({
                                              ...prev,
                                              [row.id]: !prev[row.id],
                                            }))
                                          }
                                          style={{
                                            background: desktopExpanded ? vertical.theme.tintBgCss : undefined,
                                            borderColor: desktopExpanded ? vertical.theme.tintBorderCss : undefined,
                                            color: desktopExpanded ? vertical.theme.tintTextHex : undefined,
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-semibold text-slate-600"
                                        >
                                          {desktopExpanded ? (
                                            <ChevronUp className="w-3 h-3" />
                                          ) : (
                                            <ChevronDown className="w-3 h-3" />
                                          )}
                                          Details &amp; Tags
                                          {activeBadges.length > 0 ? ` (${activeBadges.length})` : ''}
                                        </button>
                                        {row.name.trim() && (
                                          <p
                                            className="text-[10px] font-medium truncate max-w-[180px]"
                                            style={{ color: vertical.theme.tintTextHex }}
                                          >
                                            Match: {suggestCanonicalTitle(row.name, row.brand, row.unit).suggestedTitle}
                                          </p>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-1.5 pr-2 space-y-1">
                                      <select
                                        value={row.category}
                                        onChange={(e) =>
                                          setSkuDrafts((prev) =>
                                            prev.map((d) =>
                                              d.id === row.id ? { ...d, category: e.target.value } : d
                                            )
                                          )
                                        }
                                        className="w-32 rounded border border-slate-300 px-1.5 py-1 bg-white"
                                      >
                                        {ALL_VENDOR_CATEGORIES.map((c) => (
                                          <option key={c} value={c}>
                                            {c}
                                          </option>
                                        ))}
                                      </select>
                                      <select
                                        value={row.unit}
                                        onChange={(e) =>
                                          setSkuDrafts((prev) =>
                                            prev.map((d) =>
                                              d.id === row.id ? { ...d, unit: e.target.value } : d
                                            )
                                          )
                                        }
                                        className="w-32 rounded border border-slate-200 px-1.5 py-0.5 bg-white text-[11px] text-slate-600"
                                      >
                                        {buildVerticalUnitOptions(vertical, row.unit).map((u) => (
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
                                        className="w-16 rounded border border-slate-300 px-1.5 py-1.5 bg-white text-right tabular-nums"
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
                                        className="w-16 rounded border border-slate-300 px-1.5 py-1.5 bg-white text-right font-semibold tabular-nums"
                                      />
                                    </td>
                                    <td className="py-1.5 pr-2 text-right whitespace-nowrap">
                                      <p
                                        className={`font-bold tabular-nums ${
                                          liveMargin >= 15
                                            ? 'text-[#2EAB48]'
                                            : liveMargin > 0
                                            ? 'text-slate-700'
                                            : 'text-[#D92B2B]'
                                        }`}
                                      >
                                        {liveMargin.toFixed(1)}% (+{formatMoney(liveSell - liveCost)})
                                      </p>
                                      {intel && intel.marketAvgPrice !== null ? (
                                        <p className="text-[10px] text-slate-500">
                                          Mkt {formatMoney(intel.marketAvgPrice)} ·{' '}
                                          <span
                                            className={
                                              intel.pricePosition === 'below_market'
                                                ? 'text-[#2EAB48] font-semibold'
                                                : intel.pricePosition === 'above_market'
                                                ? 'text-[#D97706] font-semibold'
                                                : 'text-slate-600'
                                            }
                                          >
                                            {intel.pricePosition === 'below_market'
                                              ? 'Cheaper'
                                              : intel.pricePosition === 'above_market'
                                              ? 'Higher'
                                              : 'At Mkt'}
                                          </span>
                                        </p>
                                      ) : (
                                        <p className="text-[10px] text-slate-400">No market comp</p>
                                      )}
                                    </td>
                                    <td className="py-1.5 pr-2 text-right">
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
                                          className="w-14 rounded border border-slate-300 px-1.5 py-1 bg-white text-right tabular-nums"
                                        />
                                      </div>
                                      {intel && (
                                        <p className="text-[10px] text-slate-500 mt-0.5 whitespace-nowrap">
                                          {formatQty(intel.sold30d)} sold/30d ·{' '}
                                          {intel.daysOfCover !== null ? `${intel.daysOfCover}d cover` : '—'}
                                        </p>
                                      )}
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
                                        className="w-14 rounded border border-slate-300 px-1.5 py-1.5 bg-white text-right tabular-nums"
                                      />
                                    </td>
                                    <td className="py-1.5 pr-1 text-center">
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
                                        className="rounded border-slate-300 text-[#2EAB48]"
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
                                  {desktopExpanded && (
                                    <tr className="bg-slate-50/80">
                                      <td colSpan={10} className="px-3 py-3 border-t border-slate-200/70">
                                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                                          <div>
                                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                              Brand / Maker
                                            </label>
                                            <input
                                              type="text"
                                              value={row.brand}
                                              placeholder="Brand or house name"
                                              onChange={(e) =>
                                                setSkuDrafts((prev) =>
                                                  prev.map((d) =>
                                                    d.id === row.id ? { ...d, brand: e.target.value } : d
                                                  )
                                                )
                                              }
                                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                                            />
                                          </div>
                                          {vertical.itemModes && vertical.itemModes.length > 0 && (
                                            <div>
                                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                                Listing Mode
                                              </label>
                                              <select
                                                value={row.item_mode || vertical.itemModes[0]}
                                                onChange={(e) =>
                                                  setSkuDrafts((prev) =>
                                                    prev.map((d) =>
                                                      d.id === row.id
                                                        ? { ...d, item_mode: e.target.value }
                                                        : d
                                                    )
                                                  )
                                                }
                                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold"
                                              >
                                                {vertical.itemModes.map((modeOpt) => (
                                                  <option key={modeOpt} value={modeOpt}>
                                                    {modeOpt}
                                                  </option>
                                                ))}
                                              </select>
                                            </div>
                                          )}
                                          {getVerticalCustomFieldsForItem(
                                            vertical,
                                            row.item_mode || vertical.itemModes?.[0]
                                          ).map((field) => (
                                            <div key={field.key}>
                                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                                {field.label}
                                              </label>
                                              {field.type === 'select' && field.options ? (
                                                <select
                                                  value={row.custom_fields[field.key] || ''}
                                                  onChange={(e) => {
                                                    const val = e.target.value;
                                                    setSkuDrafts((prev) =>
                                                      prev.map((d) =>
                                                        d.id === row.id
                                                          ? {
                                                              ...d,
                                                              custom_fields: {
                                                                ...d.custom_fields,
                                                                [field.key]: val,
                                                              },
                                                            }
                                                          : d
                                                      )
                                                    );
                                                  }}
                                                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                                                >
                                                  <option value="">Select...</option>
                                                  {field.options.map((opt) => (
                                                    <option key={opt} value={opt}>
                                                      {opt}
                                                    </option>
                                                  ))}
                                                </select>
                                              ) : (
                                                <input
                                                  type={field.type === 'number' ? 'number' : 'text'}
                                                  value={row.custom_fields[field.key] || ''}
                                                  placeholder={field.placeholder || field.label}
                                                  onChange={(e) => {
                                                    const val = e.target.value;
                                                    setSkuDrafts((prev) =>
                                                      prev.map((d) =>
                                                        d.id === row.id
                                                          ? {
                                                              ...d,
                                                              custom_fields: {
                                                                ...d.custom_fields,
                                                                [field.key]: val,
                                                              },
                                                            }
                                                          : d
                                                      )
                                                    );
                                                  }}
                                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                                                />
                                              )}
                                            </div>
                                          ))}
                                          <div>
                                            <div className="flex items-center justify-between gap-2 mb-0.5">
                                              <label className="block text-[10px] font-semibold text-slate-500">
                                                KRA Tax ({row.tax_override ? 'Override' : 'Inherited'})
                                              </label>
                                              {row.tax_override && (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setSkuDrafts((prev) =>
                                                      prev.map((d) =>
                                                        d.id === row.id
                                                          ? {
                                                              ...d,
                                                              tax_override: false,
                                                              tax_ty_cd: getEffectiveTaxDetailsForSku(
                                                                { category: d.category, tax_override: false },
                                                                etimsConfig,
                                                                todayIsoDate()
                                                              ).taxTyCd,
                                                            }
                                                          : d
                                                      )
                                                    )
                                                  }
                                                  className="text-[10px] font-semibold text-[#1F5FCF] hover:underline"
                                                >
                                                  Inherit
                                                </button>
                                              )}
                                            </div>
                                            <select
                                              value={row.tax_ty_cd}
                                              onChange={(e) =>
                                                setSkuDrafts((prev) =>
                                                  prev.map((d) =>
                                                    d.id === row.id
                                                      ? {
                                                          ...d,
                                                          tax_ty_cd: e.target.value as KraTaxTypeCode,
                                                          tax_override: true,
                                                        }
                                                      : d
                                                  )
                                                )
                                              }
                                              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                                            >
                                              {Object.values(ETIMS_TAX_TYPE_LABELS).map((t) => (
                                                <option key={t.code} value={t.code}>
                                                  {t.label}
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                          <div>
                                            <div className="flex items-center justify-between gap-1 mb-0.5">
                                              <label className="block text-[10px] font-semibold text-amber-700">
                                                Promo Price (KES · Optional)
                                              </label>
                                              {Number(row.sell_price || 0) > 0 && (
                                                <div className="flex items-center gap-1">
                                                  {[10, 15, 20].map((pct) => (
                                                    <button
                                                      key={pct}
                                                      type="button"
                                                      onClick={() => {
                                                        const base = Number(row.sell_price || 0);
                                                        if (base <= 0) return;
                                                        const discounted = Math.max(1, Math.round(base * (1 - pct / 100)));
                                                        setSkuDrafts((prev) =>
                                                          prev.map((d) =>
                                                            d.id === row.id
                                                              ? { ...d, promo_price: String(discounted) }
                                                              : d
                                                          )
                                                        );
                                                      }}
                                                      className="px-1.5 py-0.5 rounded bg-orange-100 hover:bg-orange-200 text-[#DC2626] text-[9px] font-extrabold tabular-nums"
                                                      title={`Auto-fill -${pct}% off regular price ${row.sell_price}`}
                                                    >
                                                      -{pct}%
                                                    </button>
                                                  ))}
                                                </div>
                                              )}
                                            </div>
                                            <input
                                              type="number"
                                              min="0"
                                              step="any"
                                              value={row.promo_price}
                                              placeholder="Featured in Offers tab"
                                              onChange={(e) =>
                                                setSkuDrafts((prev) =>
                                                  prev.map((d) =>
                                                    d.id === row.id ? { ...d, promo_price: e.target.value } : d
                                                  )
                                                )
                                              }
                                              className="w-full rounded-lg border border-amber-300 bg-amber-50/40 px-2.5 py-1.5 tabular-nums"
                                            />
                                            {(() => {
                                              const s = computePromoSavings(row.sell_price, row.promo_price);
                                              if (!s.hasDiscount) return null;
                                              return (
                                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-mono tabular-nums">
                                                  <span className="text-[#6B7280] line-through">
                                                    {formatMoney(s.original)}
                                                  </span>
                                                  <span className="px-1.5 py-0.5 rounded-[4px] bg-[#DC2626] text-white font-semibold">
                                                    {formatMoney(s.current)}
                                                  </span>
                                                  <span className="font-semibold text-[#0F5132]">
                                                    Save {formatMoney(s.savedAmount)} (-{s.discountPct}%)
                                                  </span>
                                                </div>
                                              );
                                            })()}
                                          </div>
                                          <div>
                                            <label className="block text-[10px] font-semibold text-amber-700 mb-0.5">
                                              Promo Tag / Offer Label
                                            </label>
                                            <input
                                              type="text"
                                              value={row.promo_label}
                                              placeholder="e.g. Weekend Deal, Flash Offer"
                                              onChange={(e) =>
                                                setSkuDrafts((prev) =>
                                                  prev.map((d) =>
                                                    d.id === row.id ? { ...d, promo_label: e.target.value } : d
                                                  )
                                                )
                                              }
                                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                                            />
                                          </div>
                                          <div>
                                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                              SKU Safety Buffer (Public Stock:{' '}
                                              {computeBufferedPublicUnits(
                                                Number(row.units_remaining || 0),
                                                row.stock_safety_buffer.trim()
                                                  ? Number(row.stock_safety_buffer)
                                                  : profile.stock_safety_buffer
                                              )}
                                              )
                                            </label>
                                            <input
                                              type="number"
                                              min="0"
                                              value={row.stock_safety_buffer}
                                              placeholder={`Store default (${profile.stock_safety_buffer ?? 0})`}
                                              onChange={(e) =>
                                                setSkuDrafts((prev) =>
                                                  prev.map((d) =>
                                                    d.id === row.id
                                                      ? { ...d, stock_safety_buffer: e.target.value }
                                                      : d
                                                  )
                                                )
                                              }
                                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 tabular-nums"
                                            />
                                          </div>
                                          <div>
                                            <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                              UNSPSC Class Code (eTIMS)
                                            </label>
                                            <input
                                              type="text"
                                              value={row.item_cls_cd}
                                              placeholder="e.g. 50192100"
                                              onChange={(e) =>
                                                setSkuDrafts((prev) =>
                                                  prev.map((d) =>
                                                    d.id === row.id
                                                      ? { ...d, item_cls_cd: e.target.value }
                                                      : d
                                                  )
                                                )
                                              }
                                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                                            />
                                          </div>
                                          <div className="flex items-end gap-2">
                                            {!row.isNew && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setItemModelModalState({
                                                    open: true,
                                                    skuId: row.id,
                                                    tab: 'units',
                                                  })
                                                }
                                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] text-[#0F5132] text-[11px] font-semibold hover:bg-[#D1FAE5]"
                                              >
                                                <Boxes className="w-3.5 h-3.5" />
                                                Units, Variants &amp; Tracking
                                              </button>
                                            )}
                                            {vertical.allowPhotoUpload && (
                                              <>
                                                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer hover:bg-slate-50">
                                                  <Camera className="w-3.5 h-3.5" />
                                                  <span>{row.image_url ? 'Change Photo' : 'Upload Photo'}</span>
                                                  <input
                                                    type="file"
                                                    accept="image/*"
                                                    className="hidden"
                                                    onChange={(e) => {
                                                      const f = e.target.files?.[0];
                                                      if (f) void handleUploadSkuPhoto(row.id, f);
                                                      e.target.value = '';
                                                    }}
                                                  />
                                                </label>
                                                {row.image_url && (
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      setSkuDrafts((prev) =>
                                                        prev.map((d) =>
                                                          d.id === row.id ? { ...d, image_url: '' } : d
                                                        )
                                                      )
                                                    }
                                                    className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-medium text-slate-600 hover:text-[#D92B2B]"
                                                  >
                                                    Remove Photo
                                                  </button>
                                                )}
                                              </>
                                            )}
                                          </div>
                                        </div>
                                      </td>
                                    </tr>
                                  )}
                                </React.Fragment>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </section>
              </div>
            )}

            {/* PHONE-FIRST QUICK POS COUNTER & SALES LEDGER */}
            {tab === 'sales' && (
              <div className="space-y-5">
                {isCashierLocked && (
                  <div className="bg-[#ECF9F0] border border-[#BCE6C6] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-[#248F3B]">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>
                        <strong>Cashier Till Mode Active:</strong> Signed in as{' '}
                        <strong>{activeCashier?.name}</strong>. Profits, restocks, and store settings are locked.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPinModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#BCE6C6] text-[#248F3B] text-xs font-bold hover:bg-slate-50"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      Switch Cashier / Owner Unlock
                    </button>
                  </div>
                )}

                {(offlinePosBatches.length > 0 ||
                  etimsQueue.some((q) => q.status !== 'synced')) && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                      <span>
                        {offlinePosBatches.length > 0 && (
                          <strong>{offlinePosBatches.length} offline POS checkout(s) queued</strong>
                        )}
                        {offlinePosBatches.length > 0 &&
                          etimsQueue.some((q) => q.status !== 'synced') &&
                          ' · '}
                        {etimsQueue.some((q) => q.status !== 'synced') && (
                          <strong>
                            {etimsQueue.filter((q) => q.status !== 'synced').length} eTIMS receipt(s) pending sync
                          </strong>
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {offlinePosBatches.length > 0 && (
                        <button
                          type="button"
                          disabled={saving || !isOnline}
                          onClick={() => void handleSyncOfflinePosBatches()}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#D97706] text-white font-semibold disabled:opacity-40"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Sync Offline Checkouts
                        </button>
                      )}
                      {etimsQueue.some((q) => q.status !== 'synced') && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSyncEtimsQueue()}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 text-white font-semibold disabled:opacity-40"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          Sync eTIMS Queue
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {vertical.id === 'Wholesalers & Distributors' && !isCashierLocked && (
                  <div className="rounded-2xl border border-slate-300/80 bg-slate-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800">
                    <div className="flex flex-wrap items-center gap-2 tabular-nums">
                      <Package className="w-4 h-4 text-slate-700 shrink-0" />
                      <span>
                        <strong>B2B &amp; Van POS:</strong>{' '}
                        {wholesaleExposure.pendingBankClearanceCount > 0
                          ? `${wholesaleExposure.pendingBankClearanceCount} EFT hold(s) (${formatMoney(wholesaleExposure.pendingBankClearanceTotal)}) awaiting clearance before dispatch`
                          : 'Quote carton/pallet tiers or bill reconciled van routes directly into POS.'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {wholesaleExposure.pendingBankClearanceCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setLedgerFilter('pending_bank')}
                          className="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 font-bold hover:bg-amber-100"
                        >
                          Show EFT Holds ({wholesaleExposure.pendingBankClearanceCount})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setWholesaleDeskState({ open: true, tab: 'quote' })}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-bold hover:bg-slate-800"
                      >
                        Tier Quote
                      </button>
                      <button
                        type="button"
                        onClick={() => setWholesaleDeskState({ open: true, tab: 'van' })}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-800 font-bold hover:bg-slate-100"
                      >
                        Van Loadouts
                      </button>
                    </div>
                  </div>
                )}

                {vertical.id === 'Building & Construction' && !isCashierLocked && (
                  <HardwareQuickAccessBar
                    compact
                    onOpenDesk={(subTab) => {
                      setHardwareDeskLink((prev) => ({
                        subTab,
                        nonce: (prev?.nonce || 0) + 1,
                      }));
                      selectTab('erp');
                    }}
                  />
                )}

                {loadedB2bOrder && (
                  <div className="rounded-2xl border border-[#BCE6C6] bg-[#ECF9F0] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-900 shadow-xs">
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full bg-[#248F3B] text-white text-[10px] font-extrabold uppercase">
                          B2B Order Loaded · {loadedB2bOrder.order_code || loadedB2bOrder.po_number}
                        </span>
                        <span className="font-bold text-slate-900">
                          {loadedB2bOrder.buyer_business_name || 'Retailer'}
                        </span>
                        {loadedB2bOrder.buyer_phone && (
                          <span className="font-mono text-[11px] text-slate-600">
                            {loadedB2bOrder.buyer_phone}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#166534]">
                        <strong>Zero-Custody Direct Payment:</strong> Collect payment directly via your M-Pesa Till/Paybill, Bank, or Cash, then submit POS Checkout below to deduct your stock, generate your KRA eTIMS receipt, and mark this order <strong>COMPLETED</strong>.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLoadedB2bOrder(null)}
                      className="px-3 py-1.5 rounded-xl border border-[#BCE6C6] bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      Unload Order
                    </button>
                  </div>
                )}

                <section className="bento-glass p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-semibold text-[#111827]">
                          {vertical.fields.posHeading}
                        </h2>
                        <span
                          className="inline-flex items-center px-2 py-0.5 rounded-[4px] border text-[11px] font-mono font-medium tabular-nums"
                          style={{
                            backgroundColor: vertical.theme.tintBgCss,
                            borderColor: vertical.theme.tintBorderCss,
                            color: vertical.theme.tintTextHex,
                          }}
                        >
                          {saleCartSummary.itemCount} queued · 1 Receipt Checkout
                        </span>
                        {etimsConfig.mode !== 'disabled' && (
                          <button
                            type="button"
                            onClick={() => !isCashierLocked && setShowEtimsModal(true)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] border border-[#A7F3D0] bg-[#ECFDF5] text-[#0F5132] text-[11px] font-semibold"
                          >
                            <QrCode className="w-3 h-3" />
                            KRA eTIMS {etimsConfig.mode.toUpperCase()}
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {vertical.fields.posSubheading}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!isCashierLocked && (
                        <button
                          type="button"
                          onClick={() => setShowEtimsModal(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[38px]"
                        >
                          <QrCode className="w-3.5 h-3.5 text-[#2EAB48]" />
                          eTIMS ({etimsConfig.mode === 'disabled' ? 'Off' : etimsConfig.mode.toUpperCase()})
                        </button>
                      )}
                      <label className="text-xs font-semibold text-slate-600">Sale Date</label>
                      <input
                        type="date"
                        value={saleDate}
                        onChange={(e) => setSaleDate(e.target.value)}
                        className="rounded-xl border border-slate-300 bg-white/90 px-3 py-1.5 text-sm min-h-[40px]"
                      />
                    </div>
                  </div>

                  {/* Register Shift & Cash Drawer Control Bar */}
                  <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 text-slate-700">
                      <Clock className="w-4 h-4 text-slate-500 shrink-0" />
                      {activeShift ? (
                        <span>
                          <strong className="font-mono text-slate-900">
                            {activeShift.z_report_seq}
                          </strong>{' '}
                          · {activeShift.register_name} · Opened{' '}
                          <span className="font-mono">
                            {activeShift.opened_at.slice(11, 16) || activeShift.opened_at.slice(0, 10)}
                          </span>{' '}
                          · Float{' '}
                          <strong className="font-mono tabular-nums">
                            {formatMoney(activeShift.opening_float_kes)}
                          </strong>
                        </span>
                      ) : (
                        <span className="text-slate-600">
                          No register shift open — open a shift to track cash float, safe drops, and Blind Close variance.
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!activeShift ? (
                        <button
                          type="button"
                          onClick={() => {
                            setJustClosedZReport(null);
                            setShiftModalMode('open');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Open Shift
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setJustClosedZReport(null);
                              setShiftModalMode('movement');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50"
                          >
                            <Banknote className="w-3.5 h-3.5" />
                            Payout / Drop
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePopNoSaleDrawer()}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50"
                            title="Log a manual cash drawer open without a sale (tracked in Loss Prevention audit)"
                          >
                            Pop Drawer
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              printZReportThermal(
                                profile.shop_name || session.username,
                                etimsConfig.tin || profile.kra_pin || undefined,
                                activeShiftLiveReport,
                                activeShiftLiveReport.range_label,
                                80,
                                {
                                  hideProfit: isCashierLocked,
                                  dvcSrlNo: etimsConfig.dvc_srl_no,
                                  bhfId: etimsConfig.bhf_id,
                                  location: [profile.exact_location, profile.town, profile.county]
                                    .filter(Boolean)
                                    .join(', '),
                                }
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            X-Report
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setJustClosedZReport(null);
                              setShiftModalMode('close');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            Blind Close
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Online Orders & Mall Claims Queue */}
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80">
                      <button
                        type="button"
                        onClick={() => setPosOrdersExpanded((v) => !v)}
                        className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800"
                      >
                        <ShoppingBag className="w-3.5 h-3.5 text-[#2EAB48]" />
                        <span>Online Orders &amp; Claims</span>
                        {posOrdersUnread > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-[#2EAB48] text-white font-mono text-[10px]">
                            {posOrdersUnread} New
                          </span>
                        )}
                        {posOrdersExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPosOrdersExpanded(true);
                          void refreshPosOrders(false);
                        }}
                        className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
                      >
                        <RefreshCw className={`w-3 h-3 ${posOrdersLoading ? 'animate-spin' : ''}`} />
                        Refresh
                      </button>
                    </div>
                    {posOrdersExpanded && (
                      <div className="p-3 border-t border-slate-200 space-y-2 max-h-60 overflow-y-auto">
                        {posOrders.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            No pending Mall click-and-collect or local delivery orders yet.
                          </p>
                        ) : (
                          posOrders.slice(0, 12).map((ord) => (
                            <div
                              key={ord.order_code}
                              className="rounded-lg border border-slate-200 p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900">
                                  <span className="font-mono">{ord.order_code}</span> · {ord.shopper_name} ({ord.shopper_phone})
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {ord.fulfillment_mode === 'LOCAL_DELIVERY' ? 'Local Delivery' : 'Click & Collect'} ·{' '}
                                  {ord.items.length} item(s) ·{' '}
                                  <span className="font-mono font-semibold text-slate-800">
                                    KES {formatMoney(ord.total_kes)}
                                  </span>{' '}
                                  · {ord.status}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                {ord.status !== 'REDEEMED_AND_PAID' && ord.status !== 'CANCELLED' && (
                                  <>
                                    {ord.status === 'NEW' && (
                                      <button
                                        type="button"
                                        onClick={() => void handleUpdateOrderStatus(ord.order_code, 'CONFIRMED')}
                                        className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 font-medium"
                                      >
                                        Confirm
                                      </button>
                                    )}
                                    {(ord.status === 'NEW' || ord.status === 'CONFIRMED') && (
                                      <button
                                        type="button"
                                        onClick={() => void handleUpdateOrderStatus(ord.order_code, 'READY')}
                                        className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 font-medium"
                                      >
                                        Ready
                                      </button>
                                    )}
                                    {(ord.status === 'CONFIRMED' || ord.status === 'READY') && (
                                      <button
                                        type="button"
                                        onClick={() => void handleUpdateOrderStatus(ord.order_code, 'DELIVERED')}
                                        className="px-2 py-1 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-medium"
                                        title="Marks delivery completed; buyer stock only updates after buyer Receive Stock verification"
                                      >
                                        Mark Delivered
                                      </button>
                                    )}
                                    {ord.status === 'DELIVERED' && (
                                      <span className="px-2 py-1 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                                        Delivered (Verify on Buyer POS)
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void handleRedeemCode(ord.order_code)}
                                      className="px-2.5 py-1 rounded bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                                    >
                                      Load into Cart
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  {skus.length === 0 ? (
                    <p className="text-sm text-slate-500">
                      Add at least one item in Inventory or Purchases before ringing up sales.
                    </p>
                  ) : (
                    <>
                      {/* Barcode / Product Reference Code / Search Bar */}
                      <div className="space-y-2 relative">
                        <form onSubmit={handleScanLookup} className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
                          <div className="relative w-full min-w-0 sm:flex-1">
                            <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              data-barcode-scan-input="pos"
                              value={scanInput}
                              onChange={(e) => setScanInput(e.target.value)}
                              placeholder={
                                vertical.fields.showBarcode
                                  ? 'Scan barcode, type SKU reference code (e.g. SKU-001) or item name to queue in cart...'
                                  : `Type ${vertical.fields.codeLabel} or ${vertical.fields.nameLabel.toLowerCase()} & press Enter to queue...`
                              }
                              className="w-full rounded-xl border border-slate-300 bg-white/90 pl-9 pr-3 py-2 text-sm min-h-[42px]"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => setBarcodeScannerState({ open: true, target: 'pos' })}
                            style={{
                              background: vertical.theme.tintBgCss,
                              borderColor: vertical.theme.tintBorderCss,
                              color: vertical.theme.tintTextHex,
                            }}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border hover:opacity-90 text-xs font-bold min-h-[42px]"
                          >
                            <ScanBarcode className="w-4 h-4" />
                            Camera Scan
                          </button>
                          <button
                            type="submit"
                            style={{ background: vertical.theme.primaryHex }}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl hover:opacity-90 text-white text-xs font-semibold min-h-[42px]"
                          >
                            <Plus className="w-4 h-4" />
                            Queue to Cart
                          </button>
                        </form>

                        {scanSuggestions.length > 0 && (
                          <div className="rounded-xl border border-slate-200 bg-white shadow-md divide-y divide-slate-100 max-h-56 overflow-y-auto">
                            {scanSuggestions.map((match) => (
                              <button
                                key={match.id}
                                type="button"
                                onClick={() => {
                                  playPosScanBeep();
                                  addSkuToSaleCart(match);
                                  setScanInput('');
                                  onNotify(`Queued ${match.name} (${match.sku_code}) to cart`);
                                }}
                                className="w-full px-3 py-2 text-left hover:bg-slate-50 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <ProductThumbnail
                                    title={match.name}
                                    department={match.category}
                                    imageUrl={match.image_url}
                                    size="sm"
                                  />
                                  <div className="min-w-0">
                                    <p className="font-bold text-slate-900 truncate">{match.name}</p>
                                    <p className="text-[11px] text-slate-500 font-mono truncate">
                                      Ref: {match.sku_code}
                                      {match.barcode ? ` · EAN: ${match.barcode}` : ''} ·{' '}
                                      {formatQty(match.units_remaining)} left
                                    </p>
                                  </div>
                                </div>
                                <span className="font-bold text-[#2EAB48] shrink-0 tabular-nums">
                                  {formatMoney(match.sell_price)} +
                                </span>
                              </button>
                            ))}
                          </div>
                        )}

                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={instantDeductOnScan}
                            onChange={(e) => setInstantDeductOnScan(e.target.checked)}
                            className="rounded border-slate-300 text-[#2EAB48]"
                          />
                          Bypass cart &amp; ring up 1 unit instantly on barcode scan (leave unchecked to queue multi-item cart for 1 receipt)
                        </label>
                      </div>

                      {/* Tap-to-Queue Quick SKU Tiles (No cost_price or profit ever exposed here) */}
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-2">
                          Quick Tap SKU Tiles (Adds to Customer Cart)
                        </p>
                        <div className="maze-bento-grid-sm">
                          {skus.slice(0, 15).map((sku) => {
                            const outOfStock = Number(sku.units_remaining || 0) <= 0;
                            return (
                              <button
                                key={sku.id}
                                type="button"
                                onClick={() => addSkuToSaleCart(sku)}
                                className={`text-left rounded-[8px] border p-2.5 transition-colors min-h-[68px] flex items-center gap-2.5 ${
                                  outOfStock
                                    ? 'border-[#E5E7EB] bg-[#F6F6F4] text-[#6B7280]'
                                    : 'border-[#E5E7EB] bg-[#FFFFFF] hover:border-[#0F5132]'
                                }`}
                              >
                                <ProductThumbnail
                                  title={sku.name}
                                  department={sku.category}
                                  imageUrl={sku.image_url}
                                  size="sm"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-bold text-slate-900 truncate">
                                    {sku.name}
                                  </p>
                                  <div className="flex items-center justify-between gap-1 mt-1 text-[11px]">
                                    <span className="font-bold text-[#2EAB48] tabular-nums">
                                      {formatMoney(sku.sell_price)}
                                    </span>
                                    <span className="text-slate-500 tabular-nums">
                                      {formatQty(sku.units_remaining)} left
                                    </span>
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Cart Lines + Redeem ORD / CLM Code + 7 Kenya POS Payment Channels */}
                      <form onSubmit={handleSubmitSales} className="space-y-3 pt-1 border-t border-slate-200">
                        <div className="rounded-xl border border-slate-200 bg-white p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-1 min-w-0">
                            <Ticket className="w-4 h-4 text-slate-500 shrink-0" />
                            <input
                              type="text"
                              value={redeemCodeInput}
                              onChange={(e) => setRedeemCodeInput(e.target.value.toUpperCase())}
                              placeholder="Redeem ORD-XXXX order or CLM-XXXX promo voucher code..."
                              aria-label="Redeem ORD or CLM Code"
                              className="w-full min-w-0 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono uppercase"
                            />
                            <button
                              type="button"
                              disabled={redeemCodeBusy || !redeemCodeInput.trim()}
                              onClick={() => void handleRedeemCode()}
                              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 shrink-0"
                            >
                              {redeemCodeBusy ? 'Checking...' : 'Apply'}
                            </button>
                          </div>
                          {activeRedeemInfo && (
                            <div className="flex items-center gap-2 text-xs text-[#248F3B] font-semibold">
                              <span>{activeRedeemInfo.label}</span>
                              <button
                                type="button"
                                onClick={() => setActiveRedeemInfo(null)}
                                className="text-slate-400 hover:text-slate-700"
                                aria-label="Clear redeemed code"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                        {saleRows.map((row) => {
                          const rowSku = skus.find((s) => s.id === row.sku_id);
                          const rowBundle = rowSku ? itemModelBySku[rowSku.id] || null : null;
                          const rowResolved = rowSku
                            ? resolvePosCartLinePricing({
                                sku: rowSku,
                                bundle: rowBundle,
                                capabilities: vertical.capabilities,
                                variant_id: row.variant_id,
                                sell_unit: row.sell_unit,
                                serial_no: row.serial_no,
                                batch_no: row.batch_no,
                                qty: Math.max(0, Number(row.qty || 0)),
                                unit_price_override_kes:
                                  row.unit_price !== '' ? Math.max(0, Number(row.unit_price)) : null,
                                as_of_date: saleDate,
                              })
                            : null;
                          const unitOptionsForRow = rowSku
                            ? Array.from(
                                new Set([
                                  rowSku.unit || 'unit(s)',
                                  ...(rowBundle?.conversions || [])
                                    .filter((c) => c.active !== false)
                                    .map((c) => c.unit_code),
                                ])
                              )
                            : [];
                          const activeRowVariants = (rowBundle?.variants || []).filter(
                            (v) => v.active !== false
                          );
                          const availableSerials = (rowBundle?.serials || []).filter(
                            (s) => s.status === 'IN_STOCK'
                          );
                          const rowTaxBand = effectiveTaxTypeForSku(
                            rowSku,
                            etimsConfig.tax_regime,
                            etimsConfig.default_tax_ty_cd,
                            etimsConfig,
                            saleDate
                          );
                          return (
                            <div
                              key={row.localId}
                              className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200"
                            >
                              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                                <div className="md:col-span-5">
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    Product / SKU{' '}
                                    {rowSku && (
                                      <span className="ml-1 font-mono text-[10px] text-slate-500">
                                        [Tax {rowTaxBand}]
                                      </span>
                                    )}
                                  </label>
                                  <div className="flex items-center gap-2">
                                    <ProductThumbnail
                                      title={rowSku?.name || 'Item'}
                                      department={rowSku?.category}
                                      imageUrl={rowSku?.image_url}
                                      size="sm"
                                    />
                                    <select
                                      value={row.sku_id}
                                      onChange={(e) => {
                                        const sid = e.target.value;
                                        const found = skus.find((s) => s.id === sid);
                                        const b = found ? itemModelBySku[found.id] || null : null;
                                        const res = found
                                          ? resolvePosCartLinePricing({
                                              sku: found,
                                              bundle: b,
                                              capabilities: vertical.capabilities,
                                              qty: Number(row.qty || 1),
                                              as_of_date: saleDate,
                                            })
                                          : null;
                                        setSaleRows((prev) =>
                                          prev.map((r) =>
                                            r.localId === row.localId
                                              ? {
                                                  ...r,
                                                  sku_id: sid,
                                                  variant_id: undefined,
                                                  serial_no: undefined,
                                                  sell_unit: res?.sell_unit || found?.unit,
                                                  batch_no: res?.suggested_batch_no || undefined,
                                                  unit_price: res
                                                    ? String(res.sell_unit_price_kes)
                                                    : '0',
                                                }
                                              : r
                                          )
                                        );
                                      }}
                                      className="w-full min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs min-h-[38px]"
                                    >
                                      <option value="">Select product...</option>
                                      {skus.map((s) => (
                                        <option key={s.id} value={s.id}>
                                          {s.name} ({s.sku_code}) — Stock: {s.units_remaining} @{' '}
                                          {formatMoney(s.sell_price)}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                </div>

                                <div className="md:col-span-2">
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    Qty ({rowResolved?.sell_unit || rowSku?.unit || 'unit'})
                                  </label>
                                  <input
                                    type="number"
                                    min="0.01"
                                    step="any"
                                    value={row.qty}
                                    onChange={(e) =>
                                      setSaleRows((prev) =>
                                        prev.map((r) =>
                                          r.localId === row.localId
                                            ? { ...r, qty: e.target.value }
                                            : r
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
                                    placeholder="Receipt note"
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
                                    onClick={() => {
                                      if (row.sku_id) {
                                        const qtyNum = Math.max(0, Number(row.qty || 0));
                                        const unitNum = Math.max(
                                          0,
                                          Number(row.unit_price || rowSku?.sell_price || 0)
                                        );
                                        const amt = Math.round(qtyNum * unitNum * 100) / 100;
                                        posAuditBufferRef.current.push({
                                          event_type: 'CART_LINE_REMOVED',
                                          shift_id: activeShift?.id,
                                          sku_id: row.sku_id,
                                          sku_name: rowSku?.name || row.sku_id,
                                          qty: qtyNum,
                                          original_amount: amt,
                                          adjusted_amount: 0,
                                          delta_amount: amt,
                                          reason: 'Removed item from active POS cart before checkout',
                                          staff_id: activeCashier?.id,
                                          staff_name: activeCashier ? activeCashier.name : session.username,
                                          created_at: new Date().toISOString(),
                                        });
                                      }
                                      setSaleRows((prev) =>
                                        prev.filter((r) => r.localId !== row.localId)
                                      );
                                    }}
                                    aria-label="Remove sale line"
                                    className="p-2 rounded-xl border border-slate-300 bg-white text-slate-500 hover:text-[#D92B2B] disabled:opacity-40 min-h-[38px]"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>

                              {rowSku &&
                                (unitOptionsForRow.length > 1 ||
                                  activeRowVariants.length > 0 ||
                                  availableSerials.length > 0 ||
                                  Boolean(rowResolved?.suggested_batch_no) ||
                                  (rowResolved && rowResolved.conversion_factor !== 1)) && (
                                  <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-200/80 text-[11px]">
                                    {unitOptionsForRow.length > 1 && (
                                      <label className="inline-flex items-center gap-1 text-slate-600">
                                        <span className="font-semibold">Unit:</span>
                                        <select
                                          value={rowResolved?.sell_unit || rowSku.unit}
                                          onChange={(e) => {
                                            const nextUnit = e.target.value;
                                            const res = resolvePosCartLinePricing({
                                              sku: rowSku,
                                              bundle: rowBundle,
                                              capabilities: vertical.capabilities,
                                              variant_id: row.variant_id,
                                              sell_unit: nextUnit,
                                              qty: Number(row.qty || 1),
                                              as_of_date: saleDate,
                                            });
                                            setSaleRows((prev) =>
                                              prev.map((r) =>
                                                r.localId === row.localId
                                                  ? {
                                                      ...r,
                                                      sell_unit: res.sell_unit,
                                                      unit_price: String(res.sell_unit_price_kes),
                                                    }
                                                  : r
                                              )
                                            );
                                          }}
                                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium"
                                        >
                                          {unitOptionsForRow.map((u) => (
                                            <option key={u} value={u}>
                                              {u}
                                            </option>
                                          ))}
                                        </select>
                                      </label>
                                    )}

                                    {activeRowVariants.length > 0 && (
                                      <label className="inline-flex items-center gap-1 text-slate-600">
                                        <span className="font-semibold">Variant:</span>
                                        <select
                                          value={row.variant_id || ''}
                                          onChange={(e) => {
                                            const nextVarId = e.target.value || undefined;
                                            const res = resolvePosCartLinePricing({
                                              sku: rowSku,
                                              bundle: rowBundle,
                                              capabilities: vertical.capabilities,
                                              variant_id: nextVarId,
                                              sell_unit: row.sell_unit,
                                              qty: Number(row.qty || 1),
                                              as_of_date: saleDate,
                                            });
                                            setSaleRows((prev) =>
                                              prev.map((r) =>
                                                r.localId === row.localId
                                                  ? {
                                                      ...r,
                                                      variant_id: nextVarId,
                                                      batch_no: res.suggested_batch_no || undefined,
                                                      unit_price: String(res.sell_unit_price_kes),
                                                    }
                                                  : r
                                              )
                                            );
                                          }}
                                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium"
                                        >
                                          <option value="">Standard / Default</option>
                                          {activeRowVariants.map((v) => (
                                            <option key={v.id} value={v.id}>
                                              {formatVariantLabel(v) || v.variant_code} (Stock: {v.stock_qty})
                                            </option>
                                          ))}
                                        </select>
                                      </label>
                                    )}

                                    {availableSerials.length > 0 && (
                                      <label className="inline-flex items-center gap-1 text-slate-600">
                                        <span className="font-semibold">Serial/IMEI:</span>
                                        <select
                                          value={row.serial_no || ''}
                                          onChange={(e) =>
                                            setSaleRows((prev) =>
                                              prev.map((r) =>
                                                r.localId === row.localId
                                                  ? { ...r, serial_no: e.target.value || undefined }
                                                  : r
                                              )
                                            )
                                          }
                                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-mono"
                                        >
                                          <option value="">Assign serial...</option>
                                          {availableSerials.map((s) => (
                                            <option key={s.id} value={s.serial_no}>
                                              {s.serial_no}
                                              {s.imei_1 ? ` / ${s.imei_1}` : ''}
                                            </option>
                                          ))}
                                        </select>
                                      </label>
                                    )}

                                    {rowResolved && rowResolved.conversion_factor !== 1 && (
                                      <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[#0F5132] font-mono">
                                        ={rowResolved.base_qty} {rowResolved.base_unit}
                                      </span>
                                    )}

                                    {rowResolved?.suggested_batch_no && (
                                      <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-mono">
                                        FEFO Batch: {rowResolved.suggested_batch_no}
                                      </span>
                                    )}
                                  </div>
                                )}
                            </div>
                          );
                        })}

                        {/* Payment Method Selection (7 Kenya Channels) */}
                        <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold uppercase tracking-wide text-slate-600">
                              Payment Method (KRA {ETIMS_PAYMENT_LABELS[salePaymentMethod].kraLabel})
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {(
                                [
                                  { id: 'cash', label: 'Cash', icon: <Banknote className="w-3.5 h-3.5" /> },
                                  { id: 'mpesa', label: 'M-Pesa', icon: <Smartphone className="w-3.5 h-3.5" /> },
                                  { id: 'card', label: 'Bank Card', icon: <CreditCard className="w-3.5 h-3.5" /> },
                                  { id: 'wallet_qr', label: 'Wallet / QR', icon: <Wallet className="w-3.5 h-3.5" /> },
                                  { id: 'bank_transfer', label: 'Bank Transfer', icon: <Building2 className="w-3.5 h-3.5" /> },
                                  { id: 'split', label: 'Split', icon: <ArrowLeftRight className="w-3.5 h-3.5" /> },
                                  { id: 'credit', label: 'Credit', icon: <Receipt className="w-3.5 h-3.5" /> },
                                ] as const
                              ).map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => {
                                    if (salePaymentMethod === 'card' && m.id !== 'card') {
                                      setSalePaymentProvider('');
                                      setSalePaymentReference('');
                                    }
                                    setSalePaymentMethod(m.id);
                                    if (m.id === 'card') {
                                      setCardEcrModeOverride(null);
                                    }
                                    if (m.id === 'wallet_qr' && !salePaymentProvider.trim()) {
                                      setSalePaymentProvider(walletProviderPreset);
                                    }
                                  }}
                                  style={
                                    salePaymentMethod === m.id
                                      ? {
                                          background: vertical.theme.primaryHex,
                                          borderColor: vertical.theme.primaryHex,
                                        }
                                      : undefined
                                  }
                                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold ${
                                    salePaymentMethod === m.id
                                      ? 'text-white'
                                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  {m.icon}
                                  {m.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {salePaymentMethod === 'cash' && (
                            <div className="flex flex-wrap items-center gap-3 text-xs">
                              <div className="flex items-center gap-2">
                                <label className="font-semibold text-slate-700">
                                  Cash Tendered (KES):
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={tenderedCash}
                                  onChange={(e) => setTenderedCash(e.target.value)}
                                  placeholder={String(Math.round(saleDraftTotal))}
                                  className="w-32 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                                />
                              </div>
                              {cashChangeDue > 0 && (
                                <span
                                  className="font-bold font-mono"
                                  style={{ color: vertical.theme.primaryHex }}
                                >
                                  Change Due: {formatMoney(cashChangeDue)}
                                </span>
                              )}
                            </div>
                          )}

                          {salePaymentMethod === 'mpesa' && (
                            <div className="space-y-2.5 text-xs">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <input
                                  type="text"
                                  value={salePaymentProvider}
                                  onChange={(e) => setSalePaymentProvider(e.target.value)}
                                  placeholder="Channel (e.g. Till / Paybill / M-Pesa Express)"
                                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                                />
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    readOnly={Boolean(c2bVerifiedLock)}
                                    value={salePaymentReference}
                                    onChange={(e) =>
                                      setSalePaymentReference(e.target.value.toUpperCase())
                                    }
                                    placeholder="M-Pesa Receipt Code (e.g. SLK82A91Q2)"
                                    className={`flex-1 rounded-lg border px-3 py-1.5 font-mono uppercase ${
                                      c2bVerifiedLock
                                        ? 'border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B] font-bold'
                                        : 'border-slate-300 bg-white'
                                    }`}
                                  />
                                  {c2bVerifiedLock ? (
                                    <button
                                      type="button"
                                      onClick={() => setC2bVerifiedLock(null)}
                                      className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-600"
                                    >
                                      Unlock
                                    </button>
                                  ) : (
                                    /^[A-Z0-9]{10}$/.test(salePaymentReference.trim()) && (
                                      <span className="px-2 py-1 rounded-md bg-[#ECF9F0] border border-[#BCE6C6] text-[#248F3B] text-[10px] font-bold shrink-0">
                                        10-Char OK
                                      </span>
                                    )
                                  )}
                                </div>
                              </div>

                              <div className="rounded-xl border border-[#BCE6C6] bg-[#ECF9F0]/75 p-2.5 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-[#248F3B]">
                                    {!effectiveEntitlements.feature_gates?.daraja_stk_push
                                      ? 'Shop Daraja STK Push requires Growth Plan+ (manual M-Pesa ref & QR stay free)'
                                      : darajaConfig.enabled && darajaConfig.configured
                                        ? `Shop STK Ready · ${darajaConfig.shortcode_type.toUpperCase()} ${darajaConfig.shortcode}`
                                        : darajaConfig.shortcode
                                          ? `Shop ${darajaConfig.shortcode_type.toUpperCase()}: ${darajaConfig.shortcode} (Add Daraja API keys for 1-tap STK Push)`
                                          : 'Connect your shop M-Pesa Till / Paybill or Daraja STK'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setDarajaModalOpen(true)}
                                    className="px-2.5 py-1 rounded-lg border border-[#BCE6C6] bg-white text-[#248F3B] font-semibold hover:bg-[#ECF9F0]"
                                  >
                                    {darajaConfig.configured ? 'Daraja Settings' : 'M-Pesa / Daraja Setup'}
                                  </button>
                                </div>

                                {effectiveEntitlements.feature_gates?.daraja_stk_push &&
                                  darajaConfig.enabled &&
                                  darajaConfig.configured && (
                                  <div className="space-y-1.5">
                                    {!isOnline && (
                                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-950 text-[11px] font-bold">
                                        <WifiOff className="w-3.5 h-3.5 shrink-0" />
                                        Offline Mode: Use Cash or Manual M-Pesa Code
                                      </div>
                                    )}
                                    <div className="flex flex-wrap items-center gap-2">
                                      <input
                                        type="tel"
                                        value={stkCustomerPhone}
                                        onChange={(e) => setStkCustomerPhone(e.target.value)}
                                        placeholder="Customer Phone (07XXXXXXXX / 2547...)"
                                        className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                                      />
                                      <button
                                        type="button"
                                        disabled={!isOnline || stkLoading || saleDraftTotal <= 0}
                                        onClick={() => handleSendPosStkPush(saleDraftTotal)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-bold disabled:opacity-50"
                                      >
                                        <Smartphone className="w-3.5 h-3.5" />
                                        {!isOnline
                                          ? 'Offline (STK Paused)'
                                          : stkLoading
                                            ? 'Sending STK...'
                                            : `Send STK (${formatMoney(saleDraftTotal)})`}
                                      </button>
                                    </div>
                                  </div>
                                )}

                                {stkAttempt && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-[11px]">
                                    <span>
                                      STK Status:{' '}
                                      <strong
                                        className={
                                          stkAttempt.status === 'completed'
                                            ? 'text-[#248F3B]'
                                            : stkAttempt.status === 'failed'
                                              ? 'text-[#D92B2B]'
                                              : 'text-[#D97706]'
                                        }
                                      >
                                        {stkAttempt.status.toUpperCase()}
                                      </strong>
                                      {stkAttempt.mpesa_receipt ? ` · Ref ${stkAttempt.mpesa_receipt}` : ''}
                                      {stkAttempt.result_desc ? ` · ${stkAttempt.result_desc}` : ''}
                                    </span>
                                    {stkAttempt.status === 'pending' && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleRefreshStkStatus(stkAttempt.checkout_request_id)
                                        }
                                        className="px-2 py-0.5 rounded border border-slate-300 font-semibold text-slate-700"
                                      >
                                        Check Status
                                      </button>
                                    )}
                                  </div>
                                )}

                                {(unclaimedC2bPool.length > 0 || (darajaConfig.env === 'sandbox' && isOnline)) && (
                                  <div className="rounded-lg bg-white border border-slate-200 p-2 space-y-1.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-[11px] font-bold text-slate-700">
                                        Incoming Till / Paybill Payments ({unclaimedC2bPool.length} Unclaimed)
                                      </span>
                                      <div className="flex items-center gap-1.5">
                                        {isOnline && (
                                          <button
                                            type="button"
                                            onClick={() => void fetchUnclaimedC2bPool(false)}
                                            className="px-2 py-0.5 rounded border border-slate-300 text-[10px] font-semibold text-slate-600"
                                          >
                                            Refresh Pool
                                          </button>
                                        )}
                                        {darajaConfig.env === 'sandbox' && isOnline && saleDraftTotal > 0 && (
                                          <button
                                            type="button"
                                            disabled={c2bSimulating}
                                            onClick={() => void handleSimulateSandboxC2b(saleDraftTotal)}
                                            className="px-2 py-0.5 rounded border border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B] text-[10px] font-bold"
                                          >
                                            {c2bSimulating ? 'Simulating...' : 'Simulate C2B (Sandbox)'}
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    {unclaimedC2bPool.slice(0, 4).map((tx) => (
                                      <div
                                        key={tx.trans_id}
                                        className="flex items-center justify-between gap-2 text-[11px] border-t border-slate-100 pt-1"
                                      >
                                        <span className="truncate font-mono text-slate-700">
                                          <strong>{formatMoney(tx.amount)}</strong> · {tx.trans_id}
                                          {tx.payer_name || tx.msisdn ? ` · ${tx.payer_name || tx.msisdn}` : ''}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => applyC2bPaymentToCheckout(tx)}
                                          className="px-2 py-0.5 rounded bg-[#2EAB48] text-white text-[10px] font-bold shrink-0"
                                        >
                                          Use
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {salePaymentMethod === 'card' && (
                            <div className="space-y-2.5 text-xs">
                              <div className="rounded-xl border border-sky-200 bg-sky-50/75 p-2.5 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-sky-900">PDQ / Terminal:</span>
                                    <select
                                      aria-label="Select shop PDQ terminal"
                                      value={activeCardTerminal?.id || ''}
                                      onChange={(e) => {
                                        const term = activeCardTerminals.find(
                                          (t) => t.id === e.target.value
                                        );
                                        if (term) {
                                          setSelectedCardTerminalId(term.id);
                                          setCardAcquirer(term.acquirer_bank);
                                          setCardScheme(term.default_scheme || 'Visa');
                                          setCardEcrModeOverride(null);
                                          setCardEcrAttempt(null);
                                        }
                                      }}
                                      className="rounded-lg border border-sky-200 bg-white px-2.5 py-1 font-semibold text-slate-800"
                                    >
                                      {activeCardTerminals.map((term) => (
                                        <option key={term.id} value={term.id}>
                                          {term.label} (
                                          {term.mode === 'ecr_cloud'
                                            ? 'Cloud ECR'
                                            : term.mode === 'ecr_local'
                                              ? 'Local ECR'
                                              : 'Manual PDQ'}
                                          )
                                        </option>
                                      ))}
                                    </select>
                                    <span className="text-[10px] font-mono text-sky-800 bg-white border border-sky-200 px-2 py-0.5 rounded">
                                      KRA 04 · Card
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    {cardEcrModeOverride === 'manual' &&
                                      activeCardTerminal?.mode !== 'manual' && (
                                        <button
                                          type="button"
                                          onClick={() => setCardEcrModeOverride(null)}
                                          className="px-2 py-1 rounded-lg border border-sky-200 bg-white text-sky-700 font-semibold"
                                        >
                                          Back to ECR
                                        </button>
                                      )}
                                    <button
                                      type="button"
                                      onClick={() => setCardEcrModalOpen(true)}
                                      className="px-2.5 py-1 rounded-lg border border-sky-200 bg-white text-sky-700 font-semibold hover:bg-sky-50"
                                    >
                                      PDQ / ECR Setup
                                    </button>
                                  </div>
                                </div>

                                {/* Mode B: Cloud-Push ECR */}
                                {effectiveCardMode === 'ecr_cloud' && (
                                  <div className="space-y-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={cardEcrLoading || saleDraftTotal <= 0}
                                        onClick={() =>
                                          void handlePushCardCloudEcr(saleDraftTotal, false)
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold disabled:opacity-50"
                                      >
                                        <CreditCard className="w-3.5 h-3.5" />
                                        {cardEcrLoading
                                          ? 'Pushing to PDQ...'
                                          : `Send ${formatMoney(saleDraftTotal)} to PDQ`}
                                      </button>
                                      {cardEcrConfig.cloud_env === 'sandbox' && (
                                        <button
                                          type="button"
                                          disabled={cardEcrLoading || saleDraftTotal <= 0}
                                          onClick={() =>
                                            void handlePushCardCloudEcr(saleDraftTotal, true)
                                          }
                                          className="px-2.5 py-1.5 rounded-lg border border-sky-300 bg-white text-sky-800 font-semibold hover:bg-sky-50 disabled:opacity-50"
                                        >
                                          Test Sandbox Tap
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => setCardEcrModeOverride('manual')}
                                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50"
                                      >
                                        Switch to Manual Entry
                                      </button>
                                    </div>
                                    <p className="text-[11px] text-slate-600">
                                      Customer taps/inserts card on <strong>{activeCardTerminal?.label}</strong>. If ECR Wi-Fi is down, click Switch to Manual Entry.
                                    </p>
                                  </div>
                                )}

                                {/* Mode C: Local LAN / USB Hardware Bridge ECR */}
                                {effectiveCardMode === 'ecr_local' && (
                                  <div className="space-y-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={cardEcrLoading || saleDraftTotal <= 0}
                                        onClick={() =>
                                          void handlePushCardLocalBridge(saleDraftTotal, false)
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold disabled:opacity-50"
                                      >
                                        <CreditCard className="w-3.5 h-3.5" />
                                        {cardEcrLoading
                                          ? 'Waiting for PDQ...'
                                          : `Push ${formatMoney(saleDraftTotal)} to Local PDQ`}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={cardEcrLoading || saleDraftTotal <= 0}
                                        onClick={() =>
                                          void handlePushCardLocalBridge(saleDraftTotal, true)
                                        }
                                        className="px-2.5 py-1.5 rounded-lg border border-sky-300 bg-white text-sky-800 font-semibold hover:bg-sky-50 disabled:opacity-50"
                                      >
                                        USB Serial PDQ
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setCardEcrModeOverride('manual')}
                                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50"
                                      >
                                        Switch to Manual Entry
                                      </button>
                                    </div>
                                    <p className="text-[11px] text-slate-600">
                                      Target bridge:{' '}
                                      <code className="bg-white px-1 rounded border border-slate-200">
                                        {activeCardTerminal?.local_bridge_url ||
                                          cardEcrConfig.local_bridge_url ||
                                          'http://127.0.0.1:9191/ecr/charge'}
                                      </code>
                                    </p>
                                  </div>
                                )}

                                {/* Mode A: Standalone Kenyan PDQ Manual Entry (or Fallback) */}
                                {effectiveCardMode === 'manual' && (
                                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                                    <div>
                                      <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                                        PDQ Bank / Terminal
                                      </label>
                                      <select
                                        value={cardAcquirer}
                                        onChange={(e) => setCardAcquirer(e.target.value)}
                                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold"
                                      >
                                        {KENYA_PDQ_ACQUIRERS.map((bank) => (
                                          <option key={bank} value={bank}>
                                            {bank}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                                        Card Scheme
                                      </label>
                                      <select
                                        value={cardScheme}
                                        onChange={(e) => setCardScheme(e.target.value)}
                                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                                      >
                                        {CARD_SCHEMES.map((scheme) => (
                                          <option key={scheme} value={scheme}>
                                            {scheme}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                                        PDQ Slip RRN / Auth Code
                                      </label>
                                      <input
                                        ref={cardRrnInputRef}
                                        type="text"
                                        value={cardRrn}
                                        onChange={(e) => setCardRrn(e.target.value.toUpperCase())}
                                        placeholder="e.g. 633700192831"
                                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono uppercase"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                                        Last 4 Digits (Optional)
                                      </label>
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        maxLength={4}
                                        value={cardLast4}
                                        onChange={(e) =>
                                          setCardLast4(
                                            e.target.value.replace(/\D+/g, '').slice(0, 4)
                                          )
                                        }
                                        placeholder="1234"
                                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                                      />
                                    </div>
                                  </div>
                                )}

                                {cardEcrAttempt && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-[11px]">
                                    <span>
                                      ECR Status:{' '}
                                      <strong
                                        className={
                                          cardEcrAttempt.status === 'APPROVED'
                                            ? 'text-[#248F3B]'
                                            : cardEcrAttempt.status === 'DECLINED' ||
                                                cardEcrAttempt.status === 'TIMEOUT'
                                              ? 'text-[#D92B2B]'
                                              : 'text-[#D97706]'
                                        }
                                      >
                                        {cardEcrAttempt.status}
                                      </strong>
                                      {cardEcrAttempt.rrn ? ` · RRN ${cardEcrAttempt.rrn}` : ''}
                                      {cardEcrAttempt.authCode
                                        ? ` · Auth ${cardEcrAttempt.authCode}`
                                        : ''}
                                      {cardEcrAttempt.last4 ? ` · •${cardEcrAttempt.last4}` : ''}
                                      {cardEcrAttempt.statusMessage
                                        ? ` · ${cardEcrAttempt.statusMessage}`
                                        : ''}
                                    </span>
                                    {cardEcrAttempt.status === 'PENDING' && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleRefreshCardEcrStatus(cardEcrAttempt.attempt_id)
                                        }
                                        className="px-2 py-0.5 rounded border border-slate-300 font-semibold text-slate-700"
                                      >
                                        Check Status
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {salePaymentMethod === 'wallet_qr' && (
                            <div className="space-y-2.5 text-xs">
                              {!isOnline && (
                                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900 font-medium">
                                  Offline mode: Static CBK KE-QR shown — customer must confirm exact KES {formatMoney(saleDraftTotal)} in their wallet app before you complete the sale.
                                </div>
                              )}
                              <div className="flex flex-wrap items-center gap-1.5">
                                {(['M-Pesa QR', 'Airtel Money', 'Pesapal / Bank QR', 'T-Kash'] as const).map(
                                  (preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      onClick={() => {
                                        setWalletProviderPreset(preset);
                                        setSalePaymentProvider(preset);
                                      }}
                                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                                        walletProviderPreset === preset ||
                                        salePaymentProvider.startsWith(preset)
                                          ? 'border-indigo-400 bg-indigo-50 text-indigo-800'
                                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                      }`}
                                    >
                                      {preset}
                                    </button>
                                  )
                                )}
                              </div>
                              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                                {posQrResult?.qr_code_base64 ? (
                                  <img
                                    src={
                                      posQrResult.qr_code_base64.startsWith('data:')
                                        ? posQrResult.qr_code_base64
                                        : `data:image/png;base64,${posQrResult.qr_code_base64}`
                                    }
                                    alt="Safaricom Dynamic M-Pesa QR"
                                    className="w-24 h-24 rounded-xl border border-slate-200 bg-white p-1"
                                  />
                                ) : darajaConfig.static_qr_image_url ? (
                                  <img
                                    src={darajaConfig.static_qr_image_url}
                                    alt="Shop Lipa na M-Pesa QR Poster"
                                    className="w-24 h-24 rounded-xl border border-slate-200 bg-white object-contain"
                                  />
                                ) : (
                                  saleDraftTotal > 0 && (
                                    <QrSvgGraphic
                                      value={
                                        posQrResult?.qr_payload ||
                                        buildPaymentQrPayload(saleDraftTotal, salePaymentReference)
                                      }
                                      label="Customer CBK KE-QR Scan-to-Pay"
                                      sizePx={88}
                                    />
                                  )
                                )}
                                <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <input
                                    type="text"
                                    value={salePaymentProvider}
                                    onChange={(e) => setSalePaymentProvider(e.target.value)}
                                    placeholder="Wallet / QR (M-Pesa QR, Airtel Money, Pesapal QR)"
                                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5"
                                  />
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      readOnly={Boolean(c2bVerifiedLock)}
                                      value={salePaymentReference}
                                      onChange={(e) =>
                                        setSalePaymentReference(e.target.value.toUpperCase())
                                      }
                                      placeholder="Wallet / QR Txn Reference (e.g. SLK82A91Q2)"
                                      className={`flex-1 rounded-lg border px-3 py-1.5 font-mono uppercase ${
                                        c2bVerifiedLock
                                          ? 'border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B] font-bold'
                                          : 'border-slate-300 bg-white'
                                      }`}
                                    />
                                    {c2bVerifiedLock ? (
                                      <button
                                        type="button"
                                        onClick={() => setC2bVerifiedLock(null)}
                                        className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-600"
                                      >
                                        Unlock
                                      </button>
                                    ) : (
                                      /^[A-Z0-9]{10}$/.test(salePaymentReference.trim()) && (
                                        <span className="px-2 py-1 rounded-md bg-[#ECF9F0] border border-[#BCE6C6] text-[#248F3B] text-[10px] font-bold shrink-0">
                                          10-Char OK
                                        </span>
                                      )
                                    )}
                                  </div>
                                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-[11px] text-slate-500">
                                      {posQrResult?.instructions ||
                                        (darajaConfig.shortcode || profile.mpesa_till_or_paybill
                                          ? `CBK KE-QR encodes ${darajaConfig.shortcode_type?.toUpperCase() || 'Till'}: ${darajaConfig.shortcode || profile.mpesa_till_or_paybill}`
                                          : 'Set your Shop Till / Paybill in M-Pesa Daraja Setup to embed it directly.')}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={saleDraftTotal <= 0}
                                        onClick={() => setQrDisplayModalOpen(true)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 text-[11px] font-bold hover:bg-indigo-100 disabled:opacity-50"
                                      >
                                        <Maximize2 className="w-3 h-3" />
                                        Customer QR
                                      </button>
                                      <button
                                        type="button"
                                        disabled={qrLoading || !isOnline}
                                        onClick={() => handleGeneratePosQr(saleDraftTotal)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#2EAB48] text-white text-[11px] font-semibold hover:bg-[#248F3B] disabled:opacity-50"
                                      >
                                        <QrCode className="w-3 h-3" />
                                        {qrLoading ? 'Generating...' : 'Live M-Pesa QR'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setDarajaModalOpen(true)}
                                        className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-700"
                                      >
                                        M-Pesa QR Setup
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                              {(unclaimedC2bPool.length > 0 || (darajaConfig.env === 'sandbox' && isOnline)) && (
                                <div className="rounded-lg bg-white border border-slate-200 p-2 space-y-1.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] font-bold text-slate-700">
                                      Incoming C2B / QR Payments ({unclaimedC2bPool.length} Unclaimed)
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      {isOnline && (
                                        <button
                                          type="button"
                                          onClick={() => void fetchUnclaimedC2bPool(false)}
                                          className="px-2 py-0.5 rounded border border-slate-300 text-[10px] font-semibold text-slate-600"
                                        >
                                          Refresh Pool
                                        </button>
                                      )}
                                      {darajaConfig.env === 'sandbox' && isOnline && saleDraftTotal > 0 && (
                                        <button
                                          type="button"
                                          disabled={c2bSimulating}
                                          onClick={() => void handleSimulateSandboxC2b(saleDraftTotal)}
                                          className="px-2 py-0.5 rounded border border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B] text-[10px] font-bold"
                                        >
                                          {c2bSimulating ? 'Simulating...' : 'Simulate C2B (Sandbox)'}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  {unclaimedC2bPool.slice(0, 4).map((tx) => (
                                    <div
                                      key={tx.trans_id}
                                      className="flex items-center justify-between gap-2 text-[11px] border-t border-slate-100 pt-1"
                                    >
                                      <span className="truncate font-mono text-slate-700">
                                        <strong>{formatMoney(tx.amount)}</strong> · {tx.trans_id}
                                        {tx.payer_name || tx.msisdn ? ` · ${tx.payer_name || tx.msisdn}` : ''}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => applyC2bPaymentToCheckout(tx)}
                                        className="px-2 py-0.5 rounded bg-[#2EAB48] text-white text-[10px] font-bold shrink-0"
                                      >
                                        Use
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {salePaymentMethod === 'bank_transfer' && (
                            <div className="space-y-2.5 text-xs">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                <div>
                                  <div className="flex items-center justify-between mb-1">
                                    <label className="font-semibold text-slate-700">
                                      Receiving Bank Account
                                    </label>
                                    {!isCashierLocked && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingLocation(true);
                                          window.scrollTo({ top: 0, behavior: 'smooth' });
                                        }}
                                        className="text-[10px] font-bold text-[#248F3B] hover:underline"
                                      >
                                        Configure Accounts
                                      </button>
                                    )}
                                  </div>
                                  {configuredBankAccounts.length > 0 ? (
                                    <select
                                      aria-label="Select configured receiving bank account"
                                      value={selectedBankAccount?.id || ''}
                                      onChange={(e) => {
                                        const acc = configuredBankAccounts.find(
                                          (a) => a.id === e.target.value
                                        );
                                        if (acc) {
                                          setBankAccountId(acc.id);
                                          setBankAccountLabel(
                                            `${acc.label} (${acc.bank_name})`
                                          );
                                          const nextRail = acc.default_rail || 'PesaLink';
                                          setBankTransferRail(nextRail);
                                          setBankSettlementStatus(
                                            nextRail === 'EFT' || nextRail === 'RTGS'
                                              ? 'pending_clearance'
                                              : 'verified'
                                          );
                                        }
                                      }}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium"
                                    >
                                      {configuredBankAccounts.map((acc) => (
                                        <option key={acc.id} value={acc.id}>
                                          {acc.label} · {acc.bank_name}
                                          {acc.account_number ? ` (${acc.account_number})` : ''}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <select
                                      aria-label="Select Kenyan receiving bank"
                                      value={bankAccountLabel}
                                      onChange={(e) => setBankAccountLabel(e.target.value)}
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium"
                                    >
                                      {profile.bank_account_hint?.trim() &&
                                        !KENYA_DEFAULT_BANKS.includes(
                                          profile.bank_account_hint.trim() as (typeof KENYA_DEFAULT_BANKS)[number]
                                        ) && (
                                          <option value={profile.bank_account_hint.trim()}>
                                            {profile.bank_account_hint.trim()}
                                          </option>
                                        )}
                                      {KENYA_DEFAULT_BANKS.map((bk) => (
                                        <option key={bk} value={bk}>
                                          {bk}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                <div>
                                  <label className="block font-semibold text-slate-700 mb-1">
                                    Transfer Rail
                                  </label>
                                  <select
                                    aria-label="Select bank transfer rail"
                                    value={bankTransferRail}
                                    onChange={(e) => {
                                      const nextRail = e.target.value as BankTransferRail;
                                      setBankTransferRail(nextRail);
                                      setBankSettlementStatus(
                                        nextRail === 'EFT' || nextRail === 'RTGS'
                                          ? 'pending_clearance'
                                          : 'verified'
                                      );
                                    }}
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium"
                                  >
                                    {BANK_TRANSFER_RAILS.map((rail) => (
                                      <option key={rail.id} value={rail.id}>
                                        {rail.label}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div>
                                  <label className="block font-semibold text-slate-700 mb-1">
                                    Bank / PesaLink Reference *
                                  </label>
                                  <input
                                    type="text"
                                    value={salePaymentReference}
                                    onChange={(e) =>
                                      setSalePaymentReference(e.target.value.toUpperCase())
                                    }
                                    placeholder="Required PesaLink / FT Ref"
                                    className={`w-full rounded-lg border px-3 py-1.5 font-mono uppercase ${
                                      salePaymentReference.trim().length > 0 &&
                                      salePaymentReference.trim().length < 3
                                        ? 'border-[#D92B2B] bg-red-50/40'
                                        : 'border-slate-300 bg-white'
                                    }`}
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white p-0.5">
                                  <button
                                    type="button"
                                    onClick={() => setBankSettlementStatus('verified')}
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${
                                      bankSettlementStatus === 'verified'
                                        ? 'bg-[#2EAB48] text-white'
                                        : 'text-slate-600 hover:bg-slate-50'
                                    }`}
                                  >
                                    Verified Received
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setBankSettlementStatus('pending_clearance')}
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold ${
                                      bankSettlementStatus === 'pending_clearance'
                                        ? 'bg-amber-500 text-white'
                                        : 'text-slate-600 hover:bg-slate-50'
                                    }`}
                                  >
                                    Pending Clearance
                                  </button>
                                </div>
                                <span
                                  className={`text-[11px] font-medium ${
                                    bankSettlementStatus === 'pending_clearance'
                                      ? 'text-[#B45309]'
                                      : 'text-slate-500'
                                  }`}
                                >
                                  {bankSettlementStatus === 'pending_clearance'
                                    ? 'Flagged for owner/accountant bank statement verification before releasing wholesale stock.'
                                    : 'Instant PesaLink / intra-bank credit confirmed at counter.'}
                                </span>
                              </div>
                            </div>
                          )}

                          {salePaymentMethod === 'split' && (() => {
                            const sCash = Math.max(0, Number(splitCash || 0));
                            const sMpesa = Math.max(0, Number(splitMpesa || 0));
                            const sCard = Math.max(0, Number(splitCard || 0));
                            const sWallet = Math.max(0, Number(splitWallet || 0));
                            const sBank = Math.max(0, Number(splitBank || 0));
                            const nonCashTotal = sMpesa + sCard + sWallet + sBank;
                            const totalEntered = sCash + nonCashTotal;
                            const splitBalanceRem = Math.round((saleDraftTotal - nonCashTotal - sCash) * 100) / 100;
                            const splitChange =
                              sCash > 0 && nonCashTotal <= saleDraftTotal + 0.01 && totalEntered > saleDraftTotal
                                ? Math.round((totalEntered - saleDraftTotal) * 100) / 100
                                : 0;
                            return (
                              <div className="space-y-2.5 text-xs">
                                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      Cash (KES)
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      value={splitCash}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setSplitCash(val);
                                        if (!c2bVerifiedLock) {
                                          const others =
                                            Number(splitCard || 0) +
                                            Number(splitWallet || 0) +
                                            Number(splitBank || 0);
                                          const rem = Math.max(
                                            0,
                                            Math.round((saleDraftTotal - Number(val || 0) - others) * 100) / 100
                                          );
                                          setSplitMpesa(String(rem));
                                        }
                                      }}
                                      placeholder="0"
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                                    />
                                  </div>
                                  <div>
                                    <div className="flex items-center justify-between mb-1">
                                      <label className="font-semibold text-slate-700">M-Pesa (KES)</label>
                                      {c2bVerifiedLock && (
                                        <button
                                          type="button"
                                          onClick={() => setC2bVerifiedLock(null)}
                                          className="text-[10px] font-bold text-[#248F3B] underline"
                                        >
                                          Unlock
                                        </button>
                                      )}
                                    </div>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      readOnly={Boolean(c2bVerifiedLock)}
                                      value={splitMpesa}
                                      onChange={(e) => setSplitMpesa(e.target.value)}
                                      placeholder={String(Math.round(saleDraftTotal))}
                                      className={`w-full rounded-lg border px-2.5 py-1.5 font-mono ${
                                        c2bVerifiedLock
                                          ? 'border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B] font-bold'
                                          : 'border-slate-300 bg-white'
                                      }`}
                                    />
                                  </div>
                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      Card (KES)
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      value={splitCard}
                                      onChange={(e) => setSplitCard(e.target.value)}
                                      placeholder="0"
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                                    />
                                  </div>
                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      Wallet/QR
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      value={splitWallet}
                                      onChange={(e) => setSplitWallet(e.target.value)}
                                      placeholder="0"
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                                    />
                                  </div>
                                  <div>
                                    <label className="block font-semibold text-slate-700 mb-1">
                                      Bank Transfer
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="any"
                                      value={splitBank}
                                      onChange={(e) => setSplitBank(e.target.value)}
                                      placeholder="0"
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                                    />
                                  </div>
                                </div>

                                {sBank > 0 && (
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-white p-2">
                                    {configuredBankAccounts.length > 0 ? (
                                      <select
                                        aria-label="Split bank account"
                                        value={selectedBankAccount?.id || ''}
                                        onChange={(e) => {
                                          const acc = configuredBankAccounts.find(
                                            (a) => a.id === e.target.value
                                          );
                                          if (acc) {
                                            setBankAccountId(acc.id);
                                            setBankAccountLabel(`${acc.label} (${acc.bank_name})`);
                                            const nextRail = acc.default_rail || 'PesaLink';
                                            setBankTransferRail(nextRail);
                                            setBankSettlementStatus(
                                              nextRail === 'EFT' || nextRail === 'RTGS'
                                                ? 'pending_clearance'
                                                : 'verified'
                                            );
                                          }
                                        }}
                                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px]"
                                      >
                                        {configuredBankAccounts.map((acc) => (
                                          <option key={acc.id} value={acc.id}>
                                            {acc.label} · {acc.bank_name}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      <select
                                        aria-label="Split bank institution"
                                        value={bankAccountLabel}
                                        onChange={(e) => setBankAccountLabel(e.target.value)}
                                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px]"
                                      >
                                        {KENYA_DEFAULT_BANKS.map((bk) => (
                                          <option key={bk} value={bk}>
                                            {bk}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                    <select
                                      aria-label="Split bank rail"
                                      value={bankTransferRail}
                                      onChange={(e) => {
                                        const nextRail = e.target.value as BankTransferRail;
                                        setBankTransferRail(nextRail);
                                        setBankSettlementStatus(
                                          nextRail === 'EFT' || nextRail === 'RTGS'
                                            ? 'pending_clearance'
                                            : 'verified'
                                        );
                                      }}
                                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px]"
                                    >
                                      {BANK_TRANSFER_RAILS.map((rail) => (
                                        <option key={rail.id} value={rail.id}>
                                          {rail.label}
                                        </option>
                                      ))}
                                    </select>
                                    <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
                                      <button
                                        type="button"
                                        onClick={() => setBankSettlementStatus('verified')}
                                        className={`flex-1 py-0.5 rounded text-[10px] font-bold ${
                                          bankSettlementStatus === 'verified'
                                            ? 'bg-[#2EAB48] text-white'
                                            : 'text-slate-600'
                                        }`}
                                      >
                                        Verified
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setBankSettlementStatus('pending_clearance')}
                                        className={`flex-1 py-0.5 rounded text-[10px] font-bold ${
                                          bankSettlementStatus === 'pending_clearance'
                                            ? 'bg-amber-500 text-white'
                                            : 'text-slate-600'
                                        }`}
                                      >
                                        Pending
                                      </button>
                                    </div>
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <div className="flex flex-wrap items-center gap-2">
                                    {c2bVerifiedLock && (
                                      <span className="px-2 py-0.5 rounded-md bg-[#ECF9F0] border border-[#BCE6C6] text-[#248F3B] font-bold">
                                        Locked M-Pesa: {c2bVerifiedLock.transId} ({formatMoney(c2bVerifiedLock.amount)})
                                      </span>
                                    )}
                                    {nonCashTotal > saleDraftTotal + 2 && (
                                      <span className="text-[#D92B2B] font-bold">
                                        Non-cash tenders exceed Cart Total
                                      </span>
                                    )}
                                    {splitBalanceRem > 0.5 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSplitCash(
                                            String(Math.round((sCash + splitBalanceRem) * 100) / 100)
                                          )
                                        }
                                        className="px-2 py-0.5 rounded-md border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50"
                                      >
                                        Fill Remaining {formatMoney(splitBalanceRem)} in Cash
                                      </button>
                                    )}
                                    {splitChange > 0 && (
                                      <span className="font-bold font-mono text-[#248F3B]">
                                        Cash Change Due: {formatMoney(splitChange)}
                                      </span>
                                    )}
                                  </div>
                                  <input
                                    type="text"
                                    value={salePaymentReference}
                                    onChange={(e) =>
                                      setSalePaymentReference(e.target.value.toUpperCase())
                                    }
                                    placeholder={
                                      sBank > 0
                                        ? 'Bank PesaLink / M-Pesa / Card Ref *'
                                        : 'Split M-Pesa / Card RRN Reference'
                                    }
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-mono uppercase min-w-[220px]"
                                  />
                                </div>
                              </div>
                            );
                          })()}

                          {salePaymentMethod === 'credit' && (
                            <div className="space-y-2.5 text-xs">
                              {effectiveEntitlements.feature_gates?.credit_ledger_mode === 'read_only' && (
                                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-950">
                                  Credit / Deni ledger is in read-only mode on the Free tier. You can still collect repayments on existing debts under Credit Accounts; new unpaid credit sales require Starter plan or higher{isStoreApp ? ' (managed via your Maze® Web account)' : ''}.
                                </div>
                              )}
                              {savedCreditCustomers.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[11px] font-semibold text-slate-600">
                                    Saved Account Customer:
                                  </span>
                                  <select
                                    aria-label="Pick saved credit customer"
                                    value=""
                                    onChange={(e) => {
                                      const picked = savedCreditCustomers.find(
                                        (c) => c.name === e.target.value
                                      );
                                      if (picked) {
                                        setCreditCustomer(picked.name);
                                        if (picked.phone) setCreditCustomerPhone(picked.phone);
                                        if (picked.kraPin) setSaleCustomerKraPin(picked.kraPin);
                                      }
                                    }}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
                                  >
                                    <option value="">Quick-pick existing customer...</option>
                                    {savedCreditCustomers.map((c) => (
                                      <option key={c.name} value={c.name}>
                                        {c.name}
                                        {c.outstandingBalance > 0
                                          ? ` (Owes ${formatMoney(c.outstandingBalance)})`
                                          : ' (Settled)'}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                <input
                                  type="text"
                                  value={creditCustomer}
                                  onChange={(e) => setCreditCustomer(e.target.value)}
                                  placeholder="Customer / Business Name *"
                                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                />
                                <input
                                  type="tel"
                                  value={creditCustomerPhone}
                                  onChange={(e) => setCreditCustomerPhone(e.target.value)}
                                  placeholder="Customer Phone (e.g. 0712 345 678)"
                                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono"
                                />
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="date"
                                    aria-label="Credit payment due date"
                                    value={creditDueDate}
                                    onChange={(e) => setCreditDueDate(e.target.value)}
                                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                  />
                                  {[7, 14, 30].map((d) => (
                                    <button
                                      key={d}
                                      type="button"
                                      onClick={() =>
                                        setCreditDueDate(offsetIsoDays(saleDate || todayIsoDate(), d))
                                      }
                                      className="px-1.5 py-1 rounded border border-slate-300 bg-white text-[10px] font-bold text-slate-600 hover:bg-slate-50"
                                    >
                                      +{d}d
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={creditPaid}
                                    onChange={(e) => setCreditPaid(e.target.checked)}
                                    className="rounded border-slate-300"
                                    style={{ accentColor: vertical.theme.primaryHex }}
                                  />
                                  Already Paid / Settled Today
                                </label>
                                {!creditPaid && (
                                  <span className="text-[11px] font-medium text-[#B45309]">
                                    Enters Customer Credit / Debt Ledger with due date {formatDisplayDate(creditDueDate)}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          {!isReadOnlyFinanceRole && (
                            <div className="pt-2 border-t border-slate-200/70 space-y-2 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                                    <Award className="w-3.5 h-3.5 text-[#248F3B]" />
                                    Loyalty Customer:
                                  </span>
                                  <select
                                    aria-label="Select loyalty customer for this sale"
                                    value={posLoyaltyCustomerId}
                                    onChange={(e) => setPosLoyaltyCustomerId(e.target.value)}
                                    className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                  >
                                    <option value="">Walk-in (No Loyalty Points)</option>
                                    {posLoyaltyCustomers.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {c.name}
                                        {c.phone ? ` · ${c.phone}` : ''}
                                        {c.enrolled ? ` (${c.points_balance} pts)` : ' (Not enrolled)'}
                                      </option>
                                    ))}
                                  </select>
                                  {(() => {
                                    const picked = posLoyaltyCustomers.find(
                                      (c) => c.id === posLoyaltyCustomerId
                                    );
                                    if (!picked || picked.enrolled) return null;
                                    return (
                                      <button
                                        type="button"
                                        disabled={loyaltyEnrollBusy}
                                        onClick={() => void handleEnrollPosLoyaltyCustomer(picked.id)}
                                        className="px-2.5 py-1 rounded-lg bg-[#248F3B] text-white text-[11px] font-semibold hover:opacity-90 disabled:opacity-50"
                                      >
                                        {loyaltyEnrollBusy ? 'Enrolling...' : 'Enroll Selected'}
                                      </button>
                                    );
                                  })()}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setLoyaltyEnrollOpen((v) => !v)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B] text-[11px] font-bold hover:bg-[#dcf4e4]"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  {loyaltyEnrollOpen ? 'Close Enroll Form' : 'New Loyalty Customer'}
                                </button>
                              </div>

                              {loyaltyEnrollOpen && (
                                <div className="rounded-lg border border-[#BCE6C6] bg-white p-2.5 space-y-2">
                                  <p className="text-[11px] font-bold text-slate-800">
                                    Add &amp; Enroll Customer for Loyalty Points
                                  </p>
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                    <input
                                      type="text"
                                      value={loyaltyEnrollName}
                                      onChange={(e) => setLoyaltyEnrollName(e.target.value)}
                                      placeholder="Customer Full Name *"
                                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                    />
                                    <input
                                      type="tel"
                                      value={loyaltyEnrollPhone}
                                      onChange={(e) => setLoyaltyEnrollPhone(e.target.value)}
                                      placeholder="Phone (e.g. 0712 345 678)"
                                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                                    />
                                    <input
                                      type="email"
                                      value={loyaltyEnrollEmail}
                                      onChange={(e) => setLoyaltyEnrollEmail(e.target.value)}
                                      placeholder="Email (Optional)"
                                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                    />
                                  </div>
                                  <div className="flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setLoyaltyEnrollOpen(false)}
                                      className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-600"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={loyaltyEnrollBusy || !loyaltyEnrollName.trim() || !isOnline}
                                      onClick={() => void handleEnrollPosLoyaltyCustomer()}
                                      className="px-3 py-1 rounded-lg bg-[#0F5132] text-white text-[11px] font-semibold disabled:opacity-50"
                                    >
                                      {loyaltyEnrollBusy ? 'Enrolling...' : 'Add & Enroll Customer'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/70 text-xs">
                            <input
                              type="text"
                              value={saleCustomerKraPin}
                              onChange={(e) => setSaleCustomerKraPin(e.target.value.toUpperCase())}
                              placeholder="Buyer KRA PIN (Optional B2B Tax Invoice, e.g. A001234567B)"
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono uppercase"
                            />
                            <div className="flex items-center justify-end gap-3 text-[11px] text-slate-600 tabular-nums">
                              <span>Ex-VAT: {formatMoney(saleCartSummary.totals.totTaxblAmt)}</span>
                              <span>VAT/Tax: {formatMoney(saleCartSummary.totals.totTaxAmt)}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSaleRows((prev) => [...prev, emptySaleRow()])}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
                            >
                              <Plus className="w-4 h-4" />
                              Add Sale Line
                            </button>
                            {saleRows.some((r) => r.sku_id) && (
                              <button
                                type="button"
                                onClick={() => setSaleRows([emptySaleRow()])}
                                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-500 hover:text-slate-800 min-h-[40px]"
                              >
                                Clear Cart
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-sm font-bold text-slate-900 tabular-nums">
                              Cart Total: {formatMoney(saleDraftTotal)}
                            </span>
                            <button
                              type="submit"
                              disabled={saving}
                              style={{ background: vertical.theme.primaryHex }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl hover:opacity-90 text-white text-sm font-semibold min-h-[42px]"
                            >
                              <Receipt className="w-4 h-4" />
                              {saving ? 'Recording...' : 'Complete Sale & Issue 1 Receipt'}
                            </button>
                          </div>
                        </div>
                      </form>
                    </>
                  )}
                </section>

                <section className="bento-glass p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        Recent Sales &amp; Settlement Ledger ({sales.length})
                      </h3>
                      {!isCashierLocked && lastSyncedAt && (
                        <p className="text-[11px] text-slate-500">
                          Synced {lastSyncedAt} · Combines all active cashiers &amp; manager terminals
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {!isCashierLocked && (
                        <>
                          <button
                            type="button"
                            onClick={() => setLiveSyncEnabled((v) => !v)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border font-semibold ${
                              liveSyncEnabled
                                ? 'bg-[#ECF9F0] border-[#BCE6C6] text-[#248F3B]'
                                : 'bg-white border-slate-300 text-slate-600'
                            }`}
                            title="Toggle 45-second background sync for multi-cashier live updates"
                          >
                            <RefreshCw className={`w-3 h-3 ${liveSyncEnabled ? '' : 'opacity-50'}`} />
                            Live Sync: {liveSyncEnabled ? 'On (45s)' : 'Off'}
                          </button>
                          <button
                            type="button"
                            disabled={syncingNow || !isOnline}
                            onClick={() => void syncBusinessStateDelta(true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40"
                          >
                            <RefreshCw className={`w-3 h-3 ${syncingNow ? 'animate-spin' : ''}`} />
                            {syncingNow ? 'Syncing...' : 'Sync Now'}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setLedgerFilter('all')}
                        className={`px-3 py-1.5 rounded-xl border font-semibold ${
                          ledgerFilter === 'all'
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        All Sales ({sales.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLedgerFilter('pending_bank')}
                        className={`px-3 py-1.5 rounded-xl border font-semibold ${
                          ledgerFilter === 'pending_bank'
                            ? 'bg-amber-600 border-amber-600 text-white'
                            : pendingBankCount > 0
                              ? 'bg-amber-50 border-amber-300 text-[#B45309]'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Pending Bank Clearance ({pendingBankCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLedgerFilter('credit_ledger')}
                        className={`px-3 py-1.5 rounded-xl border font-semibold ${
                          ledgerFilter === 'credit_ledger'
                            ? 'bg-[#2EAB48] border-[#2EAB48] text-white'
                            : creditLedgerRowCount > 0
                              ? 'bg-amber-50 border-amber-300 text-[#B45309]'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Customer Credit Ledger ({creditLedgerRowCount})
                      </button>
                    </div>
                  </div>

                  {ledgerFilter === 'credit_ledger' && savedCreditCustomers.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {savedCreditCustomers.map((cust) => (
                        <div
                          key={cust.name}
                          className={`rounded-2xl border p-3 space-y-2 ${
                            cust.overdueBalance > 0.01
                              ? 'border-red-200 bg-red-50/60'
                              : cust.outstandingBalance > 0.01
                                ? 'border-amber-200 bg-amber-50/60'
                                : 'border-[#BCE6C6] bg-[#ECF9F0]/60'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-slate-900 truncate">{cust.name}</p>
                              <p className="text-[11px] text-slate-600">
                                {cust.phone || 'No phone'}
                                {cust.kraPin ? ` · PIN ${cust.kraPin}` : ''}
                              </p>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                cust.overdueBalance > 0.01
                                  ? 'bg-[#D92B2B] text-white'
                                  : cust.outstandingBalance > 0.01
                                    ? 'bg-amber-100 text-[#B45309]'
                                    : 'bg-[#ECF9F0] text-[#248F3B]'
                              }`}
                            >
                              {cust.overdueBalance > 0.01
                                ? 'Overdue'
                                : cust.outstandingBalance > 0.01
                                  ? 'Receivable'
                                  : 'Settled'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200/70">
                            <div>
                              <span className="text-slate-500">Balance: </span>
                              <strong className="font-mono text-slate-900">
                                {formatMoney(cust.outstandingBalance)}
                              </strong>
                              {cust.earliestDueDate && cust.outstandingBalance > 0.01 && (
                                <span className="block text-[10px] text-slate-500">
                                  Due: {formatDisplayDate(cust.earliestDueDate)}
                                </span>
                              )}
                            </div>
                            {!isCashierLocked &&
                              cust.outstandingBalance > 0.01 &&
                              cust.targetSale && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenRepayModal(cust.targetSale!)}
                                  className="px-2.5 py-1 rounded-lg bg-[#2EAB48] text-white text-[11px] font-bold hover:bg-[#248F3B]"
                                >
                                  Record Payment
                                </button>
                              )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {ledgerFilteredSales.length === 0 ? (
                    <p className="text-sm text-slate-500">
                      {ledgerFilter === 'pending_bank'
                        ? 'No bank transfers pending statement clearance.'
                        : ledgerFilter === 'credit_ledger'
                          ? 'No customer credit sales logged yet.'
                          : 'No sales logged yet.'}
                    </p>
                  ) : (
                    <>
                      <div className="md:hidden space-y-2.5">
                        {ledgerFilteredSales.slice(0, 80).map((s) => {
                          const payMethod =
                            s.payment_method || (s.channel === 'pos' ? 'mpesa' : 'cash');
                          const payLabel = ETIMS_PAYMENT_LABELS[payMethod]?.label || payMethod;
                          const paidAmt =
                            s.paid === true
                              ? Number(s.total || 0)
                              : Math.min(Number(s.total || 0), Math.max(0, Number(s.credit_paid_amount || 0)));
                          const creditBal = Math.max(
                            0,
                            Math.round((Number(s.total || 0) - paidAmt) * 100) / 100
                          );
                          const unpaidCredit =
                            payMethod === 'credit' && s.rcpt_ty_cd !== 'R' && creditBal > 0.01;
                          const overdueCredit =
                            unpaidCredit &&
                            Boolean(s.credit_due_date) &&
                            String(s.credit_due_date) < todayIsoDate();
                          const isPendingBank =
                            s.rcpt_ty_cd !== 'R' &&
                            (payMethod === 'bank_transfer' ||
                              (payMethod === 'split' && Number(s.bank_amount || 0) > 0.01)) &&
                            s.settlement_status === 'pending_clearance';
                          const linkedSaleSku = skus.find((sku) => sku.id === s.sku_id);
                          const saleDept = linkedSaleSku?.category;
                          const isFiscalLocked =
                            s.etims?.status === 'fiscalized' ||
                            s.etims?.status === 'vscu_signed' ||
                            s.etims?.status === 'credit_note' ||
                            s.rcpt_ty_cd === 'R';
                          return (
                            <div
                              key={s.id}
                              className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-3 space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <ProductThumbnail
                                    title={s.sku_name}
                                    department={saleDept}
                                    imageUrl={s.image_url || linkedSaleSku?.image_url}
                                    size="sm"
                                  />
                                  <div className="min-w-0">
                                    <p className="text-sm font-bold text-slate-900 leading-snug truncate">
                                      {s.rcpt_ty_cd === 'R' ? '[CN] ' : ''}
                                      {s.sku_name}
                                    </p>
                                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                                      {formatDisplayDate(s.date)}
                                      {s.receipt_no ? ` · ${s.receipt_no}` : ''}
                                      {s.cashier_name ? ` · ${s.cashier_name}` : ''}
                                    </p>
                                    {s.customer_name && (
                                      <p className="text-[11px] text-slate-500 truncate">
                                        Customer: {s.customer_name}
                                        {s.customer_phone ? ` (${s.customer_phone})` : ''}
                                      </p>
                                    )}
                                    {payMethod === 'credit' && s.credit_due_date && (
                                      <p
                                        className={`text-[11px] font-medium ${
                                          overdueCredit ? 'text-[#D92B2B] font-bold' : 'text-slate-500'
                                        }`}
                                      >
                                        Due: {formatDisplayDate(s.credit_due_date)}
                                        {unpaidCredit ? ` · Bal ${formatMoney(creditBal)}` : ''}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                <div className="flex flex-col items-end gap-1 shrink-0">
                                  <span
                                    className={`px-2 py-0.5 rounded-xl text-[10px] font-bold uppercase ${
                                      overdueCredit
                                        ? 'bg-red-50 text-[#D92B2B]'
                                        : unpaidCredit || isPendingBank
                                          ? 'bg-amber-50 text-[#D97706]'
                                          : payMethod === 'mpesa'
                                            ? 'bg-[#ECF9F0] text-[#248F3B]'
                                            : 'bg-slate-200/80 text-slate-700'
                                    }`}
                                  >
                                    {overdueCredit
                                      ? 'Credit · Overdue'
                                      : unpaidCredit
                                        ? 'Credit · Unpaid'
                                        : isPendingBank
                                          ? 'Bank · Pending Clearance'
                                          : payLabel}
                                  </span>
                                  {s.settlement_status === 'verified' &&
                                    (payMethod === 'bank_transfer' ||
                                      Number(s.bank_amount || 0) > 0) && (
                                      <span className="text-[10px] font-bold text-[#248F3B]">
                                        Bank Verified
                                      </span>
                                    )}
                                  {s.etims && s.etims.mode !== 'disabled' && (
                                    <span className="text-[10px] font-mono text-slate-500 uppercase">
                                      {s.etims.cu_invc_no || s.etims.status.replace('_', ' ')}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70">
                                <div className="text-xs tabular-nums">
                                  <span className="text-slate-600">{formatQty(s.qty)} × </span>
                                  <strong className="text-slate-900">{formatMoney(s.total)}</strong>
                                  {!isCashierLocked && (
                                    <span className="ml-2 font-semibold text-[#2EAB48]">
                                      (+{formatMoney(s.profit)})
                                    </span>
                                  )}
                                </div>
                                <div className="inline-flex flex-wrap items-center gap-1">
                                  {!isCashierLocked && isPendingBank && (
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => void handleConfirmBankClearance(s)}
                                      className="px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold"
                                    >
                                      Verify Credit
                                    </button>
                                  )}
                                  {!isCashierLocked && unpaidCredit && (
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => handleOpenRepayModal(s)}
                                      className="px-2.5 py-1.5 rounded-lg bg-[#2EAB48] text-white text-xs font-bold"
                                    >
                                      Record Pay
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openReceiptForSale(s)}
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                                  >
                                    Receipt
                                  </button>
                                  {!isCashierLocked && s.rcpt_ty_cd !== 'R' && (
                                    <button
                                      type="button"
                                      onClick={() => setCreditNoteTarget(buildReceiptForSale(s))}
                                      className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900"
                                    >
                                      Credit Note
                                    </button>
                                  )}
                                  {!isCashierLocked && !isFiscalLocked && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => setEditingSale(s)}
                                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                                      >
                                        Edit
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteSale(s.id)}
                                        disabled={saving}
                                        aria-label={`Delete sale ${s.sku_name}`}
                                        className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-400 hover:text-[#D92B2B]"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                              <th className="py-2 pr-3">Date &amp; Receipt</th>
                              <th className="py-2 pr-3">Product &amp; Customer</th>
                              <th className="py-2 pr-3">Cashier &amp; Source</th>
                              <th className="py-2 pr-3">Payment, Settlement &amp; eTIMS</th>
                              <th className="py-2 pr-3 text-right">Qty</th>
                              <th className="py-2 pr-3 text-right">Revenue</th>
                              {!isCashierLocked && (
                                <th className="py-2 pr-3 text-right">Gross Profit</th>
                              )}
                              <th className="py-2 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ledgerFilteredSales.slice(0, 80).map((s) => {
                              const payMethod =
                                s.payment_method || (s.channel === 'pos' ? 'mpesa' : 'cash');
                              const payLabel = ETIMS_PAYMENT_LABELS[payMethod]?.label || payMethod;
                              const paidAmt =
                                s.paid === true
                                  ? Number(s.total || 0)
                                  : Math.min(
                                      Number(s.total || 0),
                                      Math.max(0, Number(s.credit_paid_amount || 0))
                                    );
                              const creditBal = Math.max(
                                0,
                                Math.round((Number(s.total || 0) - paidAmt) * 100) / 100
                              );
                              const unpaidCredit =
                                payMethod === 'credit' && s.rcpt_ty_cd !== 'R' && creditBal > 0.01;
                              const overdueCredit =
                                unpaidCredit &&
                                Boolean(s.credit_due_date) &&
                                String(s.credit_due_date) < todayIsoDate();
                              const isPendingBank =
                                s.rcpt_ty_cd !== 'R' &&
                                (payMethod === 'bank_transfer' ||
                                  (payMethod === 'split' && Number(s.bank_amount || 0) > 0.01)) &&
                                s.settlement_status === 'pending_clearance';
                              const linkedSaleSku = skus.find((sku) => sku.id === s.sku_id);
                              const saleDept = linkedSaleSku?.category;
                              const isFiscalLocked =
                                s.etims?.status === 'fiscalized' ||
                                s.etims?.status === 'vscu_signed' ||
                                s.etims?.status === 'credit_note' ||
                                s.rcpt_ty_cd === 'R';
                              return (
                                <tr key={s.id}>
                                  <td className="py-2 pr-3 text-slate-600">
                                    <span>{formatDisplayDate(s.date)}</span>
                                    {s.receipt_no && (
                                      <span className="block text-[10px] font-mono text-slate-400">
                                        {s.receipt_no}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 pr-3 font-medium text-slate-900">
                                    <div className="flex items-center gap-2">
                                      <ProductThumbnail
                                        title={s.sku_name}
                                        department={saleDept}
                                        imageUrl={s.image_url || linkedSaleSku?.image_url}
                                        size="sm"
                                      />
                                      <div>
                                        <span>
                                          {s.rcpt_ty_cd === 'R' ? '[CN] ' : ''}
                                          {s.sku_name}
                                        </span>
                                        {s.customer_name && (
                                          <span className="block text-[11px] text-slate-500">
                                            Customer: {s.customer_name}
                                            {s.customer_phone ? ` · ${s.customer_phone}` : ''}
                                          </span>
                                        )}
                                        {payMethod === 'credit' && s.credit_due_date && (
                                          <span
                                            className={`block text-[10px] ${
                                              overdueCredit
                                                ? 'text-[#D92B2B] font-bold'
                                                : 'text-slate-500'
                                            }`}
                                          >
                                            Due {formatDisplayDate(s.credit_due_date)}
                                            {unpaidCredit
                                              ? ` · Bal ${formatMoney(creditBal)}`
                                              : paidAmt > 0
                                                ? ' · Settled'
                                                : ''}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-2 pr-3 text-xs">
                                    <span
                                      className={`inline-block px-2 py-0.5 rounded-xl text-[10px] font-semibold ${
                                        s.channel === 'pos'
                                          ? 'bg-[#ECF9F0] text-[#248F3B]'
                                          : 'bg-slate-100 text-slate-700'
                                      }`}
                                    >
                                      {s.channel === 'pos' ? 'POS' : 'Counter'}
                                    </span>
                                    {s.cashier_name && (
                                      <span className="block text-[11px] text-slate-500 mt-0.5">
                                        {s.cashier_name}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 pr-3 text-xs space-y-0.5">
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span
                                        className={`inline-block px-2 py-0.5 rounded-xl text-[10px] font-bold uppercase ${
                                          overdueCredit
                                            ? 'bg-red-50 text-[#D92B2B]'
                                            : unpaidCredit || isPendingBank
                                              ? 'bg-amber-50 text-[#D97706]'
                                              : payMethod === 'mpesa'
                                                ? 'bg-[#ECF9F0] text-[#248F3B]'
                                                : 'bg-slate-100 text-slate-700'
                                        }`}
                                      >
                                        {overdueCredit
                                          ? 'Credit · Overdue'
                                          : unpaidCredit
                                            ? 'Credit · Unpaid'
                                            : payLabel}
                                      </span>
                                      {isPendingBank && (
                                        <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-[#B45309] text-[10px] font-bold">
                                          Pending Clearance
                                        </span>
                                      )}
                                      {s.settlement_status === 'verified' &&
                                        (payMethod === 'bank_transfer' ||
                                          Number(s.bank_amount || 0) > 0) && (
                                          <span className="px-1.5 py-0.5 rounded-md bg-[#ECF9F0] text-[#248F3B] text-[10px] font-bold">
                                            Bank Verified
                                          </span>
                                        )}
                                    </div>
                                    {(s.payment_reference || s.bank_rail) && (
                                      <span className="block text-[10px] font-mono text-slate-500">
                                        {s.bank_rail ? `${s.bank_rail} · ` : ''}
                                        {s.payment_reference || ''}
                                      </span>
                                    )}
                                    {s.etims && s.etims.mode !== 'disabled' && (
                                      <span className="block text-[10px] font-mono text-slate-500">
                                        {s.etims.cu_invc_no || s.etims.status.replace('_', ' ')}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 pr-3 text-right tabular-nums">{formatQty(s.qty)}</td>
                                  <td className="py-2 pr-3 text-right font-semibold tabular-nums">
                                    {formatMoney(s.total)}
                                  </td>
                                  {!isCashierLocked && (
                                    <td className="py-2 pr-3 text-right font-semibold text-[#2EAB48] tabular-nums">
                                      {formatMoney(s.profit)}
                                    </td>
                                  )}
                                  <td className="py-2 text-right">
                                    <div className="inline-flex items-center gap-1">
                                      {!isCashierLocked && isPendingBank && (
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() => void handleConfirmBankClearance(s)}
                                          className="px-2 py-1 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700"
                                        >
                                          Verify Credit
                                        </button>
                                      )}
                                      {!isCashierLocked && unpaidCredit && (
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() => handleOpenRepayModal(s)}
                                          className="px-2 py-1 rounded-xl bg-[#2EAB48] text-white text-xs font-bold hover:bg-[#248F3B]"
                                        >
                                          Record Pay
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => openReceiptForSale(s)}
                                        className="px-2 py-1 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                      >
                                        Receipt
                                      </button>
                                      {!isCashierLocked && s.rcpt_ty_cd !== 'R' && (
                                        <button
                                          type="button"
                                          onClick={() => setCreditNoteTarget(buildReceiptForSale(s))}
                                          className="px-2 py-1 rounded-xl border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                                        >
                                          Credit Note
                                        </button>
                                      )}
                                      {!isCashierLocked && !isFiscalLocked && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => setEditingSale(s)}
                                            className="px-2 py-1 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                          >
                                            Edit
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteSale(s.id)}
                                            disabled={saving}
                                            aria-label={`Delete sale ${s.sku_name}`}
                                            className="p-1.5 rounded-xl border border-slate-200 text-slate-400 hover:text-[#D92B2B]"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </>
                                      )}
                                      {!isCashierLocked && isFiscalLocked && (
                                        <span
                                          title="Fiscalized KRA receipt locked — open Receipt to issue Credit Note"
                                          className="p-1.5 text-slate-400"
                                        >
                                          <Lock className="w-3.5 h-3.5" />
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </section>
              </div>
            )}

            {/* VERIFIED SUPPLIERS & WHOLESALERS DIRECTORY (STRICT B2B) & M-PESA EXPRESS ADS */}
            {tab === 'market' && !isCashierLocked && (
              <div className="space-y-5">
                <SponsoredAdBanner
                  ads={b2bSponsoredAds}
                  heading="Featured Wholesale Deals"
                  accent="green"
                  onMessageUser={(uid, username, topic) =>
                    onOpenChat({ uid, username, topic })
                  }
                />

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  <section className="lg:col-span-2 bento-glass p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-bold text-slate-900">
                          Verified Suppliers &amp; Wholesalers Directory
                        </h2>
                        <p className="text-xs text-slate-500">
                          Source bulk stock and compare wholesale carton prices across Kenya. Retail competitor prices are hidden to protect merchant margins.
                        </p>
                      </div>
                      {(isWholesalerOrSupplier || incomingB2bOrders.length > 0) && (
                        <button
                          type="button"
                          onClick={() => selectTab('b2b_inbox')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F6F6F4] text-xs font-semibold text-[#111827] shrink-0"
                        >
                          <Inbox className="w-3.5 h-3.5 text-[#0F5132]" />
                          <span>Incoming B2B Orders</span>
                          {incomingB2bUnreadCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-[4px] bg-[#E85D04] text-white text-[10px] font-mono font-semibold tabular-nums">
                              {incomingB2bUnreadCount}
                            </span>
                          )}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="sm:col-span-2 relative">
                        <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={marketSearch}
                          onChange={(e) => setMarketSearch(e.target.value)}
                          placeholder="Search bulk product, wholesaler depot, town, or street..."
                          className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] pl-9 pr-3 py-2 text-sm min-h-[40px]"
                        />
                      </div>
                      <select
                        value={marketCounty}
                        onChange={(e) => setMarketCounty(e.target.value)}
                        className="rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-sm bg-[#FFFFFF] min-h-[40px]"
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
                      <div className="rounded-[8px] border border-dashed border-[#E5E7EB] bg-[#F6F6F4] p-6 text-center space-y-1.5">
                        <p className="text-sm font-semibold text-[#111827]">
                          No matching verified B2B wholesale listings yet.
                        </p>
                        <p className="text-xs text-[#6B7280] max-w-md mx-auto">
                          Only verified Wholesalers &amp; Distributors appear here. Retail consumer listings remain strictly separated on the Consumer App.
                        </p>
                      </div>
                    ) : (
                      <div className="maze-bento-grid">
                        {filteredListings.map((item) => {
                          const effectiveMode =
                            item.vendor_uid === session.uid && profile.stock_display_mode
                              ? profile.stock_display_mode
                              : item.stock_display_mode || 'exact';
                          const stockBadge = getStockAvailabilityBadge(
                            item.units_remaining,
                            item.initial_stock,
                            effectiveMode
                          );
                          const pillClass = stockBadge.badgeClass;
                          const itemVertical = getBusinessVertical(item.business_type || item.category);
                          const unitsPerCase = item.custom_fields?.units_per_case?.trim() || '';
                          const rawMoq = item.custom_fields?.min_order_qty?.trim() || '';
                          const moqDisplay = rawMoq || `1 ${item.unit || 'carton'}`;
                          const effectiveWholesalePrice = item.promo_price || item.price;
                          const itemBadges = formatCustomFieldBadges(
                            item.custom_fields,
                            item.business_type || item.category,
                            6
                          );
                          return (
                            <div
                              key={item.id}
                              className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 space-y-2.5 hover:border-[#0F5132] transition-colors flex flex-col justify-between"
                            >
                              <div className="space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className="px-2 py-0.5 rounded-[4px] text-[10px] font-semibold border"
                                      style={{
                                        backgroundColor: itemVertical.theme.tintBgCss,
                                        borderColor: itemVertical.theme.tintBorderCss,
                                        color: itemVertical.theme.tintTextHex,
                                      }}
                                    >
                                      {item.verified_b2b_supplier
                                        ? 'Verified B2B Supplier'
                                        : itemVertical.shortLabel}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-[4px] text-[10px] font-mono font-semibold bg-[#FFF7ED] border border-[#FED7AA] text-[#9A3412] tabular-nums">
                                      MOQ: {moqDisplay}
                                    </span>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <span className="text-sm font-mono font-semibold text-[#111827] tabular-nums block">
                                      {formatMoney(effectiveWholesalePrice)}
                                      <span className="text-[11px] font-sans font-normal text-[#6B7280]">
                                        {' '}/ {item.unit || 'carton'}
                                        {unitsPerCase ? ` (${unitsPerCase})` : ''}
                                      </span>
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-start gap-3">
                                  <ProductThumbnail
                                    title={item.product}
                                    department={item.category}
                                    imageUrl={item.image_url}
                                    size="md"
                                  />
                                  <div className="flex-1 min-w-0">
                                    <h3 className="text-sm font-semibold text-[#111827] leading-snug break-words">
                                      {item.product}
                                    </h3>
                                    {item.item_mode && (
                                      <span className="inline-block mt-0.5 px-2 py-0.5 rounded-[4px] text-[10px] font-medium bg-[#F6F6F4] border border-[#E5E7EB] text-[#6B7280]">
                                        {item.item_mode}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-start gap-1.5">
                                  <StoreAvatar
                                    icon={item.vendor_icon}
                                    name={item.shop_name || item.vendor_username}
                                    size="xs"
                                    verified
                                    role="vendor"
                                  />
                                  <p className="text-xs font-semibold text-[#0F5132] leading-snug break-words whitespace-normal">
                                    {item.shop_name || item.vendor_username}
                                  </p>
                                </div>

                                <p className="text-xs text-[#6B7280] flex items-start gap-1">
                                  <MapPin className="w-3.5 h-3.5 text-[#6B7280] shrink-0 mt-0.5" />
                                  <span>
                                    {item.exact_location}, {item.town}, {item.county}
                                  </span>
                                </p>

                                {itemBadges.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {itemBadges.map((b) => (
                                      <span
                                        key={b.key}
                                        className="px-2 py-0.5 rounded-[4px] bg-[#F6F6F4] border border-[#E5E7EB] text-[10px] font-medium text-[#111827]"
                                      >
                                        {b.label}: {b.value}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {item.specs && (
                                  <p className="text-[11px] text-[#6B7280] break-words leading-snug">
                                    Specs: {item.specs}
                                  </p>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B7280] pt-2 border-t border-[#E5E7EB]">
                                <span
                                  className={`px-2 py-0.5 rounded-[4px] text-[11px] font-mono font-medium tabular-nums ${pillClass}`}
                                >
                                  {stockBadge.label}
                                </span>
                                {item.vendor_uid === session.uid ? (
                                  <span className="px-2.5 py-1 rounded-[4px] bg-[#F6F6F4] border border-[#E5E7EB] text-[#111827] font-medium">
                                    Your Wholesale Listing
                                  </span>
                                ) : (
                                  <div className="flex items-center gap-1.5 ml-auto">
                                    {item.allow_message && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenChat({
                                            uid: item.vendor_uid,
                                            username: item.vendor_username,
                                            topic: `Wholesale inquiry: ${item.product} (${formatMoney(effectiveWholesalePrice)})`,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F6F6F4] text-[#111827] font-medium"
                                      >
                                        <MessageCircle className="w-3 h-3" />
                                        Chat
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => openRestockOrderModal(item)}
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
                                    >
                                      <ShoppingBag className="w-3 h-3" />
                                      Order Restock (PO)
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Paid Store Ad Card (Daraja M-Pesa Express) */}
                  <section className="bento-glass p-5 space-y-4 h-fit">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Megaphone className="w-4 h-4 text-[#2EAB48]" />
                        <h3 className="text-base font-bold text-slate-900">
                          {editingAdId
                            ? 'Edit Store Promotion'
                            : isStoreApp
                            ? 'Draft Store Promotion'
                            : 'Promote Shop via M-Pesa Express'}
                        </h3>
                      </div>
                      {editingAdId && (
                        <button
                          type="button"
                          onClick={handleCancelEditAd}
                          className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-2 py-1 rounded-lg border border-slate-200"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      {editingAdId
                        ? 'Update headline, policy, accepted payment, or poster image for your existing promotion.'
                        : isStoreApp
                        ? 'Draft and edit your store promotions here. Publishing & payment happen on the Maze® Web Dashboard.'
                        : 'Pick a promotion tier and pay via Safaricom M-Pesa STK Push to boost your shop across Kenyan Market & Offers.'}
                    </p>

                    {adStatusNotice && (
                      <div
                        className={`rounded-xl border px-3 py-2.5 text-xs ${
                          adStatusNotice.tone === 'ok'
                            ? 'bg-[#ECF9F0] border-[#BCE6C6] text-[#248F3B]'
                            : adStatusNotice.tone === 'warn'
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-red-50 border-red-200 text-[#D92B2B]'
                        }`}
                      >
                        <p>{adStatusNotice.text}</p>
                        {isStoreApp && adStatusNotice.tone === 'ok' && (
                          <p className="mt-1.5 text-[11px] font-semibold">
                            Your draft is saved. Sign in to your Maze® Web account to review and publish promotions.
                          </p>
                        )}
                      </div>
                    )}

                    {isStoreApp && !editingAdId && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50/90 px-3.5 py-3 text-xs text-slate-700 space-y-0.5">
                        <p className="font-bold text-slate-900">
                          Draft Promotions in App
                        </p>
                        <p className="text-[11px] text-slate-600">
                          Save promotion drafts here and manage promotion publishing and account billing from your Maze® Web account.
                        </p>
                      </div>
                    )}

                    <form onSubmit={(e) => handlePayPublishAd(e)} className="space-y-2.5">
                        {!editingAdId && (
                          <div className="space-y-1.5">
                            <span className="block text-[11px] font-semibold text-slate-700">
                              Choose Advertisement Tier
                            </span>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              {Object.values(platformPricing.ad_tiers).map((tier) => {
                                const selected = adTier === tier.id;
                                return (
                                  <button
                                    key={tier.id}
                                    type="button"
                                    onClick={() => setAdTier(tier.id)}
                                    className={`rounded-xl border p-2.5 text-left transition-all ${
                                      selected
                                        ? 'border-[#2EAB48] bg-[#ECF9F0] shadow-xs'
                                        : 'border-slate-200 bg-white hover:border-slate-300'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="text-[11px] font-bold text-slate-900">
                                        {tier.label}
                                      </span>
                                      <span className="text-[11px] font-extrabold text-[#248F3B] tabular-nums">
                                        KES {tier.amount_kes}
                                      </span>
                                    </div>
                                    <p className="text-[10px] font-semibold text-slate-600 mt-0.5">
                                      {tier.duration_days} days · Priority #{tier.priority_rank}
                                    </p>
                                    <p className="text-[10px] text-slate-500 mt-0.5 line-clamp-2">
                                      {tier.description}
                                    </p>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {skus.length > 0 && (
                          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2.5 space-y-1">
                            <label className="block text-[11px] font-bold text-[#059669]">
                              Auto-fill Price &amp; Product from Inventory SKU (Optional)
                            </label>
                            <select
                              value={adPromoSkuId}
                              onChange={(e) => handleAutofillAdFromSku(e.target.value)}
                              className="w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                            >
                              <option value="">-- Pick an inventory product to auto-fill --</option>
                              {skus.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name} · Was KES {Math.round(Number(s.sell_price || 0)).toLocaleString()}
                                  {s.promo_price && s.promo_price > 0
                                    ? ` -> Now KES ${Math.round(Number(s.promo_price)).toLocaleString()}`
                                    : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <input
                          type="text"
                          placeholder="Offer Headline (e.g. Weekend Sugar & Flour Offer)"
                          value={adTitle}
                          onChange={(e) => setAdTitle(e.target.value)}
                          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs min-h-[40px]"
                          required
                        />
                        <div className="rounded-xl border border-orange-200 bg-orange-50/50 p-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="text-[11px] font-bold text-slate-800">
                              Promo Pricing (Initial Price Cancelled in Grey + Flashy Deal)
                            </span>
                            {Number(adOriginalPrice || 0) > 0 && (
                              <div className="flex items-center gap-1">
                                {[10, 15, 20, 25].map((pct) => (
                                  <button
                                    key={pct}
                                    type="button"
                                    onClick={() => {
                                      const base = Number(adOriginalPrice || 0);
                                      if (base <= 0) return;
                                      setAdPromoPrice(String(Math.max(1, Math.round(base * (1 - pct / 100)))));
                                    }}
                                    className="px-1.5 py-0.5 rounded bg-white border border-orange-200 hover:bg-orange-100 text-[#DC2626] text-[10px] font-extrabold tabular-nums"
                                  >
                                    -{pct}%
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                                Initial / Was Price (KES)
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                placeholder="e.g. 1500"
                                value={adOriginalPrice}
                                onChange={(e) => setAdOriginalPrice(e.target.value)}
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-semibold text-[#DC2626] mb-0.5">
                                Current Promo Price (KES)
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                placeholder="e.g. 1190"
                                value={adPromoPrice}
                                onChange={(e) => setAdPromoPrice(e.target.value)}
                                className="w-full rounded-lg border border-orange-300 bg-white px-2.5 py-1.5 text-xs font-bold text-[#DC2626] tabular-nums"
                              />
                            </div>
                          </div>
                          {(() => {
                            const s = computePromoSavings(adOriginalPrice, adPromoPrice);
                            if (!s.hasPromo) return null;
                            return (
                              <div className="rounded-[6px] bg-[#FFFFFF] border border-[#E5E7EB] px-2.5 py-1.5 flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                                <span className="text-[10px] font-sans font-semibold text-[#6B7280]">
                                  Shopper Preview:
                                </span>
                                {s.hasDiscount && (
                                  <span className="text-xs text-[#6B7280] line-through">
                                    {formatMoney(s.original)}
                                  </span>
                                )}
                                <span className="px-2 py-0.5 rounded-[4px] bg-[#DC2626] text-white font-semibold text-xs">
                                  {formatMoney(s.current)}
                                </span>
                                {s.hasDiscount && (
                                  <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#BBF7D0] text-[#0F5132] text-[10px] font-semibold">
                                    Save {formatMoney(s.savedAmount)} (-{s.discountPct}%)
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                        <textarea
                          rows={3}
                          placeholder="Offer description, prices & availability"
                          value={adDesc}
                          onChange={(e) => setAdDesc(e.target.value)}
                          className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-xs"
                          required
                        />
                        <input
                          type="text"
                          placeholder="Offer policy (e.g. Same-day delivery within town)"
                          value={adPolicy}
                          onChange={(e) => setAdPolicy(e.target.value)}
                          className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-xs min-h-[38px]"
                        />
                        <input
                          type="text"
                          placeholder="Accepted payment (e.g. Cash, M-Pesa Till 123456)"
                          value={adPayMethod}
                          onChange={(e) => setAdPayMethod(e.target.value)}
                          className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-xs min-h-[38px]"
                        />
                        <input
                          type="url"
                          placeholder="Optional website / WhatsApp link"
                          value={adLink}
                          onChange={(e) => setAdLink(e.target.value)}
                          className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-xs min-h-[38px]"
                        />
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-[11px] font-semibold text-[#6B7280]">
                              Banner Image (URL or Photo Upload)
                            </label>
                            <label className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#F6F6F4] text-[11px] font-medium cursor-pointer hover:bg-[#E5E7EB]/60">
                              <Upload className="w-3 h-3" />
                              Upload Photo
                              <input
                                type="file"
                                accept="image/*"
                                onChange={handleAdImageUpload}
                                className="hidden"
                              />
                            </label>
                          </div>
                          <input
                            type="text"
                            placeholder="https://... or compressed uploaded banner"
                            value={adImage}
                            onChange={(e) => setAdImage(e.target.value)}
                            className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-xs min-h-[38px]"
                          />
                        </div>

                        {!editingAdId && !isStoreApp && (
                          <div>
                            <label className="block text-[11px] font-semibold text-[#111827] mb-1">
                              M-Pesa Phone Number (for STK Prompt)
                            </label>
                            <input
                              type="tel"
                              placeholder="e.g. 254712345678 or 0712345678"
                              value={mpesaPhone}
                              onChange={(e) => setMpesaPhone(e.target.value)}
                              className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-xs font-mono min-h-[40px]"
                              required
                            />
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={saving}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold min-h-[44px] transition-colors"
                        >
                          {editingAdId ? (
                            <>
                              <Save className="w-4 h-4" />
                              {saving ? 'Saving...' : 'Save Promotion Changes'}
                            </>
                          ) : isStoreApp ? (
                            <>
                              <Save className="w-4 h-4" />
                              {saving ? 'Saving Draft...' : 'Save Ad Draft'}
                            </>
                          ) : (
                            <>
                              <Smartphone className="w-4 h-4" />
                              {saving
                                ? 'Sending STK Push...'
                                : `Pay Ksh ${resolveAdTierSpec(adTier, platformPricing).amount_kes} (${resolveAdTierSpec(adTier, platformPricing).duration_days}d) & Publish via M-Pesa`}
                            </>
                          )}
                        </button>
                      </form>

                    {vendorAds.length > 0 && (
                      <div className="pt-3 border-t border-[#E5E7EB] space-y-2.5">
                        <h4 className="text-xs font-semibold text-[#111827]">
                          Your Store Promotions ({vendorAds.length})
                        </h4>
                        {vendorAds.map((ad) => {
                          const adPriceInfo = computePromoSavings(ad.original_price_kes, ad.promo_price_kes);
                          return (
                          <div key={ad.id} className="rounded-[8px] border border-[#E5E7EB] p-3 text-xs space-y-2 bg-[#F6F6F4]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#111827] truncate">{ad.title}</span>
                              <div className="flex items-center gap-1 shrink-0">
                                {ad.ad_tier && (
                                  <span className="px-1.5 py-0.5 rounded-[4px] bg-[#FFFFFF] border border-[#E5E7EB] text-[#111827] text-[10px] font-semibold">
                                    {resolveAdTierSpec(ad.ad_tier, platformPricing).label}
                                  </span>
                                )}
                                <span
                                  className={`px-2 py-0.5 rounded-[4px] text-[10px] font-semibold ${
                                    ad.status === 'published' || (ad.active && ad.status !== 'unpaid')
                                      ? 'bg-[#ECFDF5] border border-[#BBF7D0] text-[#0F5132]'
                                      : ad.status === 'unpaid'
                                      ? 'bg-[#FFF7ED] border border-[#FED7AA] text-[#E85D04]'
                                      : 'bg-[#FFFFFF] border border-[#E5E7EB] text-[#6B7280]'
                                  }`}
                                >
                                  {ad.status === 'published' || (ad.active && ad.status !== 'unpaid')
                                    ? 'Live'
                                    : ad.status === 'unpaid'
                                    ? 'Unpaid Draft'
                                    : ad.status || 'Paused'}
                                </span>
                              </div>
                            </div>
                            {adPriceInfo.hasPromo && (
                              <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                                {adPriceInfo.hasDiscount && (
                                  <span className="text-[11px] text-[#6B7280] line-through">
                                    {formatMoney(adPriceInfo.original)}
                                  </span>
                                )}
                                <span className="px-2 py-0.5 rounded-[4px] bg-[#DC2626] text-white font-semibold text-[11px]">
                                  {formatMoney(adPriceInfo.current)}
                                </span>
                                {adPriceInfo.hasDiscount && (
                                  <span className="px-1.5 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#BBF7D0] text-[#0F5132] text-[10px] font-semibold">
                                    Save {formatMoney(adPriceInfo.savedAmount)} (-{adPriceInfo.discountPct}%)
                                  </span>
                                )}
                              </div>
                            )}
                            <p className="text-slate-600 line-clamp-2">{ad.description}</p>
                            {(ad.mpesa_receipt || ad.expires_at) && (
                              <p className="text-[10px] font-mono text-[#248F3B]">
                                {ad.mpesa_receipt ? `Receipt: ${ad.mpesa_receipt}` : ''}
                                {ad.mpesa_receipt && ad.expires_at ? ' · ' : ''}
                                {ad.expires_at ? `Ends: ${ad.expires_at.slice(0, 10)}` : ''}
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleStartEditAd(ad)}
                                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                              >
                                Edit
                              </button>
                              {ad.status === 'unpaid' && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleRefreshAdStatus(ad.id)}
                                  className="px-2.5 py-1 rounded-lg border border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B] text-[11px] font-semibold hover:bg-[#DDF5E4]"
                                >
                                  Check Status
                                </button>
                              )}
                              {ad.status === 'unpaid' && mpesaPhone.trim() && !isStoreApp && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={(e) => handlePayPublishAd(e, ad)}
                                  className="px-2.5 py-1 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white text-[11px] font-semibold"
                                >
                                  Retry STK Pay
                                </button>
                              )}
                              {ad.status === 'unpaid' && isStoreApp && (
                                <span className="px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-[11px] font-semibold">
                                  Draft saved — finish on Maze® Web
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleDeleteVendorAd(ad.id)}
                                className="px-2.5 py-1 rounded-lg border border-red-200 bg-white text-[#D92B2B] text-[11px] font-semibold hover:bg-red-50 ml-auto"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        );
                        })}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            )}

            {/* WHOLESALER INCOMING B2B RESTOCK ORDERS INBOX (DIRECT ZERO-CUSTODY) */}
            {tab === 'b2b_inbox' && !isCashierLocked && (
              <div className="space-y-5">
                <section className="bento-glass p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-semibold text-[#111827]">
                          Incoming B2B Orders
                        </h2>
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#BBF7D0] text-[#0F5132] text-[11px] font-medium">
                          Zero-Custody · Direct Settlement
                        </span>
                        {incomingB2bUnreadCount > 0 && (
                          <span className="px-2 py-0.5 rounded-[4px] bg-[#E85D04] text-white text-[11px] font-mono font-semibold tabular-nums">
                            {incomingB2bUnreadCount} Pending
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#6B7280]">
                        Review incoming retailer restock orders, modify quantities if needed, contact buyers directly on WhatsApp/phone, and load accepted orders straight into your POS Checkout. Auto-refreshes every 15 seconds.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void refreshIncomingB2bOrders()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F6F6F4] text-xs font-semibold text-[#111827]"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Refresh Inbox
                    </button>
                  </div>

                  <div className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs text-[#0F5132] flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-[#0F5132] shrink-0 mt-0.5" />
                    <p>
                      <strong>No Platform Middleman:</strong> Retailers pay you directly (your M-Pesa Till/Paybill, Bank Transfer, or Cash on Delivery). Click <strong>Load into My POS Checkout</strong> to record payment yourself, deduct stock, and issue your own KRA eTIMS receipt.
                    </p>
                  </div>

                  {incomingB2bOrders.length === 0 ? (
                    <div className="rounded-[8px] border border-dashed border-[#E5E7EB] bg-[#F6F6F4] p-8 text-center space-y-2">
                      <Inbox className="w-8 h-8 text-[#6B7280] mx-auto" />
                      <p className="text-sm font-semibold text-[#111827]">
                        No incoming B2B restock orders yet
                      </p>
                      <p className="text-xs text-[#6B7280] max-w-md mx-auto">
                        When retail businesses click <strong>Order Restock (PO)</strong> on your wholesale SKUs in the Suppliers Directory, their orders appear here in real time.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {incomingB2bOrders.map((ord) => {
                        const isModifying = modifyingB2bOrderId === ord.id;
                        const isDeclining = decliningB2bOrderId === ord.id;
                        const waUrl = formatWhatsAppUrl(
                          ord.buyer_phone,
                          `Hello ${ord.buyer_business_name || 'Partner'}, regarding your Maze B2B Restock Order ${ord.order_code || ord.po_number} (${formatMoney(ord.total_ordered_kes)}).`
                        );
                        const statusPillClass =
                          ord.status === 'PENDING_SUPPLIER'
                            ? 'bg-[#FFF7ED] border border-[#FED7AA] text-[#9A3412]'
                            : ord.status === 'ACCEPTED'
                              ? 'bg-[#F6F6F4] border border-[#E5E7EB] text-[#111827]'
                              : ord.status === 'COMPLETED' || ord.status === 'RECEIVED'
                                ? 'bg-[#ECFDF5] border border-[#BBF7D0] text-[#0F5132]'
                                : ord.status === 'DECLINED'
                                  ? 'bg-[#FEF2F2] border border-[#FECACA] text-[#DC2626]'
                                  : 'bg-[#F6F6F4] border border-[#E5E7EB] text-[#6B7280]';

                        return (
                          <div
                            key={ord.id}
                            className="rounded-[8px] border border-[#E5E7EB] bg-[#FFFFFF] p-4 sm:p-5 space-y-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-sm font-semibold text-[#111827] tabular-nums">
                                    {ord.order_code || ord.po_number}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded-[4px] text-[10px] font-semibold ${statusPillClass}`}
                                  >
                                    {ord.status.replace(/_/g, ' ')}
                                  </span>
                                  {ord.fulfillment_type && (
                                    <span className="px-2 py-0.5 rounded-[4px] bg-[#F6F6F4] border border-[#E5E7EB] text-[#6B7280] text-[10px] font-medium">
                                      {ord.fulfillment_type}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#6B7280]">
                                  <span className="inline-flex items-center gap-1 font-semibold text-[#111827]">
                                    <Building2 className="w-3.5 h-3.5 text-[#6B7280]" />
                                    {ord.buyer_business_name || 'Retail Business'}
                                  </span>
                                  {ord.buyer_location && (
                                    <span className="inline-flex items-center gap-1 text-[#6B7280]">
                                      <MapPin className="w-3.5 h-3.5 text-[#6B7280]" />
                                      {ord.buyer_location}
                                    </span>
                                  )}
                                  {ord.buyer_phone && (
                                    <span className="inline-flex items-center gap-1 font-mono text-[#111827]">
                                      <Phone className="w-3.5 h-3.5 text-[#6B7280]" />
                                      {ord.buyer_phone}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                {waUrl && (
                                  <a
                                    href={waUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold"
                                  >
                                    <MessageCircle className="w-3.5 h-3.5" />
                                    WhatsApp Buyer
                                  </a>
                                )}
                                <div className="text-right">
                                  <p className="text-[10px] font-medium text-[#6B7280]">
                                    Order Total (Direct Pay)
                                  </p>
                                  <p className="text-base font-mono font-semibold text-[#111827] tabular-nums">
                                    {formatMoney(ord.total_ordered_kes)}
                                  </p>
                                </div>
                              </div>
                            </div>

                            {ord.notes && (
                              <p className="text-xs text-[#6B7280] bg-[#F6F6F4] rounded-[6px] px-3 py-2 border border-[#E5E7EB]">
                                <strong className="text-[#111827]">Buyer Note:</strong> {ord.notes}
                              </p>
                            )}

                            {/* Itemized Quantities */}
                            <div className="overflow-x-auto rounded-[6px] border border-[#E5E7EB]">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-[#F6F6F4] text-[#6B7280] border-b border-[#E5E7EB]">
                                  <tr>
                                    <th className="py-2 px-3 font-semibold">Item</th>
                                    <th className="py-2 px-3 font-semibold text-right">Qty</th>
                                    <th className="py-2 px-3 font-semibold text-right">Wholesale Cost</th>
                                    <th className="py-2 px-3 font-semibold text-right">Line Total</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#E5E7EB]">
                                  {ord.items.map((item) => {
                                    const draftQty = isModifying
                                      ? modifyingB2bQtys[item.line_id] ?? String(item.ordered_qty)
                                      : String(item.ordered_qty);
                                    const effQty = isModifying
                                      ? Math.max(0.01, Number(draftQty || 0))
                                      : item.ordered_qty;
                                    return (
                                      <tr key={item.line_id}>
                                        <td className="py-2 px-3 font-semibold text-[#111827]">
                                          {item.item_name}
                                          <span className="block text-[10px] font-normal text-[#6B7280]">
                                            {item.unit}
                                            {item.units_per_case ? ` (${item.units_per_case})` : ''}
                                          </span>
                                        </td>
                                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                                          {isModifying ? (
                                            <input
                                              type="number"
                                              min="0.01"
                                              step="0.01"
                                              aria-label={`Modify quantity for ${item.item_name}`}
                                              value={draftQty}
                                              onChange={(e) =>
                                                setModifyingB2bQtys((prev) => ({
                                                  ...prev,
                                                  [item.line_id]: e.target.value,
                                                }))
                                              }
                                              className="w-24 rounded-[4px] border border-[#E5E7EB] px-2 py-1 text-right text-xs font-mono font-semibold tabular-nums"
                                            />
                                          ) : (
                                            `${formatQty(item.ordered_qty)} ${item.unit}`
                                          )}
                                        </td>
                                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                                          {formatMoney(item.unit_cost)}
                                        </td>
                                        <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                                          {formatMoney(effQty * item.unit_cost)}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>

                            {isDeclining && (
                              <div className="rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] p-3 flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  value={declineB2bReason}
                                  onChange={(e) => setDeclineB2bReason(e.target.value)}
                                  placeholder="Optional reason (e.g. Out of stock until Friday)"
                                  className="flex-1 min-w-[200px] rounded-[6px] border border-[#FECACA] bg-[#FFFFFF] px-3 py-1.5 text-xs"
                                />
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    void handleSupplierB2bAction(ord.id, 'decline', {
                                      decline_reason: declineB2bReason.trim() || undefined,
                                    })
                                  }
                                  className="px-3 py-1.5 rounded-[6px] bg-[#DC2626] text-white text-xs font-semibold"
                                >
                                  Confirm Decline
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDecliningB2bOrderId(null);
                                    setDeclineB2bReason('');
                                  }}
                                  className="px-3 py-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-xs font-medium text-[#111827]"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}

                            {/* Wholesaler Actions */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E5E7EB] text-xs">
                              <div className="text-[11px] text-[#6B7280]">
                                {ord.pos_receipt_no ? (
                                  <span className="font-mono text-[#0F5132] font-semibold">
                                    POS Receipt: {ord.pos_receipt_no}
                                    {ord.etims_cu_invc_no ? ` · eTIMS ${ord.etims_cu_invc_no}` : ''}
                                  </span>
                                ) : ord.decline_reason ? (
                                  <span className="text-[#DC2626]">
                                    Declined: {ord.decline_reason}
                                  </span>
                                ) : (
                                  <span>
                                    Settlement: Direct M-Pesa / Bank / Cash between merchant &amp; supplier
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2 ml-auto">
                                {ord.status === 'PENDING_SUPPLIER' && !isModifying && (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => void handleSupplierB2bAction(ord.id, 'accept')}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[6px] bg-[#111827] hover:bg-[#1F2937] text-white font-semibold"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    Accept
                                  </button>
                                )}

                                {(ord.status === 'PENDING_SUPPLIER' || ord.status === 'ACCEPTED') && (
                                  isModifying ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() =>
                                          void handleSupplierB2bAction(ord.id, 'modify', {
                                            items: ord.items.map((it) => ({
                                              line_id: it.line_id,
                                              ordered_qty: Math.max(
                                                0.01,
                                                Number(modifyingB2bQtys[it.line_id] || it.ordered_qty)
                                              ),
                                            })),
                                          })
                                        }
                                        className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
                                      >
                                        Save Modified Quantities
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setModifyingB2bOrderId(null)}
                                        className="px-3 py-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] font-medium text-[#111827]"
                                      >
                                        Cancel
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => {
                                        const init: Record<string, string> = {};
                                        for (const it of ord.items) {
                                          init[it.line_id] = String(it.ordered_qty);
                                        }
                                        setModifyingB2bQtys(init);
                                        setModifyingB2bOrderId(ord.id);
                                      }}
                                      className="px-3 py-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F6F6F4] font-medium text-[#111827]"
                                    >
                                      Modify Quantities
                                    </button>
                                  )
                                )}

                                {(ord.status === 'PENDING_SUPPLIER' || ord.status === 'ACCEPTED') &&
                                  !isDeclining && (
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => {
                                        setDecliningB2bOrderId(ord.id);
                                        setDeclineB2bReason('');
                                      }}
                                      className="px-3 py-1.5 rounded-[6px] border border-[#FECACA] bg-[#FFFFFF] hover:bg-[#FEF2F2] text-[#DC2626] font-medium"
                                    >
                                      Decline
                                    </button>
                                  )}

                                {(ord.status === 'PENDING_SUPPLIER' || ord.status === 'ACCEPTED') && (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => handleLoadB2bOrderToPos(ord)}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
                                  >
                                    <ShoppingBag className="w-3.5 h-3.5" />
                                    Load into My POS Checkout
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* SUMMARY (DUAL: BUSINESS P&L + SHIFT PAYMENTS vs HOUSEHOLD SUMMARY) */}
            {tab === 'summary' && !isCashierLocked && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 bento-glass p-4">
                  {IS_UNIFIED_FLAVOR ? (
                    <div className="inline-flex border border-slate-300 overflow-hidden rounded-xl">
                      <button
                        type="button"
                        onClick={() => setSummaryMode('business')}
                        className={`px-4 py-2 text-xs font-semibold min-h-[38px] ${
                          summaryMode === 'business'
                            ? 'bg-[#2EAB48] text-white'
                            : 'bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Business P&amp;L &amp; Shift Summary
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
                  ) : (
                    <h2 className="text-sm font-bold text-slate-900">
                      Business P&amp;L &amp; Shift Summary
                    </h2>
                  )}

                  {summaryMode === 'business' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setLiveSyncEnabled((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold min-h-[38px] ${
                          liveSyncEnabled
                            ? 'bg-[#ECF9F0] border-[#BCE6C6] text-[#248F3B]'
                            : 'bg-white border-slate-300 text-slate-600'
                        }`}
                        title="Toggle 45-second background sync for multi-cashier live totals"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${liveSyncEnabled ? '' : 'opacity-50'}`} />
                        Live Sync: {liveSyncEnabled ? 'On (45s)' : 'Off'}
                      </button>
                      <button
                        type="button"
                        disabled={syncingNow || !isOnline}
                        onClick={() => void syncBusinessStateDelta(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[38px] disabled:opacity-40"
                        title={lastSyncedAt ? `Last synced ${lastSyncedAt}` : 'Sync latest transactions'}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                        {syncingNow ? 'Syncing...' : lastSyncedAt ? `Sync (${lastSyncedAt})` : 'Sync Now'}
                      </button>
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
                            sumEnd || null,
                            etimsConfig,
                            {
                              allSales: sales,
                              shift: selectedReportShift,
                              movements: shiftMovements,
                              auditEvents: posAuditEvents,
                              unclaimedPool: unclaimedC2bPool,
                              printedBy: activeCashier ? activeCashier.name : session.username,
                            }
                          );
                          onNotify('Business P&L, Z-Report & KRA Tax PDF downloaded');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold min-h-[38px]"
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
                            sumEnd || null,
                            etimsConfig,
                            {
                              allSales: sales,
                              shift: selectedReportShift,
                              movements: shiftMovements,
                              auditEvents: posAuditEvents,
                              unclaimedPool: unclaimedC2bPool,
                              printedBy: activeCashier ? activeCashier.name : session.username,
                            }
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold min-h-[38px]"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Print / Android PDF
                      </button>
                    </div>
                  )}
                </div>

                {summaryMode === 'business' ? (
                  <div className="space-y-5">
                    <div className="maze-bento-grid">
                      <div className="bento-glass p-4">
                        <p className="text-xs font-semibold text-slate-500">Gross Revenue (Incl. Tax)</p>
                        <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                          {formatMoney(bizSummary.revenue_total)}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Ex-VAT Net: {formatMoney(bizSummary.tax.revenue_net_ex_vat)} · {bizSummary.sales_count} sale(s)
                        </p>
                      </div>
                      <div className="bento-glass p-4">
                        <p className="text-xs font-semibold text-slate-500">Restock &amp; Input VAT</p>
                        <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                          {formatMoney(bizSummary.total_spent)}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          COGS: {formatMoney(bizSummary.cogs_total)} · Input VAT: {formatMoney(bizSummary.tax.input_vat_total)}
                        </p>
                      </div>
                      <div className="bento-glass p-4">
                        <p className="text-xs font-semibold text-slate-500">Post-Tax Net Profit</p>
                        <p className="text-2xl font-bold text-[#2EAB48] mt-1 tabular-nums">
                          {formatMoney(bizSummary.tax.net_profit_post_tax)}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Post-Tax Margin: {bizSummary.tax.net_margin_post_tax_pct.toFixed(1)}% (Pre-tax {formatMoney(bizSummary.gross_profit)})
                        </p>
                      </div>
                      <div className="bento-glass p-4">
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

                    {(bizSummary.events.events_count > 0 || vertical.id === 'Events & Planners') && (
                      <div className="bento-glass p-5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                              <Ticket className="w-4 h-4 text-[#C026D3]" />
                              Events &amp; Ticketing Summary
                            </h3>
                            <p className="text-xs text-slate-500">
                              Published event tickets sync automatically into sellable POS products and receipts.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setEventPublishModalOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Publish Event &amp; Tickets
                          </button>
                        </div>
                        <div className="maze-bento-grid">
                          <div className="rounded-xl border border-fuchsia-200 bg-fuchsia-50/70 p-3.5">
                            <p className="text-xs font-semibold text-fuchsia-900">Tickets Sold / Listed</p>
                            <p className="text-lg font-bold text-fuchsia-950 mt-1 tabular-nums">
                              {formatQty(bizSummary.events.tickets_sold)} / {formatQty(bizSummary.events.tickets_listed)}
                            </p>
                            <p className="text-[11px] text-fuchsia-800/80 mt-0.5">
                              {bizSummary.events.events_count} event(s) · {formatQty(bizSummary.events.tickets_remaining)} remaining
                            </p>
                          </div>
                          <div className="rounded-xl border border-[#BCE6C6] bg-[#ECF9F0] p-3.5">
                            <p className="text-xs font-semibold text-[#248F3B]">Ticket Revenue</p>
                            <p className="text-lg font-bold text-[#248F3B] mt-1 tabular-nums">
                              {formatMoney(bizSummary.events.ticket_revenue)}
                            </p>
                            <p className="text-[11px] text-[#248F3B]/80 mt-0.5">
                              Combined gate &amp; POS ticket sales
                            </p>
                          </div>
                          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                            <p className="text-xs font-semibold text-[#B45309]">Event Setup Costs</p>
                            <p className="text-lg font-bold text-[#B45309] mt-1 tabular-nums">
                              {formatMoney(bizSummary.events.event_setup_costs)}
                            </p>
                            <p className="text-[11px] text-[#B45309]/80 mt-0.5">
                              Venue, sound, crew &amp; production
                            </p>
                          </div>
                          <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5">
                            <p className="text-xs font-semibold text-slate-600">Event Net Profit</p>
                            <p
                              className={`text-lg font-bold mt-1 tabular-nums ${
                                bizSummary.events.event_net_profit >= 0 ? 'text-[#248F3B]' : 'text-[#D92B2B]'
                              }`}
                            >
                              {formatMoney(bizSummary.events.event_net_profit)}
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Ticket revenue minus setup costs
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* KRA eTIMS Tax & Compliance Summary */}
                    <div className="bento-glass p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                            <QrCode className="w-4 h-4 text-[#2EAB48]" />
                            KRA eTIMS Tax Obligation &amp; VAT Reconciliation
                          </h3>
                          <p className="text-xs text-slate-500">
                            Regime:{' '}
                            <strong className="uppercase">{bizSummary.tax.tax_regime.replace('_', ' ')}</strong> ·
                            Mode: <strong className="uppercase">{bizSummary.tax.etims_mode}</strong> ·
                            Fiscalized: <strong>{bizSummary.tax.fiscalized_count}</strong> ·
                            Queued: <strong>{bizSummary.tax.queued_fiscal_count}</strong> ·
                            Unfiscalized: <strong>{bizSummary.tax.unfiscalized_count}</strong>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowEtimsModal(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Settings className="w-3.5 h-3.5" />
                          Configure KRA eTIMS
                        </button>
                      </div>

                      <div className="maze-bento-grid">
                        <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5">
                          <p className="text-xs font-semibold text-slate-500">Output VAT (Sales)</p>
                          <p className="text-lg font-bold text-slate-900 mt-1 tabular-nums">
                            {formatMoney(bizSummary.tax.output_vat_total)}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            16% Std: {formatMoney(bizSummary.tax.vat_16_tax)} · 8% Spc:{' '}
                            {formatMoney(bizSummary.tax.special_8_tax)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-[#BCE6C6] bg-[#ECF9F0] p-3.5">
                          <p className="text-xs font-semibold text-[#248F3B]">Deductible Input VAT</p>
                          <p className="text-lg font-bold text-[#248F3B] mt-1 tabular-nums">
                            {formatMoney(bizSummary.tax.input_vat_total)}
                          </p>
                          <p className="text-[11px] text-[#248F3B]/80 mt-0.5">
                            From VAT-eligible restocks
                          </p>
                        </div>
                        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                          <p className="text-xs font-semibold text-[#B45309]">
                            {bizSummary.tax.tax_regime === 'turnover_tax'
                              ? 'Turnover Tax (1.5% TOT)'
                              : 'Net VAT Payable to KRA'}
                          </p>
                          <p className="text-lg font-bold text-[#B45309] mt-1 tabular-nums">
                            {formatMoney(
                              bizSummary.tax.tax_regime === 'turnover_tax'
                                ? bizSummary.tax.turnover_tax_payable
                                : bizSummary.tax.net_vat_payable
                            )}
                          </p>
                          <p className="text-[11px] text-[#B45309]/80 mt-0.5">
                            Levies: {formatMoney(bizSummary.tax.other_levies_total)} · Total Tax:{' '}
                            {formatMoney(bizSummary.tax.total_tax_obligation)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5">
                          <p className="text-xs font-semibold text-slate-500">
                            Exempt / Zero / Credit Notes
                          </p>
                          <p className="text-lg font-bold text-slate-900 mt-1 tabular-nums">
                            {formatMoney(
                              bizSummary.tax.exempt_sales + bizSummary.tax.zero_rated_sales
                            )}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Credit Notes: {formatMoney(bizSummary.tax.credit_notes_total)}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Elaborate Shift Settlement, Blind Close & Loss Prevention Z-Report */}
                    <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-5">
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-bold text-slate-900">
                              Elaborate {elaborateZReport.report_type}-Report &amp; Shift Audit (
                              <span className="font-mono">{elaborateZReport.z_report_seq}</span>)
                            </h3>
                            <span className="text-xs font-mono text-slate-500">
                              · {elaborateZReport.register_name} · {elaborateZReport.range_label}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 font-mono mt-1">
                            KRA pmtTyCd · 01 Cash: {formatMoney(elaborateZReport.shift_summary.kraCash01)} · 05 Mobile/QR:{' '}
                            {formatMoney(elaborateZReport.shift_summary.kraMobileMoney05)} · 04 Card PDQ:{' '}
                            {formatMoney(elaborateZReport.shift_summary.kraBankCard04)} · 06 Bank/Split:{' '}
                            {formatMoney(elaborateZReport.shift_summary.kraMixed06)} · 02 Credit:{' '}
                            {formatMoney(elaborateZReport.shift_summary.creditTotal)}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label="Select Shift or Live Report Scope"
                            value={selectedReportShiftId}
                            onChange={(e) => setSelectedReportShiftId(e.target.value)}
                            className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 min-h-[36px]"
                          >
                            <option value="live">
                              {activeShift
                                ? `Live Active Shift (${activeShift.z_report_seq} · ${activeShift.register_name})`
                                : 'Live Date Range (X-Report Preview)'}
                            </option>
                            {shifts.map((sh) => (
                              <option key={sh.id} value={sh.id}>
                                {sh.z_report_seq} · {sh.register_name} ({sh.status}) — {sh.opened_at.slice(0, 10)}
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            onClick={() => {
                              setJustClosedZReport(null);
                              setShiftModalMode(activeShift ? 'close' : 'open');
                            }}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold min-h-[36px] ${
                              activeShift
                                ? 'bg-slate-900 hover:bg-slate-800 text-white'
                                : 'bg-[#2EAB48] hover:bg-[#248F3B] text-white'
                            }`}
                          >
                            {activeShift ? (
                              <>
                                <Lock className="w-3.5 h-3.5" />
                                Blind Close Till
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" />
                                Open Shift
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const digest = formatZReportWhatsAppDigest(
                                profile.shop_name || session.username,
                                elaborateZReport,
                                { hideProfit: false }
                              );
                              navigator.clipboard?.writeText(digest);
                              onNotify('Owner Z-Report WhatsApp digest copied to clipboard');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[36px]"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Copy Digest
                          </button>

                          <a
                            href={`https://wa.me/?text=${encodeURIComponent(
                              formatZReportWhatsAppDigest(
                                profile.shop_name || session.username,
                                elaborateZReport,
                                { hideProfit: false }
                              )
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#BCE6C6] bg-[#ECF9F0] text-xs font-bold text-[#248F3B] hover:bg-emerald-100 min-h-[36px]"
                          >
                            Share WhatsApp
                          </a>

                          <button
                            type="button"
                            onClick={() =>
                              printZReportThermal(
                                profile.shop_name || session.username,
                                etimsConfig.tin || profile.kra_pin || undefined,
                                elaborateZReport,
                                elaborateZReport.range_label,
                                80,
                                {
                                  hideProfit: false,
                                  dvcSrlNo: etimsConfig.dvc_srl_no,
                                  bhfId: etimsConfig.bhf_id,
                                  location: [profile.exact_location, profile.town, profile.county]
                                    .filter(Boolean)
                                    .join(', '),
                                }
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[36px]"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Print 80mm Z-Report
                          </button>
                        </div>
                      </div>

                      {/* Section 1 & 2: Executive Waterfall + Cash Drawer Blind Close Reconciliation */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2 text-xs">
                          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800 border-b border-slate-200 pb-1.5">
                            1. Executive Sales &amp; Revenue Waterfall
                          </h4>
                          <div className="space-y-1.5">
                            <div className="flex justify-between">
                              <span className="text-slate-600">Gross Sales (Incl. VAT)</span>
                              <span className="font-mono tabular-nums font-semibold text-slate-900">
                                {formatMoney(elaborateZReport.waterfall.gross_sales_incl_vat)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">Less: Discounts &amp; Overrides</span>
                              <span className="font-mono tabular-nums text-[#B45309]">
                                -{formatMoney(elaborateZReport.waterfall.discounts_given)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">Less: Returns / Credit Notes (R)</span>
                              <span className="font-mono tabular-nums text-[#D92B2B]">
                                -{formatMoney(elaborateZReport.waterfall.credit_notes_issued)}
                              </span>
                            </div>
                            <div className="flex justify-between border-t border-slate-200 pt-1.5 font-bold text-slate-900">
                              <span>Net Sales (Incl. VAT)</span>
                              <span className="font-mono tabular-nums">
                                {formatMoney(elaborateZReport.waterfall.net_sales_incl_vat)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">Less: Credit Given on Account (02)</span>
                              <span className="font-mono tabular-nums text-slate-700">
                                -{formatMoney(elaborateZReport.waterfall.credit_sales_on_account)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">
                                Plus: Customer Debt Collections Today
                              </span>
                              <span className="font-mono tabular-nums text-[#248F3B] font-semibold">
                                +{formatMoney(elaborateZReport.waterfall.debt_collections_total)}
                              </span>
                            </div>
                            {elaborateZReport.waterfall.debt_collections_total > 0 && (
                              <div className="text-[11px] text-slate-500 font-mono pl-2">
                                Cash {formatMoney(elaborateZReport.waterfall.debt_collections_cash)} ·
                                M-Pesa {formatMoney(elaborateZReport.waterfall.debt_collections_mpesa)} ·
                                Bank {formatMoney(elaborateZReport.waterfall.debt_collections_bank)}
                              </div>
                            )}
                            <div className="flex justify-between border-t border-slate-300 pt-1.5 text-sm font-extrabold text-slate-900">
                              <span>Expected Total Collections (Cash + Digital)</span>
                              <span className="font-mono tabular-nums text-[#248F3B]">
                                {formatMoney(elaborateZReport.waterfall.expected_total_collections)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2 text-xs">
                          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                              2. Cash Drawer &amp; Blind Close Reconciliation
                            </h4>
                            <span className="text-[11px] font-mono font-bold text-slate-700">
                              Status: {elaborateZReport.cash_drawer.variance_status}
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            <div className="flex justify-between">
                              <span className="text-slate-600">Opening Float</span>
                              <span className="font-mono tabular-nums text-slate-900">
                                {formatMoney(elaborateZReport.cash_drawer.opening_float)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">Cash Sales (KRA 01)</span>
                              <span className="font-mono tabular-nums text-slate-900">
                                +{formatMoney(elaborateZReport.cash_drawer.cash_sales_net)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">Cash Debt Collections</span>
                              <span className="font-mono tabular-nums text-slate-900">
                                +{formatMoney(elaborateZReport.cash_drawer.cash_debt_collections)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">Float Top-Ups / Change Added</span>
                              <span className="font-mono tabular-nums text-slate-900">
                                +{formatMoney(elaborateZReport.cash_drawer.float_topups)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">Less: Till Payouts / Expenses</span>
                              <span className="font-mono tabular-nums text-[#B45309]">
                                -{formatMoney(elaborateZReport.cash_drawer.payout_expenses)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">Less: Safe Drops to Manager</span>
                              <span className="font-mono tabular-nums text-[#B45309]">
                                -{formatMoney(elaborateZReport.cash_drawer.safe_drops)}
                              </span>
                            </div>
                            <div className="flex justify-between border-t border-slate-200 pt-1.5 font-bold text-slate-900">
                              <span>Expected Physical Cash in Drawer</span>
                              <span className="font-mono tabular-nums">
                                {formatMoney(elaborateZReport.cash_drawer.expected_cash_in_drawer)}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">Blind Close Counted Cash Declared</span>
                              <span className="font-mono tabular-nums font-bold text-slate-900">
                                {elaborateZReport.cash_drawer.declared_cash != null
                                  ? formatMoney(elaborateZReport.cash_drawer.declared_cash)
                                  : 'Open (Pending Blind Close)'}
                              </span>
                            </div>
                            {elaborateZReport.cash_drawer.cash_variance != null && (
                              <div
                                className={`flex justify-between border-t border-slate-300 pt-1.5 text-sm font-extrabold ${
                                  elaborateZReport.cash_drawer.variance_status === 'BALANCED'
                                    ? 'text-[#248F3B]'
                                    : elaborateZReport.cash_drawer.variance_status === 'OVER'
                                      ? 'text-[#B45309]'
                                      : 'text-[#D92B2B]'
                                }`}
                              >
                                <span>
                                  Till Variance ({elaborateZReport.cash_drawer.variance_status})
                                </span>
                                <span className="font-mono tabular-nums">
                                  {elaborateZReport.cash_drawer.cash_variance > 0 ? '+' : ''}
                                  {formatMoney(elaborateZReport.cash_drawer.cash_variance)}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Section 3: Digital, Card Acquirer & Bank Reconciliation Cards */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                          <p className="font-semibold text-slate-500">Cash (01)</p>
                          <p className="text-base font-bold text-slate-900 mt-1 tabular-nums font-mono">
                            {formatMoney(elaborateZReport.shift_summary.cashTotal)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-[#BCE6C6] bg-[#ECF9F0] p-3">
                          <p className="font-semibold text-[#248F3B]">M-Pesa Auto</p>
                          <p className="text-base font-bold text-[#248F3B] mt-1 tabular-nums font-mono">
                            {formatMoney(elaborateZReport.digital_audit.mpesa_daraja_auto)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white p-3">
                          <p className="font-semibold text-slate-600">M-Pesa Manual*</p>
                          <p className="text-base font-bold text-slate-900 mt-1 tabular-nums font-mono">
                            {formatMoney(elaborateZReport.digital_audit.mpesa_manual_til)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3">
                          <p className="font-semibold text-sky-800">Card PDQ (04)</p>
                          <p className="text-base font-bold text-sky-900 mt-1 tabular-nums font-mono">
                            {formatMoney(elaborateZReport.shift_summary.cardTotal)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3">
                          <p className="font-semibold text-indigo-800">Wallets &amp; QR (05)</p>
                          <p className="text-base font-bold text-indigo-900 mt-1 tabular-nums font-mono">
                            {formatMoney(elaborateZReport.shift_summary.walletQrTotal)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                          <p className="font-semibold text-slate-600">Bank / EFT (06)</p>
                          <p className="text-base font-bold text-slate-900 mt-1 tabular-nums font-mono">
                            {formatMoney(elaborateZReport.shift_summary.bankTransferTotal)}
                          </p>
                          {(elaborateZReport.shift_summary.pendingBankClearanceCount ?? 0) > 0 && (
                            <p className="text-[11px] font-semibold text-[#B45309] mt-0.5">
                              {elaborateZReport.shift_summary.pendingBankClearanceCount} pending
                            </p>
                          )}
                        </div>
                        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                          <p className="font-semibold text-[#D97706]">Credit (02)</p>
                          <p className="text-base font-bold text-[#D97706] mt-1 tabular-nums font-mono">
                            {formatMoney(elaborateZReport.shift_summary.creditTotal)}
                          </p>
                          {(elaborateZReport.shift_summary.creditReceivableBalance ?? 0) > 0 && (
                            <p className="text-[11px] font-semibold text-[#B45309] mt-0.5">
                              Bal {formatMoney(elaborateZReport.shift_summary.creditReceivableBalance ?? 0)}
                            </p>
                          )}
                        </div>
                      </div>

                      {elaborateZReport.digital_audit.mpesa_unclaimed_pool_count > 0 && (
                        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                          <span>
                            <strong>Unclaimed M-Pesa C2B Pool Alert:</strong>{' '}
                            {elaborateZReport.digital_audit.mpesa_unclaimed_pool_count} payment(s) totaling{' '}
                            <strong className="font-mono tabular-nums">
                              {formatMoney(elaborateZReport.digital_audit.mpesa_unclaimed_pool_total)}
                            </strong>{' '}
                            received on Till/Paybill have not been matched to any receipt yet.
                          </span>
                          <button
                            type="button"
                            onClick={() => selectTab('sales')}
                            className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700"
                          >
                            Match in POS
                          </button>
                        </div>
                      )}

                      {(shiftSummary.pendingBankClearanceCount ?? 0) > 0 && (
                        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                          <span>
                            <strong>Pending Bank Clearance Alert:</strong>{' '}
                            {shiftSummary.pendingBankClearanceCount} bank transfer(s) totaling{' '}
                            <strong className="font-mono tabular-nums">
                              {formatMoney(shiftSummary.pendingBankClearanceTotal ?? 0)}
                            </strong>{' '}
                            awaiting bank statement confirmation.
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setLedgerFilter('pending_bank');
                              selectTab('sales');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700"
                          >
                            Review &amp; Verify in Ledger
                          </button>
                        </div>
                      )}

                      {/* Section 4: Manual Audit Entries Verification Table */}
                      {elaborateZReport.manual_audit_entries.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                              * Manual &amp; Pending Entries Requiring Till/Bank Verification (
                              {elaborateZReport.manual_audit_entries.length})
                            </h4>
                          </div>
                          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                                <tr>
                                  <th className="px-3 py-2">Receipt</th>
                                  <th className="px-3 py-2">Cashier</th>
                                  <th className="px-3 py-2">Channel / Provider</th>
                                  <th className="px-3 py-2">Ref / Code</th>
                                  <th className="px-3 py-2">Verification Flag</th>
                                  <th className="px-3 py-2 text-right">Amount KES</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {elaborateZReport.manual_audit_entries.slice(0, 20).map((m) => (
                                  <tr key={m.sale_id}>
                                    <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                                      {m.receipt_no}
                                    </td>
                                    <td className="px-3 py-2 text-slate-700">{m.cashier_name}</td>
                                    <td className="px-3 py-2 text-slate-700">
                                      <span className="uppercase font-semibold">{m.payment_method.replace('_', ' ')}</span> ·{' '}
                                      {m.provider}
                                    </td>
                                    <td className="px-3 py-2 font-mono text-slate-800">{m.reference}</td>
                                    <td className="px-3 py-2 text-[#B45309] font-medium">{m.flag_reason}</td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-slate-900">
                                      {formatMoney(m.amount)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Section 5: Loss Prevention Audit & Category Performance */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
                          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800 border-b border-slate-200 pb-1.5">
                            3. Anti-Fraud Loss Prevention &amp; Staff Shrink Audit
                          </h4>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                              <span className="text-slate-500">Voided Sales</span>
                              <p className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                {elaborateZReport.loss_prevention.void_count} (
                                {formatMoney(elaborateZReport.loss_prevention.void_total)})
                              </p>
                            </div>
                            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                              <span className="text-slate-500">Cart Line Removals</span>
                              <p className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                {elaborateZReport.loss_prevention.cart_removal_count} (
                                {formatMoney(elaborateZReport.loss_prevention.cart_removal_total)})
                              </p>
                            </div>
                            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                              <span className="text-slate-500">Price Overrides</span>
                              <p className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                {elaborateZReport.loss_prevention.price_override_count} (-
                                {formatMoney(elaborateZReport.loss_prevention.price_override_delta)})
                              </p>
                            </div>
                            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                              <span className="text-slate-500">No-Sale Drawer Opens</span>
                              <p className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                                {elaborateZReport.loss_prevention.no_sale_drawer_opens}
                              </p>
                            </div>
                          </div>
                          {elaborateZReport.loss_prevention.recent_events.length > 0 && (
                            <div className="max-h-32 overflow-y-auto divide-y divide-slate-100 border-t border-slate-200 pt-2">
                              {elaborateZReport.loss_prevention.recent_events.slice(0, 8).map((ev) => (
                                <div key={ev.id} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                                  <span className="text-slate-700 truncate">
                                    <strong className="font-mono">{ev.event_type}</strong> ·{' '}
                                    {ev.sku_name || ev.reason || 'Till event'} ({ev.staff_name})
                                  </span>
                                  <span className="font-mono tabular-nums text-slate-600 shrink-0">
                                    {ev.delta_amount != null ? formatMoney(ev.delta_amount) : ''}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
                          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                              4. Top Categories &amp; Stock Health
                            </h4>
                            <span className="font-mono text-[11px] text-slate-600">
                              B2B PIN Invoices: {elaborateZReport.kra_tax.b2b_pin_invoice_count} · Low Stock SKUs:{' '}
                              {elaborateZReport.low_stock_sku_count}
                            </span>
                          </div>
                          {elaborateZReport.category_performance.length === 0 ? (
                            <p className="text-slate-500">No category revenue recorded in this scope.</p>
                          ) : (
                            <div className="space-y-1.5">
                              {elaborateZReport.category_performance.map((cat) => (
                                <div
                                  key={cat.category}
                                  className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1"
                                >
                                  <span className="font-medium text-slate-800 truncate">
                                    {cat.category} ({formatQty(cat.units_sold)} units)
                                  </span>
                                  <span className="font-mono tabular-nums font-bold text-slate-900 shrink-0">
                                    {formatMoney(cat.net_revenue)} ({cat.share_pct.toFixed(1)}%)
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}

                          {elaborateZReport.movements.length > 0 && (
                            <div className="border-t border-slate-200 pt-2 space-y-1">
                              <p className="text-[11px] font-bold uppercase text-slate-600">
                                Shift Cash Movements ({elaborateZReport.movements.length})
                              </p>
                              {elaborateZReport.movements.slice(0, 5).map((mv) => (
                                <div key={mv.id} className="flex justify-between text-[11px]">
                                  <span className="text-slate-700 truncate">
                                    {mv.type.replace('_', ' ')} · {mv.reason} ({mv.recorded_by_name})
                                  </span>
                                  <span className="font-mono tabular-nums font-semibold">
                                    {mv.type === 'FLOAT_TOPUP' ? '+' : '-'}
                                    {formatMoney(mv.amount_kes)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {(elaborateZReport.shift_summary.breakdown || []).length > 0 && (
                        <div className="space-y-2 pt-1">
                          <div>
                            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                              Channel, Provider &amp; Capture-Mode Audit (Z-Report)
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              Groups checkout tenders by KRA code, provider, and verification source (Daraja/ECR auto vs manual/offline entry).
                            </p>
                          </div>
                          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                                <tr>
                                  <th className="px-3 py-2">KRA Code</th>
                                  <th className="px-3 py-2">Channel</th>
                                  <th className="px-3 py-2">Provider</th>
                                  <th className="px-3 py-2">Capture Mode</th>
                                  <th className="px-3 py-2 text-right">Receipts</th>
                                  <th className="px-3 py-2 text-right">Total KES</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {(elaborateZReport.shift_summary.breakdown || []).map((row) => {
                                  const isManualAudit =
                                    row.capture_mode === 'MANUAL' && row.payment_method !== 'cash';
                                  const isAuto =
                                    row.capture_mode === 'DARAJA_AUTO' ||
                                    row.capture_mode === 'ECR_CLOUD' ||
                                    row.capture_mode === 'ECR_LOCAL';
                                  return (
                                    <tr key={row.key}>
                                      <td className="px-3 py-2 font-mono font-bold text-slate-700">
                                        {row.kra_code}
                                      </td>
                                      <td className="px-3 py-2 font-semibold uppercase text-slate-800">
                                        {row.payment_method.replace('_', ' ')}
                                      </td>
                                      <td className="px-3 py-2 text-slate-700">{row.provider}</td>
                                      <td className="px-3 py-2">
                                        <span
                                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                            isAuto
                                              ? 'bg-[#ECF9F0] text-[#248F3B] border border-[#BCE6C6]'
                                              : isManualAudit
                                                ? 'bg-amber-50 text-[#B45309] border border-amber-200'
                                                : row.capture_mode === 'OFFLINE_MANUAL'
                                                  ? 'bg-slate-100 text-slate-700 border border-slate-200'
                                                  : 'bg-slate-50 text-slate-600 border border-slate-200'
                                          }`}
                                        >
                                          {isManualAudit ? 'MANUAL (Audit!)' : row.capture_mode}
                                        </span>
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                                        {row.tx_count}
                                      </td>
                                      <td className="px-3 py-2 text-right font-mono font-bold tabular-nums text-slate-900">
                                        {formatMoney(row.total_amount)}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {(elaborateZReport.shift_summary.cashierBreakdown || []).length > 0 && (
                        <div className="space-y-2 pt-1">
                          <div>
                            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                              5. Sales by Cashier &amp; Manager (Combined Store Z-Report)
                            </h4>
                            <p className="text-[11px] text-slate-500">
                              All cashier terminals and manager checkouts under one shop account automatically merge into combined totals below.
                            </p>
                          </div>
                          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                                <tr>
                                  <th className="px-3 py-2">Cashier / Manager</th>
                                  <th className="px-3 py-2 text-right">Receipts</th>
                                  <th className="px-3 py-2 text-right">Cash (01)</th>
                                  <th className="px-3 py-2 text-right">M-Pesa / QR (05)</th>
                                  <th className="px-3 py-2 text-right">Card (04)</th>
                                  <th className="px-3 py-2 text-right">Bank (06)</th>
                                  <th className="px-3 py-2 text-right">Credit (02)</th>
                                  <th className="px-3 py-2 text-right">Net Total KES</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {(elaborateZReport.shift_summary.cashierBreakdown || []).map((row) => (
                                  <tr key={row.key}>
                                    <td className="px-3 py-2 font-semibold text-slate-900">
                                      <div className="flex items-center gap-1.5">
                                        <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                        <span>{row.cashier_name}</span>
                                      </div>
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                                      {row.tx_count}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                                      {formatMoney(row.cash_amount)}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#248F3B]">
                                      {formatMoney(row.mpesa_amount + row.wallet_amount)}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-sky-900">
                                      {formatMoney(row.card_amount)}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                                      {formatMoney(row.bank_amount)}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#B45309]">
                                      {formatMoney(row.credit_amount)}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono font-bold tabular-nums text-slate-900">
                                      {formatMoney(row.total_amount)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                              <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                                <tr>
                                  <td className="px-3 py-2">Combined Store Total</td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                                    {(elaborateZReport.shift_summary.cashierBreakdown || []).reduce(
                                      (acc, row) => acc + row.tx_count,
                                      0
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                                    {formatMoney(elaborateZReport.shift_summary.cashTotal)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-[#248F3B]">
                                    {formatMoney(
                                      elaborateZReport.shift_summary.mpesaTotal +
                                        elaborateZReport.shift_summary.walletQrTotal
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-sky-900">
                                    {formatMoney(elaborateZReport.shift_summary.cardTotal)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                                    {formatMoney(elaborateZReport.shift_summary.bankTransferTotal)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-[#B45309]">
                                    {formatMoney(elaborateZReport.shift_summary.creditTotal)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                                    {formatMoney(elaborateZReport.shift_summary.totalRevenue)}
                                  </td>
                                </tr>
                              </tfoot>
                            </table>
                          </div>
                        </div>
                      )}

                      {shifts.length > 0 && (
                        <div className="space-y-2 pt-1">
                          <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                            6. Register Shift History &amp; Blind Close Log
                          </h4>
                          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                                <tr>
                                  <th className="px-3 py-2">Seq #</th>
                                  <th className="px-3 py-2">Register</th>
                                  <th className="px-3 py-2">Opened / Closed By</th>
                                  <th className="px-3 py-2 text-right">Expected Cash</th>
                                  <th className="px-3 py-2 text-right">Declared Cash</th>
                                  <th className="px-3 py-2 text-right">Variance</th>
                                  <th className="px-3 py-2 text-right">Action</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {shifts.slice(0, 15).map((sh) => (
                                  <tr key={sh.id}>
                                    <td className="px-3 py-2 font-mono font-bold text-slate-900">
                                      {sh.z_report_seq}
                                    </td>
                                    <td className="px-3 py-2 text-slate-700">{sh.register_name}</td>
                                    <td className="px-3 py-2 text-slate-600">
                                      {sh.opened_by_name}
                                      {sh.closed_by_name ? ` → ${sh.closed_by_name}` : ' (OPEN)'}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                                      {sh.expected_cash_kes != null
                                        ? formatMoney(sh.expected_cash_kes)
                                        : 'Live'}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                                      {sh.declared_cash_kes != null
                                        ? formatMoney(sh.declared_cash_kes)
                                        : 'Pending'}
                                    </td>
                                    <td
                                      className={`px-3 py-2 text-right font-mono tabular-nums font-bold ${
                                        sh.cash_variance_kes == null
                                          ? 'text-slate-500'
                                          : Math.abs(sh.cash_variance_kes) < 0.01
                                            ? 'text-[#248F3B]'
                                            : sh.cash_variance_kes > 0
                                              ? 'text-[#B45309]'
                                              : 'text-[#D92B2B]'
                                      }`}
                                    >
                                      {sh.cash_variance_kes != null
                                        ? `${sh.cash_variance_kes > 0 ? '+' : ''}${formatMoney(sh.cash_variance_kes)}`
                                        : 'OPEN'}
                                    </td>
                                    <td className="px-3 py-2 text-right">
                                      <button
                                        type="button"
                                        onClick={() => setSelectedReportShiftId(sh.id)}
                                        className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                      >
                                        Inspect Z
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="bento-glass p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <TrendingUp className="w-4 h-4 text-[#2EAB48]" />
                        <h3 className="text-base font-bold text-slate-900">
                          Restock Spend by Category
                        </h3>
                      </div>
                      {Object.keys(bizSummary.spend_by_category).length === 0 ? (
                        <p className="text-sm text-slate-500">No restock purchases in this range.</p>
                      ) : (
                        <div className="maze-bento-grid">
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

                    {/* Local Shopper Demand & Foot-Traffic Signals */}
                    <div className="bento-glass p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-base font-semibold text-[#111827]">
                            Local Shopper Demand &amp; Foot-Traffic
                          </h3>
                          <p className="text-xs text-[#6B7280]">
                            Pre-shopping trip saves &amp; privacy-safe local interest trends driving walk-in shoppers to your physical aisles (zero delivery commission).
                          </p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="rounded-[8px] border border-[#E5E7EB] bg-[#F6F6F4] p-3.5">
                          <p className="text-xs font-semibold text-[#6B7280]">Product Views</p>
                          <p className="text-xl font-semibold font-mono text-[#111827] mt-0.5 tabular-nums">
                            {demandAnalytics?.period_views ?? 0}
                          </p>
                        </div>
                        <div className="rounded-[8px] border border-[#BBF7D0] bg-[#ECFDF5] p-3.5">
                          <p className="text-xs font-semibold text-[#0F5132]">Add-to-Trip Intent</p>
                          <p className="text-xl font-semibold font-mono text-[#0F5132] mt-0.5 tabular-nums">
                            {demandAnalytics?.trip_adds ?? 0}
                          </p>
                        </div>
                        <div className="rounded-[8px] border border-[#E5E7EB] bg-[#F6F6F4] p-3.5">
                          <p className="text-xs font-semibold text-[#0F5132]">
                            {profile.county || 'County'} Search Interest
                          </p>
                          <p className="text-xl font-semibold font-mono text-[#111827] mt-0.5">
                            {demandAnalytics?.search_demand_band ||
                              ((demandAnalytics?.local_searches || []).length > 0 ? 'Rising' : 'Quiet')}
                          </p>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            Aggregated trend band · Individual searches stay private
                          </p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-bold text-slate-800">Top Local Search Trends</p>
                            <span className="text-[10px] font-medium text-slate-500">
                              No individual counts
                            </span>
                          </div>
                          {(demandAnalytics?.local_searches || []).length === 0 ? (
                            <p className="text-slate-500">Local demand themes will appear as nearby shoppers browse.</p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {demandAnalytics!.local_searches.map((t) => (
                                <span
                                  key={`${t.county || 'all'}-${t.query}`}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-800"
                                >
                                  <span>{t.query}</span>
                                  <strong className="text-[10px] uppercase tracking-wide text-[#248F3B]">
                                    {t.demand_level}
                                  </strong>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="rounded-xl border border-slate-200 p-3 space-y-1.5">
                          <p className="font-bold text-slate-800">Most Demanded Store Products</p>
                          {(demandAnalytics?.top_viewed_skus || []).length === 0 ? (
                            <p className="text-slate-500">Top items added to shopper trips will appear here.</p>
                          ) : (
                            <div className="space-y-1">
                              {demandAnalytics!.top_viewed_skus.map((p) => (
                                <div key={p.product} className="flex items-center justify-between">
                                  <span className="truncate font-medium text-slate-700">{p.product}</span>
                                  <span className="font-bold text-slate-900 tabular-nums shrink-0 ml-2">
                                    {p.trip_adds} trips · {p.views} views
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Admin-Selected Founding Partner Pilot & Aligned 5-Tier Pricing */}
                    {(() => {
                      const trial = profile.trial_plan;
                      const adminDiscountPct = effectiveEntitlements.discount_pct || 0;
                      const isLifetimeFounder = Boolean(subscriptionOverride?.lifetime_founding);
                      const isApprovedFoundingPartner =
                        adminDiscountPct > 0 || isLifetimeFounder || effectiveEntitlements.comped;
                      const paidTiers = SUBSCRIPTION_TIER_ORDER.filter((tid) => tid !== 'free').map(
                        (tid) => resolveSubscriptionTierSpec(tid, platformPricing)
                      );
                      return (
                        <div className="bento-glass p-5 space-y-4 border border-emerald-200/80">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                                  <Award className="w-4 h-4 text-[#2EAB48]" />
                                  Founding Partner Pilot &amp; 30-Day Growth Trial
                                </h3>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                    isApprovedFoundingPartner
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {isApprovedFoundingPartner
                                    ? isLifetimeFounder
                                      ? `Approved Founding Partner${adminDiscountPct > 0 ? ` · ${adminDiscountPct}% OFF` : ''}`
                                      : `Founding Rate Approved (${adminDiscountPct}% OFF)`
                                    : 'Admin-Selected Pilot'}
                                </span>
                              </div>
                              <p className="text-xs text-slate-600 mt-1">
                                {isApprovedFoundingPartner
                                  ? `Maze® Admin has designated your store as a Founding Partner${
                                      subscriptionOverride?.reason ? ` (${subscriptionOverride.reason})` : ''
                                    }. Your approved rate applies automatically on the aligned Maze® Business tiers.`
                                  : 'New stores start on a 30-Day Growth Trial. Founding Partner designations and rate-lock discounts are reviewed and assigned exclusively by Maze® Admin.'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setBriefModalOpen(true)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shrink-0"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              1-Page E2EE &amp; Partner Brief
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 flex items-center gap-2">
                              {trial?.last_stock_update_at ? (
                                <CheckCircle2 className="w-4 h-4 text-[#2EAB48] shrink-0" />
                              ) : (
                                <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                              )}
                              <div>
                                <p className="font-bold text-slate-900">Recent Inventory Sync</p>
                                <p className="text-[11px] text-slate-500">
                                  {trial?.last_stock_update_at
                                    ? `Updated ${new Date(trial.last_stock_update_at).toLocaleDateString()}`
                                    : 'Save or restock SKUs to keep catalog active'}
                                </p>
                              </div>
                            </div>
                            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 flex items-center gap-2">
                              {trial?.last_promo_posted_at ? (
                                <CheckCircle2 className="w-4 h-4 text-[#2EAB48] shrink-0" />
                              ) : (
                                <Tag className="w-4 h-4 text-amber-600 shrink-0" />
                              )}
                              <div>
                                <p className="font-bold text-slate-900">Weekly Promo / Offer</p>
                                <p className="text-[11px] text-slate-500">
                                  {trial?.last_promo_posted_at
                                    ? `Last posted ${new Date(trial.last_promo_posted_at).toLocaleDateString()}`
                                    : 'Set a SKU promo price or store offer'}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <p className="text-xs font-bold text-slate-800">
                              {isApprovedFoundingPartner
                                ? `Aligned Plans With Your Admin Founding Rate (${adminDiscountPct}% OFF):`
                                : 'Aligned Maze® Business Plan Rates (Free 120 Retail SKUs Baseline):'}
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                              {paidTiers.map((spec) => {
                                const isCurrent = effectiveEntitlements.effective_tier === spec.id;
                                const disc = applySubscriptionDiscount(spec.monthly_kes, adminDiscountPct);
                                return (
                                  <div
                                    key={spec.id}
                                    className={`rounded-xl border p-3 ${
                                      isCurrent
                                        ? 'border-[#2EAB48] bg-emerald-50/70'
                                        : 'border-slate-200 bg-white'
                                    }`}
                                  >
                                    <p className="text-xs font-bold text-slate-900">{spec.label}</p>
                                    {adminDiscountPct > 0 ? (
                                      <div className="mt-0.5">
                                        <p className="text-[11px] font-bold text-[#248F3B] tabular-nums">
                                          KES {formatMoney(disc.final_amount_kes)}/mo
                                        </p>
                                        <p className="text-[10px] text-slate-500 line-through tabular-nums">
                                          KES {formatMoney(spec.monthly_kes)}/mo
                                        </p>
                                      </div>
                                    ) : (
                                      <p className="text-[11px] font-bold text-slate-800 mt-0.5 tabular-nums">
                                        KES {formatMoney(spec.monthly_kes)}/mo
                                      </p>
                                    )}
                                    <p className="text-[10px] text-slate-500 mt-1">
                                      {spec.max_skus === null ? 'Unlimited' : spec.max_skus.toLocaleString()} SKUs ·{' '}
                                      {spec.max_tills ?? '∞'} tills
                                    </p>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <SummaryView
                    data={householdData}
                    username={session.username}
                    ads={ads}
                    vendorListings={vendorListings}
                    marketPrices={marketPrices}
                    onNotify={(msg) => onNotify(msg)}
                    onMessageUser={(uid, username, topic) => onOpenChat({ uid, username, topic })}
                  />
                )}
              </div>
            )}

            {/* ACCOUNTING, IFRS DOUBLE-ENTRY ERP, KRA TAX JAR & AFFILIATE STOREFRONT */}
            {tab === 'erp' && !isCashierLocked && (
              <BusinessErpPanel
                sessionToken={session.token}
                businessUid={session.uid}
                shopName={profile.shop_name || session.username}
                kraPin={etimsConfig.tin || profile.kra_pin}
                county={profile.county}
                town={profile.town}
                businessType={activeVerticalId}
                sales={sales}
                skus={skus}
                profile={profile}
                isStoreApp={isStoreApp}
                isReadOnlyRole={isReadOnlyFinanceRole}
                mediaStorageMode={mediaStorageMode}
                requestedHardwareLink={hardwareDeskLink}
                onUpdateProfile={(patch) =>
                  handleSaveProfileControls(patch, 'Storefront & Affiliate settings updated')
                }
                onNotify={(msg, tone) => onNotify(msg, tone)}
                onOpenUpgradeTab={!isStoreApp ? () => selectTab('more') : undefined}
              />
            )}

            {/* "MORE" SETTINGS HUB (Crisp, Decluttered, 2-Column Mobile Grid) */}
            {tab === 'more' && !isCashierLocked && (
              <div className="max-w-5xl w-full mx-auto space-y-4 sm:space-y-5">
                {/* Clean Shop Profile Header */}
                <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-[8px] p-4 sm:p-5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <StoreAvatar
                      icon={profile.icon || 'icon:mart-bag'}
                      name={profile.shop_name || session.username}
                      size="md"
                      verified
                      role="vendor"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-base sm:text-lg font-semibold text-[#0F172A] truncate">
                          {profile.shop_name || session.username}
                        </h2>
                        <span className="px-2 py-0.5 rounded-[4px] bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] font-semibold text-[#0F5132]">
                          {vertical.shortLabel}
                        </span>
                      </div>
                      <p className="text-xs text-[#64748B] truncate mt-0.5">
                        {locationComplete
                          ? `${profile.exact_location}, ${profile.town}, ${profile.county}`
                          : 'Set shop location to list stock publicly'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingLocation(true)}
                    className="px-3.5 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[#0F172A] text-xs font-semibold hover:bg-[#F8FAFC] shrink-0 min-h-[38px] transition-colors"
                  >
                    Edit Shop
                  </button>
                </section>

                {/* Primary Shortcuts — Crisp 2-col Mobile Grid */}
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#64748B] px-0.5">
                    Quick Shortcuts
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <button
                      type="button"
                      onClick={() => selectTab('sales')}
                      style={{ backgroundColor: vertical.theme.primaryHex }}
                      className="rounded-[8px] px-3.5 py-3 text-left text-white hover:opacity-95 transition-opacity flex items-center gap-2.5 min-h-[54px]"
                    >
                      <ShoppingBag className="w-4 h-4 shrink-0" />
                      <span className="text-xs font-semibold leading-tight">Quick POS</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => selectTab('inventory')}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] px-3.5 py-3 text-left transition-colors flex items-center gap-2.5 min-h-[54px]"
                    >
                      <Package className="w-4 h-4 shrink-0" style={{ color: vertical.theme.primaryHex }} />
                      <span className="text-xs font-semibold text-[#0F172A] leading-tight">
                        {vertical.gridLabel} Stock
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => selectTab('market')}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] px-3.5 py-3 text-left transition-colors flex items-center gap-2.5 min-h-[54px]"
                    >
                      <Store className="w-4 h-4 shrink-0" style={{ color: vertical.theme.primaryHex }} />
                      <span className="text-xs font-semibold text-[#0F172A] leading-tight">
                        {isStoreApp ? 'Store Offers' : 'Suppliers & Ads'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPinModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] px-3.5 py-3 text-left transition-colors flex items-center gap-2.5 min-h-[54px]"
                    >
                      <Lock className="w-4 h-4 shrink-0" style={{ color: vertical.theme.primaryHex }} />
                      <span className="text-xs font-semibold text-[#0F172A] leading-tight">
                        Cashier PIN Lock
                      </span>
                    </button>

                    {(isWholesalerOrSupplier || incomingB2bOrders.length > 0) && (
                      <button
                        type="button"
                        onClick={() => selectTab('b2b_inbox')}
                        className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF5] hover:bg-[#D1FAE5] px-3.5 py-3 text-left transition-colors flex items-center justify-between gap-2 min-h-[54px]"
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <Inbox className="w-4 h-4 text-[#0F5132] shrink-0" />
                          <span className="text-xs font-semibold text-[#0F5132] leading-tight truncate">
                            B2B Orders
                          </span>
                        </span>
                        {incomingB2bUnreadCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-[#E85D04] text-white text-[10px] font-mono font-semibold tabular-nums shrink-0">
                            {incomingB2bUnreadCount}
                          </span>
                        )}
                      </button>
                    )}

                    {IS_UNIFIED_FLAVOR && onSwitchToHousehold && (
                      <button
                        type="button"
                        onClick={onSwitchToHousehold}
                        className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] px-3.5 py-3 text-left transition-colors flex items-center gap-2.5 min-h-[54px]"
                      >
                        <Home className="w-4 h-4 text-[#0F5132] shrink-0" />
                        <span className="text-xs font-semibold text-[#0F172A] leading-tight">
                          Household App
                        </span>
                      </button>
                    )}
                  </div>
                </section>

                {/* Business Type Selector */}
                <BusinessTypeSelectorGrid
                  activeType={activeVerticalId}
                  saving={saving}
                  defaultExpanded={false}
                  onSelect={handleSelectBusinessType}
                />

                {/* Store Operations & Management — Crisp 2-col Mobile Grid */}
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#64748B] px-0.5">
                    Store Management
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                    <button
                      type="button"
                      onClick={() => selectTab('erp')}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <Landmark className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Accounting &amp; ERP
                      </span>
                    </button>

                    {vertical.id === 'Building & Construction' && (
                      <HardwareMoreGridCard
                        theme={vertical.theme}
                        onOpenDesk={() => {
                          setHardwareDeskLink((prev) => ({
                            subTab: 'contractors_boq',
                            nonce: (prev?.nonce || 0) + 1,
                          }));
                          selectTab('erp');
                        }}
                      />
                    )}

                    <button
                      type="button"
                      onClick={() => selectTab('summary')}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <BarChart3 className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        P&amp;L &amp; Shifts
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setStaffModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start justify-between gap-2 text-left transition-colors"
                    >
                      <div className="flex items-center justify-between w-full">
                        <div
                          className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                          style={{
                            background: vertical.theme.tintBgCss,
                            borderColor: vertical.theme.tintBorderCss,
                          }}
                        >
                          <Users className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                        </div>
                        <span className="text-[11px] font-mono font-semibold text-[#64748B] tabular-nums">
                          {staff.length}
                        </span>
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Staff &amp; Till PINs
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setOrgRbacModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <Building2 className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Branches &amp; Roles
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setGovModalTab('approvals');
                        setGovModalOpen(true);
                      }}
                      className="relative rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <ShieldAlert className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Approvals &amp; Audit
                      </span>
                      {pendingApprovalCount > 0 && (
                        <span className="absolute top-2.5 right-2.5 px-1.5 py-0.5 rounded-[4px] bg-[#D97706] text-white text-[10px] font-mono font-semibold">
                          {pendingApprovalCount}
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowEtimsModal(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <QrCode className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        KRA eTIMS Setup
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDarajaModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <Smartphone className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        M-Pesa &amp; QR Setup
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCardEcrModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <CreditCard className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Card &amp; PDQ Setup
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPosModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <Database className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        POS &amp; CSV Sync
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setStorageModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <HardDrive className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Store Documents
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setV2SyncModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <RefreshCw className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Cloud Table Sync
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenChat()}
                      className="relative rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <MessageSquare className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Customer Messages
                      </span>
                      {unreadChat && (
                        <span className="absolute top-2.5 right-2.5 px-1.5 py-0.5 rounded-[4px] bg-[#DC2626] text-white text-[10px] font-semibold">
                          New
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setPermissionsModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <Bluetooth className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Printers &amp; Sensors
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenAccount('account')}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <Settings className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Account Settings
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setBriefModalOpen(true)}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <FileText className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        Partner Overview
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenAccount(session.admin ? 'admin' : 'help')}
                      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
                    >
                      <div
                        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
                        style={{
                          background: vertical.theme.tintBgCss,
                          borderColor: vertical.theme.tintBorderCss,
                        }}
                      >
                        <ShieldCheck className="w-4 h-4" style={{ color: vertical.theme.primaryHex }} />
                      </div>
                      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
                        {session.admin ? 'Admin Console' : 'Help & Guide'}
                      </span>
                    </button>
                  </div>
                </section>

                {/* Clean Expandable Plan & Backup Card (no inline technical wall of text) */}
                {(() => {
                  const licState = evaluateOfflineLicenseState({
                    license: offlineLicense,
                    nowMs: Date.now(),
                    lastSeenMs: licenseLastSeenMs,
                  });
                  const currentTierId = effectiveEntitlements.effective_tier;
                  const activePlan = resolveSubscriptionTierSpec(currentTierId, platformPricing);
                  const freeVerticalSkuCap = resolveFreeSkuLimitForVertical(
                    activeVerticalId,
                    platformPricing
                  );
                  const discountPct = effectiveEntitlements.discount_pct || 0;
                  const checkoutSpec = subCheckoutTarget
                    ? resolveSubscriptionTierSpec(subCheckoutTarget.tier, platformPricing)
                    : null;
                  const checkoutBaseKes =
                    checkoutSpec && subCheckoutTarget
                      ? subCheckoutTarget.billing === 'annual'
                        ? checkoutSpec.annual_kes
                        : checkoutSpec.monthly_kes
                      : 0;
                  const checkoutDiscounted = applySubscriptionDiscount(checkoutBaseKes, discountPct);
                  return (
                    <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold text-[#0F172A]">
                              Plan &amp; Store Backup
                            </h3>
                            <span
                              className={`px-2 py-0.5 rounded-[4px] text-[10.5px] font-semibold border ${
                                effectiveEntitlements.exempt
                                  ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]'
                                  : licState.status === 'valid'
                                  ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]'
                                  : licState.status === 'grace_period'
                                  ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                                  : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155]'
                              }`}
                            >
                              {effectiveEntitlements.exempt
                                ? `Active (${effectiveEntitlements.exempt_reason === 'admin' ? 'Admin' : 'Test'})`
                                : `${activePlan.label}${
                                    licState.status === 'valid'
                                      ? ` · ${licState.days_remaining}d left`
                                      : ''
                                  }`}
                            </span>
                            {effectiveEntitlements.on_growth_trial && !effectiveEntitlements.exempt && (
                              <span className="px-2 py-0.5 rounded-[4px] text-[10.5px] font-semibold bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132]">
                                Trial{effectiveEntitlements.trial_days_remaining > 0 ? ` · ${effectiveEntitlements.trial_days_remaining}d` : ''}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#64748B] font-mono tabular-nums">
                            {effectiveEntitlements.exempt
                              ? `${skus.length} items · Unlimited plan`
                              : `${skus.length}/${effectiveEntitlements.max_skus ?? '∞'} items · ${
                                  effectiveEntitlements.active_cashier_count
                                }/${effectiveEntitlements.max_users ?? '∞'} staff`}
                          </p>
                        </div>

                        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
                          {!effectiveEntitlements.exempt && (
                            <button
                              type="button"
                              onClick={() => setPlansExpanded((v) => !v)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold transition-colors"
                            >
                              <Award className="w-3.5 h-3.5" />
                              {plansExpanded ? 'Hide Plans' : 'Manage Plan'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setBackupSectionOpen((v) => !v)}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {backupSectionOpen ? 'Hide Backup' : 'Backup File'}
                          </button>
                          <button
                            type="button"
                            disabled={licenseBusy || !isOnline}
                            onClick={() => void handleRefreshLicenseToken()}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-50 transition-colors"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${licenseBusy ? 'animate-spin' : ''}`} />
                            Refresh
                          </button>
                          {offlinePosBatches.length > 0 && (
                            <button
                              type="button"
                              disabled={batchSyncBusy || !isOnline}
                              onClick={() => void handleFlushCompactBatchSync()}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Sync ({offlinePosBatches.length})
                            </button>
                          )}
                        </div>
                      </div>

                      {subCheckoutNotice && (
                        <div
                          className={`rounded-[6px] border px-3.5 py-2.5 text-xs ${
                            subCheckoutNotice.tone === 'ok'
                              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#0F5132]'
                              : subCheckoutNotice.tone === 'warn'
                              ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                              : 'bg-[#FEF2F2] border-[#FECACA] text-[#DC2626]'
                          }`}
                        >
                          {subCheckoutNotice.text}
                        </div>
                      )}

                      {plansExpanded && !effectiveEntitlements.exempt && (
                        <div className="pt-3 border-t border-[#E2E8F0] space-y-3.5">
                          {isStoreApp && (
                            <div className="rounded-[6px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
                              Manage your Maze® subscription on Maze® Web, then tap Refresh above.
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                            {SUBSCRIPTION_TIER_ORDER.map((tid) => {
                              const plan = resolveSubscriptionTierSpec(tid, platformPricing);
                              const isCurrent = currentTierId === tid;
                              const isFree = tid === 'free';
                              const skuCapDisplay = isFree
                                ? `${freeVerticalSkuCap} SKUs`
                                : plan.max_skus === null
                                ? 'Unlimited SKUs'
                                : `${plan.max_skus.toLocaleString()} SKUs`;
                              const monthlyCalc = applySubscriptionDiscount(plan.monthly_kes, discountPct);
                              const annualCalc = applySubscriptionDiscount(plan.annual_kes, discountPct);
                              return (
                                <div
                                  key={tid}
                                  className={`rounded-[8px] border p-3 text-xs flex flex-col justify-between gap-2 ${
                                    isCurrent
                                      ? 'border-[#0F5132] bg-[#ECFDF5]/60'
                                      : 'border-[#E2E8F0] bg-[#FFFFFF]'
                                  }`}
                                >
                                  <div className="space-y-1">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-semibold text-[#0F172A]">{plan.label}</span>
                                      <span className="font-mono font-semibold text-[#0F5132] tabular-nums text-[11px]">
                                        {isFree
                                          ? 'Free'
                                          : `KES ${formatMoney(monthlyCalc.final_amount_kes)}/mo`}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-[#64748B] leading-snug">
                                      {skuCapDisplay} · {plan.max_tills ?? '∞'} tills ·{' '}
                                      {plan.max_users ?? '∞'} staff
                                    </p>
                                    {!isFree && (
                                      <p className="text-[10.5px] font-mono text-[#64748B]">
                                        Annual: KES {formatMoney(annualCalc.final_amount_kes)}/yr
                                      </p>
                                    )}
                                  </div>

                                  {isFree ? (
                                    <div className="pt-1 text-[10.5px] font-semibold text-[#64748B]">
                                      {isCurrent ? 'Current Plan' : 'Free Baseline'}
                                    </div>
                                  ) : isStoreApp ? (
                                    <div className="pt-1 text-[10.5px] font-semibold text-[#64748B]">
                                      {isCurrent ? 'Current Plan' : 'Managed on Web'}
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-1.5 pt-0.5">
                                      <button
                                        type="button"
                                        disabled={licenseBusy || !isOnline}
                                        onClick={() => {
                                          setSubCheckoutTarget({ tier: tid, billing: 'monthly' });
                                          setSubCheckoutNotice(null);
                                        }}
                                        className="flex-1 px-2 py-1.5 rounded-[6px] bg-[#0F172A] text-white font-semibold hover:bg-[#1E293B] disabled:opacity-50"
                                      >
                                        {isCurrent && subscriptionBilling === 'monthly'
                                          ? 'Renew'
                                          : 'Monthly'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={licenseBusy || !isOnline}
                                        onClick={() => {
                                          setSubCheckoutTarget({ tier: tid, billing: 'annual' });
                                          setSubCheckoutNotice(null);
                                        }}
                                        className="flex-1 px-2 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[#334155] font-semibold hover:bg-[#F8FAFC] disabled:opacity-50"
                                      >
                                        Annual
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {tierRank(currentTierId) < tierRank('growth') && (
                            <div className="rounded-[6px] border border-[#A7F3D0] bg-[#ECFDF5]/60 p-3 space-y-2.5 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                                    <QrCode className="w-4 h-4 text-[#0F5132]" />
                                    KRA eTIMS Add-on
                                  </p>
                                  <p className="text-[11px] text-[#475569] mt-0.5">
                                    Included on Growth+ or KES {formatMoney(platformPricing.etims_addon_monthly_kes || 1000)}/mo
                                  </p>
                                </div>
                                {effectiveEntitlements.etims_enabled ? (
                                  <span className="px-2 py-0.5 rounded-[4px] bg-[#0F5132] text-white text-[10px] font-semibold">
                                    Active
                                  </span>
                                ) : isStoreApp ? (
                                  <span className="text-[11px] font-semibold text-[#B45309]">
                                    Activate on Web
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setEtimsAddonOpen((v) => !v)}
                                    className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold text-xs"
                                  >
                                    {etimsAddonOpen ? 'Close' : 'Add eTIMS'}
                                  </button>
                                )}
                              </div>

                              {!isStoreApp && etimsAddonOpen && !effectiveEntitlements.etims_enabled && (
                                <div className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] p-3 space-y-2.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setEtimsAddonBilling('monthly')}
                                      className={`px-3 py-1.5 rounded-[6px] border font-semibold ${
                                        etimsAddonBilling === 'monthly'
                                          ? 'border-[#0F5132] bg-[#ECFDF5] text-[#0F5132]'
                                          : 'border-[#E2E8F0] text-[#334155]'
                                      }`}
                                    >
                                      Monthly · KES {formatMoney(platformPricing.etims_addon_monthly_kes || 1000)}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEtimsAddonBilling('annual')}
                                      className={`px-3 py-1.5 rounded-[6px] border font-semibold ${
                                        etimsAddonBilling === 'annual'
                                          ? 'border-[#0F5132] bg-[#ECFDF5] text-[#0F5132]'
                                          : 'border-[#E2E8F0] text-[#334155]'
                                      }`}
                                    >
                                      Annual · KES {formatMoney(platformPricing.etims_addon_annual_kes || 10000)}
                                    </button>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                    <select
                                      value={etimsAddonPayMethod}
                                      onChange={(e) =>
                                        setEtimsAddonPayMethod(e.target.value as SubscriptionPaymentMethod)
                                      }
                                      aria-label="eTIMS Add-on Payment Method"
                                      className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-semibold"
                                    >
                                      <option value="mpesa_stk">M-Pesa STK Push</option>
                                      <option value="mpesa_manual">Manual M-Pesa</option>
                                      <option value="bank_transfer">Bank Transfer</option>
                                      <option value="cash">Cash (Admin Approval)</option>
                                    </select>
                                    {etimsAddonPayMethod === 'mpesa_stk' ? (
                                      <input
                                        type="tel"
                                        value={etimsAddonPhone}
                                        onChange={(e) => setEtimsAddonPhone(e.target.value)}
                                        placeholder="M-Pesa Phone (0712...)"
                                        className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs"
                                      />
                                    ) : (
                                      <input
                                        type="text"
                                        value={etimsAddonRef}
                                        onChange={(e) => setEtimsAddonRef(e.target.value)}
                                        placeholder="Transaction Ref / Receipt #"
                                        className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs"
                                      />
                                    )}
                                    <button
                                      type="button"
                                      disabled={etimsAddonBusy || !isOnline}
                                      onClick={() => void handleCheckoutEtimsAddon()}
                                      className="px-3 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold text-xs disabled:opacity-50"
                                    >
                                      {etimsAddonBusy
                                        ? 'Processing...'
                                        : etimsAddonPayMethod === 'mpesa_stk'
                                          ? `Send STK (KES ${formatMoney(
                                              etimsAddonBilling === 'annual'
                                                ? platformPricing.etims_addon_annual_kes || 10000
                                                : platformPricing.etims_addon_monthly_kes || 1000
                                            )})`
                                          : 'Submit Payment'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {!isStoreApp && subCheckoutTarget && checkoutSpec && (
                            <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="font-semibold text-[#0F172A]">
                                    Checkout: {checkoutSpec.label} (
                                    {subCheckoutTarget.billing === 'annual' ? 'Annual' : 'Monthly'})
                                  </p>
                                  <p className="text-[11px] text-[#64748B] font-mono tabular-nums">
                                    Amount Due: KES{' '}
                                    <strong className="text-[#0F172A]">
                                      {formatMoney(checkoutDiscounted.final_amount_kes)}
                                    </strong>
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setSubCheckoutTarget(null)}
                                  className="px-2.5 py-1 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-[#475569] font-semibold"
                                >
                                  Close
                                </button>
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                                {(
                                  [
                                    ['mpesa_stk', 'M-Pesa STK'],
                                    ['cash', 'Cash'],
                                    ['mpesa_manual', 'Manual M-Pesa'],
                                    ['bank_transfer', 'Bank Transfer'],
                                    ['card', 'Card / PDQ'],
                                  ] as Array<[SubscriptionPaymentMethod, string]>
                                ).map(([mKey, mLabel]) => (
                                  <button
                                    key={mKey}
                                    type="button"
                                    onClick={() => setSubPayMethod(mKey)}
                                    className={`px-2.5 py-2 rounded-[6px] border font-semibold text-[11px] text-left transition-colors ${
                                      subPayMethod === mKey
                                        ? 'border-[#0F5132] bg-[#ECFDF5] text-[#0F5132]'
                                        : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#334155]'
                                    }`}
                                  >
                                    {mLabel}
                                  </button>
                                ))}
                              </div>

                              {subPayMethod === 'mpesa_stk' ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <input
                                    type="tel"
                                    value={subPhone}
                                    onChange={(e) => setSubPhone(e.target.value)}
                                    placeholder="M-Pesa Phone e.g. 0712 345 678"
                                    className="w-full rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs font-mono"
                                  />
                                  <input
                                    type="text"
                                    value={subNotes}
                                    onChange={(e) => setSubNotes(e.target.value)}
                                    placeholder="Optional note"
                                    className="w-full rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs"
                                  />
                                </div>
                              ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <input
                                    type="text"
                                    value={subReference}
                                    onChange={(e) => setSubReference(e.target.value)}
                                    placeholder={
                                      subPayMethod === 'cash'
                                        ? 'Cash receipt ref (optional)'
                                        : 'Transaction code / ref'
                                    }
                                    className="w-full rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs font-mono"
                                  />
                                  <input
                                    type="text"
                                    value={subNotes}
                                    onChange={(e) => setSubNotes(e.target.value)}
                                    placeholder="Payment notes"
                                    className="w-full rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs"
                                  />
                                </div>
                              )}

                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  disabled={licenseBusy || !isOnline || Boolean(subPollingPaymentId)}
                                  onClick={() =>
                                    void handleCheckoutSubscription(
                                      subCheckoutTarget.tier,
                                      subCheckoutTarget.billing
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold text-xs disabled:opacity-50"
                                >
                                  {licenseBusy
                                    ? 'Processing...'
                                    : subPollingPaymentId
                                    ? 'Waiting for PIN...'
                                    : checkoutDiscounted.final_amount_kes === 0
                                    ? 'Activate Plan'
                                    : subPayMethod === 'mpesa_stk'
                                    ? `Send STK (KES ${formatMoney(checkoutDiscounted.final_amount_kes)})`
                                    : 'Submit Invoice'}
                                </button>
                              </div>
                            </div>
                          )}

                          {subscriptionPayments.length > 0 && (
                            <div className="rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] p-3 space-y-2">
                              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                                Invoices ({subscriptionPayments.length})
                              </span>
                              <div className="divide-y divide-[#F1F5F9] max-h-40 overflow-y-auto">
                                {subscriptionPayments.slice(0, 6).map((inv) => (
                                  <div
                                    key={inv.id}
                                    className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <p className="font-semibold text-[#0F172A]">
                                        {inv.tier.toUpperCase()} ({inv.billing}) · KES{' '}
                                        <span className="font-mono tabular-nums">
                                          {formatMoney(inv.amount_kes)}
                                        </span>
                                      </p>
                                      <p className="text-[10.5px] text-[#64748B] font-mono">
                                        {inv.mpesa_receipt || inv.reference || inv.id.slice(0, 10)} ·{' '}
                                        {inv.created_at.slice(0, 10)}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <span
                                        className={`px-2 py-0.5 rounded-[4px] text-[10px] font-semibold uppercase ${
                                          inv.status === 'paid'
                                            ? 'bg-[#ECFDF5] text-[#0F5132]'
                                            : inv.status === 'pending'
                                            ? 'bg-[#FFFBEB] text-[#B45309]'
                                            : 'bg-[#FEF2F2] text-[#DC2626]'
                                        }`}
                                      >
                                        {inv.status}
                                      </span>
                                      {inv.status === 'pending' && (
                                        <button
                                          type="button"
                                          onClick={() => void handleRefreshSubscriptionPayment(inv.id)}
                                          className="px-2 py-1 rounded-[4px] border border-[#E2E8F0] text-[10px] font-semibold text-[#334155]"
                                        >
                                          Check
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {backupSectionOpen && (
                        <div className="pt-3 border-t border-[#E2E8F0] space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs text-[#475569]">
                              <span className="font-semibold text-[#0F172A]">Store Backup (.mazebackup):</span>{' '}
                              Password-protected snapshot of stock, sales, and restocks.
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setBackupModalMode((m) => (m === 'export' ? null : 'export'))
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Export
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setBackupModalMode((m) => (m === 'restore' ? null : 'restore'))
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                Restore
                              </button>
                            </div>
                          </div>

                          {backupModalMode && (
                            <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 flex flex-wrap items-center gap-2 text-xs">
                              <input
                                type="password"
                                value={backupPassword}
                                onChange={(e) => setBackupPassword(e.target.value)}
                                placeholder={
                                  backupModalMode === 'export'
                                    ? 'Set password (min 6 chars)'
                                    : 'Enter backup password'
                                }
                                className="flex-1 min-w-[180px] rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-1.5 text-xs"
                              />
                              {backupModalMode === 'export' ? (
                                <button
                                  type="button"
                                  disabled={backupBusy}
                                  onClick={() => void handleExportMazeBackup()}
                                  className="px-3.5 py-1.5 rounded-[6px] bg-[#0F5132] text-white font-semibold hover:bg-[#0B3D26] disabled:opacity-50"
                                >
                                  {backupBusy ? 'Saving...' : 'Download Backup'}
                                </button>
                              ) : (
                                <>
                                  <input
                                    ref={restoreBackupInputRef}
                                    type="file"
                                    accept=".mazebackup,application/json"
                                    onChange={handleImportMazeBackupFile}
                                    className="hidden"
                                  />
                                  <button
                                    type="button"
                                    disabled={backupBusy}
                                    onClick={() => restoreBackupInputRef.current?.click()}
                                    className="px-3.5 py-1.5 rounded-[6px] bg-[#0F5132] text-white font-semibold hover:bg-[#0B3D26] disabled:opacity-50"
                                  >
                                    {backupBusy ? 'Restoring...' : 'Choose File'}
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setBackupModalMode(null);
                                  setBackupPassword('');
                                }}
                                className="px-2.5 py-1.5 text-[#64748B] hover:text-[#0F172A] font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })()}
              </div>
            )}
          </>
        )}
      </main>

      {/* Mobile Bottom Nav (5 items, hidden when Cashier locked) */}
      {!isCashierLocked && (
        <nav
          aria-label="Business mobile navigation"
          className={`lg:hidden fixed bottom-0 inset-x-0 z-30 bg-[#FFFFFF] border-t border-[#E5E7EB] px-2 pt-1.5 safe-bottom grid ${
            isReadOnlyFinanceRole ? 'grid-cols-2' : 'grid-cols-5'
          } gap-1`}
        >
          {MOBILE_NAV_ITEMS.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                style={
                  active
                    ? {
                        backgroundColor: vertical.theme.tintBgCss,
                        color: vertical.theme.primaryHex,
                      }
                    : undefined
                }
                className={`min-h-[48px] rounded-[6px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  active ? '' : 'text-[#6B7280]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Business Modals */}
      <PosReceiptModal
        receipt={receiptData}
        saving={saving}
        etimsConfigured={etimsConfig.mode !== 'disabled'}
        onClose={() => setReceiptData(null)}
        onNotify={(msg) => onNotify(msg)}
        onFiscalize={handleFiscalizeReceipt}
        onOpenCreditNote={(rec) => setCreditNoteTarget(rec)}
        onIssueCreditNote={handleIssueCreditNote}
      />

      <CreditNoteModal
        open={Boolean(creditNoteTarget)}
        receipt={creditNoteTarget}
        existingSales={sales}
        etimsConfig={etimsConfig}
        saving={saving}
        onClose={() => setCreditNoteTarget(null)}
        onSubmit={handleSubmitCreditNote}
      />

      <EtimsSettingsModal
        open={showEtimsModal}
        config={etimsConfig}
        queue={etimsQueue}
        saving={saving}
        businessType={vertical.id}
        onClose={() => setShowEtimsModal(false)}
        onSaveConfig={handleSaveEtimsConfig}
        onInitDevice={handleInitEtimsDevice}
        onTestConnection={handleTestEtimsConnection}
        onSyncQueue={handleSyncEtimsQueue}
        onNotify={onNotify}
      />

      <PermissionsHardwareModal
        open={permissionsModalOpen}
        uid={session.uid}
        accent="green"
        mode="business"
        onClose={() => setPermissionsModalOpen(false)}
        onLocationDetected={(loc) => {
          setProfile((p) => ({
            ...p,
            county: loc.county,
            town: loc.town || townsForCounty(loc.county)[0] || p.town,
          }));
        }}
      />

      <DarajaSetupWizardModal
        open={darajaModalOpen}
        config={darajaConfig}
        shopName={profile.shop_name || session.username}
        saving={saving}
        onClose={() => setDarajaModalOpen(false)}
        onSaveConfig={handleSaveDarajaConfig}
        onNotify={onNotify}
      />

      <CustomerQrDisplayModal
        open={qrDisplayModalOpen}
        shopName={profile.shop_name || session.username}
        shortcode={darajaConfig.shortcode || profile.mpesa_till_or_paybill}
        shortcodeType={darajaConfig.shortcode_type}
        amount={saleDraftTotal}
        providerLabel={salePaymentProvider || walletProviderPreset}
        reference={salePaymentReference.trim() || undefined}
        qrCodeBase64={posQrResult?.qr_code_base64}
        staticQrImageUrl={darajaConfig.static_qr_image_url}
        qrPayload={
          posQrResult?.qr_payload ||
          buildPaymentQrPayload(saleDraftTotal, salePaymentReference)
        }
        isOnline={isOnline}
        verifiedTx={c2bVerifiedLock}
        onClose={() => setQrDisplayModalOpen(false)}
        onRefreshCheck={() => void fetchUnclaimedC2bPool(true)}
        onNotify={onNotify}
      />

      <CardEcrSetupModal
        open={cardEcrModalOpen}
        config={cardEcrConfig}
        saving={saving}
        onClose={() => setCardEcrModalOpen(false)}
        onSaveConfig={handleSaveCardEcrConfig}
        onNotify={onNotify}
      />

      <StaffManagerModal
        open={staffModalOpen}
        staff={staff}
        saving={saving}
        entitlements={effectiveEntitlements}
        onGoToPlans={() => {
          setStaffModalOpen(false);
          setTab('more');
        }}
        onClose={() => setStaffModalOpen(false)}
        onSaveStaff={handleSaveStaff}
        onLockToCashier={(member) => {
          setStaffModalOpen(false);
          if (member.role === 'cashier') {
            setActiveCashier(member);
            setTab('sales');
            onNotify(`Counter locked to Cashier: ${member.name}`);
          } else {
            setActiveCashier(null);
            onNotify(`Manager ${member.name} has full counter access`);
          }
        }}
      />

      <BranchStaffRoleManager
        open={orgRbacModalOpen}
        businessId={session.uid}
        businessName={profile.shop_name || session.username}
        staff={staff}
        token={session.token}
        onClose={() => setOrgRbacModalOpen(false)}
        onNotify={onNotify}
      />

      <GovernanceCenterModal
        open={govModalOpen}
        initialTab={govModalTab}
        businessId={session.uid}
        actorUid={activeCashier?.id || session.uid}
        actorName={activeCashier ? `${activeCashier.name} (${activeCashier.role})` : session.username}
        staffHeaders={
          activeCashier
            ? { staffId: activeCashier.id, staffRole: activeCashier.role }
            : undefined
        }
        token={session.token}
        onClose={() => setGovModalOpen(false)}
        onNotify={onNotify}
        onApprovalsUpdated={setPendingApprovalCount}
        onApplyApprovedAction={(apr: ApprovalRecord) => {
          setActiveApprovalId(apr.id);
          setGovModalOpen(false);
          onNotify(`Attached approval ${apr.id} — retry your ${apr.entity_type} submission now.`);
        }}
      />

      <TenantStorageModal
        open={storageModalOpen}
        sessionToken={session.token}
        businessId={session.uid}
        staffHeaders={
          activeCashier
            ? { staffId: activeCashier.id, staffRole: activeCashier.role }
            : undefined
        }
        onClose={() => setStorageModalOpen(false)}
        onNotify={onNotify}
      />

      <ItemModelModal
        open={itemModelModalState.open}
        sessionToken={session.token}
        verticalLabel={vertical.shortLabel}
        capabilities={vertical.capabilities}
        skus={skus}
        initialSkuId={itemModelModalState.skuId}
        initialTab={itemModelModalState.tab}
        catalogBySku={itemModelBySku}
        onClose={() => setItemModelModalState({ open: false, skuId: null, tab: 'units' })}
        onCatalogUpdated={refreshItemModelCatalog}
        onNotify={onNotify}
      />

      {v2SyncModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#111827]/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Normalized Sync v2 Upgrade"
        >
          <div className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Normalized Sync (v2)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Migrate SKUs, stock, sales, restocks, and B2B orders to delta-synced D1 tables.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setV2SyncModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Current Sync Mode</span>
                <span className="font-semibold text-slate-900">
                  {v2SyncEnabled ? 'v2 Delta Tables' : 'v1 Snapshot Mode'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Tables Backfilled</span>
                <span className="font-semibold text-slate-900">
                  {v2UpgradedToTables ? 'Yes' : 'Not yet verified'}
                </span>
              </div>
              {v2UpgradeProgress && (
                <p className="text-[11px] text-emerald-700 font-medium pt-1">
                  {v2UpgradeProgress.message}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {v2UpgradedToTables && (
                <button
                  type="button"
                  disabled={v2UpgradeBusy}
                  onClick={() => {
                    const next = !v2SyncEnabled;
                    setV2BusinessSyncEnabled(session.uid, next);
                    setV2SyncEnabledState(next);
                    onNotify(
                      next
                        ? 'Enabled v2 delta table sync for this business'
                        : 'Switched back to v1 snapshot sync'
                    );
                    void loadState();
                  }}
                  className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {v2SyncEnabled ? 'Use v1 Fallback' : 'Enable v2 Sync'}
                </button>
              )}
              <button
                type="button"
                disabled={v2UpgradeBusy || !isOnline}
                onClick={() => {
                  setV2UpgradeBusy(true);
                  setV2UpgradeProgress({
                    step: 'checking_status',
                    message: 'Starting normalized table upgrade…',
                  });
                  void upgradeBusinessStateToTables(session.token, {
                    businessId: session.uid,
                    onProgress: (step) => setV2UpgradeProgress(step),
                  })
                    .then((res) => {
                      setV2UpgradedToTables(true);
                      setV2SyncEnabledState(isV2BusinessSyncEnabled(session.uid));
                      onNotify(
                        res.already_upgraded
                          ? 'Normalized tables synced & v2 delta mode active'
                          : 'Upgraded business state to normalized D1 tables (v2)'
                      );
                      void loadState();
                    })
                    .catch((err) => {
                      onNotify(
                        err instanceof Error ? err.message : 'Normalized table upgrade failed',
                        'err'
                      );
                    })
                    .finally(() => setV2UpgradeBusy(false));
                }}
                className="ml-auto px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white text-xs font-semibold"
              >
                {v2UpgradeBusy
                  ? 'Upgrading…'
                  : v2UpgradedToTables
                    ? 'Re-verify & Resync Tables'
                    : 'Upgrade to Normalized Sync (v2)'}
              </button>
            </div>
          </div>
        </div>
      )}

      <PinSwitchModal
        open={pinModalOpen}
        isLocked={isCashierLocked}
        activeCashierName={activeCashier?.name}
        onClose={() => setPinModalOpen(false)}
        onVerify={handleVerifyPin}
      />

      <EditSaleModal
        sale={editingSale}
        saving={saving}
        onClose={() => setEditingSale(null)}
        onSave={handleSaveSaleEdit}
      />

      {repaySaleTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#111827]/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Record Customer Credit Payment"
        >
          <form
            onSubmit={handleSubmitCreditRepayment}
            className="bg-[#FFFFFF] rounded-[8px] border border-[#E5E7EB] max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Record Credit Payment
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {repaySaleTarget.customer_name || 'Customer'}
                  {repaySaleTarget.receipt_no ? ` · ${repaySaleTarget.receipt_no}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRepaySaleTarget(null)}
                aria-label="Close credit repayment dialog"
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Repayment Amount (KES)
                </label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  required
                  value={repayAmount}
                  onChange={(e) => setRepayAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Settlement Tender
                </label>
                <select
                  aria-label="Repayment tender method"
                  value={repayMethod}
                  onChange={(e) =>
                    setRepayMethod(e.target.value as 'cash' | 'mpesa' | 'bank_transfer')
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="mpesa">M-Pesa (05)</option>
                  <option value="cash">Cash (01)</option>
                  <option value="bank_transfer">Bank Transfer / PesaLink (06)</option>
                </select>
              </div>
              {repayMethod !== 'cash' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Transaction Reference (M-Pesa / PesaLink)
                  </label>
                  <input
                    type="text"
                    value={repayRef}
                    onChange={(e) => setRepayRef(e.target.value.toUpperCase())}
                    placeholder="e.g. SLK92A11B0 or FT26001"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono uppercase text-xs"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Note (Optional)
                </label>
                <input
                  type="text"
                  value={repayNote}
                  onChange={(e) => setRepayNote(e.target.value)}
                  placeholder="Partial payment or invoice settlement note"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setRepaySaleTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-[#2EAB48] text-white text-xs font-bold hover:bg-[#248F3B] disabled:opacity-60"
              >
                {saving ? 'Recording...' : 'Save Credit Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      <EditRestockModal
        restock={editingRestock}
        saving={saving}
        onClose={() => setEditingRestock(null)}
        onSave={handleSaveRestockEdit}
      />

      {/* POS & Store Database Sync Modal */}
      {posModalOpen && !isCashierLocked && (
        <div
          className="fixed inset-0 z-50 bg-[#111827]/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="POS and Store Database Sync"
        >
          <div className="bg-[#FFFFFF] rounded-[8px] border border-[#E5E7EB] max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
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
                aria-label="Close POS sync modal"
                className="p-2 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-[#ECF9F0] border border-[#BCE6C6] p-4 space-y-3">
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold min-h-[38px]"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {pos.configured ? 'Rotate Store API Key' : 'Generate Store API Key'}
                </button>
              </div>

              {revealedPosKey && (
                <div className="rounded-lg bg-white border border-[#BCE6C6] p-3 space-y-1.5">
                  <p className="text-[11px] font-bold text-[#248F3B]">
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
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* ERP / POS Plug-in & Scheduled Read-Only Batch Sync Cadence */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase text-slate-800">
                    ERP Plug-In &amp; Read-Only Batch Sync Cadence
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Recommended: push read-only catalog batches every 15–30 minutes instead of hooking into live checkout tills.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBriefModalOpen(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                >
                  <FileText className="w-3.5 h-3.5 text-[#2EAB48]" />
                  Architecture Brief
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    ERP / POS Vendor Connector
                  </label>
                  <select
                    value={profile.erp_connector_type || 'custom_rest'}
                    onChange={(e) =>
                      setProfile((p) => ({
                        ...p,
                        erp_connector_type: e.target.value as ErpConnectorType,
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                  >
                    <option value="custom_rest">Custom Read-Only REST / CSV</option>
                    <option value="odoo">Odoo ERP Plug-in</option>
                    <option value="erpnext">ERPNext / Frappe Connector</option>
                    <option value="ms_dynamics">Microsoft Dynamics 365 / NAV</option>
                    <option value="ipay_pesapal">iPay / PesaPal POS Integration</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Batch Sync Interval
                  </label>
                  <select
                    value={String(profile.batch_sync_interval_min ?? 30)}
                    onChange={(e) =>
                      setProfile((p) => ({
                        ...p,
                        batch_sync_interval_min: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                  >
                    <option value="15">Every 15 Minutes (Read-Only Batch)</option>
                    <option value="30">Every 30 Minutes (Recommended Default)</option>
                    <option value="60">Every 60 Minutes (Low Bandwidth)</option>
                    <option value="0">Manual CSV / Webhook Only</option>
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-slate-600">
                  <strong>E2EE Isolation:</strong> Cost prices &amp; private ledgers stay encrypted; only public availability is cached.
                </p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() =>
                    void handleSaveProfileControls(
                      {
                        erp_connector_type: profile.erp_connector_type || 'custom_rest',
                        batch_sync_interval_min: profile.batch_sync_interval_min ?? 30,
                      },
                      'ERP connector & read-only batch cadence saved'
                    )
                  }
                  className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                >
                  Save Connector Policy
                </button>
              </div>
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
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold cursor-pointer hover:bg-slate-50">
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
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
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
                            ? 'bg-[#ECF9F0] text-[#248F3B]'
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

      {/* Modal: Publish Event & Seats (Events & Planners) */}
      {eventPublishModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#111827]/60 flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Publish Event and Seat Capacity"
        >
          <div className="bg-[#FFFFFF] rounded-[8px] w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden border border-[#E5E7EB]">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between bg-[#FFFFFF] shrink-0">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <CalendarDays className="w-4 h-4 text-[#C026D3]" />
                  Publish Event &amp; Seat Capacity
                </h2>
                <p className="text-xs text-slate-500">
                  Publishes to Maze® Calendar &amp; Community Planner with live remaining seats.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEventPublishModalOpen(false)}
                aria-label="Close publish event modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePublishEvent} className="p-5 overflow-y-auto space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Event Title *</label>
                <input
                  required
                  value={eventPublishForm.title}
                  onChange={(e) => setEventPublishForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="e.g. Nairobi Sunset Groove & Grill"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Planner Category</label>
                  <select
                    value={eventPublishForm.category}
                    onChange={(e) =>
                      setEventPublishForm((f) => ({ ...f, category: e.target.value as EventCategory }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="Music & Culture">Music &amp; Culture</option>
                    <option value="Market & Pop-Up">Market &amp; Pop-Up</option>
                    <option value="Tech & Business">Tech &amp; Business</option>
                    <option value="Sports & Fitness">Sports &amp; Fitness</option>
                    <option value="Community & Charity">Community &amp; Charity</option>
                    <option value="Family & Church">Family &amp; Church</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Event Type</label>
                  <input
                    value={eventPublishForm.event_type}
                    onChange={(e) => setEventPublishForm((f) => ({ ...f, event_type: e.target.value }))}
                    placeholder="e.g. Concert, Wedding, Conference, Brunch"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Total Seats</label>
                  <input
                    type="number"
                    min="0"
                    value={eventPublishForm.total_seats}
                    onChange={(e) => setEventPublishForm((f) => ({ ...f, total_seats: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Ticket Fee (KES)</label>
                  <input
                    type="number"
                    min="0"
                    value={eventPublishForm.entry_fee_kes}
                    onChange={(e) =>
                      setEventPublishForm((f) => ({ ...f, entry_fee_kes: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Dress Code</label>
                  <input
                    value={eventPublishForm.dress_code}
                    onChange={(e) => setEventPublishForm((f) => ({ ...f, dress_code: e.target.value }))}
                    placeholder="e.g. All White / Smart"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              {Number(eventPublishForm.total_seats || 0) > 0 &&
                Number(eventPublishForm.entry_fee_kes || 0) > 0 && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-emerald-950">
                    <span className="font-semibold">
                      Estimated Earnings ({Math.round(Number(eventPublishForm.total_seats))} seats ×{' '}
                      {formatMoney(Math.round(Number(eventPublishForm.entry_fee_kes)))})
                    </span>
                    <strong className="text-sm font-extrabold text-emerald-700 tabular-nums">
                      {formatMoney(
                        Math.max(0, Math.round(Number(eventPublishForm.total_seats))) *
                          Math.max(0, Math.round(Number(eventPublishForm.entry_fee_kes)))
                      )}
                    </strong>
                  </div>
                )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={eventPublishForm.event_date}
                    onChange={(e) => setEventPublishForm((f) => ({ ...f, event_date: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Start Time</label>
                  <input
                    type="time"
                    value={eventPublishForm.event_time}
                    onChange={(e) => setEventPublishForm((f) => ({ ...f, event_time: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">County</label>
                  <select
                    value={eventPublishForm.county}
                    onChange={(e) => setEventPublishForm((f) => ({ ...f, county: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {KENYA_COUNTIES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Venue / Grounds *</label>
                  <input
                    required
                    value={eventPublishForm.venue}
                    onChange={(e) => setEventPublishForm((f) => ({ ...f, venue: e.target.value }))}
                    placeholder="e.g. Carnivore Gardens / KICC"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Organizer</label>
                  <input
                    value={eventPublishForm.organizer_name}
                    onChange={(e) =>
                      setEventPublishForm((f) => ({ ...f, organizer_name: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Highlights / Schedule</label>
                <textarea
                  rows={2}
                  value={eventPublishForm.description}
                  onChange={(e) => setEventPublishForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="Gates open, headliners, VIP perks..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEventPublishModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{ background: vertical.theme.primaryHex }}
                  className="px-4 py-2 rounded-xl font-bold text-white disabled:opacity-60"
                >
                  {saving ? 'Publishing...' : 'Publish Event & Seats'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Log Sold Tickets (Events & Planners) */}
      {eventTicketsModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#111827]/60 flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Log Sold Tickets"
        >
          <div className="bg-[#FFFFFF] rounded-[8px] w-full max-w-md overflow-hidden border border-[#E5E7EB]">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between bg-[#FFFFFF]">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Ticket className="w-4 h-4 text-[#C026D3]" />
                Log Sold Event Tickets
              </h2>
              <button
                type="button"
                onClick={() => setEventTicketsModalOpen(false)}
                aria-label="Close ticket modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEventTickets} className="p-5 space-y-3.5 text-xs">
              {ownedEvents.length === 0 ? (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-900 space-y-2">
                  <p className="font-semibold">No published events found under your account yet.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setEventTicketsModalOpen(false);
                      setEventPublishModalOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#C026D3] text-white font-bold"
                  >
                    + Publish Event &amp; Seats First
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Select Event</label>
                    <select
                      value={eventTicketsForm.eventId}
                      onChange={(e) => {
                        const found = ownedEvents.find((ev) => ev.id === e.target.value);
                        setEventTicketsForm({
                          eventId: e.target.value,
                          tickets_sold: String(found?.tickets_sold || 0),
                        });
                      }}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      {ownedEvents.map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          {ev.title} ({ev.event_date})
                        </option>
                      ))}
                    </select>
                  </div>

                  {(() => {
                    const selected = ownedEvents.find((ev) => ev.id === eventTicketsForm.eventId);
                    const cap = Number(selected?.total_seats || 0);
                    const sold = Math.max(0, Math.round(Number(eventTicketsForm.tickets_sold) || 0));
                    const fee = Math.max(0, Number(selected?.entry_fee_kes || 0));
                    return (
                      <>
                        {cap > 0 && (
                          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center justify-between">
                            <span className="font-medium text-slate-600">Remaining Slots</span>
                            <strong className="text-slate-900 tabular-nums">
                              {Math.max(0, cap - sold)} left / {cap} seats
                            </strong>
                          </div>
                        )}
                        <div>
                          <label className="block font-semibold text-slate-700 mb-1">
                            Total Tickets Sold {cap > 0 ? `(Max ${cap})` : ''}
                          </label>
                          <input
                            type="number"
                            min="0"
                            max={cap > 0 ? cap : undefined}
                            value={eventTicketsForm.tickets_sold}
                            onChange={(e) =>
                              setEventTicketsForm((f) => ({ ...f, tickets_sold: e.target.value }))
                            }
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums"
                          />
                        </div>
                        {fee > 0 && (
                          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-center justify-between text-emerald-900">
                            <span className="font-semibold">Ticket Revenue Collected</span>
                            <strong className="font-bold tabular-nums">{formatMoney(sold * fee)}</strong>
                          </div>
                        )}
                      </>
                    );
                  })()}

                  <div className="pt-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEventTicketsModalOpen(false)}
                      className="px-4 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      style={{ background: vertical.theme.primaryHex }}
                      className="px-4 py-2 rounded-xl font-bold text-white disabled:opacity-60"
                    >
                      {saving ? 'Updating...' : 'Update Sold Tickets'}
                    </button>
                  </div>
                </>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Modal: Event Setup Cost (Events & Planners — does NOT add to sellable SKUs) */}
      {eventCostModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#111827]/60 flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Log Event Setup Cost"
        >
          <div className="bg-[#FFFFFF] rounded-[8px] w-full max-w-md overflow-hidden border border-[#E5E7EB]">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between bg-[#FFFFFF]">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">Log Event Setup Cost</h2>
                <p className="text-xs text-slate-500">
                  Logs crew, DJ, MC, decor &amp; venue expenses without adding retail SKUs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEventCostModalOpen(false)}
                aria-label="Close setup cost modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEventCost} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Expense / Crew Item *
                </label>
                <input
                  required
                  value={eventCostForm.item_name}
                  onChange={(e) => setEventCostForm((f) => ({ ...f, item_name: e.target.value }))}
                  placeholder="e.g. DJ & Sound Crew, Floral Arch, Venue Security"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Payee / Supplier</label>
                  <input
                    value={eventCostForm.supplier}
                    onChange={(e) => setEventCostForm((f) => ({ ...f, supplier: e.target.value }))}
                    placeholder="e.g. SoundWave Crew"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Cost Amount (KES) *</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={eventCostForm.unit_cost}
                    onChange={(e) => setEventCostForm((f) => ({ ...f, unit_cost: e.target.value }))}
                    placeholder="15000"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    value={eventCostForm.date}
                    onChange={(e) => setEventCostForm((f) => ({ ...f, date: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Payment Status</label>
                  <select
                    value={eventCostForm.payment_status}
                    onChange={(e) =>
                      setEventCostForm((f) => ({
                        ...f,
                        payment_status: e.target.value as 'paid' | 'credit',
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    <option value="paid">Paid (Cash / M-Pesa)</option>
                    <option value="credit">Unpaid / Balance Due</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Notes</label>
                <input
                  value={eventCostForm.note}
                  onChange={(e) => setEventCostForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="Optional event reference or receipt no."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEventCostModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{ background: vertical.theme.primaryHex }}
                  className="px-4 py-2 rounded-xl font-bold text-white disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Setup Cost'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Route & Seats (Travelling & Transport) */}
      {transportRouteModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#111827]/60 flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Add Transport Route and Seats"
        >
          <div className="bg-[#FFFFFF] rounded-[8px] w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden border border-[#E5E7EB]">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between bg-[#FFFFFF] shrink-0">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Truck className="w-4 h-4 text-[#0284C7]" />
                  Add Route &amp; Live Seat Availability
                </h2>
                <p className="text-xs text-slate-500">
                  Publishes your SACCO/company name, corridor, fare, est. duration &amp; open seats to Vendor Market.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransportRouteModalOpen(false)}
                aria-label="Close route modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTransportRoute} className="p-5 overflow-y-auto space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">SACCO / Company Name *</label>
                  <input
                    required
                    value={transportRouteForm.sacco_name}
                    onChange={(e) =>
                      setTransportRouteForm((f) => ({ ...f, sacco_name: e.target.value }))
                    }
                    placeholder="e.g. Mololine / 2NK / Super Metro"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Vehicle Class</label>
                  <input
                    value={transportRouteForm.vehicle_class}
                    onChange={(e) =>
                      setTransportRouteForm((f) => ({ ...f, vehicle_class: e.target.value }))
                    }
                    placeholder="e.g. 14-Seater VIP Shuttle / 45-Seater Coach"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Route Corridor *</label>
                <input
                  required
                  value={transportRouteForm.route_corridor}
                  onChange={(e) =>
                    setTransportRouteForm((f) => ({ ...f, route_corridor: e.target.value }))
                  }
                  placeholder="e.g. Nairobi CBD -> Nakuru Stage"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Total Seats</label>
                  <input
                    type="number"
                    min="1"
                    value={transportRouteForm.seats_total}
                    onChange={(e) =>
                      setTransportRouteForm((f) => ({ ...f, seats_total: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Booked Seats</label>
                  <input
                    type="number"
                    min="0"
                    value={transportRouteForm.seats_booked}
                    onChange={(e) =>
                      setTransportRouteForm((f) => ({ ...f, seats_booked: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Fare / Seat (KES)</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={transportRouteForm.fare_kes}
                    onChange={(e) =>
                      setTransportRouteForm((f) => ({ ...f, fare_kes: e.target.value }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Est. Duration</label>
                  <input
                    value={transportRouteForm.est_duration}
                    onChange={(e) =>
                      setTransportRouteForm((f) => ({ ...f, est_duration: e.target.value }))
                    }
                    placeholder="e.g. 3h 15m"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Departure Time</label>
                  <input
                    value={transportRouteForm.departure_time}
                    onChange={(e) =>
                      setTransportRouteForm((f) => ({ ...f, departure_time: e.target.value }))
                    }
                    placeholder="07:30"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Boarding Stage</label>
                  <input
                    value={transportRouteForm.boarding_stage}
                    onChange={(e) =>
                      setTransportRouteForm((f) => ({ ...f, boarding_stage: e.target.value }))
                    }
                    placeholder="e.g. Tea Room / Koja"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 flex items-center justify-between text-sky-900">
                <span className="font-semibold">Live Open Seats Published</span>
                <strong className="font-extrabold tabular-nums">
                  {Math.max(
                    0,
                    Math.max(1, Number(transportRouteForm.seats_total || 14)) -
                      Math.max(0, Number(transportRouteForm.seats_booked || 0))
                  )}{' '}
                  / {Math.max(1, Number(transportRouteForm.seats_total || 14))} seats left
                </strong>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTransportRouteModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{ background: vertical.theme.primaryHex }}
                  className="px-4 py-2 rounded-xl font-bold text-white disabled:opacity-60"
                >
                  {saving ? 'Publishing...' : 'Publish Route & Seats'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <BarcodeScannerModal
        open={barcodeScannerState.open}
        accent="green"
        title={
          barcodeScannerState.target === 'pos'
            ? instantDeductOnScan
              ? 'Scan Barcode (Instant 1-Unit Sale)'
              : 'Scan Barcode for POS Cart'
            : 'Scan SKU Barcode'
        }
        subtitle={
          barcodeScannerState.target === 'pos'
            ? 'Scan a product barcode to match your store SKU and add or deduct stock.'
            : 'Scan an EAN-13, UPC, or Code-128 barcode to link your SKU and auto-suggest product details.'
        }
        onClose={() => setBarcodeScannerState((prev) => ({ ...prev, open: false }))}
        onDetected={handleDetectedBarcode}
      />

      <PartnerBriefModal
        open={briefModalOpen}
        shopName={profile.shop_name || session.username}
        profile={profile}
        pricing={platformPricing}
        discountPct={effectiveEntitlements.discount_pct}
        isFoundingPartner={
          effectiveEntitlements.discount_pct > 0 ||
          Boolean(subscriptionOverride?.lifetime_founding) ||
          effectiveEntitlements.comped
        }
        lifetimeFounding={Boolean(subscriptionOverride?.lifetime_founding)}
        onClose={() => setBriefModalOpen(false)}
        onNotify={(msg) => onNotify(msg)}
      />

      <WholesaleDeskPanel
        open={wholesaleDeskState.open}
        initialTab={wholesaleDeskState.tab}
        uid={session.uid}
        skus={skus}
        sales={sales}
        onClose={() => setWholesaleDeskState((prev) => ({ ...prev, open: false }))}
        onLoadQuoteToPos={(payload) => {
          setSaleRows([
            {
              localId: makeLocalId(),
              sku_id: payload.sku.id,
              qty: String(payload.qtyCases),
              unit_price: String(payload.discountedCasePrice),
              note: payload.note,
            },
          ]);
          if (payload.paymentMethod) {
            setSalePaymentMethod(payload.paymentMethod);
          }
          if (payload.buyerName !== undefined) {
            setCreditCustomer(payload.buyerName);
          }
          if (payload.buyerPhone !== undefined) {
            setCreditCustomerPhone(payload.buyerPhone);
          }
          if (payload.buyerKraPin !== undefined) {
            setSaleCustomerKraPin(payload.buyerKraPin);
          }
          setTab('sales');
          onNotify(
            `Loaded ${payload.qtyCases} ${payload.sku.unit || 'carton'}(s) of ${payload.sku.name} into B2B POS.`
          );
        }}
        onOpenLedgerFilter={(filter) => {
          setLedgerFilter(filter);
          setTab('sales');
        }}
        onNotify={onNotify}
      />

      <ShiftControlModal
        open={Boolean(shiftModalMode)}
        mode={shiftModalMode || 'open'}
        activeShift={activeShift}
        shiftMovements={shiftMovements}
        closedZReport={justClosedZReport}
        shopName={profile.shop_name || session.username}
        kraPin={etimsConfig.tin || profile.kra_pin || undefined}
        dvcSrlNo={etimsConfig.dvc_srl_no}
        bhfId={etimsConfig.bhf_id}
        location={[profile.exact_location, profile.town, profile.county]
          .filter(Boolean)
          .join(', ')}
        operatorName={activeCashier ? activeCashier.name : session.username}
        hideProfit={isCashierLocked}
        saving={saving}
        onChangeMode={(m) => setShiftModalMode(m)}
        onClose={() => {
          setShiftModalMode(null);
          setJustClosedZReport(null);
        }}
        onOpenShift={handleOpenRegisterShift}
        onRecordMovement={handleRecordShiftMovement}
        onBlindCloseShift={handleBlindCloseShift}
        onNotify={(msg) => onNotify(msg)}
      />
      {restockOrderModalListing && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[8px] bg-[#FFFFFF] border border-[#E5E7EB] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between gap-3 bg-[#F6F6F4]">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#0F5132]">
                  Direct B2B Purchase Order
                </p>
                <h3 className="text-base font-semibold text-[#111827] truncate">
                  Order Restock: {restockOrderModalListing.product}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRestockOrderModalListing(null)}
                aria-label="Close restock order modal"
                className="p-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-[#6B7280] hover:text-[#111827]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitB2bRestockOrder} className="p-5 space-y-4 text-xs">
              <div className="rounded-[6px] border border-[#E5E7EB] bg-[#F6F6F4] p-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#111827] text-sm">
                    {restockOrderModalListing.shop_name || restockOrderModalListing.vendor_username}
                  </span>
                  <span className="font-mono font-semibold text-[#0F5132] tabular-nums text-sm">
                    {formatMoney(
                      restockOrderModalListing.promo_price || restockOrderModalListing.price
                    )}{' '}
                    / {restockOrderModalListing.unit || 'carton'}
                  </span>
                </div>
                <p className="text-[#6B7280]">
                  {restockOrderModalListing.exact_location}, {restockOrderModalListing.town},{' '}
                  {restockOrderModalListing.county}
                  {restockOrderModalListing.custom_fields?.units_per_case
                    ? ` · Pack: ${restockOrderModalListing.custom_fields.units_per_case}`
                    : ''}
                  {restockOrderModalListing.custom_fields?.min_order_qty
                    ? ` · MOQ: ${restockOrderModalListing.custom_fields.min_order_qty}`
                    : ''}
                </p>
              </div>

              <div className="rounded-[6px] border border-[#FED7AA] bg-[#FFF7ED] px-3.5 py-2.5 text-[#9A3412] leading-snug">
                <strong>Zero-Custody Direct Payment:</strong> Maze® does not hold funds or act as a payment middleman. You settle payment directly with the wholesaler via their M-Pesa Till/Paybill, Bank Transfer, or Cash on Delivery.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#111827] mb-1">
                    Order Quantity ({restockOrderModalListing.unit || 'cartons'}) *
                  </label>
                  <input
                    type="number"
                    min={parseLeadingPositiveNumber(
                      restockOrderModalListing.custom_fields?.min_order_qty,
                      1
                    )}
                    step="0.01"
                    required
                    value={restockOrderQty}
                    onChange={(e) => setRestockOrderQty(e.target.value)}
                    className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-sm font-mono font-semibold tabular-nums min-h-[40px]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#111827] mb-1">
                    Fulfillment Preference
                  </label>
                  <select
                    value={restockOrderFulfillment}
                    onChange={(e) => setRestockOrderFulfillment(e.target.value)}
                    className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-sm min-h-[40px]"
                  >
                    <option value="Depot Pickup">Depot Pickup</option>
                    <option value="Wholesaler Van Delivery">Wholesaler Van Delivery</option>
                    <option value="Courier / Lorry Dispatch">Courier / Lorry Dispatch</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-[#111827] mb-1">
                  Planned Direct Settlement Terms
                </label>
                <select
                  value={restockOrderPaymentStatus}
                  onChange={(e) =>
                    setRestockOrderPaymentStatus(e.target.value as 'paid' | 'credit')
                  }
                  className="w-full rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-sm min-h-[40px]"
                >
                  <option value="credit">Direct Supplier Credit / Pay on Delivery (AP 2010)</option>
                  <option value="paid">Direct M-Pesa / Bank / Cash on Order (1010)</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-[#111827] mb-1">
                  Delivery Instructions / Note (optional)
                </label>
                <input
                  type="text"
                  value={restockOrderNotes}
                  onChange={(e) => setRestockOrderNotes(e.target.value)}
                  placeholder="e.g. Call 07XX before offloading at back gate"
                  className="w-full rounded-[6px] border border-[#E5E7EB] px-3 py-2 text-xs min-h-[38px]"
                />
              </div>

              <div className="rounded-[6px] bg-[#F6F6F4] border border-[#E5E7EB] px-3.5 py-2.5 flex items-center justify-between">
                <span className="font-medium text-[#6B7280]">Estimated PO Total</span>
                <strong className="text-base font-mono font-semibold text-[#111827] tabular-nums">
                  {formatMoney(
                    Math.max(0, Number(restockOrderQty || 0)) *
                      Math.max(
                        0,
                        Number(
                          restockOrderModalListing.promo_price ||
                            restockOrderModalListing.price ||
                            0
                        )
                      )
                  )}
                </strong>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRestockOrderModalListing(null)}
                  className="px-4 py-2 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] font-medium text-[#111827]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold disabled:opacity-60"
                >
                  <Check className="w-3.5 h-3.5" />
                  {saving ? 'Sending PO...' : 'Send Restock Order (PO)'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
