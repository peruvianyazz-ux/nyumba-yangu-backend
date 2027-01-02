import { canManageRole, canIssueCredentials, isAssignableRole } from '../src/shared/orgRbac/assignableRoles.ts';
import { importWaiverKey, reserveImportRows } from './modules/_shared/usageMeter.ts';
import { belowListMinor, canApprove, checkTillApproval, createGrant, isTillAction, listApprovalSettings, saveApprovalSetting } from './modules/approvals/service.ts';
import { contractEnded, parseContractEnd } from '../src/shared/staffContract.ts';
import { assignProductCodes, numberFromCounter } from '../src/shared/productCodes.ts';
import { isLogoDataUrl, parseColors, parseDetails } from '../src/shared/orgRegistry/branding.ts';
import { firstWithSessionScope, staffTokenState } from './modules/_shared/sessionScope.ts';
import { moveToRecord, moveToRows } from './modules/rowStore/move.ts';
import { commitSale, productNameKey, readRowChanges, readSaleContext, type RowCursors, type SaleContext, type SaleLookup } from './modules/rowStore/salesStore.ts';
import { validateShopperIdentity } from '../src/shared/shopperIdentity.ts';
import { attachListingRatings } from './modules/marketplaceReviews/routes.ts';
import { attachShelfCategories, mallFacets, shelfCategories, shelfListingRows } from './modules/taxonomy/productRoutes.ts';
import { deflate, inflate } from 'pako';
import {
  Argon2BusyError,
  dummyPasswordCheck,
  hashPasswordArgon2id,
  verifyPasswordHash,
  constantTimeEqualText,
} from '../src/shared/passwordHash.ts';
import { buildCanonicalProductKey } from '../src/shared/canonicalProduct.ts';
import {
  buildSpecsFromCustomFields,
  normalizeBusinessVerticalId,
} from '../src/shared/businessVerticals.ts';
import { verifyFirebaseIdToken } from '../src/shared/firebaseVerify.ts';
import { sanitizeCustomFields, sanitizeProductPhotoDataUrl } from '../src/lib/imageCompression.ts';
import { getCatalogUniverseStats, searchKenyaCatalog500k } from '../src/shared/kenyaCatalog500k.ts';
import { isValidKenyanCounty } from '../src/shared/kenyaLocations.ts';
import { estimateKenyaCorridorFare, searchKenyaRoutes } from '../src/shared/kenyaTransportRoutes.ts';
import { isPitchRecordId } from '../src/shared/pitchSeedData.ts';
import {
  assertTestAccountEnabledForAuth,
  assertTestAccountProductionActivated,
  buildTestAccountSpecs,
  isTestAccountUid,
  isTestAccountUsername,
  TEST_ACCOUNT_COUNT,
  type TestAccountsStatusResponse,
} from '../src/shared/testAccounts.ts';
import {
  assertTestAccountProvisioningAllowed,
  assertTestAccountsAllowed,
  classifyRuntimeEnvironment,
  isCorsOriginAllowed,
  isEnvironmentConfigError,
  isSecuritySecretError,
  isTestAccountsDisabledError,
  resolveSecretWithKvFallback,
  type RuntimeEnvironmentInput,
} from '../src/shared/runtimeEnv.ts';
import {
  SchemaNotReadyError,
  isSchemaNotReadyError,
  isStrictSchemaEnvironment,
  verifyExtendedSchemaReady,
} from './modules/_shared/schemaReadiness.ts';
import {
  makeSafeFallbackUsername,
  validateUsernamePolicy,
} from '../src/shared/usernamePolicy.ts';
import {
  computeBufferedPublicUnits,
  computeCashDenominationsTotal,
  isAdLive,
  optimizeConsumerBasket,
  sanitizeAuditEventsInput,
  sanitizeDenominations,
  shouldSkipRelativeListingWrite,
  sortLiveAds,
  summarizeBusiness,
  summarizeElaborateZReport,
  summarizeShiftPayments,
} from '../src/shared/summaryCore.ts';
import {
  applyChanges,
  defaultPolicies,
  emptyHouseholdData,
  getAdTierSpec,
  LISTS,
  MARKET_MAX_ENTRIES,
  MAX_ADS,
  mergeStoredPolicies,
  normalizeAd,
  normalizeMarketEntry,
  normalizePlatformPricing,
  normalizePolicies,
  normalizeSubscriptionTierId,
  resolveAdTierSpec,
  resolveEventBoostPricing,
  resolveLiveDownloadUrl,
  resolveSubscriptionTierSpec,
  SEP,
  stripStaticProducts,
  withStaticProducts,
} from '../src/shared/syncCore.ts';
import {
  applySubscriptionDiscount,
  assertWithinSkuQuota,
  assertWithinStaffQuota,
  computeDowngradeStaffTransition,
  DEFAULT_OFFLINE_GRACE_DAYS,
  QuotaExceededError,
  resolveEffectiveBusinessEntitlements,
  tierRank,
  TRIAL_DURATION_DAYS,
} from '../src/shared/subscriptionEntitlements.ts';
import {
  doesCallbackPurposeMatchRow,
  isPlatformStkConflictError,
  listPublicPlatformStkProfiles,
  normalizeStkPurposeKey,
  queryPlatformStkStatus,
  triggerPlatformStkPush,
  upsertStoredPlatformStkProfile,
  type PlatformStkEnvFallback,
  type StoredPlatformStkProfile,
} from '../src/shared/platformStk.ts';
import { buildAdminDeepSummary, type VendorUsageSummaryInput } from '../src/shared/adminBilling.ts';
import { signOfflineLicense } from '../src/shared/offlineLicense.ts';
import { gzipDecompressJsonBase64 } from '../src/lib/compress.ts';
import {
  buildKraQrVerificationUrl,
  buildSaveTrnsSalesOsdcPayload,
  calculateEtimsLineTax,
  defaultEtimsConfig,
  effectiveTaxTypeForSku,
  getEtimsVerticalDefaults,
  getKraRefundReasonSpec,
  isValidKraPin,
  mapPaymentMethodToKraCode,
  normalizeKraRefundReasonCode,
  normalizeKraTaxType,
  resolveSplitPrimaryKraCode,
  roundHalfUp2,
} from '../src/shared/etims.ts';
import {
  decryptEtimsCmcKey,
  encryptEtimsCmcKey,
  findDuplicatePaymentReference,
  initOscuDeviceInfo,
  maskEtimsCmcKey,
  sanitizeBankSettlementStatus,
  sanitizeBankTransferRail,
  sanitizeCaptureMode,
  sanitizeCategoryTaxRules,
  sanitizePublicEtimsConfig,
  sanitizeSalePaymentMethod,
  sanitizeScheduledTaxRules,
  testOscuConnection,
  transmitOscuSalesReceipt,
} from '../src/shared/etimsCrypto.ts';
import {
  appendCallbackTokenToUrl,
  decryptDarajaSecrets,
  doesStkCallbackAmountMatch,
  encryptDarajaSecrets,
  extractCallbackTokenFromRequestUrl,
  generateCallbackToken,
  generateTenantDynamicQr,
  hashCallbackToken,
  initiateTenantStkPush,
  normalizeKenyaPhone as normalizeDarajaPhone,
  omitCallbackTokenHash,
  parseDarajaC2bWebhook,
  parseStkCallbackPayload,
  queryTenantStkStatus,
  sanitizeDarajaEnv,
  sanitizePublicDarajaConfig,
  sanitizeShortcodeType,
  verifyCallbackToken,
} from '../src/shared/darajaCrypto.ts';
import {
  decryptCardSecrets,
  defaultCardTerminals,
  encryptCardSecrets,
  initiateCloudEcrCharge,
  isPrivateOrDisallowedHost,
  normalizeUnifiedCardResult,
  queryCloudEcrChargeStatus,
  sanitizeCloudEcrProvider,
  sanitizePublicCardEcrConfig,
  sanitizeTerminalList,
  validateCloudEcrEndpointUrl,
  validateLocalBridgeUrl,
} from '../src/shared/cardEcr.ts';
import {
  hasWebhookSignatureHeaders,
  sanitizeWebhookAuthMode,
  verifyWebhookSignature,
  WEBHOOK_GRACE_SECONDS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
  WEBHOOK_TOKEN_TTL_SECONDS,
} from '../src/shared/webhookAuth.ts';
import {
  ANNOUNCEMENTS_THREAD_ID,
  type ActiveSessionInfo,
  type AdminAccountSummary,
  type AdminAuditLogEntry,
  type AdminOverviewResponse,
  type BasketTripDemandItem,
  type BusinessEntitlementSummary,
  type BusinessSubscriptionPayment,
  type C2bPoolTransaction,
  type ChatMessage,
  type ChatThreadSummary,
  type CompactBatchPayload,
  type CompactBatchSaleLine,
  type ConsumerLocationPreference,
  type DarajaEnv,
  type EncryptedFileMeta,
  type EtimsBillingSource,
  type EtimsQueueItem,
  type EtimsReceiptMetadata,
  type EtimsVendorConfig,
  type FailedStkLogEntry,
  type HouseholdData,
  type KraRefundReasonCode,
  type KraTaxTypeCode,
  type LocalEvent,
  type MarketPriceEntry,
  type MerchantCardEcrConfig,
  type MerchantDarajaConfig,
  type MpesaPaymentRecord,
  type PlatformPricingConfig,
  type PlatformStkProfile,
  type Policies,
  type PosAuditEvent,
  type PosConnectorStatus,
  type PosStkPaymentAttempt,
  type PosSyncEvent,
  type RegisterShift,
  type SaleCaptureMode,
  type SalePaymentMethod,
  type SearchableUser,
  type ShiftCashMovement,
  type ShiftCashMovementType,
  type SignedOfflineLicense,
  type SponsoredAd,
  type SponsoredAdStatus,
  type StkPaymentPurpose,
  type SubscriptionPaymentMethod,
  type SubscriptionTierId,
  type SyncChange,
  type TransportDispatchRecord,
  type BankSettlementStatus,
  type BankTransferRail,
  type CreditRepaymentRecord,
  type UnifiedCardPaymentResult,
  type VendorBankAccount,
  type VendorExpenseMode,
  type VendorListing,
  type VendorProfile,
  type VendorRestockPurchase,
  type VendorSale,
  type VendorSku,
  type VendorStaffMember,
  type VendorStaffRole,
  type VendorSubscriptionOverride,
  type AccountBalanceRollup,
  type AdminSaasExpense,
  type AffiliateAttributionRecord,
  type B2bRestockOrder,
  type B2bRestockOrderItem,
  type B2bRestockOrderStatus,
  type CoaAccount,
  type ErpCurrencyCode,
  type FixedAssetRecord,
  type JournalEntryRecord,
  type JournalLineInput,
  type MarketplaceFulfillmentMode,
  type MarketplaceOrder,
  type MarketplaceOrderPaymentMethod,
} from '../src/shared/types.ts';
import {
  applyJournalToBalances,
  buildBalancedJournalEntry,
  buildJournalForCreditNote,
  buildJournalForDeniPayment,
  buildJournalForDepreciation,
  buildJournalForPosSalesBatch,
  buildJournalForRestocksAndExpenses,
  buildStatementsFromBalances,
  computeCashRunwayForecast,
  computeDeniEclAging,
  computeStarterTasteSummary,
  computeVerticalSpecificKpis,
  computeWeightedAverageCost,
  DEFAULT_FX_RATES_TO_KES,
  periodYmFromDate,
  seedAdminSaasChartOfAccounts,
  seedChartOfAccountsForBusiness,
} from '../src/shared/erpAccounting.ts';
import {
  buildAdminSaasErpSummary,
  buildStorefrontDirectoryAndDeals,
  buildVendorOrderFromCatalog,
  generateShortCode,
  hashShopperIdentifier,
  normalizeStoreSlug,
} from '../src/shared/marketplaceErpCore.ts';
import {
  resolveAccountCodeByRole,
  resolveSystemRolesMap,
} from '../src/shared/accounting/coaTemplates.ts';
import {
  applyOnboardingCoaTemplate,
  loadBusinessCoaWithRoles,
} from './modules/accounting/coa.ts';
import {
  assertAccountingPeriodOpen,
  createAccountingPeriodGuard,
  findExistingJournalId,
  prepareBalancedJournalRecordStatements,
} from './modules/accounting/posting.ts';
import { JournalPostingError, type JournalEntryKind } from '../src/shared/accounting/posting.ts';
import { kesToMinor } from '../src/shared/migration/normalizeVendorState.ts';
import { applyCommercePublishFilterToListings } from './modules/commerce/consumerPublish.ts';
import { GuardError, requireAccountOwner, requireBusiness, requirePermission, resolveStaffActorForBusiness } from './modules/_shared/guards.ts';
import { blindCloseReceipt, blindShiftView } from './modules/_shared/blindClose.ts';
import { signStaffToken, verifyStaffToken, STAFF_TOKEN_TTL_SECONDS } from './modules/_shared/staffToken.ts';
import {
  afterCorrectPassword,
  afterWrongPassword,
  blockReason,
  COMPANY_ID_PATTERN,
  FRESH_LOCK_STATE,
  generateCompanyId,
  generatePassword,
  normaliseCompanyId,
  roleCodeFor,
  secureRandomIndex,
  type LockState,
} from './modules/_shared/companyLogin.ts';
import { checkOwnerCompanyPassword, ownerStaffId } from './modules/_shared/ownerSetup.ts';
import {
  DEFAULT_DEVICE_SESSION_HOURS,
  deviceSessionExpiresAt,
  DEVICE_SESSION_HOURS,
  isDeviceSessionHours,
  riskTierForRole,
  SESSION_IDLE_CLAUSE,
  touchSessionActivity,
  type RiskTier,
} from './modules/_shared/sessionPolicy.ts';
import { getModuleRouter } from './modules/registry.ts';
import { setIotaHost } from './modules/iota/host.ts';
import { awardLoyaltyPointsForSale } from './modules/crmSales/routes.ts';
import { appendAuditEventD1, enforceRules, ensureBusinessRulesSeeded } from './modules/governance/enforce.ts';
import { runScheduledJobsBatch } from './modules/jobs/scheduled.ts';
import {
  evaluateBusinessEntitlementsFromWorker,
  issueSignedOfflineLicenseFromEntitlements,
  loadEntitlementsCatalog,
} from './modules/entitlements/service.ts';
import type { EvaluatedBusinessEntitlements } from '../src/shared/entitlements/types.ts';

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
}

interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch?<T = Record<string, unknown>>(
    statements: D1PreparedStatement[]
  ): Promise<Array<{ success: boolean; results?: T[] }>>;
}

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface R2ObjectBodyLike {
  body: ReadableStream<Uint8Array>;
  size: number;
  httpMetadata?: { contentType?: string };
}

interface R2BucketLike {
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | null,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<{ size?: number } | null | unknown>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  delete(key: string): Promise<void>;
}

export interface WorkersAiBinding {
  run(
    model: string,
    input: { multipart: { body: ReadableStream<Uint8Array>; contentType: string } }
  ): Promise<{ image?: string }>;
}

export interface Env {
  /** Cloudflare Workers AI binding used for explicitly requested product photography. */
  AI?: WorkersAiBinding;
  ENVIRONMENT?: string;
  NODE_ENV?: string;
  ALLOWED_ORIGINS?: string;
  DEV_ACCOUNTS_PASSWORD?: string;
  DB: D1Database;
  /** 'on' allows moving a business to the row store. Screens do not read it yet, so leave it unset. */
  ROW_STORE_MOVES?: string;
  VAULT_R2?: R2BucketLike;
  ASSETS?: AssetsBinding;
  BREVO_API_KEY?: string;
  RESEND_API_KEY?: string;
  SMTP_FROM?: string;
  APP_TIMEZONE?: string;
  MPESA_CONSUMER_KEY?: string;
  MPESA_CONSUMER_SECRET?: string;
  MPESA_SHORTCODE?: string;
  MPESA_STORE_SHORTCODE?: string;
  MPESA_SHORTCODE_TYPE?: string;
  MPESA_PASSKEY?: string;
  MPESA_CALLBACK_URL?: string;
  MPESA_ENV?: string;
  MPESA_AD_FEE_KES?: string;
  FIREBASE_API_KEY?: string;
  FIREBASE_AUTH_DOMAIN?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_APP_ID?: string;
  FIREBASE_FIRESTORE_DB_ID?: string;
  CARD_ECR_KEK_SECRET?: string;
  DARAJA_KEK_SECRET?: string;
  ETIMS_KEK_SECRET?: string;
  MAZE_LICENSE_SECRET?: string;
  R2_SIGNING_SECRET?: string;
  /** Dedicated signing secret for ad click links (falls back to R2_SIGNING_SECRET and the rest of the chain). */
  AD_CLICK_SECRET?: string;
  /** Dedicated signing secret for partner click links (same fallback chain). */
  PARTNER_CLICK_SECRET?: string;
  /** Set to 'true' once all tills send x-staff-token; then x-staff-id/x-staff-role alone are rejected. */
  REQUIRE_STAFF_TOKEN?: string;
  KRA_ETIMS_ENV?: string;
  KRA_ETIMS_OSCU_BASE_URL?: string;
}

const MAX_ENCRYPTED_BLOB_WIRE_BYTES = 2 * 1024 * 1024 + 4096;
const FILE_ID_RE = /^[A-Za-z0-9_-]{12,64}$/;

const PBKDF2_ITERATIONS = 100_000;
const MIN_PASSWORD_LEN = 8;
const MAX_PASSWORD_LEN = 200;
const MAX_USERNAME_LEN = 64;
const MAX_CHANGES = 5000;
const TOKEN_DAYS = 30;
const PENDING_SECONDS = 86_400;
const CODE_TTL = 900;
const MAX_OTP_ATTEMPTS = 5;
const RESEND_COOLDOWN = 30;
const SENDS_PER_HOUR = 8;
const WINDOW_SECONDS = 300;
const USER_LOGIN_LIMIT = 5;
const STAFF_PIN_ATTEMPT_LIMIT = 10;
/** Per-till limit for named sign-in: stops one device spraying PINs across staff ids. */
const STAFF_PIN_DEVICE_ATTEMPT_LIMIT = 6;
const IP_LOGIN_LIMIT = 30;
const SIGNUP_IP_LIMIT = 10;
const MAX_MSG_BODY = 2000;
const MAX_MSG_BATCH = 50;
const MAX_MSG_THREAD = 500;
const MAX_VENDOR_SKUS = 100_000;
const MAX_VENDOR_LOGS = 2000;
const MAX_POS_EVENTS = 200;
const SESSION_COOKIE = 'maze_session';

const USERNAME_RE = /^[A-Za-z0-9 _.\-]{2,30}$/;
const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s.]{2,}$/;
const MSG_ID_RE = /^[A-Za-z0-9_-]{8,40}$/;

const VALID_KINDS = new Set([
  'products',
  'purchases',
  'subscriptions',
  'plans',
  'shopping_items',
  'trips',
  'habits',
  'custom_categories',
  'custom_cadences',
  'habit_day',
  'month_field',
]);

class EdgeApiError extends Error {
  status: number;
  code?: string;
  retry_after?: number;

  constructor(status: number, message: string, code?: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retry_after = retryAfter;
  }
}

interface DbUserRow {
  uid: string;
  username: string;
  salt: string;
  iterations: number;
  hash: string;
  admin: number;
  role: 'consumer' | 'vendor' | 'admin';
  msg_visible: number;
  vendor_profile: string | null;
  approved: number;
  email: string | null;
  email_verified: number;
  pending: number;
  pending_email: string | null;
  created: string;
  created_ts: number;
  previous_usernames: string | null;
  firebase_uid?: string | null;
  phone_number?: string | null;
  auth_provider?: string | null;
  has_local_password?: number | null;
}

interface VendorStateDoc {
  /** Products and sales live in the row store, not in this record. Off unless set. */
  rows_store?: boolean;
  /** With rows_store: how many products there are, and the highest code number given out. */
  product_count?: number;
  code_seq?: number;
  /** With rows_store: counts saves that changed a row, and names the move that filled the tables. */
  row_seq?: number;
  row_epoch?: string;
  skus: VendorSku[];
  restocks: VendorRestockPurchase[];
  b2b_restock_orders?: B2bRestockOrder[];
  incoming_b2b_orders?: B2bRestockOrder[];
  sales: VendorSale[];
  dispatches?: TransportDispatchRecord[];
  pos_key_hash?: string | null;
  pos_key_prefix?: string | null;
  pos_last_sync?: string | null;
  pos_events: PosSyncEvent[];
  etims_config?: EtimsVendorConfig | null;
  etims_cmc_enc?: string | null;
  etims_cmc_masked?: string | null;
  etims_queue?: EtimsQueueItem[];
  daraja_config?: MerchantDarajaConfig | null;
  daraja_secrets_enc?: string | null;
  pos_stk_attempts?: PosStkPaymentAttempt[];
  mpesa_c2b_pool?: C2bPoolTransaction[];
  card_ecr_config?: MerchantCardEcrConfig | null;
  card_secrets_enc?: string | null;
  pos_card_attempts?: UnifiedCardPaymentResult[];
  shifts?: RegisterShift[];
  shift_seq_counter?: number;
  shift_movements?: ShiftCashMovement[];
  pos_audit_events?: PosAuditEvent[];
  license?: SignedOfflineLicense | null;
  subscription_tier?: SubscriptionTierId;
  subscription_billing?: 'monthly' | 'annual';
  subscription_paid_until?: string | null;
  subscription_override?: VendorSubscriptionOverride | null;
  etims_enabled?: boolean;
  etims_expires_at?: string | null;
  etims_source?: EtimsBillingSource;
  etims_override_reason?: string | null;
  batch_ids_seen?: string[];
  stocktake_applied?: string[];
}

interface MarketPriceRow {
  id: string;
  owner_uid: string | null;
  product: string;
  brand: string | null;
  qty: number;
  unit: string;
  store: string;
  price: number;
  display_name: string;
  date: string;
  anonymous: number;
  entry_type: string | null;
  image_url?: string | null;
}

interface SponsoredAdRow {
  id: string;
  owner_uid: string | null;
  title: string;
  description: string;
  sponsor: string;
  link_url: string | null;
  image_url: string | null;
  active: number;
  status: string | null;
  updated: string;
}

interface ExtendedAdRow {
  id: string;
  owner_uid: string;
  owner_username: string | null;
  shop_name: string;
  county: string | null;
  town: string | null;
  exact_location: string | null;
  contact_info: string | null;
  title: string;
  description: string;
  offer_policy: string | null;
  payment_method: string | null;
  link_url: string | null;
  image_url: string | null;
  status: string;
  active: number;
  amount_kes: number;
  mpesa_receipt: string | null;
  owner_business_type?: string | null;
  verified_b2b_supplier?: number | null;
  ad_tier?: string | null;
  tier_label?: string | null;
  duration_days?: number | null;
  priority_rank?: number | null;
  expires_at?: string | null;
  promo_badge?: string | null;
  promo_price_kes?: number | null;
  original_price_kes?: number | null;
  valid_until?: string | null;
  updated: string;
}

interface ShopStaffRow {
  id: string;
  shop_uid: string;
  name: string;
  role: 'owner' | 'manager' | 'cashier';
  pin_salt: string;
  pin_hash: string;
  active: number;
  status?: string | null;
  created: string;
}

interface MpesaPaymentRow {
  checkout_request_id: string;
  merchant_request_id: string | null;
  ad_id: string;
  owner_uid: string;
  phone: string;
  amount: number;
  payment_purpose?: string | null;
  status: string;
  mpesa_receipt: string | null;
  result_code: number | null;
  result_desc: string | null;
  created: string;
  updated: string;
  callback_token_hash?: string | null;
}

interface VendorListingRow {
  id: string;
  vendor_uid: string;
  vendor_username: string;
  vendor_icon?: string | null;
  business_type?: string | null;
  verified_b2b_supplier?: number | null;
  shop_name: string;
  county: string;
  town: string;
  exact_location: string;
  contact_info: string | null;
  allow_message: number;
  product: string;
  brand: string | null;
  barcode?: string | null;
  canonical_key?: string | null;
  specs?: string | null;
  item_mode?: string | null;
  custom_fields?: string | null;
  image_url?: string | null;
  category: string;
  unit: string;
  price: number;
  promo_price?: number | null;
  promo_label?: string | null;
  promo_discount_pct?: number | null;
  promo_ends_at?: string | null;
  units_remaining: number;
  initial_stock?: number | null;
  stock_display_mode?: string | null;
  has_safety_buffer?: number | null;
  updated: string;
}

interface CanonicalCatalogRow {
  id: string;
  canonical_key: string;
  name: string;
  barcode: string | null;
  department: string;
  category: string;
  brand: string | null;
  unit: string;
  specs: string | null;
  ref_price: number;
  store_hint: string | null;
  county: string | null;
}

interface EventRow {
  id: string;
  owner_uid: string;
  owner_username: string;
  title: string;
  category: string;
  event_type?: string | null;
  dress_code?: string | null;
  county: string;
  venue: string;
  event_date: string;
  event_time: string;
  entry_fee_kes: number;
  total_seats?: number | null;
  tickets_sold?: number | null;
  setup_cost_kes?: number | null;
  linked_sku_id?: string | null;
  description: string;
  organizer_name: string;
  is_featured: number;
  mpesa_receipt: string | null;
  created: string;
  updated: string;
  expires_at: string | null;
}

// ---------- Compression Helpers (compatible with Z: zlib base64 in src/lib/compress.ts) ----------
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function encodeZ(value: unknown): string {
  const jsonText = JSON.stringify(value);
  const utf8 = new TextEncoder().encode(jsonText);
  const deflated = deflate(utf8, { level: 6 });
  return `Z:${bytesToBase64(deflated)}`;
}

function decodeZ<T>(raw: string): T {
  if (!raw.startsWith('Z:')) {
    return JSON.parse(raw) as T;
  }
  const bytes = base64ToBytes(raw.slice(2));
  const inflated = inflate(bytes);
  const text = new TextDecoder().decode(inflated);
  return JSON.parse(text) as T;
}

// ---------- Crypto, Time & HTTP Helpers ----------
async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPasswordWeb(password: string, saltHex: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBytes = new Uint8Array((saltHex.match(/.{2}/g) || []).map((b) => parseInt(b, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function randomHex(byteCount: number): string {
  const arr = new Uint8Array(byteCount);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomCode6(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(buf[0] % 1_000_000).padStart(6, '0');
}

function nowUtcIso(): string {
  return new Date().toISOString();
}

function todayIso(env: Env): string {
  const tz = env.APP_TIMEZONE || 'Africa/Nairobi';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function maskEmail(email: string): string {
  const [name, domain = ''] = email.split('@');
  return `${name.slice(0, 1)}${'*'.repeat(Math.max(1, name.length - 1))}@${domain}`;
}

function normalizeEmail(raw: unknown): string {
  const email = String(raw ?? '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    throw new EdgeApiError(400, 'Enter a valid email address');
  }
  return email;
}

const BASE_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', BASE_SECURITY_HEADERS['X-Content-Type-Options']);
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', BASE_SECURITY_HEADERS['Referrer-Policy']);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...BASE_SECURITY_HEADERS,
      ...headers,
    },
  });
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.get('cookie') || '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const url = new URL(req.url);
  return url.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
}

function sessionCookieHeader(req: Request, token: string, persistent: boolean): string {
  const attrs = [`${SESSION_COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly'];
  if (persistent) attrs.push('Max-Age=2592000');
  if (isHttpsRequest(req)) {
    attrs.push('SameSite=Lax', 'Secure');
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

function clearCookieHeader(req: Request): string {
  const attrs = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'Max-Age=0', 'SameSite=Lax'];
  if (isHttpsRequest(req)) attrs.push('Secure');
  return attrs.join('; ');
}

function extractToken(req: Request): { token: string | null; viaCookie: boolean } {
  const auth = req.headers.get('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    const val = auth.slice(7).trim();
    if (val) return { token: val, viaCookie: false };
  }
  const cookieToken = parseCookies(req)[SESSION_COOKIE];
  if (cookieToken) return { token: cookieToken, viaCookie: true };
  return { token: null, viaCookie: false };
}

function assertCsrfIfCookie(req: Request, viaCookie: boolean): void {
  if (!viaCookie || req.method === 'GET' || req.method === 'HEAD') return;
  if (req.headers.get('x-requested-with')) return;
  const origin = req.headers.get('origin');
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (origin && host) {
    try {
      if (new URL(origin).host === host) return;
    } catch {
      // fall through
    }
  }
  throw new EdgeApiError(403, 'Cross-site request blocked');
}

function clientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'unknown'
  );
}

function deviceLabelFromReq(req: Request): string {
  const ua = (req.headers.get('user-agent') || '').toLowerCase();
  if (ua.includes('android')) return 'Android App / Mobile';
  if (ua.includes('windows')) return 'Windows Desktop / Browser';
  if (ua.includes('iphone') || ua.includes('ipad')) return 'iPhone / iPad Safari';
  if (ua.includes('macintosh')) return 'Mac Browser';
  if (ua.includes('linux')) return 'Linux Browser';
  return 'Web / Edge Device';
}

function parseVendorProfile(raw: string | null): VendorProfile | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as VendorProfile;
  } catch {
    return null;
  }
}

async function fetchVaultEnvelope(db: D1Database, uid: string) {
  const row = await db
    .prepare(
      'SELECT vault_salt, wrapped_dek_pw, wrapped_dek_recovery, version, updated_at FROM encrypted_vaults WHERE user_id = ?'
    )
    .bind(uid)
    .first<{
      vault_salt: string;
      wrapped_dek_pw: string;
      wrapped_dek_recovery: string;
      version: number;
      updated_at: number;
    }>();
  if (!row) return null;
  return {
    vault_salt: row.vault_salt,
    wrapped_dek_pw: row.wrapped_dek_pw,
    has_recovery: Boolean(row.wrapped_dek_recovery),
    version: row.version || 1,
    updated_at: row.updated_at || 0,
  };
}

function sanitizeVaultInit(raw: unknown): {
  vault_salt: string;
  wrapped_dek_pw: string;
  wrapped_dek_recovery: string;
  vault_ciphertext: string;
} | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const vault_salt = typeof rec.vault_salt === 'string' ? rec.vault_salt.trim() : '';
  const wrapped_dek_pw = typeof rec.wrapped_dek_pw === 'string' ? rec.wrapped_dek_pw.trim() : '';
  const wrapped_dek_recovery =
    typeof rec.wrapped_dek_recovery === 'string' ? rec.wrapped_dek_recovery.trim() : '';
  const vault_ciphertext =
    typeof rec.vault_ciphertext === 'string' ? rec.vault_ciphertext.trim() : '';
  if (
    vault_salt.length < 16 ||
    vault_salt.length > 128 ||
    wrapped_dek_pw.length < 32 ||
    wrapped_dek_pw.length > 512 ||
    wrapped_dek_recovery.length < 32 ||
    wrapped_dek_recovery.length > 512 ||
    vault_ciphertext.length > 8_000_000
  ) {
    throw new EdgeApiError(400, 'Invalid encrypted vault envelope');
  }
  return { vault_salt, wrapped_dek_pw, wrapped_dek_recovery, vault_ciphertext };
}

function formatSessionReply(
  u: DbUserRow,
  token: string,
  vaultEnvelope: Awaited<ReturnType<typeof fetchVaultEnvelope>> = null
) {
  const provider =
    u.auth_provider === 'google' || u.auth_provider === 'phone' ? u.auth_provider : 'password';
  return {
    token,
    username: u.username,
    uid: u.uid,
    admin: Boolean(u.admin),
    role: u.role || (u.admin ? 'admin' : 'consumer'),
    email: u.email,
    phone_number: u.phone_number || null,
    auth_provider: provider,
    has_local_password: u.has_local_password !== 0,
    msg_visible: Boolean(u.msg_visible),
    vendor_profile: parseVendorProfile(u.vendor_profile),
    vault_envelope: vaultEnvelope,
  };
}

const PRESET_ICON_RE = /^icon:[a-z0-9-]{2,40}$/;
const COMPACT_ICON_DATA_RE = /^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/=]{20,12000}$/;

function sanitizeStoreIcon(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (PRESET_ICON_RE.test(trimmed)) return trimmed;
  if (COMPACT_ICON_DATA_RE.test(trimmed)) return trimmed;
  if (/^\/api\/media\/[^\s?#]+$/i.test(trimmed) && !trimmed.includes('..')) {
    return trimmed.slice(0, 1024);
  }
  if (trimmed.startsWith('data:image/')) {
    throw new EdgeApiError(400, 'Store logo must be compressed to WebP under 8 KB.');
  }
  return undefined;
}

function normalizeVendorProfile(raw: unknown, requireFields = false): VendorProfile | null {
  if (!raw || typeof raw !== 'object') {
    if (requireFields) throw new EdgeApiError(400, 'County, town, and exact location are required');
    return null;
  }
  const rec = raw as Record<string, unknown>;
  const shop_name = String(rec.shop_name ?? '').trim().slice(0, 80);
  const county = String(rec.county ?? '').trim().slice(0, 50);
  const town = String(rec.town ?? '').trim().slice(0, 60);
  const exact_location = String(rec.exact_location ?? '').trim().slice(0, 160);
  const contact_info = String(rec.contact_info ?? '').trim().slice(0, 80);
  const icon = sanitizeStoreIcon(rec.icon);
  const rawBizType = String(rec.business_type ?? '').trim().slice(0, 60);
  const business_type = rawBizType ? normalizeBusinessVerticalId(rawBizType) : '';
  const stock_display_mode =
    rec.stock_display_mode === 'relative'
      ? 'relative'
      : rec.stock_display_mode === 'exact'
      ? 'exact'
      : undefined;
  const kra_pin = String(rec.kra_pin ?? '').trim().toUpperCase().slice(0, 20) || undefined;
  const tax_regime =
    rec.tax_regime === 'vat_registered' ||
    rec.tax_regime === 'turnover_tax' ||
    rec.tax_regime === 'non_vat'
      ? rec.tax_regime
      : undefined;
  const etims_mode =
    rec.etims_mode === 'oscu' || rec.etims_mode === 'vscu' || rec.etims_mode === 'disabled'
      ? rec.etims_mode
      : undefined;
  const accepted_payment_channels = Array.isArray(rec.accepted_payment_channels)
    ? rec.accepted_payment_channels
        .map((c) => sanitizeSalePaymentMethod(c))
        .filter((v, idx, arr) => arr.indexOf(v) === idx)
    : undefined;
  const mpesa_till_or_paybill = String(rec.mpesa_till_or_paybill ?? '').trim().slice(0, 40) || undefined;
  const bank_account_hint = String(rec.bank_account_hint ?? '').trim().slice(0, 80) || undefined;
  const bank_accounts: VendorBankAccount[] | undefined = Array.isArray(rec.bank_accounts)
    ? rec.bank_accounts
        .slice(0, 12)
        .map((item, idx): VendorBankAccount | null => {
          if (!item || typeof item !== 'object') return null;
          const b = item as Record<string, unknown>;
          const label = String(b.label ?? '').trim().slice(0, 48);
          const bank_name = String(b.bank_name ?? '').trim().slice(0, 32);
          if (!label && !bank_name) return null;
          const account_number = String(b.account_number ?? '').trim().slice(0, 32) || undefined;
          const default_rail = sanitizeBankTransferRail(b.default_rail);
          const id = String(b.id ?? `bank_${idx + 1}`).trim().slice(0, 40) || `bank_${idx + 1}`;
          return {
            id,
            label: label || bank_name,
            bank_name: bank_name || label,
            ...(account_number ? { account_number } : {}),
            ...(default_rail ? { default_rail } : {}),
            active: b.active !== false,
          };
        })
        .filter((x): x is VendorBankAccount => Boolean(x))
    : undefined;

  const growth_trial_started_at =
    typeof rec.growth_trial_started_at === 'string' && rec.growth_trial_started_at.trim()
      ? rec.growth_trial_started_at.trim().slice(0, 40)
      : undefined;
  const growth_trial_ends_at =
    typeof rec.growth_trial_ends_at === 'string' && rec.growth_trial_ends_at.trim()
      ? rec.growth_trial_ends_at.trim().slice(0, 40)
      : undefined;
  const trial_plan =
    rec.trial_plan && typeof rec.trial_plan === 'object'
      ? (rec.trial_plan as VendorProfile['trial_plan'])
      : undefined;
  const affiliate_opt_in = rec.affiliate_opt_in !== undefined ? Boolean(rec.affiliate_opt_in) : undefined;
  const rawAffRate = Number(rec.affiliate_commission_rate);
  const affiliate_commission_rate =
    Number.isFinite(rawAffRate) && rawAffRate >= 0
      ? Math.round(Math.min(35, Math.max(0, rawAffRate)) * 10) / 10
      : undefined;
  const store_slug =
    typeof rec.store_slug === 'string' && rec.store_slug.trim()
      ? normalizeStoreSlug(rec.store_slug, shop_name)
      : shop_name
        ? normalizeStoreSlug(undefined, shop_name)
        : undefined;
  const banner_image_url =
    rec.banner_image_url !== undefined ? sanitizeProductPhotoDataUrl(rec.banner_image_url) : undefined;
  const local_delivery_enabled =
    rec.local_delivery_enabled !== undefined ? Boolean(rec.local_delivery_enabled) : undefined;
  const rawDelFee = Number(rec.local_delivery_fee_kes);
  const local_delivery_fee_kes =
    Number.isFinite(rawDelFee) && rawDelFee >= 0 ? Math.min(10000, Math.round(rawDelFee)) : undefined;
  const verified_b2b_supplier =
    rec.verified_b2b_supplier !== undefined ? Boolean(rec.verified_b2b_supplier) : undefined;

  if (requireFields) {
    if (!county || !isValidKenyanCounty(county)) {
      throw new EdgeApiError(400, 'Select a valid Kenyan county (1-47)');
    }
    if (!town) throw new EdgeApiError(400, 'Select or enter your town');
    if (!exact_location) throw new EdgeApiError(400, 'Enter your exact shop/stall street or building location');
  }
  if (!county && !town && !exact_location && !shop_name && !contact_info && !icon && !stock_display_mode && !business_type) return null;
  return {
    shop_name,
    county,
    town,
    exact_location,
    ...(contact_info ? { contact_info } : {}),
    ...(icon ? { icon } : {}),
    ...(stock_display_mode ? { stock_display_mode } : {}),
    ...(business_type ? { business_type } : {}),
    ...(verified_b2b_supplier !== undefined ? { verified_b2b_supplier } : {}),
    ...(kra_pin ? { kra_pin } : {}),
    ...(tax_regime ? { tax_regime } : {}),
    ...(etims_mode ? { etims_mode } : {}),
    ...(accepted_payment_channels?.length ? { accepted_payment_channels } : {}),
    ...(mpesa_till_or_paybill ? { mpesa_till_or_paybill } : {}),
    ...(bank_account_hint ? { bank_account_hint } : {}),
    ...(bank_accounts?.length ? { bank_accounts } : {}),
    ...(trial_plan ? { trial_plan } : {}),
    ...(growth_trial_started_at ? { growth_trial_started_at } : {}),
    ...(growth_trial_ends_at ? { growth_trial_ends_at } : {}),
    ...(affiliate_opt_in !== undefined ? { affiliate_opt_in } : {}),
    ...(affiliate_commission_rate !== undefined ? { affiliate_commission_rate } : {}),
    ...(store_slug ? { store_slug } : {}),
    ...(banner_image_url ? { banner_image_url } : {}),
    ...(local_delivery_enabled !== undefined ? { local_delivery_enabled } : {}),
    ...(local_delivery_fee_kes !== undefined ? { local_delivery_fee_kes } : {}),
  };
}

// Legacy business routes were gated only by "is a vendor account". When a staff identity is presented (a till locked
// to a staff member), that member's permission is now required. A request with no staff identity is the business
// account holder itself, who resolves to the owner anyway, so it passes as before. Header-only staff identity is
// refused (the signed x-staff-token is required), but a caller holding the business session can send no staff
// headers at all and is then treated as the owner.
async function requireLegacyPermission(
  request: Request,
  env: Env,
  key: Parameters<typeof requirePermission>[1],
  branchId?: string
): Promise<void> {
  const presentsStaff = Boolean(
    request.headers.get('x-staff-id') || request.headers.get('x-staff-role') || request.headers.get('x-staff-token')
  );
  if (!presentsStaff) return;
  const ctx = await requireBusiness(request, env);
  if (!ctx.staff_id) {
    throw new GuardError(403, 'FORBIDDEN', 'Staff identity could not be verified for this action.');
  }
  // Mutations and sensitive data reads must supply their concrete branch_id when the
  // permission is branch-scoped. A branchless request only matches business/entity/org grants.
  requirePermission(ctx, key, branchId);
}

// A staff token for a session that requires one; null when it does not, or the person is no longer active.
async function staffTokenFor(db: Env['DB'], digest: string, ownerUid: string, staffId: string): Promise<string | null> {
  const session = await db.prepare('SELECT staff_required FROM sessions WHERE digest = ?').bind(digest).first<{ staff_required?: number }>();
  if (!Number(session?.staff_required)) return null;
  const staff = await db
    .prepare('SELECT credentials_version FROM shop_staff WHERE shop_uid = ? AND id = ? AND active = 1')
    .bind(ownerUid, staffId)
    .first<{ credentials_version: number | null }>();
  if (!staff) return null;
  return signStaffToken(digest, {
    sid: staffId,
    uid: ownerUid,
    exp: Math.floor(Date.now() / 1000) + STAFF_TOKEN_TTL_SECONDS,
    cv: Number(staff.credentials_version ?? 1) || 1,
  });
}

// Business type is permanent once set. A different type is refused; an omitted type keeps the stored one.
function lockBusinessType(existing: VendorProfile | null, next: VendorProfile | null): VendorProfile | null {
  const current = existing?.business_type ? normalizeBusinessVerticalId(existing.business_type) : '';
  if (!current) return next;
  const requested = next?.business_type ? normalizeBusinessVerticalId(next.business_type) : '';
  if (requested && requested !== current) {
    throw new EdgeApiError(
      409,
      'Business type cannot be changed. Register a separate business for a different type.'
    );
  }
  if (!next) return existing;
  return { ...next, business_type: current };
}

function attachGrowthTrialDatesEdge(
  profile: VendorProfile | null,
  existingProfile?: VendorProfile | null,
  nowMs = Date.now()
): VendorProfile | null {
  if (!profile) return null;
  const started =
    existingProfile?.growth_trial_started_at ||
    profile.growth_trial_started_at ||
    new Date(nowMs).toISOString();
  const ends =
    existingProfile?.growth_trial_ends_at ||
    profile.growth_trial_ends_at ||
    new Date(nowMs + TRIAL_DURATION_DAYS * 86_400_000).toISOString();
  const serverLockedDiscount = existingProfile?.trial_plan?.locked_discount_pct ?? 0;
  const mergedTrialPlan = profile.trial_plan
    ? {
        ...profile.trial_plan,
        locked_discount_pct: serverLockedDiscount,
        ...(existingProfile?.trial_plan?.subscription_active !== undefined
          ? { subscription_active: existingProfile.trial_plan.subscription_active }
          : {}),
        ...(existingProfile?.trial_plan?.subscription_paid_until
          ? { subscription_paid_until: existingProfile.trial_plan.subscription_paid_until }
          : {}),
      }
    : existingProfile?.trial_plan;
  return {
    ...profile,
    ...(mergedTrialPlan ? { trial_plan: mergedTrialPlan } : {}),
    growth_trial_started_at: started,
    growth_trial_ends_at: ends,
  };
}

function mailerConfigured(env: Env): boolean {
  return Boolean(env.BREVO_API_KEY || env.RESEND_API_KEY);
}

function escapeEmailHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] || character);
}

export function buildOtpEmailHtml(
  username: string,
  code: string,
  purpose: 'verify' | 'reset' | 'owner' | 'unlock'
): string {
  const safeName = escapeEmailHtml(username);
  const safeCode = escapeEmailHtml(code);
  const heading = purpose === 'reset' ? 'Reset your password'
    : purpose === 'owner' ? 'Confirm your owner sign-in'
      : purpose === 'unlock' ? 'Reopen your owner account' : 'Verify your email address';
  const explanation = purpose === 'reset'
    ? 'Use this code to securely reset your Maze password.'
    : purpose === 'owner'
      ? 'Use this code to finish setting up your Maze owner sign-in.'
      : purpose === 'unlock'
        ? 'Use this code to reopen your owner sign-in after too many wrong passwords.'
      : 'Use this code to finish verifying your email address and secure your Maze account.';

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:28px 12px;background:#10120f;color:#f5f5ed;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px;margin:0 auto;background:#171a15;border:1px solid #30352b;border-radius:16px;">
    <tr><td style="height:5px;background:#d97732;font-size:0;line-height:0;">&nbsp;</td></tr>
    <tr><td style="padding:30px 28px 12px;">
      <p style="margin:0 0 26px;font-size:15px;font-weight:800;letter-spacing:2px;color:#f2a45f;">MAZE</p>
      <h1 style="margin:0 0 14px;font-size:26px;line-height:1.3;color:#f7f7f0;">${heading}</h1>
      <p style="margin:0;font-size:15px;line-height:1.65;color:#d1d4ca;">Hello ${safeName}, ${explanation}</p>
    </td></tr>
    <tr><td style="padding:22px 28px 12px;">
      <p style="margin:0 0 12px;font-size:12px;font-weight:700;letter-spacing:1.2px;color:#aeb5a5;text-transform:uppercase;">Your verification code</p>
      <div style="padding:20px 12px;border:1px solid #42483a;border-radius:12px;background:#22271e;text-align:center;font-family:Consolas,'Courier New',monospace;font-size:38px;font-weight:700;letter-spacing:10px;line-height:1.25;color:#ffffff;">${safeCode}</div>
      <p style="margin:12px 0 0;font-size:12px;line-height:1.55;color:#aeb5a5;">Use Gmail's Copy code panel if it appears, or tap and hold the code to copy it.</p>
    </td></tr>
    <tr><td style="padding:18px 28px 30px;">
      <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#d1d4ca;">This code expires in <strong style="color:#ffffff;">15 minutes</strong>. Never share it with anyone, including Maze support.</p>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#aeb5a5;">If you did not request this, you can safely ignore this email.</p>
    </td></tr>
  </table>
</body>
</html>`;
}

async function sendEmailEdge(
  env: Env, toEmail: string, subject: string, textBody: string, htmlBody?: string
): Promise<void> {
  if (env.BREVO_API_KEY) {
    const fromEmail = env.SMTP_FROM || 'mazeverif@gmail.com';
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'Maze', email: fromEmail },
        to: [{ email: toEmail }], subject, textContent: textBody,
        ...(htmlBody ? { htmlContent: htmlBody } : {}),
      }),
    });
    if (!resp.ok) throw new EdgeApiError(503, 'Could not deliver email via Brevo. Check BREVO_API_KEY & sender.', 'mail_failed');
    return;
  }
  if (env.RESEND_API_KEY) {
    const fromEmail = env.SMTP_FROM || 'onboarding@resend.dev';
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: `Maze <${fromEmail}>`, to: [toEmail], subject, text: textBody,
        ...(htmlBody ? { html: htmlBody } : {}),
      }),
    });
    if (!resp.ok) throw new EdgeApiError(503, 'Could not deliver email via Resend.', 'mail_failed');
    return;
  }
  throw new EdgeApiError(
    503, 'Email sending is not set up on this server yet. Set BREVO_API_KEY in Cloudflare secrets.', 'mail_off'
  );
}

// ---------- KV Store Helpers in D1 (revisions, rate limits, OTPs, policies) ----------
let cachedAdsProjection: { rev: string; ads: SponsoredAd[] } | null = null;
let cachedVendorFeed: { rev: number; vendorsZ: string } | null = null;

async function kvGet(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT v, expires_at FROM kv_store WHERE k = ?')
    .bind(key)
    .first<{ v: string; expires_at: number | null }>();
  if (!row) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (row.expires_at !== null && row.expires_at <= nowSec) {
    await db.prepare('DELETE FROM kv_store WHERE k = ?').bind(key).run();
    return null;
  }
  return row.v;
}

async function kvGetMany(db: D1Database, keys: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (keys.length === 0) return out;
  const unique = Array.from(new Set(keys));
  const placeholders = unique.map(() => '?').join(',');
  const rows = await db
    .prepare(`SELECT k, v, expires_at FROM kv_store WHERE k IN (${placeholders})`)
    .bind(...unique)
    .all<{ k: string; v: string; expires_at: number | null }>();
  const nowSec = Math.floor(Date.now() / 1000);
  const expired: string[] = [];
  for (const row of rows.results) {
    if (row.expires_at !== null && row.expires_at <= nowSec) {
      expired.push(row.k);
      continue;
    }
    out.set(row.k, row.v);
  }
  if (expired.length > 0) {
    const expPlaceholders = expired.map(() => '?').join(',');
    await db.prepare(`DELETE FROM kv_store WHERE k IN (${expPlaceholders})`).bind(...expired).run();
  }
  return out;
}

async function kvSet(db: D1Database, key: string, value: string, ttlSeconds: number | null = null): Promise<void> {
  const expiresAt = ttlSeconds !== null ? Math.floor(Date.now() / 1000) + Math.max(1, Math.floor(ttlSeconds)) : null;
  await db
    .prepare('INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES (?, ?, ?)')
    .bind(key, value, expiresAt)
    .run();
}

async function kvBump(db: D1Database, key: string): Promise<number> {
  const cur = await kvGet(db, key);
  const next = (cur ? Number.parseInt(cur, 10) || 0 : 0) + 1;
  await kvSet(db, key, String(next), null);
  if (key === 'market:rev') cachedAdsProjection = null;
  if (key === 'vendor:rev') cachedVendorFeed = null;
  return next;
}

const publicIpBuckets = new Map<string, { count: number; resetAt: number }>();

function publicIpRateLimit(
  req: Request,
  bucket: string,
  limit: number,
  windowMs: number
): Response | null {
  const ip =
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';
  const now = Date.now();
  if (publicIpBuckets.size > 1000) {
    for (const [k, v] of publicIpBuckets) {
      if (v.resetAt <= now) publicIpBuckets.delete(k);
    }
    if (publicIpBuckets.size > 1000) {
      publicIpBuckets.clear();
    }
  }
  const key = `${bucket}:${ip}`;
  const entry = publicIpBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    publicIpBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  entry.count += 1;
  if (entry.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return json(
      { error: 'Too many requests. Please slow down briefly.', retry_after: retryAfter },
      429,
      { 'Retry-After': String(retryAfter) }
    );
  }
  return null;
}

interface DefaultCacheLike {
  match(req: Request): Promise<Response | undefined>;
  put(req: Request, res: Response): Promise<void>;
  delete(req: Request): Promise<boolean>;
}

function getDefaultEdgeCache(): DefaultCacheLike | null {
  try {
    const g = globalThis as unknown as { caches?: { default?: DefaultCacheLike } };
    return g.caches && g.caches.default ? g.caches.default : null;
  } catch {
    return null;
  }
}

async function edgeCacheGet(request: Request): Promise<Response | null> {
  if (request.method !== 'GET') return null;
  try {
    const cache = getDefaultEdgeCache();
    if (!cache) return null;
    const hit = await cache.match(new Request(request.url, { method: 'GET' }));
    return hit ? new Response(hit.body, hit) : null;
  } catch {
    return null;
  }
}

async function edgeCachePut(request: Request, response: Response, sMaxAge: number): Promise<Response> {
  if (request.method !== 'GET' || response.status !== 200) return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', `public, max-age=${Math.min(60, sMaxAge)}, s-maxage=${sMaxAge}`);
  const out = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  try {
    const cache = getDefaultEdgeCache();
    if (cache) {
      await cache.put(new Request(request.url, { method: 'GET' }), out.clone());
    }
  } catch {
    // Non-CF runtime (e.g. Node unit tests) ignores Cache API cleanly
  }
  return out;
}

async function edgeCacheDeleteByPath(requestUrl: string, path: string): Promise<void> {
  try {
    const cache = getDefaultEdgeCache();
    if (!cache) return;
    const u = new URL(requestUrl);
    u.pathname = path;
    u.search = '';
    await cache.delete(new Request(u.toString(), { method: 'GET' }));
  } catch {
    // Ignore Cache API purge errors
  }
}

async function kvCountFailure(db: D1Database, key: string, windowSeconds: number): Promise<number> {
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare('SELECT v, expires_at FROM kv_store WHERE k = ?')
    .bind(key)
    .first<{ v: string; expires_at: number | null }>();
  if (!row || (row.expires_at !== null && row.expires_at <= nowSec)) {
    await kvSet(db, key, '1', windowSeconds);
    return 1;
  }
  const next = (Number.parseInt(row.v, 10) || 0) + 1;
  await db
    .prepare('INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES (?, ?, ?)')
    .bind(key, String(next), row.expires_at ?? nowSec + windowSeconds)
    .run();
  return next;
}

async function checkRateLimit(db: D1Database, checks: Array<[string, number]>): Promise<number> {
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [k, limit] of checks) {
    const row = await db
      .prepare('SELECT v, expires_at FROM kv_store WHERE k = ?')
      .bind(`rl:${k}`)
      .first<{ v: string; expires_at: number | null }>();
    if (!row) continue;
    if (row.expires_at !== null && row.expires_at <= nowSec) {
      await db.prepare('DELETE FROM kv_store WHERE k = ?').bind(`rl:${k}`).run();
      continue;
    }
    const count = Number.parseInt(row.v, 10) || 0;
    if (count >= limit) {
      return row.expires_at ? Math.max(1, row.expires_at - nowSec) : WINDOW_SECONDS;
    }
  }
  return 0;
}

async function gateLoginLimit(req: Request, db: D1Database, identifier: string) {
  const userKey = `u:${(await sha256Hex(identifier.trim().toLowerCase())).slice(0, 32)}`;
  const ipKey = `i:${(await sha256Hex(clientIp(req))).slice(0, 32)}`;
  const wait = await checkRateLimit(db, [
    [userKey, USER_LOGIN_LIMIT],
    [ipKey, IP_LOGIN_LIMIT],
  ]);
  if (wait > 0) {
    throw new EdgeApiError(
      429,
      `Too many wrong attempts. Try again in about ${Math.floor(wait / 60) + 1} min.`,
      undefined,
      wait
    );
  }
  return { userKey, ipKey };
}

// ---------- Auth, Session & OTP Helpers ----------
async function createSession(
  req: Request,
  db: D1Database,
  uid: string,
  scope: 'full' | 'signin' = 'full',
  policy?: { deviceHours?: number; tier?: RiskTier }
): Promise<string> {
  const token = randomHex(24);
  const digest = await sha256Hex(token);
  const nowSec = Math.floor(Date.now() / 1000);
  const stamp = nowUtcIso();
  await db.prepare('DELETE FROM sessions WHERE uid = ? AND expires <= ?').bind(uid, nowSec).run();
  if (Math.random() < 0.05) {
    await db
      .prepare('DELETE FROM sessions WHERE digest IN (SELECT digest FROM sessions WHERE expires <= ? LIMIT 200)')
      .bind(nowSec)
      .run();
  }
  const expires = scope === 'signin'
    ? nowSec + 12 * 3600
    : policy?.deviceHours
      ? deviceSessionExpiresAt(nowSec, policy.deviceHours)
      : nowSec + TOKEN_DAYS * 86_400;
  try {
    await db
      .prepare(
        'INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen, scope, last_active_sec, risk_tier) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(digest, digest.slice(0, 12), uid, expires, deviceLabelFromReq(req), stamp, stamp, scope, nowSec, policy?.tier ?? 'normal')
      .run();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err || '');
    if (!/(?:no such column|no column named)/i.test(message) || !/scope/i.test(message)) throw err;

    // Legacy production D1 may not yet have migration 0094. Full sessions remain
    // compatible with the old schema; sign-in-only sessions fail closed rather
    // than silently becoming full-access sessions.
    if (scope === 'signin') {
      throw new EdgeApiError(
        503,
        'Sign-in session security is waiting for a database migration. Please retry later.',
        'SESSION_SCOPE_MIGRATION_REQUIRED'
      );
    }

    console.warn('[auth/session_scope] sessions.scope is not migrated; creating a legacy full session');
    await db
      .prepare(
        'INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(digest, digest.slice(0, 12), uid, expires, deviceLabelFromReq(req), stamp, stamp)
      .run();
  }
  return token;
}

/**
 * Who may run owner first-time setup. Before a company ID exists, the business account's own session
 * (sign-in only or full) may. After it exists, only an owner with a staff token (full session) may.
 */
async function ownerSetupAccess(request: Request, env: Env, body: Record<string, unknown>): Promise<{ businessId: string } | null> {
  const { user } = await requireSession(request, env, body, { allowSignin: true });
  if (user.role !== 'vendor') return null;
  const row = await env.DB.prepare('SELECT company_id FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1')
    .bind(user.uid, ownerStaffId(user.uid))
    .first<{ company_id: string | null }>();
  if (!row?.company_id) return { businessId: user.uid };
  const ctx = await requireBusiness(request, env);
  if (ctx.role !== 'owner') return null;
  return { businessId: ctx.business_id };
}

async function requireSession(
  req: Request,
  env: Env,
  parsedBody?: Record<string, unknown>,
  opts?: { allowSignin?: boolean }
): Promise<{ user: DbUserRow; token: string; body: Record<string, unknown> }> {
  const { token, viaCookie } = extractToken(req);
  if (!token) throw new EdgeApiError(401, 'Please sign in again');
  assertCsrfIfCookie(req, viaCookie);
  const digest = await sha256Hex(token);
  const nowSec = Math.floor(Date.now() / 1000);
  const user = await firstWithSessionScope<DbUserRow & { session_scope?: string }>(env.DB, `SELECT u.*, s.scope AS session_scope FROM sessions s JOIN users u ON s.uid = u.uid WHERE s.digest = ? AND s.expires > ? ${SESSION_IDLE_CLAUSE}`, [digest, nowSec, nowSec]);
  if (!user) throw new EdgeApiError(401, 'Please sign in again');
  if (user.session_scope === 'signin' && !opts?.allowSignin) {
    throw new EdgeApiError(403, 'Sign in with your role to continue.', 'SIGNIN_REQUIRED');
  }
  if (!opts?.allowSignin) {
    const staffState = await staffTokenState(env.DB, req, digest, user.uid);
    if (staffState === 'missing') throw new EdgeApiError(403, 'Sign in with your role to continue.', 'SIGNIN_REQUIRED');
    if (staffState === 'invalid') throw new EdgeApiError(401, 'Staff session expired. Sign in again.', 'STAFF_TOKEN_INVALID');
  }
  assertTestAccountEnabledForAuth(user.uid, env);
  if (isTestAccountUid(user.uid)) await assertProductionTestAccountsActivated(env);
  if (user.pending || user.approved === 0) throw new EdgeApiError(401, 'Please sign in again');
  await touchSessionActivity(env.DB, digest, nowSec);
  return { user, token, body: parsedBody || {} };
}

async function assertProductionTestAccountsActivated(env?: Env): Promise<void> {
  if (!env || !classifyRuntimeEnvironment(env).isProduction) return;
  const password = String(env.DEV_ACCOUNTS_PASSWORD || '');
  if (password.length < 16) {
    throw new EdgeApiError(403, 'Development test accounts are disabled in production.', 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
  }
  const expectedFingerprint = await sha256Hex(password);
  const row = await env.DB.prepare(
    "SELECT v FROM kv_store WHERE k = 'dev_accounts:production_password_fingerprint' LIMIT 1"
  ).first<{ v: string }>();
  if (!row?.v || !constantTimeEqualText(row.v, expectedFingerprint)) {
    throw new EdgeApiError(403, 'Development test accounts have not been activated with the current production secret.', 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
  }
}

async function verifyCredentials(
  db: D1Database,
  username: string,
  password: string,
  allowPending = false,
  env?: Env
): Promise<DbUserRow | null> {
  const user = await db
    .prepare('SELECT * FROM users WHERE username = ?')
    .bind(username.trim())
    .first<DbUserRow>();
  if (!user) {
    await dummyPasswordCheck();
    return null;
  }
  assertTestAccountEnabledForAuth(user.uid, env);
  if (isTestAccountUid(user.uid)) await assertProductionTestAccountsActivated(env);
  if (user.approved === 0) {
    throw new EdgeApiError(401, 'Your account is awaiting admin approval.');
  }
  const { ok, needsUpgrade } = await verifyPasswordHash(
    password || '',
    { hash: user.hash, salt: user.salt, iterations: user.iterations },
    hashPasswordWeb
  );
  if (!ok) {
    return null;
  }
  if (user.pending && !allowPending) {
    throw new EdgeApiError(403, 'Verify your email to finish creating your account.', 'unverified');
  }
  if (needsUpgrade) {
    try {
      const upgraded = await hashPasswordArgon2id(password || '');
      await db
        .prepare("UPDATE users SET hash = ?, salt = '', iterations = 0 WHERE uid = ?")
        .bind(upgraded, user.uid)
        .run();
      user.hash = upgraded;
      user.salt = '';
      user.iterations = 0;
    } catch {
      // Non-fatal: login still succeeds and retries upgrade next sign-in
    }
  }
  return user;
}

async function issueOtpCode(
  env: Env,
  uid: string,
  username: string,
  email: string,
  purpose: 'verify' | 'reset' | 'owner' | 'unlock'
): Promise<void> {
  if (!mailerConfigured(env)) {
    throw new EdgeApiError(
      503,
      'Email sending is not set up on this server yet. Set BREVO_API_KEY in Cloudflare secrets.',
      'mail_off'
    );
  }
  const prefix = purpose === 'verify' ? 'otp' : purpose;
  const codeKey = `${prefix}:${uid}:code`;
  const coolKey = `${prefix}:${uid}:cool`;
  const triesKey = `${prefix}:${uid}:tries`;
  const sendsKey = `${prefix}:${uid}:sends`;

  const coolRow = await env.DB.prepare('SELECT expires_at FROM kv_store WHERE k = ?')
    .bind(coolKey)
    .first<{ expires_at: number | null }>();
  const nowSec = Math.floor(Date.now() / 1000);
  if (coolRow && coolRow.expires_at && coolRow.expires_at > nowSec) {
    const wait = Math.max(1, coolRow.expires_at - nowSec);
    throw new EdgeApiError(429, `Please wait ${wait} seconds before asking for another code.`, 'cooldown', wait);
  }
  if ((await kvCountFailure(env.DB, sendsKey, 3600)) > SENDS_PER_HOUR) {
    throw new EdgeApiError(429, 'Too many codes requested. Try again in an hour.', 'too_many', 3600);
  }

  const code = randomCode6();
  const base = purpose === 'verify' ? `${uid}:${email}:${code}` : `${purpose}:${uid}:${email}:${code}`;
  await kvSet(env.DB, codeKey, await sha256Hex(base), CODE_TTL);
  await kvSet(env.DB, coolKey, '1', RESEND_COOLDOWN);
  await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(triesKey).run();

  const subject =
    purpose === 'verify' ? 'Your Maze login verification code'
      : purpose === 'owner' ? 'Your Maze owner sign-in code'
        : purpose === 'unlock' ? 'Your Maze owner unlock code'
        : 'Your Maze password reset code';
  const purposeLabel = purpose === 'reset' ? 'password reset'
    : purpose === 'owner' ? 'owner sign-in' : purpose === 'unlock' ? 'owner unlock' : 'login verification';
  const body =
    `Hello ${username},\\n\\nYour Maze ${purposeLabel} code is:\\n\\n${code}\\n\\nThis code expires in 15 minutes. Never share it with anyone. If you did not request it, you can safely ignore this email.\\n`;

  try {
    await sendEmailEdge(env, email, subject, body, buildOtpEmailHtml(username, code, purpose));
  } catch (err) {
    await env.DB.prepare('DELETE FROM kv_store WHERE k IN (?, ?)').bind(codeKey, coolKey).run();
    throw err;
  }
}

async function verifyOtpCode(
  db: D1Database,
  uid: string,
  email: string,
  codeRaw: string,
  purpose: 'verify' | 'reset' | 'owner' | 'unlock'
): Promise<void> {
  const code = String(codeRaw || '').replace(/\D+/g, '');
  const prefix = purpose === 'verify' ? 'otp' : purpose;
  const codeKey = `${prefix}:${uid}:code`;
  const triesKey = `${prefix}:${uid}:tries`;

  const storedHash = await kvGet(db, codeKey);
  if (!storedHash) {
    throw new EdgeApiError(400, 'That code has expired. Request a new one.', 'code_expired');
  }
  const triesRaw = await kvGet(db, triesKey);
  if (triesRaw && Number.parseInt(triesRaw, 10) >= MAX_OTP_ATTEMPTS) {
    throw new EdgeApiError(429, 'Too many wrong codes. Request a new one.', 'too_many');
  }

  const base = purpose === 'verify' ? `${uid}:${email}:${code}` : `${purpose}:${uid}:${email}:${code}`;
  const candidateHash = await sha256Hex(base);
  const valid = code.length === 6 && constantTimeEqualHex(storedHash, candidateHash);
  if (!valid) {
    const used = await kvCountFailure(db, triesKey, CODE_TTL);
    if (used >= MAX_OTP_ATTEMPTS) {
      await db.prepare('DELETE FROM kv_store WHERE k = ?').bind(codeKey).run();
      throw new EdgeApiError(429, 'Too many wrong codes. Request a new one.', 'too_many');
    }
    throw new EdgeApiError(400, `Wrong code. ${MAX_OTP_ATTEMPTS - used} attempt(s) left.`, 'wrong_code');
  }

  await db.prepare('DELETE FROM kv_store WHERE k IN (?, ?)').bind(codeKey, triesKey).run();
}

// ---------- Policies & Releases ----------
async function getPolicies(db: D1Database): Promise<Policies> {
  const raw = await kvGet(db, 'policies');
  let parsed: Partial<Policies> | null = null;
  if (raw) {
    try {
      parsed = decodeZ<Partial<Policies>>(raw);
    } catch {
      parsed = null;
    }
  }
  const merged = mergeStoredPolicies(parsed);
  merged.android_download_url = resolveLiveDownloadUrl(merged.android_download_url);
  return merged;
}

async function fetchLiveReleases(db: D1Database) {
  const fallback = {
    latestTag: 'V2.0.0',
    portalUrl: 'https://peruvianyazz-ux.github.io/maze-releases/',
    githubReleasesUrl: 'https://github.com/peruvianyazz-ux/maze-releases/releases',
    android: {
      tag: 'V2.0.0',
      name: 'maze.apk',
      size: 11_800_000,
      url: 'https://github.com/peruvianyazz-ux/maze-releases/releases/latest/download/maze.apk',
      published_at: '2026-11-29T12:11:40Z',
    },
    businessAndroid: {
      tag: 'V2.0.0',
      name: 'maze-business.apk',
      size: 11_800_000,
      url: 'https://github.com/peruvianyazz-ux/maze-releases/releases/latest/download/maze-business.apk',
      published_at: '2026-11-29T12:11:40Z',
    },
    windowsExe: {
      tag: 'V2.0.0',
      name: 'Maze-Setup.exe',
      size: 0,
      url: 'https://github.com/peruvianyazz-ux/maze-releases/releases/latest/download/Maze-Setup.exe',
      published_at: '2026-11-29T12:11:40Z',
    },
    businessWindowsExe: {
      tag: 'V2.0.0',
      name: 'Maze-Business-Setup.exe',
      size: 0,
      url: 'https://github.com/peruvianyazz-ux/maze-releases/releases/latest/download/Maze-Business-Setup.exe',
      published_at: '2026-11-29T12:11:40Z',
    },
    windowsZip: null as null | { tag: string; name: string; size: number; url: string; published_at: string },
  };
  const cached = await kvGet(db, 'releases_cache');
  if (cached) {
    try {
      const parsed = JSON.parse(cached) as Record<string, unknown>;
      if (parsed && 'businessAndroid' in parsed) {
        return parsed;
      }
    } catch {
      // ignore
    }
  }
  try {
    const resp = await fetch('https://api.github.com/repos/peruvianyazz-ux/maze-releases/releases?per_page=10', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Maze-Edge-Worker' },
    });
    if (!resp.ok) return fallback;
    const list = (await resp.json()) as Array<{
      tag_name?: string;
      draft?: boolean;
      prerelease?: boolean;
      published_at?: string;
      assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
    }>;
    if (!Array.isArray(list) || list.length === 0) return fallback;
    const published = list.filter((r) => !r.draft && !r.prerelease);
    const source = published.length > 0 ? published : list;
    let android = null as typeof fallback.android | null;
    let businessAndroid = null as typeof fallback.businessAndroid | null;
    let windowsExe = null as typeof fallback.windowsExe | null;
    let businessWindowsExe = null as typeof fallback.businessWindowsExe | null;
    let windowsZip = null as typeof fallback.windowsZip;
    for (const rel of source) {
      const tag = String(rel.tag_name || 'Latest');
      const publishedAt = String(rel.published_at || '');
      for (const asset of rel.assets || []) {
        const name = String(asset.name || '');
        const lower = name.toLowerCase();
        const url = String(asset.browser_download_url || '');
        const size = Number(asset.size || 0);
        if (!url) continue;
        const isBizAsset = lower.includes('business') || lower.includes('vendor');
        if (lower.endsWith('.apk')) {
          if (isBizAsset && !businessAndroid) businessAndroid = { tag, name, size, url, published_at: publishedAt };
          else if (!isBizAsset && !android) android = { tag, name, size, url, published_at: publishedAt };
        }
        if (lower.endsWith('.exe')) {
          if (isBizAsset && !businessWindowsExe) businessWindowsExe = { tag, name, size, url, published_at: publishedAt };
          else if (!isBizAsset && !windowsExe) windowsExe = { tag, name, size, url, published_at: publishedAt };
        }
        if (!windowsZip && lower.endsWith('.zip') && lower.includes('win')) {
          windowsZip = { tag, name, size, url, published_at: publishedAt };
        }
      }
    }
    const data = {
      latestTag: String(source[0]?.tag_name || fallback.latestTag),
      portalUrl: fallback.portalUrl,
      githubReleasesUrl: fallback.githubReleasesUrl,
      android: android || fallback.android,
      businessAndroid: businessAndroid || fallback.businessAndroid,
      windowsExe: windowsExe || fallback.windowsExe,
      businessWindowsExe: businessWindowsExe || fallback.businessWindowsExe,
      windowsZip,
    };
    await kvSet(db, 'releases_cache', JSON.stringify(data), 300);
    return data;
  } catch {
    return fallback;
  }
}

// ---------- Business & Vendor Listing Helpers ----------
async function nextEtimsInvcNoEdge(db: D1Database, uid: string, floorInvcNo = 0): Promise<number> {
  await ensureExtendedTables(db);
  const stamp = nowUtcIso();
  const row = await db
    .prepare(
      `INSERT INTO etims_counters (uid, last_invc_no, updated) VALUES (?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET last_invc_no = MAX(last_invc_no, ?) + 1, updated = excluded.updated
       RETURNING last_invc_no`
    )
    .bind(uid, floorInvcNo + 1, stamp, floorInvcNo)
    .first<{ last_invc_no: number }>();
  return Number(row?.last_invc_no || floorInvcNo + 1);
}

function emptyVendorStateDoc(): VendorStateDoc {
  return {
    skus: [],
    restocks: [],
    b2b_restock_orders: [],
    incoming_b2b_orders: [],
    sales: [],
    dispatches: [],
    pos_key_hash: null,
    pos_key_prefix: null,
    pos_last_sync: null,
    pos_events: [],
    etims_config: defaultEtimsConfig(),
    etims_cmc_enc: null,
    etims_cmc_masked: null,
    etims_queue: [],
    daraja_config: null,
    daraja_secrets_enc: null,
    pos_stk_attempts: [],
    mpesa_c2b_pool: [],
    card_ecr_config: null,
    card_secrets_enc: null,
    pos_card_attempts: [],
    shifts: [],
    shift_seq_counter: 0,
    shift_movements: [],
    pos_audit_events: [],
    license: null,
    subscription_tier: 'free',
    subscription_billing: 'monthly',
    subscription_paid_until: null,
    subscription_override: null,
    etims_enabled: false,
    etims_expires_at: null,
    etims_source: 'disabled',
    etims_override_reason: null,
    batch_ids_seen: [],
  };
}

function parseVendorStateDoc(payload?: string | null): VendorStateDoc {
  if (!payload) return emptyVendorStateDoc();
  try {
    const doc = decodeZ<Partial<VendorStateDoc>>(payload) || {};
    return {
      ...(doc.rows_store === true
        ? {
            rows_store: true,
            product_count: Number(doc.product_count) || 0,
            code_seq: Number(doc.code_seq) || 0,
            row_seq: Number(doc.row_seq) || 0,
            row_epoch: String(doc.row_epoch || ''),
          }
        : {}),
      skus: Array.isArray(doc.skus) ? doc.skus : [],
      restocks: Array.isArray(doc.restocks) ? doc.restocks : [],
      b2b_restock_orders: Array.isArray(doc.b2b_restock_orders) ? doc.b2b_restock_orders : [],
      incoming_b2b_orders: Array.isArray(doc.incoming_b2b_orders) ? doc.incoming_b2b_orders : [],
      sales: Array.isArray(doc.sales) ? doc.sales : [],
      dispatches: Array.isArray(doc.dispatches) ? doc.dispatches : [],
      pos_key_hash: doc.pos_key_hash || null,
      pos_key_prefix: doc.pos_key_prefix || null,
      pos_last_sync: doc.pos_last_sync || null,
      pos_events: Array.isArray(doc.pos_events) ? doc.pos_events : [],
      etims_config: sanitizePublicEtimsConfig(
        doc.etims_config,
        Boolean(doc.etims_cmc_enc),
        doc.etims_cmc_masked || undefined
      ),
      etims_cmc_enc: doc.etims_cmc_enc || null,
      etims_cmc_masked: doc.etims_cmc_masked || null,
      etims_queue: Array.isArray(doc.etims_queue) ? doc.etims_queue : [],
      daraja_config: doc.daraja_config || null,
      daraja_secrets_enc: doc.daraja_secrets_enc || null,
      pos_stk_attempts: Array.isArray(doc.pos_stk_attempts) ? doc.pos_stk_attempts : [],
      mpesa_c2b_pool: Array.isArray(doc.mpesa_c2b_pool) ? doc.mpesa_c2b_pool : [],
      card_ecr_config: doc.card_ecr_config || null,
      card_secrets_enc: doc.card_secrets_enc || null,
      pos_card_attempts: Array.isArray(doc.pos_card_attempts) ? doc.pos_card_attempts : [],
      shifts: Array.isArray(doc.shifts) ? doc.shifts.map((sh) => blindShiftView(sh)) : [],
      shift_seq_counter: Number(doc.shift_seq_counter || 0) || 0,
      shift_movements: Array.isArray(doc.shift_movements) ? doc.shift_movements : [],
      pos_audit_events: Array.isArray(doc.pos_audit_events) ? doc.pos_audit_events : [],
      license: doc.license || null,
      subscription_tier: doc.subscription_tier ? normalizeSubscriptionTierId(doc.subscription_tier) : 'free',
      subscription_billing: doc.subscription_billing === 'annual' ? 'annual' : 'monthly',
      subscription_paid_until: doc.subscription_paid_until || null,
      subscription_override: doc.subscription_override || null,
      etims_enabled: Boolean(doc.etims_enabled),
      etims_expires_at: doc.etims_expires_at || null,
      etims_source: doc.etims_source || 'disabled',
      etims_override_reason: doc.etims_override_reason || null,
      batch_ids_seen: Array.isArray(doc.batch_ids_seen) ? doc.batch_ids_seen : [],
      stocktake_applied: Array.isArray(doc.stocktake_applied) ? doc.stocktake_applied : [],
    };
  } catch {
    return emptyVendorStateDoc();
  }
}

function trimVendorStateDoc(doc: VendorStateDoc): VendorStateDoc {
  return {
    ...doc,
    skus: doc.skus.slice(0, MAX_VENDOR_SKUS),
    restocks: doc.restocks.slice(0, MAX_VENDOR_LOGS),
    b2b_restock_orders: (doc.b2b_restock_orders || []).slice(0, 300),
    incoming_b2b_orders: (doc.incoming_b2b_orders || []).slice(0, 300),
    sales: doc.sales.slice(0, MAX_VENDOR_LOGS),
    dispatches: (doc.dispatches || []).slice(0, MAX_VENDOR_LOGS),
    pos_events: doc.pos_events.slice(0, MAX_POS_EVENTS),
    etims_queue: (doc.etims_queue || []).slice(0, 400),
    pos_stk_attempts: (doc.pos_stk_attempts || []).slice(0, 100),
    mpesa_c2b_pool: (doc.mpesa_c2b_pool || []).slice(0, 100),
    pos_card_attempts: (doc.pos_card_attempts || []).slice(0, 100),
    shifts: (doc.shifts || []).slice(0, 60).map((sh) => blindShiftView(sh)),
    shift_movements: (doc.shift_movements || []).slice(0, 300),
    pos_audit_events: (doc.pos_audit_events || []).slice(0, 400),
  };
}

function nextVendorStateStamp(prev?: string | null): string {
  const candidate = `${nowUtcIso()}_${randomHex(3)}`;
  return candidate === prev ? `${nowUtcIso()}_${randomHex(4)}` : candidate;
}

async function loadVendorStateWithVersion(
  db: D1Database,
  uid: string
): Promise<{ state: VendorStateDoc; version: string | null }> {
  const row = await db
    .prepare('SELECT payload, updated FROM vendor_states WHERE uid = ?')
    .bind(uid)
    .first<{ payload: string; updated: string }>();
  if (!row) {
    return { state: emptyVendorStateDoc(), version: null };
  }
  return { state: parseVendorStateDoc(row.payload), version: row.updated || null };
}

async function loadVendorState(db: D1Database, uid: string): Promise<VendorStateDoc> {
  const { state } = await loadVendorStateWithVersion(db, uid);
  return state;
}

async function touchVendorStateVersionEdge(db: D1Database, uid: string): Promise<string> {
  const nextStamp = nextVendorStateStamp();
  await db
    .prepare('UPDATE vendor_states SET updated = ? WHERE uid = ?')
    .bind(nextStamp, uid)
    .run()
    .catch(() => undefined);
  return nextStamp;
}

/** Record each new sale's and purchase's category. Never stops a record from being saved. */
async function stampRecordCategories(
  db: D1Database,
  uid: string,
  state: VendorStateDoc,
  knownSaleIds: Set<string>,
  knownRestockIds: Set<string>
): Promise<void> {
  const addedSales = state.sales.filter((sale) => !knownSaleIds.has(sale.id));
  const addedRestocks = state.restocks.filter((restock) => !knownRestockIds.has(restock.id));
  if (addedSales.length === 0 && addedRestocks.length === 0) return;
  try {
    // Only the categories of what was just sold or received are read.
    const skuIds = [...addedSales.map((sale) => sale.sku_id), ...addedRestocks.map((restock) => restock.sku_id)];
    const rows = await shelfCategories({ DB: db } as Env, [uid], [...new Set(skuIds.filter(Boolean) as string[])]);
    const bySku = new Map(rows.map((row) => [row.sku_id, row]));
    const byId = new Map(state.sales.map((sale) => [sale.id, sale]));
    const stamp = (record: { category_id?: string; category_name?: string }, categoryId?: string, name?: string) => {
      delete record.category_id;
      delete record.category_name;
      if (categoryId) record.category_id = categoryId;
      if (name) record.category_name = name;
    };
    for (const sale of addedSales) {
      // A return keeps the category of the sale it reverses.
      const original = sale.credit_note_of_sale_id ? byId.get(sale.credit_note_of_sale_id) : undefined;
      const current = sale.credit_note_of_sale_id ? undefined : bySku.get(sale.sku_id);
      stamp(sale, original?.category_id ?? current?.category_id, original?.category_name ?? current?.name);
    }
    for (const restock of addedRestocks) {
      const current = restock.sku_id ? bySku.get(restock.sku_id) : undefined;
      stamp(restock, current?.category_id, current?.name);
    }
  } catch (err) {
    console.warn('Record category not saved', err);
  }
}

async function businessTypeFor(db: D1Database, uid: string): Promise<string | undefined> {
  const row = await db.prepare('SELECT vendor_profile FROM users WHERE uid = ?').bind(uid).first<{ vendor_profile: string | null }>();
  return parseVendorProfile(row?.vendor_profile ?? null)?.business_type;
}

/** Keep the normalised catalogue, where a business has one, showing the same codes. */
async function syncProductCodes(db: D1Database, uid: string, changed: VendorSku[]): Promise<void> {
  // One statement per 2,000 products: D1 caps the number of queries in a request.
  const statements = [];
  for (let i = 0; i < changed.length; i += 2000) {
    const codes = JSON.stringify(Object.fromEntries(changed.slice(i, i + 2000).map((sku) => [sku.id, sku.sku_code])));
    statements.push(
      db
        .prepare(
          'UPDATE vendor_skus SET sku_code = codes.value FROM json_each(?) AS codes WHERE vendor_skus.business_id = ? AND vendor_skus.id = codes.key'
        )
        .bind(codes, uid)
    );
  }
  if (statements.length === 0) return;
  if (typeof db.batch === 'function') await db.batch(statements).catch(() => undefined);
  else for (const statement of statements) await statement.run().catch(() => undefined);
}

interface SaleRows {
  /** What to read; may depend on the record, such as which shift is open. */
  lookup: SaleLookup | ((state: VendorStateDoc) => SaleLookup);
  /** Rows already read by the caller, used once so they are not read twice. */
  initial?: SaleContext;
}

/** For saves that never look at a product or a sale: shifts, payment records, settings. */
const NO_ROWS: SaleRows = { lookup: { productIds: [] } };

const lookupFor = (rows: SaleRows, state: VendorStateDoc) =>
  typeof rows.lookup === 'function' ? rows.lookup(state) : rows.lookup;

/** The record, with the rows a request needs already in it when the business uses the row store. */
async function loadVendorStateForRows(db: D1Database, uid: string, rows: SaleRows): Promise<VendorStateDoc> {
  const state = await loadVendorState(db, uid);
  if (state.rows_store) hydrateSaleRows(state, await readSaleContext(db, uid, lookupFor(rows, state)));
  return state;
}

/** Every product of a business, for the few jobs that need all of them. */
async function loadCatalogue(db: D1Database, uid: string): Promise<VendorSku[]> {
  const state = await loadVendorState(db, uid);
  if (!state.rows_store) return state.skus;
  const res = await db
    .prepare('SELECT id, sku_code, stock, doc FROM biz_products WHERE business_id = ?')
    .bind(uid)
    .all<{ id: string; sku_code: string; stock: number; doc: string }>();
  return (res.results || []).map((row) => ({
    ...(JSON.parse(row.doc) as VendorSku),
    id: row.id,
    sku_code: row.sku_code,
    units_remaining: row.stock,
  }));
}

/**
 * The record with products and sales filled in, for reports. Loading products reads every one a row-store
 * business has, so a caller that only needs sales passes products: false.
 */
async function loadVendorStateForReport(
  db: D1Database,
  uid: string,
  { products = true }: { products?: boolean } = {}
): Promise<VendorStateDoc> {
  const state = await loadVendorState(db, uid);
  if (!state.rows_store) return state;
  const sales = await db
    .prepare('SELECT doc FROM biz_sales WHERE business_id = ? ORDER BY changed DESC, id DESC LIMIT ?')
    .bind(uid, MAX_VENDOR_LOGS)
    .all<{ doc: string }>();
  state.sales = (sales.results || [])
    .map((row) => JSON.parse(row.doc) as VendorSale)
    .sort((a, b) => (b.created_at || b.date || '').localeCompare(a.created_at || a.date || ''));
  if (products) state.skus = await loadCatalogue(db, uid);
  return state;
}

/** Sale lines from two saves of one request, the later copy winning. */
function latestSales(...lists: VendorSale[][]): VendorSale[] {
  return [...new Map(lists.flat().map((sale) => [sale.id, sale])).values()];
}

/** Fills the record with just the rows this request needs. Copies, so the stored values stay comparable. */
function hydrateSaleRows(state: VendorStateDoc, context: SaleContext): void {
  state.skus = [...context.products.values()].map(({ product }) => ({ ...product }));
  state.sales = context.matches.map((sale) => ({ ...sale }));
}

/** What a row-store save must write for products: only the ones that differ from what was read. */
async function diffProducts(db: D1Database, uid: string, state: VendorStateDoc, context: SaleContext) {
  const comparable = (sku: VendorSku) => JSON.stringify({ ...sku, updated: undefined, units_remaining: undefined });
  const stock: Array<{ id: string; rev: number; stock: number }> = [];
  const updatedProducts: Array<{ rev: number; product: VendorSku }> = [];
  const newProducts: VendorSku[] = [];
  const recoded: VendorSku[] = [];
  const kept = new Set<string>();
  for (const sku of state.skus) {
    kept.add(sku.id);
    const stored = context.products.get(sku.id);
    if (!stored) {
      newProducts.push(sku);
      recoded.push(sku);
      continue;
    }
    if (comparable(sku) !== comparable(stored.product)) {
      updatedProducts.push({ rev: stored.rev, product: sku });
      if (sku.sku_code !== stored.product.sku_code) recoded.push(sku);
    } else if (sku.units_remaining !== stored.product.units_remaining) {
      stock.push({ id: sku.id, rev: stored.rev, stock: sku.units_remaining });
    }
  }
  const removedProducts = [...context.products]
    .filter(([id]) => !kept.has(id))
    .map(([id, stored]) => ({ id, rev: stored.rev }));
  let codeSeq = state.code_seq || 0;
  if (recoded.length > 0) {
    const businessType = await businessTypeFor(db, uid);
    const taken = new Set<string>();
    for (const [id, stored] of context.products) {
      // A removed product frees its code; every other stored code stays spoken for, except by its owner.
      if (kept.has(id) && !recoded.some((sku) => sku.id === id)) taken.add(stored.product.sku_code.trim().toLowerCase());
    }
    if (businessType) codeSeq = numberFromCounter([...recoded].reverse(), taken, codeSeq, businessType);
  }
  return {
    commit: { stock, updatedProducts, newProducts, removedProducts },
    counters: {
      product_count: Math.max(0, (state.product_count || 0) + newProducts.length - removedProducts.length),
      code_seq: codeSeq,
    },
    changedIds: [
      ...stock.map((line) => line.id),
      ...updatedProducts.map((line) => line.product.id),
      ...newProducts.map((sku) => sku.id),
      ...removedProducts.map((line) => line.id),
    ],
  };
}

async function mutateVendorStateEdge<T>(
  db: D1Database,
  uid: string,
  fn: (state: VendorStateDoc) => { changed: boolean; result: T },
  initialSnapshot?: { state: VendorStateDoc; version: string | null },
  rows?: SaleRows
): Promise<{ state: VendorStateDoc; result: T; version: string | null; changedProductIds?: string[] }> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    // A caller may hand off a previously loaded snapshot to avoid a duplicate read.
    // The existing updated-stamp CAS still protects correctness; on conflict, retries
    // reload the latest row and re-run the pure state mutation against fresh data.
    const useInitialSnapshot = attempt === 0 && initialSnapshot !== undefined;
    const row = useInitialSnapshot
      ? null
      : await db
          .prepare('SELECT payload, updated FROM vendor_states WHERE uid = ?')
          .bind(uid)
          .first<{ payload: string; updated: string }>();
    const prevUpdated = useInitialSnapshot ? initialSnapshot.version : row?.updated ?? null;
    const state = useInitialSnapshot ? initialSnapshot.state : parseVendorStateDoc(row?.payload);
    // A caller that does not say which rows it needs would see an empty catalogue and overwrite it.
    if (state.rows_store && !rows) {
      throw new EdgeApiError(409, 'This action is not available yet for this store.', 'ROWS_STORE_UNSUPPORTED');
    }
    let context: SaleContext | null = null;
    if (state.rows_store && rows) {
      context = useInitialSnapshot && rows.initial ? rows.initial : await readSaleContext(db, uid, lookupFor(rows, state));
      hydrateSaleRows(state, context);
    }
    const storedSales = context ? new Map(context.matches.map((sale) => [sale.id, JSON.stringify(sale)])) : null;
    const knownSaleIds = new Set(state.sales.map((sale) => sale.id));
    const knownRestockIds = new Set(state.restocks.map((restock) => restock.id));
    let mutation: { changed: boolean; result: T };
    try {
      mutation = fn(state);
    } catch (err) {
      if (!useInitialSnapshot) throw err;
      let currentVersion: string | null;
      try {
        const current = await db
          .prepare('SELECT updated FROM vendor_states WHERE uid = ?')
          .bind(uid)
          .first<{ updated: string }>();
        currentVersion = current?.updated ?? null;
      } catch {
        throw err;
      }
      if (currentVersion === prevUpdated) throw err;
      continue;
    }
    const { changed, result } = mutation;
    if (!changed) {
      if (useInitialSnapshot) {
        const current = await db
          .prepare('SELECT updated FROM vendor_states WHERE uid = ?')
          .bind(uid)
          .first<{ updated: string }>();
        if ((current?.updated ?? null) !== prevUpdated) continue;
      }
      return { state, result, version: prevUpdated };
    }
    const trimmed = trimVendorStateDoc(state);
    if (context && storedSales) {
      // Only what was sold or changed is written. Product codes are not renumbered from a partial list.
      await stampRecordCategories(db, uid, trimmed, knownSaleIds, knownRestockIds);
      const next = nextVendorStateStamp(prevUpdated);
      // Taken from the untrimmed lists: a long shift must not look like voided sales.
      const products = await diffProducts(db, uid, state, context);
      const added = state.sales.filter((sale) => !knownSaleIds.has(sale.id));
      const keptIds = new Set(state.sales.map((sale) => sale.id));
      const updatedSales = state.sales.filter(
        (sale) => knownSaleIds.has(sale.id) && storedSales.get(sale.id) !== JSON.stringify(sale)
      );
      const removedSaleIds = [...storedSales.keys()].filter((id) => !keptIds.has(id));
      // The change number only moves when a row does, so devices skip the read otherwise.
      const rowsChanged = products.changedIds.length + added.length + updatedSales.length + removedSaleIds.length > 0;
      const row_seq = (state.row_seq || 0) + (rowsChanged ? 1 : 0);
      const saved = await commitSale(db, uid, {
        ...products.commit,
        sales: added,
        updatedSales,
        removedSaleIds,
        seq: row_seq,
        saleUuid: added.length > 0 ? lookupFor(rows!, state).saleUuid : undefined,
        receiptId: added.length > 0 ? added[0]!.receipt_id : undefined,
        record: {
          payload: encodeZ({ ...trimmed, ...products.counters, row_seq, skus: [], sales: [] }),
          expected: prevUpdated!,
          next,
        },
        stamp: nowUtcIso(),
      });
      if (saved === 'saved') {
        const written = { ...trimmed, skus: state.skus, sales: state.sales, ...products.counters, row_seq };
        return { state: written, result, version: next, changedProductIds: products.changedIds };
      }
      continue;
    }
    const businessType = await businessTypeFor(db, uid);
    const renumbered = businessType ? assignProductCodes(trimmed.skus, businessType) : [];
    await syncProductCodes(db, uid, renumbered);
    await stampRecordCategories(db, uid, trimmed, knownSaleIds, knownRestockIds);
    const encoded = encodeZ(trimmed);
    const nextStamp = nextVendorStateStamp(prevUpdated);

    if (prevUpdated === null) {
      const insertRes = (await db
        .prepare('INSERT INTO vendor_states (uid, payload, updated) VALUES (?, ?, ?) ON CONFLICT(uid) DO NOTHING')
        .bind(uid, encoded, nextStamp)
        .run()) as { meta?: { changes?: number } };
      const changes = insertRes?.meta?.changes;
      if (changes === undefined || changes > 0) {
        return { state: trimmed, result, version: nextStamp };
      }
    } else {
      const updateRes = (await db
        .prepare('UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ? AND updated = ?')
        .bind(encoded, nextStamp, uid, prevUpdated)
        .run()) as { meta?: { changes?: number } };
      const changes = updateRes?.meta?.changes;
      if (changes === undefined || changes > 0) {
        return { state: trimmed, result, version: nextStamp };
      }
    }
  }
  throw new EdgeApiError(409, 'Store ledger is busy syncing another cashier. Please try again.');
}

/**
 * With ROW_STORE_MOVES on, every business keeps products and sales in biz_*. One still on the single
 * record is moved the next time its app loads. A failed move leaves the record as it was.
 */
async function adoptRowStore(
  env: Env,
  uid: string,
  businessType: string | undefined,
  loaded: { state: VendorStateDoc; version: string | null }
): Promise<{ state: VendorStateDoc; version: string | null }> {
  if (env.ROW_STORE_MOVES !== 'on' || !businessType || loaded.state.rows_store) return loaded;
  try {
    // A new business has no record yet; the move needs one to replace.
    const current = loaded.version
      ? loaded
      : await mutateVendorStateEdge(env.DB, uid, () => ({ changed: true, result: undefined }), undefined, NO_ROWS);
    const row = await env.DB
      .prepare('SELECT state_mode FROM vendor_states WHERE uid = ?')
      .bind(uid)
      .first<{ state_mode: string | null }>();
    if (!current.version || row?.state_mode === 'tables') return current;
    await moveToRows(
      {
        db: env.DB,
        businessId: uid,
        state: current.state,
        version: current.version,
        nextVersion: nextVendorStateStamp(current.version),
        encode: (next: VendorStateDoc) => encodeZ(next),
      },
      businessType
    );
    return await loadVendorStateWithVersion(env.DB, uid);
  } catch (err) {
    console.warn('Row store move failed', err);
    return loaded;
  }
}

async function syncTouchedVendorListingsEdge(
  db: D1Database,
  user: DbUserRow,
  skus: VendorSku[],
  touchedIds: Set<string>,
  upsertNew = false,
  includeText = upsertNew
): Promise<number> {
  if (touchedIds.size === 0) return 0;
  await ensureExtendedTables(db);
  const profile = parseVendorProfile(user.vendor_profile);
  const hasLocation = Boolean(profile && profile.county && profile.town && profile.exact_location);
  if (!hasLocation) {
    await db.prepare('DELETE FROM vendor_listings WHERE vendor_uid = ?').bind(user.uid).run();
    return kvBump(db, 'vendor:rev');
  }
  const stamp = nowUtcIso();
  const displayMode = profile!.stock_display_mode === 'relative' ? 'relative' : 'exact';
  const bizTypeDefault = normalizeBusinessVerticalId(profile?.business_type);
  const verifiedB2bFlag = profile?.verified_b2b_supplier ? 1 : 0;
  const skuById = new Map<string, VendorSku>();
  for (const s of skus) {
    skuById.set(s.id, s);
  }
  const stmts: D1PreparedStatement[] = [];
  const ftsDeleteListingIds: string[] = [];
  // SQLite rewrites every index on a column named in SET, even when the value is unchanged, and price is
  // in several. It is therefore set separately, once per save, only where it differs.
  const priceChecks: Array<[string, number]> = [];
  for (const skuId of touchedIds) {
    const sku = skuById.get(skuId);
    const listingId = `${user.uid}:${skuId}`;
    if (!sku || sku.published === false) {
      stmts.push(
        db
          .prepare('DELETE FROM vendor_listings WHERE vendor_uid = ? AND id = ?')
          .bind(user.uid, listingId)
      );
      ftsDeleteListingIds.push(listingId);
      continue;
    }
    const safetyBuffer =
      sku.stock_safety_buffer !== undefined
        ? Math.max(0, Math.round(sku.stock_safety_buffer))
        : Math.max(0, Math.round(profile?.stock_safety_buffer ?? 0));
    const publicUnits = computeBufferedPublicUnits(sku.units_remaining, safetyBuffer);
    const hasSafetyBuffer = safetyBuffer > 0 ? 1 : 0;
    const promoPriceVal =
      typeof sku.promo_price === 'number' &&
      Number.isFinite(sku.promo_price) &&
      sku.promo_price > 0 &&
      sku.promo_price < sku.sell_price
        ? Math.round(sku.promo_price * 100) / 100
        : null;
    const promoPctVal =
      promoPriceVal && sku.sell_price > 0
        ? sku.promo_discount_pct && sku.promo_discount_pct > 0
          ? Math.round(sku.promo_discount_pct)
          : Math.max(1, Math.min(95, Math.round(((sku.sell_price - promoPriceVal) / sku.sell_price) * 100)))
        : null;
    const promoLabelVal =
      promoPriceVal || sku.promo_label
        ? String(sku.promo_label || '').trim().slice(0, 40) || null
        : null;
    const promoEndsAtVal =
      promoPriceVal && sku.promo_ends_at
        ? String(sku.promo_ends_at).trim().slice(0, 32) || null
        : null;
    if (upsertNew) {
      const canonicalKey =
        (sku.canonical_key || '').trim() || buildCanonicalProductKey(sku.name, sku.brand, sku.unit);
      const bizType = profile?.business_type ? bizTypeDefault : normalizeBusinessVerticalId(sku.category);
      stmts.push(
        db
          .prepare(
            'INSERT OR REPLACE INTO vendor_listings (id, vendor_uid, vendor_username, vendor_icon, business_type, verified_b2b_supplier, shop_name, county, town, exact_location, contact_info, allow_message, product, brand, barcode, canonical_key, specs, item_mode, custom_fields, image_url, category, unit, price, promo_price, promo_label, promo_discount_pct, promo_ends_at, units_remaining, initial_stock, stock_display_mode, has_safety_buffer, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(
            listingId,
            user.uid,
            user.username,
            profile!.icon || null,
            bizType,
            verifiedB2bFlag,
            profile!.shop_name || user.username,
            profile!.county,
            profile!.town,
            profile!.exact_location,
            sku.contact_info || profile!.contact_info || null,
            user.msg_visible ? 1 : 0,
            sku.name,
            sku.brand || null,
            sku.barcode ? String(sku.barcode).trim().slice(0, 40) : null,
            canonicalKey || null,
            sku.specs ? String(sku.specs).trim().slice(0, 280) : null,
            sku.item_mode ? String(sku.item_mode).trim().slice(0, 60) : null,
            sku.custom_fields ? JSON.stringify(sku.custom_fields) : null,
            sku.image_url || null,
            sku.category,
            sku.unit,
            sku.sell_price,
            promoPriceVal,
            promoLabelVal,
            promoPctVal,
            promoEndsAtVal,
            publicUnits,
            sku.initial_stock ?? publicUnits,
            displayMode,
            hasSafetyBuffer,
            sku.updated || stamp
          )
      );
    } else {
      stmts.push(
        db
          .prepare(
            'UPDATE vendor_listings SET units_remaining = ?, initial_stock = ?, promo_price = ?, promo_label = ?, promo_discount_pct = ?, promo_ends_at = ?, has_safety_buffer = ?, updated = ? WHERE vendor_uid = ? AND id = ?'
          )
          .bind(
            publicUnits,
            sku.initial_stock ?? publicUnits,
            promoPriceVal,
            promoLabelVal,
            promoPctVal,
            promoEndsAtVal,
            hasSafetyBuffer,
            sku.updated || stamp,
            user.uid,
            listingId
          )
      );
      priceChecks.push([listingId, sku.sell_price]);
    }
  }
  if (priceChecks.length > 0) {
    stmts.push(
      db
        .prepare(
          `UPDATE vendor_listings SET price = json_extract(j.value, '$[1]') FROM json_each(?) AS j
           WHERE vendor_listings.id = json_extract(j.value, '$[0]') AND +vendor_listings.vendor_uid = ?
             AND vendor_listings.price IS NOT json_extract(j.value, '$[1]')`
        )
        .bind(JSON.stringify(priceChecks), user.uid)
    );
  }
  if (stmts.length === 0) return 0;
  const CHUNK_SIZE = 50;
  if (typeof db.batch === 'function') {
    for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
      await db.batch(stmts.slice(i, i + CHUNK_SIZE));
    }
  } else {
    for (const st of stmts) {
      await st.run();
    }
  }
  if (includeText) {
    await syncVendorListingsFtsEdge(db, user, skus, touchedIds, skuById).catch(() => undefined);
  } else if (ftsDeleteListingIds.length > 0) {
    // A sale never triggers the one-time rebuild: a leftover entry for a removed listing matches nothing.
    await deleteListingsFtsEdge(db, ftsDeleteListingIds).run().catch(() => undefined);
  }
  return kvBump(db, 'vendor:rev');
}

const FTS_INSERT_SQL =
  'INSERT OR REPLACE INTO vendor_listings_fts (rowid, listing_id, product, brand, category, specs, shop_name, county, town) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
const SEARCH_MATCH_CAP = 2000;
/** Wholesale sellers. Must stay word for word the WHERE of idx_vendor_listings_b2b_price. */
const B2B_LISTING_SQL =
  "(LOWER(COALESCE(business_type, '')) LIKE '%wholesal%' OR LOWER(COALESCE(business_type, '')) LIKE '%distributor%' OR COALESCE(verified_b2b_supplier, 0) = 1)";
const SEARCHED_COLUMNS = ['product', 'brand', 'category', 'specs', 'shop_name', 'county', 'town'];
const FTS_KEYED_FLAG = 'migration:listings_fts_keyed_rowid_v1';
const keyedFtsDbs = new WeakSet<D1Database>();

/**
 * listing_id is UNINDEXED in the FTS table, so finding a row by it scans the whole index.
 * Each row's rowid is therefore a hash of its listing_id (53 bits), which deletes can look up directly.
 */
function listingFtsRowid(listingId: string): number {
  let high = 0x811c9dc5;
  let low = 0x01000193;
  for (let i = 0; i < listingId.length; i += 1) {
    const code = listingId.charCodeAt(i);
    high = Math.imul(high ^ code, 0x01000193);
    low = Math.imul(low ^ code, 0x5bd1e995);
  }
  return (high & 0x1fffff) * 0x100000000 + (low >>> 0);
}

/** Rebuilds the search index once, because rows written before it was keyed cannot be found by rowid. */
async function ensureKeyedListingsFts(db: D1Database, refillIfEmpty = false): Promise<void> {
  if (!refillIfEmpty && keyedFtsDbs.has(db)) return;
  if ((await kvGet(db, FTS_KEYED_FLAG)) === '1') {
    const filled =
      !refillIfEmpty || (await db.prepare('SELECT 1 AS n FROM vendor_listings_fts LIMIT 1').first());
    if (filled) {
      keyedFtsDbs.add(db);
      return;
    }
  }
  await db.prepare('DELETE FROM vendor_listings_fts').run();
  let after = '';
  for (;;) {
    const page = await db
      .prepare(
        'SELECT id, product, brand, category, specs, shop_name, county, town FROM vendor_listings WHERE id > ? ORDER BY id LIMIT 500'
      )
      .bind(after)
      .all<Record<'id' | 'product' | 'brand' | 'category' | 'specs' | 'shop_name' | 'county' | 'town', string | null>>();
    const rows = page.results || [];
    if (rows.length === 0) break;
    const inserts = rows.map((r) =>
      db
        .prepare(FTS_INSERT_SQL)
        .bind(listingFtsRowid(r.id as string), r.id, r.product, r.brand || '', r.category, r.specs || '', r.shop_name, r.county, r.town)
    );
    if (typeof db.batch === 'function') {
      for (let i = 0; i < inserts.length; i += 40) await db.batch(inserts.slice(i, i + 40));
    } else {
      for (const stmt of inserts) await stmt.run();
    }
    after = rows[rows.length - 1].id as string;
  }
  await kvSet(db, FTS_KEYED_FLAG, '1', null);
  keyedFtsDbs.add(db);
}

function deleteListingsFtsEdge(db: D1Database, listingIds: string[]): D1PreparedStatement {
  return db
    .prepare('DELETE FROM vendor_listings_fts WHERE rowid IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(listingIds.map(listingFtsRowid)));
}

async function syncVendorListingsFtsEdge(
  db: D1Database,
  user: DbUserRow,
  skus: VendorSku[],
  touchedIds: Set<string>,
  skuByIdArg?: Map<string, VendorSku>
): Promise<void> {
  if (touchedIds.size === 0) return;
  const profile = parseVendorProfile(user.vendor_profile);
  const skuById = skuByIdArg ?? new Map<string, VendorSku>(skus.map((s) => [s.id, s]));
  await ensureKeyedListingsFts(db);
  // INSERT OR REPLACE overwrites a listing's entry by rowid, so only listings leaving the index need a delete.
  const stmts: D1PreparedStatement[] = [];
  const goneIds: string[] = [];
  for (const skuId of touchedIds) {
    const listingId = `${user.uid}:${skuId}`;
    const sku = skuById.get(skuId);
    if (sku && sku.published !== false && profile?.county && profile?.town) {
      stmts.push(
        db
          .prepare(FTS_INSERT_SQL)
          .bind(
            listingFtsRowid(listingId),
            listingId,
            sku.name,
            sku.brand || '',
            sku.category,
            sku.specs || '',
            profile.shop_name || user.username,
            profile.county,
            profile.town
          )
      );
    } else {
      goneIds.push(listingId);
    }
  }
  if (goneIds.length > 0) stmts.unshift(deleteListingsFtsEdge(db, goneIds));
  if (stmts.length === 0) return;
  if (typeof db.batch === 'function') {
    for (let i = 0; i < stmts.length; i += 40) {
      await db.batch(stmts.slice(i, i + 40));
    }
  } else {
    for (const st of stmts) await st.run();
  }
}

async function rebuildVendorListings(db: D1Database, user: DbUserRow, skus: VendorSku[]): Promise<number> {
  await ensureExtendedTables(db);
  const stmts: D1PreparedStatement[] = [
    db.prepare('DELETE FROM vendor_listings WHERE vendor_uid = ?').bind(user.uid),
  ];
  const profile = parseVendorProfile(user.vendor_profile);
  const hasLocation = Boolean(profile && profile.county && profile.town && profile.exact_location);
  if (hasLocation) {
    const published = skus.filter((s) => s.published !== false);
    const stamp = nowUtcIso();
    const displayMode = profile!.stock_display_mode === 'relative' ? 'relative' : 'exact';
    const verifiedB2bFlag = profile?.verified_b2b_supplier ? 1 : 0;
    for (const sku of published) {
      const canonicalKey =
        (sku.canonical_key || '').trim() || buildCanonicalProductKey(sku.name, sku.brand, sku.unit);
      const bizType = normalizeBusinessVerticalId(profile?.business_type || sku.category);
      const safetyBuffer =
        sku.stock_safety_buffer !== undefined
          ? Math.max(0, Math.round(sku.stock_safety_buffer))
          : Math.max(0, Math.round(profile?.stock_safety_buffer ?? 0));
      const publicUnits = computeBufferedPublicUnits(sku.units_remaining, safetyBuffer);
      const promoPriceVal =
        typeof sku.promo_price === 'number' &&
        Number.isFinite(sku.promo_price) &&
        sku.promo_price > 0 &&
        sku.promo_price < sku.sell_price
          ? Math.round(sku.promo_price * 100) / 100
          : null;
      const promoPctVal =
        promoPriceVal && sku.sell_price > 0
          ? sku.promo_discount_pct && sku.promo_discount_pct > 0
            ? Math.round(sku.promo_discount_pct)
            : Math.max(1, Math.min(95, Math.round(((sku.sell_price - promoPriceVal) / sku.sell_price) * 100)))
          : null;
      const promoLabelVal =
        promoPriceVal || sku.promo_label
          ? String(sku.promo_label || '').trim().slice(0, 40) || null
          : null;
      const promoEndsAtVal =
        promoPriceVal && sku.promo_ends_at
          ? String(sku.promo_ends_at).trim().slice(0, 32) || null
          : null;
      stmts.push(
        db
          .prepare(
            'INSERT OR REPLACE INTO vendor_listings (id, vendor_uid, vendor_username, vendor_icon, business_type, verified_b2b_supplier, shop_name, county, town, exact_location, contact_info, allow_message, product, brand, barcode, canonical_key, specs, item_mode, custom_fields, image_url, category, unit, price, promo_price, promo_label, promo_discount_pct, promo_ends_at, units_remaining, initial_stock, stock_display_mode, has_safety_buffer, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(
            `${user.uid}:${sku.id}`,
            user.uid,
            user.username,
            profile!.icon || null,
            bizType,
            verifiedB2bFlag,
            profile!.shop_name || user.username,
            profile!.county,
            profile!.town,
            profile!.exact_location,
            sku.contact_info || profile!.contact_info || null,
            user.msg_visible ? 1 : 0,
            sku.name,
            sku.brand || null,
            sku.barcode ? String(sku.barcode).trim().slice(0, 40) : null,
            canonicalKey || null,
            sku.specs ? String(sku.specs).trim().slice(0, 280) : null,
            sku.item_mode ? String(sku.item_mode).trim().slice(0, 60) : null,
            sku.custom_fields ? JSON.stringify(sku.custom_fields) : null,
            sku.image_url || null,
            sku.category,
            sku.unit,
            sku.sell_price,
            promoPriceVal,
            promoLabelVal,
            promoPctVal,
            promoEndsAtVal,
            publicUnits,
            sku.initial_stock ?? publicUnits,
            displayMode,
            safetyBuffer > 0 ? 1 : 0,
            sku.updated || stamp
          )
      );
    }
  }
  const CHUNK_SIZE = 50;
  if (typeof db.batch === 'function') {
    for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
      await db.batch(stmts.slice(i, i + CHUNK_SIZE));
    }
  } else {
    for (const st of stmts) {
      await st.run();
    }
  }
  return kvBump(db, 'vendor:rev');
}

export function isAllowedCorsOrigin(
  origin: string | null,
  request?: Request | null,
  env?: Pick<Env, 'ALLOWED_ORIGINS' | 'ENVIRONMENT' | 'NODE_ENV'>
): boolean {
  let requestOrigin: string | null = null;
  if (request?.url) {
    try {
      requestOrigin = new URL(request.url).origin;
    } catch {
      requestOrigin = null;
    }
  }
  return isCorsOriginAllowed({
    origin,
    requestOrigin,
    allowedOrigins: env?.ALLOWED_ORIGINS,
    runtimeInput: env,
  });
}

function withCors(req: Request, res: Response, env?: Env): Response {
  const origin = req.headers.get('origin');
  if (!origin || !isAllowedCorsOrigin(origin, req, env)) return res;
  const headers = new Headers(res.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Vary', 'Origin');
  headers.set('Access-Control-Allow-Credentials', 'true');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Requested-With, X-Store-Key, X-File-Mime, Idempotency-Key, X-Staff-Role, X-Staff-Id, X-Business-Id'
  );
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

const ensuredExtendedDbs = new WeakSet<D1Database>();
const inflightExtendedDbs = new WeakMap<D1Database, Promise<void>>();

async function ensureExtendedTables(
  db: D1Database,
  env?: RuntimeEnvironmentInput
): Promise<void> {
  if (ensuredExtendedDbs.has(db)) return;
  const pending = inflightExtendedDbs.get(db);
  if (pending) {
    await pending;
    return;
  }

  const runPromise = (async () => {
    const check = await verifyExtendedSchemaReady(db);
    if (check.ready) {
      ensuredExtendedDbs.add(db);
      return;
    }

    if (isStrictSchemaEnvironment(env)) {
      throw new SchemaNotReadyError(check.missing);
    }

    await runExtendedTablesBootstrapLocalTest(db);
    ensuredExtendedDbs.add(db);
  })().finally(() => {
    inflightExtendedDbs.delete(db);
  });

  inflightExtendedDbs.set(db, runPromise);
  await runPromise;
}

async function runExtendedTablesBootstrapLocalTest(db: D1Database): Promise<void> {

  const createTableDdls = [
    'CREATE TABLE IF NOT EXISTS encrypted_vaults (user_id TEXT PRIMARY KEY, vault_salt TEXT NOT NULL, wrapped_dek_pw TEXT NOT NULL, wrapped_dek_recovery TEXT NOT NULL, vault_ciphertext TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS encrypted_files (file_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, r2_key TEXT NOT NULL, size_bytes INTEGER NOT NULL, mime_type TEXT NOT NULL, created_at INTEGER NOT NULL)',
    "CREATE TABLE IF NOT EXISTS shop_staff (id TEXT PRIMARY KEY, shop_uid TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'cashier', pin_salt TEXT NOT NULL, pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'active', created TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS ads (id TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, owner_username TEXT, shop_name TEXT NOT NULL, county TEXT, town TEXT, exact_location TEXT, contact_info TEXT, title TEXT NOT NULL, description TEXT NOT NULL, offer_policy TEXT, payment_method TEXT, link_url TEXT, image_url TEXT, status TEXT NOT NULL DEFAULT 'unpaid', active INTEGER NOT NULL DEFAULT 0, amount_kes INTEGER NOT NULL DEFAULT 100, mpesa_receipt TEXT, updated TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS mpesa_payments (checkout_request_id TEXT PRIMARY KEY, merchant_request_id TEXT, ad_id TEXT NOT NULL, owner_uid TEXT NOT NULL, phone TEXT NOT NULL, amount INTEGER NOT NULL, payment_purpose TEXT NOT NULL DEFAULT 'AD_PROMOTION', status TEXT NOT NULL DEFAULT 'pending', mpesa_receipt TEXT, result_code INTEGER, result_desc TEXT, created TEXT NOT NULL, updated TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, owner_username TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, county TEXT NOT NULL, venue TEXT NOT NULL, event_date TEXT NOT NULL, event_time TEXT NOT NULL DEFAULT '10:00', entry_fee_kes INTEGER NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '', organizer_name TEXT NOT NULL, is_featured INTEGER NOT NULL DEFAULT 0, mpesa_receipt TEXT, created TEXT NOT NULL, updated TEXT NOT NULL, expires_at TEXT)",
    "CREATE TABLE IF NOT EXISTS canonical_catalog (id TEXT PRIMARY KEY, name TEXT NOT NULL, canonical_key TEXT NOT NULL, department TEXT NOT NULL, category TEXT NOT NULL, brand TEXT, unit TEXT NOT NULL DEFAULT 'unit(s)', specs TEXT, ref_price REAL NOT NULL DEFAULT 0, barcode TEXT, store_hint TEXT, county TEXT, search_text TEXT DEFAULT '')",
    'CREATE TABLE IF NOT EXISTS transport_routes (id TEXT PRIMARY KEY, origin_county TEXT NOT NULL, origin_town TEXT NOT NULL, destination_county TEXT NOT NULL, destination_town TEXT NOT NULL, mode TEXT NOT NULL, operator_hint TEXT, distance_km REAL NOT NULL DEFAULT 0, est_duration_min INTEGER NOT NULL DEFAULT 0, fare_min_kes REAL NOT NULL DEFAULT 0, fare_max_kes REAL NOT NULL DEFAULT 0, fare_typical_kes REAL NOT NULL DEFAULT 0, notes TEXT)',
    'CREATE TABLE IF NOT EXISTS etims_counters (uid TEXT PRIMARY KEY, last_invc_no INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL)',
    "CREATE TABLE IF NOT EXISTS etims_queue (id TEXT PRIMARY KEY, uid TEXT NOT NULL, receipt_id TEXT NOT NULL, invc_no INTEGER NOT NULL, org_invc_no INTEGER, rcpt_ty_cd TEXT NOT NULL DEFAULT 'S', mode TEXT NOT NULL DEFAULT 'oscu', payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'QUEUED_OFFLINE', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, created TEXT NOT NULL, updated TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS register_shifts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, register_name TEXT NOT NULL DEFAULT 'Counter 1', z_report_seq TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'OPEN', opened_by_id TEXT, opened_by_name TEXT NOT NULL, closed_by_id TEXT, closed_by_name TEXT, verified_by_name TEXT, opened_at TEXT NOT NULL, closed_at TEXT, opening_float_kes REAL NOT NULL DEFAULT 0, expected_cash_kes REAL, declared_cash_kes REAL, cash_variance_kes REAL, denominations_json TEXT, closing_notes TEXT, z_report_snapshot_json TEXT)",
    'CREATE TABLE IF NOT EXISTS shift_cash_movements (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, shift_id TEXT NOT NULL, movement_type TEXT NOT NULL, amount_kes REAL NOT NULL, reason TEXT NOT NULL, recorded_by_id TEXT, recorded_by_name TEXT NOT NULL, authorized_by TEXT, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS pos_audit_events (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, shift_id TEXT, event_type TEXT NOT NULL, sku_id TEXT, sku_name TEXT, qty REAL, original_amount REAL, adjusted_amount REAL, delta_amount REAL, receipt_no TEXT, reason TEXT, staff_id TEXT, staff_name TEXT NOT NULL, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS platform_config (config_key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL)',
    "CREATE TABLE IF NOT EXISTS daily_branch_summary (uid TEXT NOT NULL, branch_id TEXT NOT NULL DEFAULT 'main', business_date TEXT NOT NULL, receipt_count INTEGER NOT NULL DEFAULT 0, revenue_kes REAL NOT NULL DEFAULT 0, cost_kes REAL NOT NULL DEFAULT 0, profit_kes REAL NOT NULL DEFAULT 0, cash_kes REAL NOT NULL DEFAULT 0, mpesa_kes REAL NOT NULL DEFAULT 0, card_kes REAL NOT NULL DEFAULT 0, credit_kes REAL NOT NULL DEFAULT 0, tax_kes REAL NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (uid, branch_id, business_date))",
    'CREATE TABLE IF NOT EXISTS pos_receipt_batches (batch_id TEXT PRIMARY KEY, uid TEXT NOT NULL, branch_id TEXT NOT NULL, business_date TEXT NOT NULL, line_count INTEGER NOT NULL, gross_total_kes REAL NOT NULL, items_gz BLOB NOT NULL, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS business_licenses (uid TEXT PRIMARY KEY, tier_id TEXT NOT NULL, billing TEXT NOT NULL, issued_at_ms INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, grace_days INTEGER NOT NULL DEFAULT 3, license_token TEXT NOT NULL, updated_at TEXT NOT NULL)',
    "CREATE TABLE IF NOT EXISTS subscription_payments (id TEXT PRIMARY KEY, uid TEXT NOT NULL, username TEXT NOT NULL, shop_name TEXT, business_type TEXT, tier TEXT NOT NULL, billing TEXT NOT NULL, method TEXT NOT NULL, payment_purpose TEXT NOT NULL DEFAULT 'SUBSCRIPTION', amount_kes INTEGER NOT NULL, base_amount_kes INTEGER NOT NULL, discount_pct INTEGER NOT NULL DEFAULT 0, discount_kes INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', phone TEXT, checkout_request_id TEXT, merchant_request_id TEXT, mpesa_receipt TEXT, reference TEXT, notes TEXT, source_platform TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, paid_at TEXT, marked_paid_by TEXT)",
    'CREATE TABLE IF NOT EXISTS vendor_subscription_overrides (uid TEXT PRIMARY KEY, username TEXT, shop_name TEXT, business_type TEXT, comp_free_tier TEXT, expires_at TEXT, lifetime_founding INTEGER NOT NULL DEFAULT 0, discount_pct INTEGER NOT NULL DEFAULT 0, reason TEXT, granted_by TEXT, granted_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS vendor_quota_snapshot (uid TEXT PRIMARY KEY, sku_count INTEGER NOT NULL DEFAULT 0, staff_count INTEGER NOT NULL DEFAULT 0, manager_count INTEGER NOT NULL DEFAULT 0, paid_until TEXT, updated_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS admin_audit_logs (id TEXT PRIMARY KEY, actor_uid TEXT NOT NULL, actor_username TEXT NOT NULL, action TEXT NOT NULL, target_uid TEXT, target_username TEXT, reference TEXT, reason TEXT, amount_kes INTEGER, details TEXT, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS failed_stk_logs (id TEXT PRIMARY KEY, checkout_request_id TEXT, owner_uid TEXT NOT NULL, username TEXT, shop_name TEXT, payment_purpose TEXT NOT NULL, phone TEXT NOT NULL, amount_kes INTEGER NOT NULL, result_code INTEGER, error_message TEXT NOT NULL, created_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS business_type_configs (business_type TEXT PRIMARY KEY, free_max_skus INTEGER, starter_max_skus INTEGER, growth_max_skus INTEGER, business_max_skus INTEGER, enterprise_max_skus INTEGER, updated_at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS vendor_sale_uuids (uid TEXT NOT NULL, sale_uuid TEXT NOT NULL, receipt_id TEXT NOT NULL, receipt_no TEXT, created_at TEXT NOT NULL, PRIMARY KEY (uid, sale_uuid))',
    "CREATE TABLE IF NOT EXISTS vendor_etims_billing (uid TEXT PRIMARY KEY, etims_enabled INTEGER NOT NULL DEFAULT 0, etims_expires_at TEXT, etims_source TEXT NOT NULL DEFAULT 'disabled', etims_override_reason TEXT, updated_at TEXT NOT NULL)",
    'CREATE TABLE IF NOT EXISTS coa_accounts (business_id TEXT NOT NULL, account_code TEXT NOT NULL, name TEXT NOT NULL, account_type TEXT NOT NULL, normal_side TEXT NOT NULL, subtype TEXT, vertical_tag TEXT, is_system INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, PRIMARY KEY (business_id, account_code))',
    "CREATE TABLE IF NOT EXISTS journal_entries (id TEXT PRIMARY KEY, business_id TEXT NOT NULL, entry_date TEXT NOT NULL, period_ym TEXT NOT NULL, source_type TEXT NOT NULL, source_id TEXT, memo TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'KES', fx_rate REAL NOT NULL DEFAULT 1, total_debit_kes REAL NOT NULL, total_credit_kes REAL NOT NULL, created_by TEXT, created_at TEXT NOT NULL)",
    'CREATE TABLE IF NOT EXISTS journal_lines (id TEXT PRIMARY KEY, journal_id TEXT NOT NULL, business_id TEXT NOT NULL, period_ym TEXT NOT NULL, account_code TEXT NOT NULL, debit_kes REAL NOT NULL DEFAULT 0, credit_kes REAL NOT NULL DEFAULT 0, line_memo TEXT, dimension_tag TEXT)',
    'CREATE TABLE IF NOT EXISTS account_balances (business_id TEXT NOT NULL, account_code TEXT NOT NULL, period_ym TEXT NOT NULL, debit_total REAL NOT NULL DEFAULT 0, credit_total REAL NOT NULL DEFAULT 0, net_balance REAL NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (business_id, account_code, period_ym))',
    "CREATE TABLE IF NOT EXISTS fixed_assets (id TEXT PRIMARY KEY, business_id TEXT NOT NULL, name TEXT NOT NULL, asset_category TEXT NOT NULL, purchase_date TEXT NOT NULL, cost_kes REAL NOT NULL, salvage_value_kes REAL NOT NULL DEFAULT 0, useful_life_months INTEGER NOT NULL DEFAULT 36, accumulated_dep_kes REAL NOT NULL DEFAULT 0, last_depreciated_ym TEXT, status TEXT NOT NULL DEFAULT 'ACTIVE', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS admin_saas_expenses (id TEXT PRIMARY KEY, category_code TEXT NOT NULL, title TEXT NOT NULL, vendor_name TEXT, amount_kes REAL NOT NULL, expense_date TEXT NOT NULL, payment_method TEXT NOT NULL DEFAULT 'mpesa', reference TEXT, notes TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS canonical_media (media_id TEXT PRIMARY KEY, canonical_id TEXT NOT NULL, content_hash TEXT NOT NULL, r2_key TEXT NOT NULL, mime_type TEXT NOT NULL DEFAULT 'image/webp', width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0, size_bytes INTEGER NOT NULL DEFAULT 0, inline_fallback TEXT, uploaded_by TEXT NOT NULL, created_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS marketplace_orders (id TEXT PRIMARY KEY, order_code TEXT NOT NULL UNIQUE, parent_checkout_id TEXT, business_id TEXT NOT NULL, shop_name TEXT NOT NULL, store_slug TEXT NOT NULL, shopper_hash TEXT NOT NULL, shopper_name TEXT NOT NULL, shopper_phone TEXT NOT NULL, fulfillment_mode TEXT NOT NULL, delivery_address TEXT, payment_method TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'PENDING_VENDOR_DIRECT', vendor_mpesa_ref TEXT, subtotal_kes REAL NOT NULL DEFAULT 0, discount_kes REAL NOT NULL DEFAULT 0, total_kes REAL NOT NULL DEFAULT 0, items_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'NEW', redeemed_sale_id TEXT, kra_rcpt_no TEXT, source_surface TEXT NOT NULL DEFAULT 'shop_subdomain', referral_tag TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS affiliate_attributions (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, code_type TEXT NOT NULL, shopper_hash TEXT NOT NULL, business_id TEXT NOT NULL, shop_name TEXT, sku_id TEXT, sku_name TEXT, promo_id TEXT, promo_title TEXT, discovery_timestamp TEXT NOT NULL, source_surface TEXT NOT NULL, referral_tag TEXT, discount_pct REAL NOT NULL DEFAULT 0, discount_kes REAL NOT NULL DEFAULT 0, order_total_kes REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'CLAIMED', sale_id TEXT, kra_rcpt_no TEXT, commission_rate_pct REAL NOT NULL DEFAULT 0, commission_amount_kes REAL NOT NULL DEFAULT 0, billed_cycle_ym TEXT, billed_invoice_id TEXT, redeemed_at TEXT, created_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS coa_system_roles (business_id TEXT NOT NULL, role_key TEXT NOT NULL, account_code TEXT NOT NULL, verification_status TEXT NOT NULL DEFAULT 'VERIFIED', updated_at TEXT NOT NULL, PRIMARY KEY (business_id, role_key))",
    "CREATE TABLE IF NOT EXISTS accounting_periods (business_id TEXT NOT NULL, period_ym TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SOFT_LOCKED', 'LOCKED')), locked_by TEXT, locked_at TEXT, lock_reason TEXT, fiscal_year INTEGER, soft_closed_by TEXT, soft_closed_at TEXT, closed_by TEXT, closed_at TEXT, closing_journal_id TEXT, checklist_snapshot_json TEXT, opened_next_period_ym TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (business_id, period_ym))",
  ];
  if (typeof db.batch === 'function') {
    await db.batch(createTableDdls.map((sql) => db.prepare(sql)));
  } else {
    for (const sql of createTableDdls) {
      await db.prepare(sql).run();
    }
  }

  const alterColumns = [
    'ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT \'full\' CHECK (scope IN (\'full\', \'signin\'))',
    'ALTER TABLE users ADD COLUMN firebase_uid TEXT',
    'ALTER TABLE users ADD COLUMN phone_number TEXT',
    "ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password'",
    'ALTER TABLE users ADD COLUMN has_local_password INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE events ADD COLUMN event_type TEXT',
    'ALTER TABLE events ADD COLUMN dress_code TEXT',
    'ALTER TABLE events ADD COLUMN total_seats INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE events ADD COLUMN tickets_sold INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE events ADD COLUMN setup_cost_kes INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE events ADD COLUMN linked_sku_id TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN barcode TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN canonical_key TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN specs TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN vendor_icon TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN initial_stock REAL',
    'ALTER TABLE vendor_listings ADD COLUMN stock_display_mode TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN business_type TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN item_mode TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN custom_fields TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN image_url TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN verified_b2b_supplier INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE vendor_listings ADD COLUMN promo_price REAL',
    'ALTER TABLE vendor_listings ADD COLUMN promo_label TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN promo_discount_pct REAL',
    'ALTER TABLE vendor_listings ADD COLUMN promo_ends_at TEXT',
    'ALTER TABLE vendor_listings ADD COLUMN has_safety_buffer INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE ads ADD COLUMN owner_business_type TEXT',
    'ALTER TABLE ads ADD COLUMN verified_b2b_supplier INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE ads ADD COLUMN ad_tier TEXT',
    'ALTER TABLE ads ADD COLUMN tier_label TEXT',
    'ALTER TABLE ads ADD COLUMN duration_days INTEGER',
    'ALTER TABLE ads ADD COLUMN priority_rank INTEGER',
    'ALTER TABLE ads ADD COLUMN expires_at TEXT',
    'ALTER TABLE ads ADD COLUMN promo_badge TEXT',
    'ALTER TABLE ads ADD COLUMN promo_price_kes REAL',
    'ALTER TABLE ads ADD COLUMN original_price_kes REAL',
    'ALTER TABLE ads ADD COLUMN valid_until TEXT',
    'ALTER TABLE market_prices ADD COLUMN image_url TEXT',
    "ALTER TABLE shop_staff ADD COLUMN status TEXT NOT NULL DEFAULT 'active'",
    'ALTER TABLE shop_staff ADD COLUMN credentials_version INTEGER NOT NULL DEFAULT 1',
    // Company ID and password (migration 0095). Columns only; the unique index lives in the migration.
    'ALTER TABLE shop_staff ADD COLUMN company_id TEXT',
    'ALTER TABLE shop_staff ADD COLUMN password_salt TEXT',
    'ALTER TABLE shop_staff ADD COLUMN password_hash TEXT',
    'ALTER TABLE shop_staff ADD COLUMN password_set_at INTEGER',
    'ALTER TABLE shop_staff ADD COLUMN contract_end TEXT',
    'ALTER TABLE shop_staff ADD COLUMN lock_stage INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE shop_staff ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE shop_staff ADD COLUMN locked_until INTEGER',
    'ALTER TABLE shop_staff ADD COLUMN permanently_locked INTEGER NOT NULL DEFAULT 0',
    // Session policy (migration 0096).
    'ALTER TABLE sessions ADD COLUMN last_active_sec INTEGER',
    "ALTER TABLE sessions ADD COLUMN risk_tier TEXT NOT NULL DEFAULT 'normal'",
    "ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'full'",
    "ALTER TABLE mpesa_payments ADD COLUMN payment_purpose TEXT NOT NULL DEFAULT 'AD_PROMOTION'",
    "ALTER TABLE subscription_payments ADD COLUMN payment_purpose TEXT NOT NULL DEFAULT 'SUBSCRIPTION'",
    'ALTER TABLE vendor_subscription_overrides ADD COLUMN lifetime_founding INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE coa_accounts ADD COLUMN normal_balance TEXT',
    'ALTER TABLE coa_accounts ADD COLUMN parent_code TEXT',
    'ALTER TABLE coa_accounts ADD COLUMN level INTEGER NOT NULL DEFAULT 3',
    "ALTER TABLE coa_accounts ADD COLUMN tags TEXT DEFAULT '[]'",
    'ALTER TABLE coa_accounts ADD COLUMN system_role TEXT',
    'ALTER TABLE coa_accounts ADD COLUMN is_postable INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE coa_accounts ADD COLUMN updated_at TEXT',
    'ALTER TABLE encrypted_files ADD COLUMN content_hash TEXT',
    'ALTER TABLE encrypted_files ADD COLUMN inline_fallback TEXT',
    "ALTER TABLE encrypted_files ADD COLUMN storage_backend TEXT NOT NULL DEFAULT 'r2'",
    'ALTER TABLE canonical_media ADD COLUMN business_id TEXT',
    "ALTER TABLE canonical_media ADD COLUMN storage_backend TEXT NOT NULL DEFAULT 'inline_d1'",
    'ALTER TABLE journal_entries ADD COLUMN legal_entity_id TEXT',
    "ALTER TABLE journal_entries ADD COLUMN branch_id TEXT NOT NULL DEFAULT 'main'",
    'ALTER TABLE journal_entries ADD COLUMN idempotency_key TEXT',
    'ALTER TABLE journal_entries ADD COLUMN total_debit_minor INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE journal_entries ADD COLUMN total_credit_minor INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE journal_entries ADD COLUMN entry_kind TEXT NOT NULL DEFAULT 'STANDARD'",
    'ALTER TABLE journal_entries ADD COLUMN reversed_journal_id TEXT',
    'ALTER TABLE journal_entries ADD COLUMN reversed_by_journal_id TEXT',
    'ALTER TABLE journal_entries ADD COLUMN reversal_reason TEXT',
    'ALTER TABLE journal_entries ADD COLUMN is_suspense INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE journal_entries ADD COLUMN suspense_cleared_by_journal_id TEXT',
    'ALTER TABLE journal_entries ADD COLUMN parent_journal_id TEXT',
    'ALTER TABLE journal_entries ADD COLUMN template_id TEXT',
    'ALTER TABLE journal_lines ADD COLUMN branch_id TEXT',
    'ALTER TABLE journal_lines ADD COLUMN debit_minor INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE journal_lines ADD COLUMN credit_minor INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE account_balances ADD COLUMN debit_total_minor INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE account_balances ADD COLUMN credit_total_minor INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE account_balances ADD COLUMN net_balance_minor INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE accounting_periods ADD COLUMN fiscal_year INTEGER',
    'ALTER TABLE accounting_periods ADD COLUMN soft_closed_by TEXT',
    'ALTER TABLE accounting_periods ADD COLUMN soft_closed_at TEXT',
    'ALTER TABLE accounting_periods ADD COLUMN closed_by TEXT',
    'ALTER TABLE accounting_periods ADD COLUMN closed_at TEXT',
    'ALTER TABLE accounting_periods ADD COLUMN closing_journal_id TEXT',
    'ALTER TABLE accounting_periods ADD COLUMN checklist_snapshot_json TEXT',
    'ALTER TABLE accounting_periods ADD COLUMN opened_next_period_ym TEXT',
    'ALTER TABLE vendor_etims_billing ADD COLUMN etims_override_reason TEXT',
    'ALTER TABLE mpesa_payments ADD COLUMN callback_token_hash TEXT',
    'ALTER TABLE subscription_payments ADD COLUMN callback_token_hash TEXT',
    'ALTER TABLE marketplace_orders ADD COLUMN callback_token_hash TEXT',
  ];
  for (const sql of alterColumns) {
    try {
      await db.prepare(sql).run();
    } catch {
      // column already exists
    }
  }

  const indexDdls = [
    'CREATE INDEX IF NOT EXISTS idx_users_firebase_uid ON users (firebase_uid)',
    'CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone_number)',
    'CREATE INDEX IF NOT EXISTS idx_users_pending_admin ON users (pending, admin, approved)',
    'CREATE INDEX IF NOT EXISTS idx_users_email_verified ON users (email, email_verified)',
    'CREATE INDEX IF NOT EXISTS idx_users_msg_visible ON users (pending, approved, msg_visible, username)',
    'CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions (uid, expires)',
    'CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires)',
    'CREATE INDEX IF NOT EXISTS idx_chat_threads_kind_updated ON chat_threads (kind, updated DESC)',
    'CREATE INDEX IF NOT EXISTS idx_events_date_feat ON events (event_date, is_featured DESC)',
    'CREATE INDEX IF NOT EXISTS idx_market_prices_date ON market_prices (date DESC)',
    'CREATE INDEX IF NOT EXISTS idx_encrypted_files_user ON encrypted_files (user_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_vendor_listings_canonical_price ON vendor_listings (canonical_key, price ASC)',
    'CREATE INDEX IF NOT EXISTS idx_vendor_listings_town_filter ON vendor_listings (LOWER(town), price ASC)',
    `CREATE INDEX IF NOT EXISTS idx_vendor_listings_b2b_price ON vendor_listings (price ASC) WHERE ${B2B_LISTING_SQL}`,
    'CREATE INDEX IF NOT EXISTS idx_vendor_listings_category_price ON vendor_listings (LOWER(category), price ASC)',
    'CREATE INDEX IF NOT EXISTS idx_vendor_listings_county_price ON vendor_listings (LOWER(county), price ASC)',
    'CREATE INDEX IF NOT EXISTS idx_vendor_listings_county_category_price ON vendor_listings (LOWER(county), LOWER(category), price ASC)',
    'CREATE INDEX IF NOT EXISTS idx_canonical_catalog_key ON canonical_catalog (canonical_key)',
    'CREATE INDEX IF NOT EXISTS idx_canonical_catalog_dept_price ON canonical_catalog (department, ref_price ASC)',
    'CREATE INDEX IF NOT EXISTS idx_canonical_catalog_barcode ON canonical_catalog (barcode)',
    'CREATE INDEX IF NOT EXISTS idx_transport_routes_corridor ON transport_routes (origin_county, origin_town, destination_county, destination_town)',
    'CREATE INDEX IF NOT EXISTS idx_transport_routes_dest ON transport_routes (destination_county, destination_town, mode)',
    'CREATE INDEX IF NOT EXISTS idx_etims_queue_uid_status ON etims_queue (uid, status, created DESC)',
    'CREATE INDEX IF NOT EXISTS idx_etims_queue_receipt ON etims_queue (uid, receipt_id)',
    'CREATE INDEX IF NOT EXISTS idx_events_county_date_feat ON events (county, event_date, is_featured DESC)',
    'CREATE INDEX IF NOT EXISTS idx_kv_store_expires ON kv_store (expires_at)',
    'CREATE INDEX IF NOT EXISTS idx_market_prices_canon_date ON market_prices (product, date DESC)',
    'CREATE INDEX IF NOT EXISTS idx_register_shifts_tenant_opened ON register_shifts (tenant_id, opened_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_shift_movements_shift ON shift_cash_movements (shift_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_pos_audit_tenant_created ON pos_audit_events (tenant_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_daily_branch_summary_uid_date ON daily_branch_summary (uid, business_date DESC)',
    'CREATE INDEX IF NOT EXISTS idx_pos_receipt_batches_uid_date ON pos_receipt_batches (uid, business_date DESC)',
    'CREATE INDEX IF NOT EXISTS idx_sub_payments_uid_created ON subscription_payments (uid, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_sub_payments_status_created ON subscription_payments (status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_sub_payments_checkout ON subscription_payments (checkout_request_id)',
    'CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs (created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_admin_audit_target ON admin_audit_logs (target_uid, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_failed_stk_created ON failed_stk_logs (created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_failed_stk_purpose ON failed_stk_logs (payment_purpose, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_vendor_sale_uuids_uid ON vendor_sale_uuids (uid, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_journal_entries_biz_date ON journal_entries (business_id, entry_date DESC, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_journal_entries_source ON journal_entries (business_id, source_type, source_id)',
    'CREATE INDEX IF NOT EXISTS idx_journal_lines_journal ON journal_lines (journal_id)',
    'CREATE INDEX IF NOT EXISTS idx_journal_lines_biz_period ON journal_lines (business_id, period_ym, account_code)',
    'CREATE INDEX IF NOT EXISTS idx_account_balances_biz_period ON account_balances (business_id, period_ym)',
    'CREATE INDEX IF NOT EXISTS idx_fixed_assets_biz ON fixed_assets (business_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_admin_saas_expenses_date ON admin_saas_expenses (expense_date DESC)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_canonical_media_canon ON canonical_media (canonical_id)',
    'CREATE INDEX IF NOT EXISTS idx_canonical_media_hash ON canonical_media (content_hash)',
    'CREATE INDEX IF NOT EXISTS idx_marketplace_orders_biz ON marketplace_orders (business_id, status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_marketplace_orders_code ON marketplace_orders (order_code)',
    'CREATE INDEX IF NOT EXISTS idx_affiliate_attr_biz ON affiliate_attributions (business_id, status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_affiliate_attr_code ON affiliate_attributions (code)',
    'CREATE INDEX IF NOT EXISTS idx_coa_accounts_biz_parent ON coa_accounts (business_id, parent_code)',
    'CREATE INDEX IF NOT EXISTS idx_coa_system_roles_biz_acct ON coa_system_roles (business_id, account_code)',
    'CREATE INDEX IF NOT EXISTS idx_accounting_periods_biz_status ON accounting_periods (business_id, status, period_ym DESC)',
  ];
  for (const sql of indexDdls) {
    try {
      await db.prepare(sql).run();
    } catch {
      // index already exists
    }
  }

  try {
    await db
      .prepare(
        "CREATE VIRTUAL TABLE IF NOT EXISTS vendor_listings_fts USING fts5(listing_id UNINDEXED, product, brand, category, specs, shop_name, county, town, tokenize='unicode61')"
      )
      .run();
    await ensureKeyedListingsFts(db, true);
  } catch {
    // Non-fatal if FTS5 not enabled in local SQLite mock
  }

  const purgedFlag = await kvGet(db, 'migration:purge_legacy_pitch_v1');
  if (purgedFlag !== '1') {
    await purgeLegacyPitchDataEdge(db, false);
    await kvSet(db, 'migration:purge_legacy_pitch_v1', '1', null);
  }
}

async function assertNotReadOnlyStaffEdge(
  db: D1Database,
  request: Request,
  user: DbUserRow,
  env?: Pick<Env, 'REQUIRE_STAFF_TOKEN'>
): Promise<{
  actorUid: string;
  actorRole: string;
  staffId: string | null;
  isStaffActor: boolean;
}> {
  const actor = await resolveStaffActorForBusiness(
    db,
    request,
    {
      uid: user.uid,
      role: user.role,
      admin: user.admin,
    },
    { env }
  );
  if (!['admin', 'owner', 'manager', 'cashier'].includes(actor.actorRole)) {
    throw new EdgeApiError(403, 'Read-only Accountant/Auditor session cannot modify POS or ledger records.');
  }
  return actor;
}

async function ensureBusinessCoaSeededEdge(
  db: D1Database,
  businessId: string,
  businessType?: string | null
): Promise<CoaAccount[]> {
  await ensureExtendedTables(db);
  if (businessId !== '__platform_admin__') {
    const { coa } = await loadBusinessCoaWithRoles(db, businessId, businessType);
    return coa as CoaAccount[];
  }
  const existing = await db
    .prepare('SELECT business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active FROM coa_accounts WHERE business_id = ? ORDER BY account_code ASC')
    .bind(businessId)
    .all<{
      business_id: string;
      account_code: string;
      name: string;
      account_type: CoaAccount['account_type'];
      normal_side: CoaAccount['normal_side'];
      subtype?: string;
      vertical_tag?: string;
      is_system: number;
      active: number;
    }>();
  const seeded = seedAdminSaasChartOfAccounts(businessId);

  const have = new Map((existing.results || []).map((r) => [r.account_code, r]));
  const stamp = nowUtcIso();
  const stmts: D1PreparedStatement[] = [];
  for (const a of seeded) {
    const cur = have.get(a.account_code);
    if (!cur) {
      stmts.push(
        db
          .prepare(
            'INSERT OR IGNORE INTO coa_accounts (business_id, account_code, name, account_type, normal_side, normal_balance, parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(
            a.business_id,
            a.account_code,
            a.name,
            a.account_type,
            a.normal_side,
            a.normal_balance || a.normal_side,
            a.parent_code ?? null,
            a.level ?? 3,
            a.subtype || null,
            a.vertical_tag || null,
            JSON.stringify(a.tags || []),
            1,
            1,
            a.is_postable === false ? 0 : 1,
            stamp,
            stamp
          )
      );
    }
  }
  if (stmts.length > 0 && typeof db.batch === 'function') {
    await db.batch(stmts).catch(() => undefined);
  }
  return seeded;
}

async function assertAccountingPeriodOpenEdge(
  db: D1Database,
  businessId: string,
  periodYm: string,
  opts?: { allowAdjustingInSoftLock?: boolean; entryKind?: JournalEntryKind }
): Promise<void> {
  try {
    await assertAccountingPeriodOpen(db as unknown as Env['DB'], businessId, periodYm, opts);
  } catch (err) {
    if (err instanceof GuardError || err instanceof JournalPostingError) {
      throw new EdgeApiError(err.status, err.message, err.code);
    }
    throw err;
  }
}

async function postBalancedJournalEdge(
  db: D1Database,
  entry: (JournalEntryRecord & { idempotency_key?: string; entry_kind?: JournalEntryKind }) | null,
  coa: CoaAccount[],
  periodGuard?: { assertOpen(periodYm: string): Promise<void> }
): Promise<void> {
  if (!entry || !entry.lines || entry.lines.length < 2) return;
  await ensureExtendedTables(db);
  const existingId = await findExistingJournalId(db as unknown as Env['DB'], entry);
  if (existingId) return;

  const periodYm = entry.period_ym || periodYmFromDate(entry.entry_date);
  if (periodGuard) {
    try {
      await periodGuard.assertOpen(periodYm);
    } catch (err) {
      if (err instanceof GuardError || err instanceof JournalPostingError) {
        throw new EdgeApiError(err.status, err.message, err.code);
      }
      throw err;
    }
  } else {
    await assertAccountingPeriodOpenEdge(db, entry.business_id, periodYm, {
      entryKind: entry.entry_kind,
    });
  }

  let stmts: D1PreparedStatement[];
  try {
    const prepared = prepareBalancedJournalRecordStatements(db as unknown as Env['DB'], entry, coa);
    stmts = prepared.statements as unknown as D1PreparedStatement[];
  } catch (err) {
    if (err instanceof GuardError || err instanceof JournalPostingError) {
      throw new EdgeApiError(err.status, err.message, err.code);
    }
    throw err;
  }

  if (typeof db.batch === 'function') {
    await db.batch(stmts);
  } else {
    for (const s of stmts) await s.run();
  }
}

async function backfillBusinessErpIfEmptyEdge(
  db: D1Database,
  user: DbUserRow,
  state: VendorStateDoc
): Promise<CoaAccount[]> {
  const prof = parseVendorProfile(user.vendor_profile);
  const coa = await ensureBusinessCoaSeededEdge(db, user.uid, prof?.business_type);
  const hasEntry = await db
    .prepare('SELECT id FROM journal_entries WHERE business_id = ? LIMIT 1')
    .bind(user.uid)
    .first<{ id: string }>();
  if (hasEntry) return coa;

  // Hydrate recent receipts & restocks into balanced double-entry journals + account_balances once
  const groupedSales = new Map<string, VendorSale[]>();
  for (const s of (state.sales || []).slice(0, 300)) {
    const key = s.receipt_id || s.id;
    const arr = groupedSales.get(key) || [];
    arr.push(s);
    groupedSales.set(key, arr);
  }
  for (const [rcptId, lines] of groupedSales.entries()) {
    const hasCn = lines.some((l) => l.rcpt_ty_cd === 'R');
    if (hasCn) {
      const cn = buildJournalForCreditNote({
        journalId: `j_bf_cn_${rcptId.slice(0, 18)}`,
        businessId: user.uid,
        entryDate: (lines[0]?.date || nowUtcIso()).slice(0, 10),
        cnReceiptId: rcptId,
        cnReceiptNo: lines[0]?.receipt_no || rcptId,
        cnSales: lines,
        restockInventory: Boolean(lines[0]?.refund_restocked),
        createdBy: user.username,
        coa,
      });
      await postBalancedJournalEdge(db, cn, coa).catch(() => undefined);
    } else {
      const j = buildJournalForPosSalesBatch({
        journalId: `j_bf_pos_${rcptId.slice(0, 18)}`,
        businessId: user.uid,
        businessType: prof?.business_type,
        entryDate: (lines[0]?.date || nowUtcIso()).slice(0, 10),
        receiptId: rcptId,
        receiptNo: lines[0]?.receipt_no || rcptId,
        sales: lines,
        createdBy: user.username,
        coa,
      });
      await postBalancedJournalEdge(db, j, coa).catch(() => undefined);
    }
  }
  const restocksSlice = (state.restocks || []).slice(0, 100);
  if (restocksSlice.length > 0) {
    const rj = buildJournalForRestocksAndExpenses({
      journalId: `j_bf_rst_${user.uid.slice(0, 10)}`,
      businessId: user.uid,
      entryDate: (restocksSlice[0]?.date || nowUtcIso()).slice(0, 10),
      restocks: restocksSlice,
      createdBy: user.username,
      coa,
    });
    await postBalancedJournalEdge(db, rj, coa).catch(() => undefined);
  }
  return coa;
}

async function redeemAffiliateCodeOnSaleEdge(opts: {
  db: D1Database;
  user: DbUserRow;
  redeemCode: string;
  saleId: string;
  kraRcptNo: string;
  actualOrderTotalKes: number;
  coa: CoaAccount[];
}) {
  const code = String(opts.redeemCode || '').trim().toUpperCase();
  if (!code) return null;
  await ensureExtendedTables(opts.db);
  const attr = await opts.db
    .prepare('SELECT * FROM affiliate_attributions WHERE code = ? AND business_id = ?')
    .bind(code, opts.user.uid)
    .first<AffiliateAttributionRecord>();
  if (!attr) return null;

  const prof = parseVendorProfile(opts.user.vendor_profile);
  const rate = prof?.affiliate_opt_in
    ? Math.max(0, Math.min(35, Number(attr.commission_rate_pct || prof.affiliate_commission_rate || 5)))
    : 0;
  const gmv = Math.max(0, Number(opts.actualOrderTotalKes || attr.order_total_kes || 0));
  const commissionKes = Math.round(((gmv * rate) / 100) * 100) / 100;
  const stamp = nowUtcIso();
  const cycleYm = stamp.slice(0, 7);

  await opts.db
    .prepare(
      "UPDATE affiliate_attributions SET status = 'REDEEMED_AND_PAID', sale_id = ?, kra_rcpt_no = ?, order_total_kes = ?, commission_rate_pct = ?, commission_amount_kes = ?, billed_cycle_ym = ?, redeemed_at = ? WHERE code = ? AND business_id = ?"
    )
    .bind(opts.saleId, opts.kraRcptNo, gmv, rate, commissionKes, cycleYm, stamp, code, opts.user.uid)
    .run();

  await opts.db
    .prepare(
      "UPDATE marketplace_orders SET status = 'REDEEMED_AND_PAID', payment_status = 'PAID_TO_VENDOR', redeemed_sale_id = ?, kra_rcpt_no = ?, updated_at = ? WHERE order_code = ? AND business_id = ?"
    )
    .bind(opts.saleId, opts.kraRcptNo, stamp, code, opts.user.uid)
    .run()
    .catch(() => undefined);

  if (commissionKes > 0) {
    const roleMap = resolveSystemRolesMap({ coa: opts.coa });
    const affiliateExpAcct = resolveAccountCodeByRole(roleMap, 'affiliate_expense', opts.coa);
    const payablesAcct = resolveAccountCodeByRole(roleMap, 'payables', opts.coa);
    const bizExp = buildBalancedJournalEntry({
      id: `j_aff_exp_${code}`,
      business_id: opts.user.uid,
      entry_date: stamp.slice(0, 10),
      source_type: 'AFFILIATE',
      source_id: code,
      memo: `Maze Affiliate Commission (${rate}%) · ${code}`,
      created_by: opts.user.username,
      lines: [
        { account_code: affiliateExpAcct, debit_kes: commissionKes, credit_kes: 0, line_memo: `Attributed GMV KES ${gmv}` },
        { account_code: payablesAcct, debit_kes: 0, credit_kes: commissionKes, line_memo: 'Payable to Maze Platform' },
      ],
    });
    await postBalancedJournalEdge(opts.db, bizExp, opts.coa);
  }
  return { code, commission_kes: commissionKes };
}

async function hasActiveVerifiedAdminEdge(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare("SELECT uid FROM users WHERE admin = 1 AND pending = 0 AND uid NOT LIKE 'test_dev_%' LIMIT 1")
    .first<{ uid: string }>();
  return Boolean(row?.uid);
}

async function pruneExpiredPendingUsersEdge(db: D1Database, nowSec: number): Promise<void> {
  const cutoff = nowSec - PENDING_SECONDS;
  await db
    .prepare('DELETE FROM encrypted_vaults WHERE user_id IN (SELECT uid FROM users WHERE pending = 1 AND created_ts < ?)')
    .bind(cutoff)
    .run();
  await db
    .prepare('DELETE FROM users WHERE pending = 1 AND created_ts < ?')
    .bind(cutoff)
    .run();
}

async function purgeLegacyPitchDataEdge(db: D1Database, forceUserScan = false): Promise<number> {
  let removed = 0;
  for (const sql of [
    "DELETE FROM market_prices WHERE id LIKE 'pitch_%'",
    "DELETE FROM ads WHERE id LIKE 'pitch_%'",
    "DELETE FROM sponsored_ads WHERE id LIKE 'pitch_%'",
    "DELETE FROM vendor_listings WHERE id LIKE '%:pitch_%' OR vendor_uid LIKE 'pitch_%'",
    "DELETE FROM shop_staff WHERE id LIKE 'pitch_%'",
    "DELETE FROM events WHERE id LIKE 'pitch_%'",
  ]) {
    try {
      const res = await db.prepare(sql).run();
      removed += Number(res.meta?.changes || 0);
    } catch {
      // table may not have rows
    }
  }
  const shouldScanLedgers =
    forceUserScan ||
    Number((await db.prepare('SELECT COUNT(*) AS cnt FROM household_ledgers').first<{ cnt: number }>())?.cnt || 0) <= 500;
  if (shouldScanLedgers) {
    try {
      const stamp = nowUtcIso();
      let offset = 0;
      while (true) {
        const hRows = await db
          .prepare('SELECT uid, payload, rev FROM household_ledgers ORDER BY uid ASC LIMIT 200 OFFSET ?')
          .bind(offset)
          .all<{ uid: string; payload: string; rev: number }>();
        if (hRows.results.length === 0) break;
        for (const row of hRows.results) {
          const h = withStaticProducts(decodeZ<Partial<HouseholdData>>(row.payload));
          const nextPurchases = h.purchases.filter((p) => !isPitchRecordId(p.id));
          const nextSubs = (h.subscriptions || []).filter((s) => !isPitchRecordId(s.id));
          const nextPlans = (h.plans || []).filter((pl) => !isPitchRecordId(pl.id));
          const nextItems = h.shopping_items.filter((i) => !isPitchRecordId(i.id));
          const nextTrips = h.trips.filter((t) => !isPitchRecordId(t.id));
          const diff =
            (h.purchases.length - nextPurchases.length) +
            ((h.subscriptions || []).length - nextSubs.length) +
            ((h.plans || []).length - nextPlans.length) +
            (h.shopping_items.length - nextItems.length) +
            (h.trips.length - nextTrips.length);
          if (diff > 0) {
            removed += diff;
            const cleaned: HouseholdData = {
              ...h,
              purchases: nextPurchases,
              subscriptions: nextSubs,
              plans: nextPlans,
              shopping_items: nextItems,
              trips: nextTrips,
            };
            await db
              .prepare('INSERT OR REPLACE INTO household_ledgers (uid, payload, rev, updated) VALUES (?, ?, ?, ?)')
              .bind(row.uid, encodeZ(stripStaticProducts(cleaned)), (row.rev || 0) + 1, stamp)
              .run();
          }
        }
        if (hRows.results.length < 200) break;
        offset += 200;
      }
    } catch {
      // ignore ledger parse issues
    }
  }
  const shouldScanVendors =
    forceUserScan ||
    Number((await db.prepare('SELECT COUNT(*) AS cnt FROM vendor_states').first<{ cnt: number }>())?.cnt || 0) <= 500;
  if (shouldScanVendors) {
    try {
      let offset = 0;
      while (true) {
        const vRows = await db
          .prepare('SELECT uid, payload FROM vendor_states ORDER BY uid ASC LIMIT 200 OFFSET ?')
          .bind(offset)
          .all<{ uid: string; payload: string }>();
        if (vRows.results.length === 0) break;
        for (const row of vRows.results) {
          const { state: cleanedState, result: diff } = await mutateVendorStateEdge(db, row.uid, (vState) => {
            const nextSkus = vState.skus.filter((s) => !isPitchRecordId(s.id));
            const nextRestocks = vState.restocks.filter((r) => !isPitchRecordId(r.id));
            const nextSales = vState.sales.filter((s) => !isPitchRecordId(s.id));
            const nextDispatches = (vState.dispatches || []).filter((d) => !isPitchRecordId(d.id));
            const dCount =
              (vState.skus.length - nextSkus.length) +
              (vState.restocks.length - nextRestocks.length) +
              (vState.sales.length - nextSales.length) +
              ((vState.dispatches || []).length - nextDispatches.length);
            if (dCount === 0) return { changed: false, result: 0 };
            vState.skus = nextSkus;
            vState.restocks = nextRestocks;
            vState.sales = nextSales;
            vState.dispatches = nextDispatches;
            return { changed: true, result: dCount };
          }, undefined, NO_ROWS);
          if (diff > 0) {
            removed += diff;
            const owner = await db.prepare('SELECT * FROM users WHERE uid = ?').bind(row.uid).first<DbUserRow>();
            // A row-store record holds no products; rebuilding from it would drop every listing.
            if (owner && !cleanedState.rows_store) await rebuildVendorListings(db, owner, cleanedState.skus);
          }
        }
        if (vRows.results.length < 200) break;
        offset += 200;
      }
    } catch {
      // ignore vendor state parse issues
    }
  }
  await kvBump(db, 'market:rev');
  await kvBump(db, 'vendor:rev');
  return removed;
}

async function getTestAccountsStatusEdge(
  db: D1Database,
  env?: Env
): Promise<TestAccountsStatusResponse> {
  assertTestAccountsAllowed(env);
  const specs = buildTestAccountSpecs();
  const [userRows, listingCounts, priceCounts, eventCounts, adCounts, pitchMkt, pitchAds, pitchListings] =
    await Promise.all([
      db.prepare("SELECT * FROM users WHERE uid LIKE 'test_dev_%'").all<DbUserRow>(),
      db.prepare("SELECT vendor_uid AS uid, COUNT(*) AS cnt FROM vendor_listings WHERE vendor_uid LIKE 'test_dev_%' GROUP BY vendor_uid").all<{ uid: string; cnt: number }>(),
      db.prepare("SELECT owner_uid AS uid, COUNT(*) AS cnt FROM market_prices WHERE owner_uid LIKE 'test_dev_%' GROUP BY owner_uid").all<{ uid: string; cnt: number }>(),
      db.prepare("SELECT owner_uid AS uid, COUNT(*) AS cnt FROM events WHERE owner_uid LIKE 'test_dev_%' GROUP BY owner_uid").all<{ uid: string; cnt: number }>(),
      db.prepare("SELECT owner_uid AS uid, COUNT(*) AS cnt FROM ads WHERE owner_uid LIKE 'test_dev_%' GROUP BY owner_uid").all<{ uid: string; cnt: number }>(),
      db.prepare("SELECT COUNT(*) AS cnt FROM market_prices WHERE id LIKE 'pitch_%'").first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(*) AS cnt FROM ads WHERE id LIKE 'pitch_%'").first<{ cnt: number }>(),
      db.prepare("SELECT COUNT(*) AS cnt FROM vendor_listings WHERE id LIKE '%:pitch_%'").first<{ cnt: number }>(),
    ]);

  const userMap = new Map(userRows.results.map((u) => [u.uid, u]));
  const listMap = new Map(listingCounts.results.map((r) => [r.uid, Number(r.cnt || 0)]));
  const priceMap = new Map(priceCounts.results.map((r) => [r.uid, Number(r.cnt || 0)]));
  const eventMap = new Map(eventCounts.results.map((r) => [r.uid, Number(r.cnt || 0)]));
  const adMap = new Map(adCounts.results.map((r) => [r.uid, Number(r.cnt || 0)]));

  let activeCount = 0;
  let totalListings = 0;
  let totalMarketPrices = 0;
  let totalEvents = 0;
  let totalAds = 0;

  const accounts = specs.map((spec) => {
    const u = userMap.get(spec.uid);
    const prof = u ? parseVendorProfile(u.vendor_profile) : spec.vendor_profile;
    const active = Boolean(u && !u.pending && u.approved !== 0);
    if (active) activeCount += 1;
    const listings_count = listMap.get(spec.uid) || 0;
    const market_prices_count = priceMap.get(spec.uid) || 0;
    const events_count = eventMap.get(spec.uid) || 0;
    const ads_count = adMap.get(spec.uid) || 0;
    totalListings += listings_count;
    totalMarketPrices += market_prices_count;
    totalEvents += events_count;
    totalAds += ads_count;
    return {
      index: spec.index,
      uid: spec.uid,
      username: u?.username || spec.username,
      label: spec.label,
      active,
      role: (u?.role || spec.role) as 'consumer' | 'vendor' | 'admin',
      business_type: prof?.business_type || spec.vendor_profile.business_type,
      shop_name: prof?.shop_name || spec.vendor_profile.shop_name,
      county: prof?.county || spec.vendor_profile.county,
      town: prof?.town || spec.vendor_profile.town,
      listings_count,
      market_prices_count,
      events_count,
      ads_count,
    };
  });

  return {
    ok: true,
    active_count: activeCount,
    total_count: TEST_ACCOUNT_COUNT,
    accounts,
    data_counts: {
      vendor_listings: totalListings,
      market_prices: totalMarketPrices,
      events: totalEvents,
      ads: totalAds,
    },
    legacy_pitch_count:
      Number(pitchMkt?.cnt || 0) + Number(pitchAds?.cnt || 0) + Number(pitchListings?.cnt || 0),
  };
}

function normalizeKenyaMsisdn(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D+/g, '');
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
  throw new EdgeApiError(400, 'Enter a valid Safaricom M-Pesa number (e.g. 0712345678 or 254712345678)');
}

function darajaTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    String(d.getUTCFullYear()) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds())
  );
}

function resolveWorkerBaseUrl(request: Request): string {
  return new URL(request.url).origin;
}

async function resolveWorkerDarajaKekSecret(env: Env): Promise<string> {
  const kvKey = 'sys:daraja_kek';
  return resolveSecretWithKvFallback({
    chain: [
      { name: 'DARAJA_KEK_SECRET', value: env.DARAJA_KEK_SECRET },
      { name: 'ETIMS_KEK_SECRET', value: env.ETIMS_KEK_SECRET },
    ],
    missingLabel: 'DARAJA_KEK_SECRET',
    input: env,
    readExisting: () => kvGet(env.DB, kvKey),
    generateAndStore: async () => {
      const generated = randomHex(32);
      await env.DB
        .prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(kvKey, generated)
        .run();
      return (await kvGet(env.DB, kvKey)) || generated;
    },
  });
}

async function resolveWorkerCardKekSecret(env: Env): Promise<string> {
  const kvKey = 'sys:card_ecr_kek';
  return resolveSecretWithKvFallback({
    chain: [
      { name: 'CARD_ECR_KEK_SECRET', value: env.CARD_ECR_KEK_SECRET },
      { name: 'DARAJA_KEK_SECRET', value: env.DARAJA_KEK_SECRET },
      { name: 'ETIMS_KEK_SECRET', value: env.ETIMS_KEK_SECRET },
    ],
    missingLabel: 'CARD_ECR_KEK_SECRET',
    input: env,
    readExisting: () => kvGet(env.DB, kvKey),
    generateAndStore: async () => {
      const generated = randomHex(32);
      await env.DB
        .prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(kvKey, generated)
        .run();
      return (await kvGet(env.DB, kvKey)) || generated;
    },
  });
}

async function resolveWorkerEtimsKekSecret(env: Env): Promise<string> {
  const kvKey = 'sys:etims_kek';
  return resolveSecretWithKvFallback({
    chain: [
      { name: 'ETIMS_KEK_SECRET', value: env.ETIMS_KEK_SECRET },
      { name: 'DARAJA_KEK_SECRET', value: env.DARAJA_KEK_SECRET },
    ],
    missingLabel: 'ETIMS_KEK_SECRET',
    input: env,
    readExisting: () => kvGet(env.DB, kvKey),
    generateAndStore: async () => {
      const generated = randomHex(32);
      await env.DB
        .prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(kvKey, generated)
        .run();
      return (await kvGet(env.DB, kvKey)) || generated;
    },
  });
}

async function resolveWorkerLicenseSecret(env: Env): Promise<string> {
  const kvKey = 'sys:license_hmac_key';
  return resolveSecretWithKvFallback({
    chain: [
      { name: 'MAZE_LICENSE_SECRET', value: env.MAZE_LICENSE_SECRET },
      { name: 'DARAJA_KEK_SECRET', value: env.DARAJA_KEK_SECRET },
      { name: 'ETIMS_KEK_SECRET', value: env.ETIMS_KEK_SECRET },
    ],
    missingLabel: 'MAZE_LICENSE_SECRET',
    input: env,
    readExisting: () => kvGet(env.DB, kvKey),
    generateAndStore: async () => {
      const generated = randomHex(32);
      await env.DB
        .prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(kvKey, generated)
        .run();
      return (await kvGet(env.DB, kvKey)) || generated;
    },
  });
}

function platformStkEnvFallbackEdge(env: Env): PlatformStkEnvFallback {
  return {
    MPESA_ENV: env.MPESA_ENV,
    MPESA_SHORTCODE: env.MPESA_SHORTCODE,
    MPESA_STORE_SHORTCODE: env.MPESA_STORE_SHORTCODE,
    MPESA_SHORTCODE_TYPE: env.MPESA_SHORTCODE_TYPE,
    MPESA_CONSUMER_KEY: env.MPESA_CONSUMER_KEY,
    MPESA_CONSUMER_SECRET: env.MPESA_CONSUMER_SECRET,
    MPESA_PASSKEY: env.MPESA_PASSKEY,
    MPESA_CALLBACK_URL: env.MPESA_CALLBACK_URL,
  };
}

async function loadPlatformStkMapEdge(
  db: D1Database
): Promise<Record<string, StoredPlatformStkProfile>> {
  await ensureExtendedTables(db);
  let rawJson: string | null = null;
  try {
    const row = await db
      .prepare('SELECT payload_json FROM platform_config WHERE config_key = ?')
      .bind('platform_stk_profiles')
      .first<{ payload_json: string }>();
    rawJson = row?.payload_json || null;
  } catch {
    const legacyRow = await db
      .prepare('SELECT value_json AS payload_json FROM platform_config WHERE key = ?')
      .bind('platform_stk_profiles')
      .first<{ payload_json: string }>()
      .catch(() => null);
    rawJson = legacyRow?.payload_json || null;
  }
  if (!rawJson) return {};
  try {
    const parsed = JSON.parse(rawJson);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredPlatformStkProfile>) : {};
  } catch {
    return {};
  }
}

async function savePlatformStkMapEdge(
  db: D1Database,
  map: Record<string, StoredPlatformStkProfile>
): Promise<void> {
  await ensureExtendedTables(db);
  const serialized = JSON.stringify(map);
  const stamp = nowUtcIso();
  try {
    await db
      .prepare('INSERT OR REPLACE INTO platform_config (config_key, payload_json, updated_at) VALUES (?, ?, ?)')
      .bind('platform_stk_profiles', serialized, stamp)
      .run();
  } catch {
    await db
      .prepare('INSERT OR REPLACE INTO platform_config (key, value_json, updated) VALUES (?, ?, ?)')
      .bind('platform_stk_profiles', serialized, stamp)
      .run();
  }
}

interface SubscriptionPaymentRow {
  id: string;
  uid: string;
  username: string;
  shop_name: string | null;
  business_type: string | null;
  tier: string;
  billing: string;
  method: string;
  payment_purpose?: string | null;
  amount_kes: number;
  base_amount_kes: number;
  discount_pct: number;
  discount_kes: number;
  status: string;
  phone: string | null;
  checkout_request_id: string | null;
  merchant_request_id: string | null;
  mpesa_receipt: string | null;
  reference: string | null;
  notes: string | null;
  source_platform: string | null;
  created_at: string;
  updated_at: string;
  paid_at: string | null;
  marked_paid_by: string | null;
  callback_token_hash?: string | null;
}

function mapSubscriptionPaymentRow(r: SubscriptionPaymentRow): BusinessSubscriptionPayment {
  const status =
    r.status === 'paid' || r.status === 'failed' || r.status === 'cancelled'
      ? r.status
      : 'pending';
  const method: SubscriptionPaymentMethod =
    r.method === 'cash' ||
    r.method === 'mpesa_manual' ||
    r.method === 'bank_transfer' ||
    r.method === 'card'
      ? r.method
      : 'mpesa_stk';
  return {
    id: r.id,
    uid: r.uid,
    username: r.username,
    shop_name: r.shop_name || undefined,
    business_type: r.business_type || undefined,
    tier: normalizeSubscriptionTierId(r.tier),
    billing: r.billing === 'annual' ? 'annual' : 'monthly',
    method,
    payment_purpose: (r.payment_purpose as StkPaymentPurpose) || 'SUBSCRIPTION',
    amount_kes: Number(r.amount_kes || 0),
    base_amount_kes: Number(r.base_amount_kes || 0),
    discount_pct: Number(r.discount_pct || 0),
    discount_kes: Number(r.discount_kes || 0),
    status,
    ...(r.phone ? { phone: r.phone } : {}),
    ...(r.checkout_request_id ? { checkout_request_id: r.checkout_request_id } : {}),
    ...(r.merchant_request_id ? { merchant_request_id: r.merchant_request_id } : {}),
    ...(r.mpesa_receipt ? { mpesa_receipt: r.mpesa_receipt } : {}),
    ...(r.reference ? { reference: r.reference } : {}),
    ...(r.notes ? { notes: r.notes } : {}),
    ...(r.source_platform ? { source_platform: r.source_platform } : {}),
    created_at: r.created_at,
    updated_at: r.updated_at,
    ...(r.paid_at ? { paid_at: r.paid_at } : {}),
    ...(r.marked_paid_by ? { marked_paid_by: r.marked_paid_by } : {}),
  };
}

async function insertSubscriptionPaymentEdge(
  db: D1Database,
  p: BusinessSubscriptionPayment
): Promise<void> {
  await ensureExtendedTables(db);
  await db
    .prepare(
      'INSERT OR REPLACE INTO subscription_payments (id, uid, username, shop_name, business_type, tier, billing, method, payment_purpose, amount_kes, base_amount_kes, discount_pct, discount_kes, status, phone, checkout_request_id, merchant_request_id, mpesa_receipt, reference, notes, source_platform, created_at, updated_at, paid_at, marked_paid_by, callback_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      p.id,
      p.uid,
      p.username,
      p.shop_name || null,
      p.business_type || null,
      p.tier,
      p.billing,
      p.method,
      p.payment_purpose || 'SUBSCRIPTION',
      p.amount_kes,
      p.base_amount_kes,
      p.discount_pct,
      p.discount_kes,
      p.status,
      p.phone || null,
      p.checkout_request_id || null,
      p.merchant_request_id || null,
      p.mpesa_receipt || null,
      p.reference || null,
      p.notes || null,
      p.source_platform || null,
      p.created_at,
      p.updated_at,
      p.paid_at || null,
      p.marked_paid_by || null,
      p.callback_token_hash || null
    )
    .run();
}

async function settleMpesaPaymentFromStkQueryEdge(
  env: Env,
  payRow: MpesaPaymentRow,
  qRes: { resultCode?: number; resultDesc?: string; pending: boolean },
  mpesaReceiptHint: string | null
): Promise<boolean> {
  if (payRow.status !== 'pending' || qRes.pending || qRes.resultCode === undefined) {
    return false;
  }
  const stamp = nowUtcIso();
  const nextStatus = qRes.resultCode === 0 ? 'completed' : 'failed';
  const resultDesc = String(qRes.resultDesc || '').slice(0, 200);
  const receiptToStore = qRes.resultCode === 0 ? mpesaReceiptHint : null;
  const updRes = (await env.DB.prepare(
    "UPDATE mpesa_payments SET status = ?, result_code = ?, result_desc = ?, mpesa_receipt = COALESCE(?, mpesa_receipt), updated = ? WHERE checkout_request_id = ? AND status = 'pending'"
  )
    .bind(nextStatus, qRes.resultCode, resultDesc, receiptToStore, stamp, payRow.checkout_request_id)
    .run()) as { meta?: { changes?: number } } | undefined;

  if (Number(updRes?.meta?.changes ?? 0) !== 1) {
    return false;
  }

  if (qRes.resultCode === 0) {
    if (payRow.ad_id) {
      if (payRow.ad_id.startsWith('event:')) {
        const evtId = payRow.ad_id.slice('event:'.length);
        await env.DB.prepare(
          'UPDATE events SET is_featured = 1, mpesa_receipt = COALESCE(?, mpesa_receipt), updated = ? WHERE id = ?'
        )
          .bind(receiptToStore, stamp, evtId)
          .run();
      } else {
        await env.DB.prepare(
          'UPDATE ads SET status = ?, active = 1, mpesa_receipt = COALESCE(?, mpesa_receipt), updated = ? WHERE id = ?'
        )
          .bind('published', receiptToStore, stamp.slice(0, 19), payRow.ad_id)
          .run();
        await env.DB.prepare('UPDATE sponsored_ads SET active = 1, status = ?, updated = ? WHERE id = ?')
          .bind('published', stamp.slice(0, 19), payRow.ad_id)
          .run();
        await kvBump(env.DB, 'market:rev');
      }
    }
  } else {
    await appendFailedStkLogEdge(env.DB, {
      id: `fstk_${Date.now().toString(36)}_${randomHex(3)}`,
      checkout_request_id: payRow.checkout_request_id,
      owner_uid: payRow.owner_uid || '',
      payment_purpose:
        (payRow.payment_purpose as StkPaymentPurpose) ||
        (payRow.ad_id?.startsWith('event:') ? 'EVENT_BOOST' : 'AD_PROMOTION'),
      phone: payRow.phone || '',
      amount_kes: Number(payRow.amount || 0),
      result_code: qRes.resultCode,
      error_message: resultDesc || `Safaricom STK failed (${qRes.resultCode})`,
      created_at: stamp,
    });
  }
  return true;
}

async function settleSubscriptionPaymentFromQueryEdge(
  env: Env,
  subRow: SubscriptionPaymentRow,
  qRes: { resultCode?: number; resultDesc?: string; pending: boolean },
  mpesaReceiptHint: string | null,
  sourceTag: 'mpesa_stk_callback' | 'mpesa_stk_query'
): Promise<boolean> {
  if (subRow.status !== 'pending' || qRes.pending || qRes.resultCode === undefined) {
    return false;
  }
  const stamp = nowUtcIso();
  const nextSubStatus = qRes.resultCode === 0 ? 'paid' : 'failed';
  const resultDesc = String(qRes.resultDesc || '').slice(0, 200);
  const receiptToStore = qRes.resultCode === 0 ? mpesaReceiptHint : null;
  const updRes = (await env.DB
    .prepare(
      "UPDATE subscription_payments SET status = ?, mpesa_receipt = COALESCE(?, mpesa_receipt), reference = COALESCE(?, reference), paid_at = CASE WHEN ? = 0 THEN COALESCE(paid_at, ?) ELSE paid_at END, marked_paid_by = CASE WHEN ? = 0 THEN ? ELSE marked_paid_by END, notes = CASE WHEN ? != 0 THEN COALESCE(?, notes) ELSE notes END, updated_at = ? WHERE id = ? AND status = 'pending'"
    )
    .bind(
      nextSubStatus,
      receiptToStore,
      receiptToStore,
      qRes.resultCode,
      stamp,
      qRes.resultCode,
      sourceTag,
      qRes.resultCode,
      resultDesc || null,
      stamp,
      subRow.id
    )
    .run()) as { meta?: { changes?: number } } | undefined;

  if (Number(updRes?.meta?.changes ?? 0) !== 1) {
    return false;
  }

  if (qRes.resultCode === 0) {
    if (subRow.payment_purpose === 'ETIMS_ADDON') {
      await activateEtimsAddonEdge(
        env,
        subRow.uid,
        subRow.billing === 'annual' ? 'annual' : 'monthly'
      ).catch((err) => {
        if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
        return undefined;
      });
    } else {
      await activatePaidSubscriptionEdge(
        env,
        subRow.uid,
        normalizeSubscriptionTierId(subRow.tier),
        subRow.billing === 'annual' ? 'annual' : 'monthly'
      ).catch((err) => {
        if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
        return undefined;
      });
    }
  } else {
    await appendFailedStkLogEdge(env.DB, {
      id: `fstk_${Date.now().toString(36)}_${randomHex(3)}`,
      checkout_request_id: subRow.checkout_request_id || undefined,
      owner_uid: subRow.uid || '',
      username: subRow.username,
      shop_name: subRow.shop_name || undefined,
      payment_purpose: subRow.payment_purpose === 'ETIMS_ADDON' ? 'ETIMS_ADDON' : 'SUBSCRIPTION',
      phone: subRow.phone || '',
      amount_kes: Number(subRow.amount_kes ?? 0),
      result_code: qRes.resultCode,
      error_message: resultDesc || `Safaricom STK failed (${qRes.resultCode})`,
      created_at: stamp,
    });
  }
  return true;
}

interface OverrideDbRow {
  uid: string;
  username: string | null;
  shop_name: string | null;
  business_type: string | null;
  comp_free_tier: string | null;
  expires_at: string | null;
  lifetime_founding?: number | null;
  discount_pct: number;
  reason: string | null;
  granted_by: string | null;
  granted_at: string;
}

function mapOverrideRow(r: OverrideDbRow): VendorSubscriptionOverride {
  return {
    uid: r.uid,
    username: r.username || undefined,
    shop_name: r.shop_name || undefined,
    business_type: r.business_type || undefined,
    comp_free_tier: r.comp_free_tier ? normalizeSubscriptionTierId(r.comp_free_tier) : null,
    expires_at: r.expires_at || null,
    lifetime_founding: Boolean(r.lifetime_founding),
    discount_pct: Number(r.discount_pct || 0),
    reason: r.reason || undefined,
    granted_by: r.granted_by || undefined,
    granted_at: r.granted_at,
  };
}

async function appendAdminAuditLogEdge(db: D1Database, entry: AdminAuditLogEntry): Promise<void> {
  await ensureExtendedTables(db);
  await db
    .prepare(
      'INSERT INTO admin_audit_logs (id, actor_uid, actor_username, action, target_uid, target_username, reference, reason, amount_kes, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      entry.id,
      entry.actor_uid,
      entry.actor_username,
      entry.action,
      entry.target_uid || null,
      entry.target_username || null,
      entry.reference || null,
      entry.reason || null,
      entry.amount_kes ?? null,
      entry.details || null,
      entry.created_at
    )
    .run()
    .catch(() => undefined);
}

async function appendFailedStkLogEdge(db: D1Database, entry: FailedStkLogEntry): Promise<void> {
  await ensureExtendedTables(db);
  if (entry.checkout_request_id) {
    const existing = await db
      .prepare('SELECT id FROM failed_stk_logs WHERE checkout_request_id = ? LIMIT 1')
      .bind(entry.checkout_request_id)
      .first<{ id: string }>()
      .catch(() => null);
    if (existing?.id) return;
  }
  await db
    .prepare(
      'INSERT INTO failed_stk_logs (id, checkout_request_id, owner_uid, username, shop_name, payment_purpose, phone, amount_kes, result_code, error_message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      entry.id,
      entry.checkout_request_id || null,
      entry.owner_uid,
      entry.username || null,
      entry.shop_name || null,
      entry.payment_purpose,
      entry.phone,
      Math.round(entry.amount_kes || 0),
      entry.result_code ?? null,
      entry.error_message.slice(0, 240),
      entry.created_at
    )
    .run()
    .catch(() => undefined);
}

async function reconcileStaffForEntitlementsEdge(
  db: D1Database,
  shopUid: string,
  entitlements: BusinessEntitlementSummary,
  staff: VendorStaffMember[]
): Promise<VendorStaffMember[]> {
  if (entitlements.exempt || staff.length === 0) return staff;
  const tr = computeDowngradeStaffTransition({ staff, entitlements });
  if (tr.pausedIds.length === 0 && tr.restoredIds.length === 0) return staff;
  const pausedSet = new Set(tr.pausedIds);
  const restoredSet = new Set(tr.restoredIds);
  const updateStaffStateGroup = async (
    ids: readonly string[],
    active: 0 | 1,
    status: 'active' | 'paused_by_downgrade'
  ): Promise<void> => {
    for (let offset = 0; offset < ids.length; offset += 80) {
      const chunk = ids.slice(offset, offset + 80);
      try {
        await db
          .prepare(
            `UPDATE shop_staff
             SET active = ?, status = ?
             WHERE shop_uid = ? AND id IN (${chunk.map(() => '?').join(', ')})`
          )
          .bind(active, status, shopUid, ...chunk)
          .run();
      } catch {
        // Retain the old per-person failure isolation if a grouped update fails.
        for (const id of chunk) {
          await db
            .prepare('UPDATE shop_staff SET active = ?, status = ? WHERE id = ? AND shop_uid = ?')
            .bind(active, status, id, shopUid)
            .run()
            .catch(() => undefined);
        }
      }
    }
  };
  await updateStaffStateGroup(tr.pausedIds, 0, 'paused_by_downgrade');
  await updateStaffStateGroup(tr.restoredIds, 1, 'active');
  return staff.map((m) =>
    pausedSet.has(m.id)
      ? { ...m, active: false, status: 'paused_by_downgrade' as const }
      : restoredSet.has(m.id)
        ? { ...m, active: true, status: 'active' as const }
        : m
  );
}

/** The plan a business is on right now, overrides and lapsed payments included. */
async function effectiveTierEdge(env: Env, user: DbUserRow): Promise<string> {
  const [state, policies, override] = await Promise.all([
    loadVendorStateForRows(env.DB, user.uid, { lookup: { productIds: [] } }),
    getPolicies(env.DB),
    loadVendorOverrideEdge(env.DB, user.uid),
  ]);
  return resolveEffectiveBusinessEntitlements({
    uid: user.uid,
    username: user.username,
    admin: Boolean(user.admin),
    businessType: parseVendorProfile(user.vendor_profile)?.business_type,
    storedTier: state.subscription_tier,
    billing: state.subscription_billing,
    paidUntil: resolveVendorPaidUntilEdge(user as never, state),
    pricing: normalizePlatformPricing(policies.pricing, policies.updated),
    override: override || state.subscription_override || null,
  }).effective_tier;
}

async function loadVendorOverrideEdge(
  db: D1Database,
  uid: string
): Promise<VendorSubscriptionOverride | null> {
  await ensureExtendedTables(db);
  const row = await db
    .prepare('SELECT * FROM vendor_subscription_overrides WHERE uid = ?')
    .bind(uid)
    .first<OverrideDbRow>();
  return row ? mapOverrideRow(row) : null;
}

async function upsertVendorQuotaSnapshotEdge(
  db: D1Database,
  uid: string,
  counts: { skuCount?: number; staffCount?: number; managerCount?: number; paidUntil?: string | null }
): Promise<void> {
  await ensureExtendedTables(db);
  const existing = await db
    .prepare('SELECT * FROM vendor_quota_snapshot WHERE uid = ?')
    .bind(uid)
    .first<{ sku_count: number; staff_count: number; manager_count: number; paid_until: string | null }>();
  const skuCount = counts.skuCount !== undefined ? counts.skuCount : Number(existing?.sku_count || 0);
  const staffCount = counts.staffCount !== undefined ? counts.staffCount : Number(existing?.staff_count || 0);
  const managerCount =
    counts.managerCount !== undefined ? counts.managerCount : Number(existing?.manager_count || 0);
  const paidUntil = counts.paidUntil !== undefined ? counts.paidUntil : existing?.paid_until || null;
  await db
    .prepare(
      'INSERT OR REPLACE INTO vendor_quota_snapshot (uid, sku_count, staff_count, manager_count, paid_until, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .bind(uid, skuCount, staffCount, managerCount, paidUntil, nowUtcIso())
    .run()
    .catch(() => undefined);
}

function resolveVendorPaidUntilEdge(user: DbUserRow, state: VendorStateDoc): string | null {
  if (state.subscription_paid_until) return state.subscription_paid_until;
  const profile = parseVendorProfile(user.vendor_profile);
  if (profile?.trial_plan?.subscription_paid_until) {
    return profile.trial_plan.subscription_paid_until;
  }
  if (
    state.license?.payload?.tier &&
    state.license.payload.tier !== 'free' &&
    state.license.payload.tier === state.subscription_tier &&
    Number.isFinite(state.license.payload.expires_at_ms)
  ) {
    return new Date(state.license.payload.expires_at_ms).toISOString();
  }
  return null;
}

async function computeVendorEntitlementsEdge(
  db: D1Database,
  user: DbUserRow,
  state?: VendorStateDoc,
  pricing?: PlatformPricingConfig,
  staffRows?: VendorStaffMember[]
): Promise<BusinessEntitlementSummary> {
  const [catalog, st, staff] = await Promise.all([
    loadEntitlementsCatalog(db),
    state ? Promise.resolve(state) : loadVendorState(db, user.uid),
    staffRows ? Promise.resolve(staffRows) : listShopStaffEdge(db, user.uid),
  ]);
  if (catalog.plans.length > 0 && !pricing) {
    return evaluateBusinessEntitlementsFromWorker(db, user.uid, {
      username: user.username,
      admin: Boolean(user.admin),
      vendorProfileRaw: user.vendor_profile,
      legacyState: st,
      staffRows: staff,
      catalog,
    });
  }
  const [pr, ov, etimsBilling] = await Promise.all([
    pricing ? Promise.resolve(pricing) : getPolicies(db).then((p) => normalizePlatformPricing(p.pricing, p.updated)),
    loadVendorOverrideEdge(db, user.uid),
    db
      .prepare('SELECT etims_enabled, etims_expires_at, etims_source, etims_override_reason FROM vendor_etims_billing WHERE uid = ?')
      .bind(user.uid)
      .first<{
        etims_enabled: number;
        etims_expires_at: string | null;
        etims_source: string | null;
        etims_override_reason: string | null;
      }>()
      .catch(() => null),
  ]);
  const prof = parseVendorProfile(user.vendor_profile);
  const etimsEnabled = etimsBilling ? Boolean(etimsBilling.etims_enabled) : st.etims_enabled;
  const etimsExpiresAt = etimsBilling?.etims_expires_at ?? st.etims_expires_at ?? null;
  const etimsSource = ((etimsBilling?.etims_source as EtimsBillingSource | undefined) || st.etims_source || null);
  const etimsOverrideReason = etimsBilling?.etims_override_reason ?? st.etims_override_reason ?? null;
  return resolveEffectiveBusinessEntitlements({
    uid: user.uid,
    username: user.username,
    admin: Boolean(user.admin),
    businessType: prof?.business_type,
    storedTier: st.subscription_tier,
    billing: st.subscription_billing,
    paidUntil: resolveVendorPaidUntilEdge(user, st),
    growthTrialStartedAt: prof?.growth_trial_started_at || null,
    growthTrialEndsAt: prof?.growth_trial_ends_at || null,
    etimsEnabled,
    etimsExpiresAt,
    etimsSource,
    etimsOverrideReason,
    pricing: pr,
    override: ov || st.subscription_override || null,
    skuCount: st.rows_store ? st.product_count || 0 : st.skus.length,
    staff,
  });
}

async function syncBusinessTypeConfigsEdge(db: D1Database, pricing: PlatformPricingConfig): Promise<void> {
  await ensureExtendedTables(db);
  const stamp = nowUtcIso();
  const matrix = pricing.business_type_configs || {};
  const statements: D1PreparedStatement[] = [];
  for (const [btype, cfg] of Object.entries(matrix)) {
    if (!cfg) continue;
    statements.push(
      db
        .prepare(
          'INSERT OR REPLACE INTO business_type_configs (business_type, free_max_skus, starter_max_skus, growth_max_skus, business_max_skus, enterprise_max_skus, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(
          btype,
          cfg.free ?? null,
          cfg.starter ?? null,
          cfg.growth ?? null,
          cfg.business ?? null,
          cfg.enterprise ?? null,
          stamp
        )
    );
  }
  if (statements.length === 0) return;
  if (typeof db.batch === 'function') {
    await db.batch(statements).catch(() => undefined);
  } else {
    for (const stmt of statements) {
      await stmt.run().catch(() => undefined);
    }
  }
}

async function activateEtimsAddonEdge(
  env: Env,
  uid: string,
  billing: 'monthly' | 'annual' = 'monthly'
): Promise<{ entitlements: BusinessEntitlementSummary }> {
  await ensureExtendedTables(env.DB);
  const durationMs = (billing === 'annual' ? 365 : 30) * 86_400_000;
  const curState = await loadVendorState(env.DB, uid);
  const curExpMs = Date.parse(curState.etims_expires_at || '');
  const baseStartMs = Number.isFinite(curExpMs) && curExpMs > Date.now() ? curExpMs : Date.now();
  const expiresAtIso = new Date(baseStartMs + durationMs).toISOString();
  const stamp = nowUtcIso();

  await mutateVendorStateEdge(env.DB, uid, (doc) => {
    doc.etims_enabled = true;
    doc.etims_expires_at = expiresAtIso;
    doc.etims_source = 'addon_paid';
    return { changed: true, result: undefined };
  }, undefined, NO_ROWS);

  await env.DB
    .prepare(
      'INSERT OR REPLACE INTO vendor_etims_billing (uid, etims_enabled, etims_expires_at, etims_source, etims_override_reason, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .bind(uid, 1, expiresAtIso, 'addon_paid', curState.etims_override_reason || null, stamp)
    .run()
    .catch(() => undefined);

  const [targetUser, policies, updatedState] = await Promise.all([
    env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first<DbUserRow>(),
    getPolicies(env.DB),
    loadVendorState(env.DB, uid),
  ]);
  const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
  const entitlements = targetUser
    ? await computeVendorEntitlementsEdge(env.DB, targetUser, updatedState, pricing)
    : resolveEffectiveBusinessEntitlements({
        uid,
        storedTier: updatedState.subscription_tier,
        billing: updatedState.subscription_billing,
        paidUntil: updatedState.subscription_paid_until,
        etimsEnabled: true,
        etimsExpiresAt: expiresAtIso,
        etimsSource: 'addon_paid',
        pricing,
        skuCount: updatedState.rows_store ? updatedState.product_count || 0 : updatedState.skus.length,
      });
  return { entitlements };
}

async function issueWorkerSignedLicense(
  env: Env,
  uid: string,
  tier: SubscriptionTierId,
  billing: 'monthly' | 'annual' = 'monthly',
  pricing?: PlatformPricingConfig
): Promise<SignedOfflineLicense> {
  const effectivePricing = pricing || (await getPolicies(env.DB)).pricing;
  const spec = resolveSubscriptionTierSpec(tier, effectivePricing);
  const nowMs = Date.now();
  const durationDays = billing === 'annual' ? 365 : 30;
  const secret = await resolveWorkerLicenseSecret(env);
  const license = await signOfflineLicense(
    {
      v: 1,
      uid,
      tier: spec.id,
      max_tills: spec.max_tills ?? 9999,
      max_branches: spec.max_branches ?? 9999,
      issued_at_ms: nowMs,
      expires_at_ms: nowMs + durationDays * 86_400_000,
      grace_days: spec.offline_grace_days ?? DEFAULT_OFFLINE_GRACE_DAYS,
    },
    secret
  );
  await env.DB
    .prepare(
      'INSERT OR REPLACE INTO business_licenses (uid, tier_id, billing, issued_at_ms, expires_at_ms, grace_days, license_token, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      uid,
      spec.id,
      billing,
      license.payload.issued_at_ms,
      license.payload.expires_at_ms,
      license.payload.grace_days,
      JSON.stringify(license),
      nowUtcIso()
    )
    .run()
    .catch(() => undefined);
  return license;
}

async function activatePaidSubscriptionEdge(
  env: Env,
  uid: string,
  tierId: SubscriptionTierId,
  billing: 'monthly' | 'annual'
): Promise<{ license: SignedOfflineLicense; entitlements: BusinessEntitlementSummary }> {
  const policies = await getPolicies(env.DB);
  const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
  const spec = resolveSubscriptionTierSpec(tierId, pricing);
  const stamp = nowUtcIso();
  const durationMs = (billing === 'annual' ? 365 : 30) * 86_400_000;
  const targetUser = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first<DbUserRow>();
  const curState = await loadVendorState(env.DB, uid);
  const curPaidUntilStr = targetUser ? resolveVendorPaidUntilEdge(targetUser, curState) : curState.subscription_paid_until;
  const curPaidUntilMs = Date.parse(curPaidUntilStr || '');
  const baseStartMs =
    curState.subscription_tier === tierId && Number.isFinite(curPaidUntilMs) && curPaidUntilMs > Date.now()
      ? curPaidUntilMs
      : Date.now();
  const paidUntilIso = new Date(baseStartMs + durationMs).toISOString();

  const licenseBase = await issueWorkerSignedLicense(env, uid, tierId, billing, pricing);
  const secret = await resolveWorkerLicenseSecret(env);
  const license = await signOfflineLicense(
    {
      ...licenseBase.payload,
      expires_at_ms: Math.max(licenseBase.payload.expires_at_ms, Date.parse(paidUntilIso)),
    },
    secret
  );

  await env.DB
    .prepare(
      'INSERT OR REPLACE INTO business_licenses (uid, tier_id, billing, issued_at_ms, expires_at_ms, grace_days, license_token, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      uid,
      spec.id,
      billing,
      license.payload.issued_at_ms,
      license.payload.expires_at_ms,
      license.payload.grace_days,
      JSON.stringify(license),
      nowUtcIso()
    )
    .run()
    .catch(() => undefined);

  await mutateVendorStateEdge(env.DB, uid, (doc) => {
    doc.license = license;
    doc.subscription_tier = tierId;
    doc.subscription_billing = billing;
    doc.subscription_paid_until = tierId === 'free' ? null : paidUntilIso;
    return { changed: true, result: undefined };
  }, undefined, NO_ROWS);

  if (targetUser) {
    const prof = parseVendorProfile(targetUser.vendor_profile);
    if (prof) {
      const nextProf = {
        ...prof,
        trial_plan: {
          ...(prof.trial_plan || {
            status: 'subscribed' as const,
            started_at: stamp,
            expires_at: paidUntilIso,
            tier: 'micro' as const,
            view_limit: 50000,
            current_views: 0,
            locked_discount_pct: 0,
            subscription_active: true,
            monthly_fee_kes: spec.monthly_kes,
          }),
          status: tierId === 'free' ? ('paused' as const) : ('subscribed' as const),
          tier:
            tierId === 'business' || tierId === 'enterprise'
              ? ('chain' as const)
              : tierId === 'growth'
                ? ('sme' as const)
                : ('micro' as const),
          subscription_active: tierId !== 'free',
          subscription_paid_until: tierId === 'free' ? undefined : paidUntilIso,
          last_billed_at: stamp,
          monthly_fee_kes: spec.monthly_kes,
          notes: `${spec.label} (${billing})`,
        },
      };
      await env.DB
        .prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
        .bind(JSON.stringify(nextProf), uid)
        .run()
        .catch(() => undefined);
    }
  }

  const [updatedUser, updatedState, initialStaff] = await Promise.all([
    env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first<DbUserRow>(),
    loadVendorState(env.DB, uid),
    listShopStaffEdge(env.DB, uid),
  ]);

  let entitlements = updatedUser
    ? await computeVendorEntitlementsEdge(env.DB, updatedUser, updatedState, pricing, initialStaff)
    : resolveEffectiveBusinessEntitlements({
        uid,
        storedTier: tierId,
        billing,
        paidUntil: tierId === 'free' ? null : paidUntilIso,
        pricing,
        skuCount: updatedState.rows_store ? updatedState.product_count || 0 : updatedState.skus.length,
        staff: initialStaff,
      });

  const staff = await reconcileStaffForEntitlementsEdge(env.DB, uid, entitlements, initialStaff);
  if (staff !== initialStaff && updatedUser) {
    entitlements = await computeVendorEntitlementsEdge(env.DB, updatedUser, updatedState, pricing, staff);
  }

  await upsertVendorQuotaSnapshotEdge(env.DB, uid, {
    skuCount: updatedState.rows_store ? updatedState.product_count || 0 : updatedState.skus.length,
    staffCount: staff.filter((s) => s.active !== false).length,
    managerCount: staff.filter((s) => s.active !== false && s.role === 'manager').length,
    paidUntil: tierId === 'free' ? null : paidUntilIso,
  });

  return { license, entitlements };
}

async function hashStaffPinEdge(pin: string, salt: string): Promise<string> {
  return sha256Hex(`maze-staff:${salt}:${pin}`);
}

/** Device session length for a business account. Falls back to the default if the setting is missing or unreadable. */
async function deviceSessionHoursFor(db: D1Database, businessUid: string): Promise<number> {
  try {
    const row = await db
      .prepare('SELECT device_session_hours FROM business_security_settings WHERE business_id = ? LIMIT 1')
      .bind(businessUid)
      .first<{ device_session_hours: number }>();
    return row && isDeviceSessionHours(row.device_session_hours) ? row.device_session_hours : DEFAULT_DEVICE_SESSION_HOURS;
  } catch {
    return DEFAULT_DEVICE_SESSION_HOURS;
  }
}

/** Row shape read by the company-login route (migration 0095). */
interface CompanyLoginRow {
  id: string;
  shop_uid: string;
  name: string;
  role: string;
  active: number;
  password_salt: string | null;
  password_hash: string | null;
  contract_end: string | null;
  lock_stage: number | null;
  failed_attempts: number | null;
  locked_until: number | null;
  permanently_locked: number | null;
  credentials_version?: number | null;
}

function lockStateOf(row: CompanyLoginRow): LockState {
  return {
    stage: Number(row.lock_stage ?? 0),
    failed: Number(row.failed_attempts ?? 0),
    lockedUntil: row.locked_until ?? null,
    permanent: Boolean(row.permanently_locked),
  };
}

async function saveLockState(db: D1Database, shopUid: string, staffId: string, state: LockState): Promise<void> {
  await db
    .prepare(
      'UPDATE shop_staff SET lock_stage = ?, failed_attempts = ?, locked_until = ?, permanently_locked = ? WHERE shop_uid = ? AND id = ?'
    )
    .bind(state.stage, state.failed, state.lockedUntil, state.permanent ? 1 : 0, shopUid, staffId)
    .run();
}

function mapAdStatus(rawStatus: string | null, active: boolean): SponsoredAdStatus {
  if (rawStatus === 'published' || rawStatus === 'active') return 'published';
  if (rawStatus === 'suspended' || rawStatus === 'paused') return 'suspended';
  if (rawStatus === 'unpaid' || rawStatus === 'pending') return 'unpaid';
  return active ? 'published' : 'unpaid';
}

function mapAdRow(row: SponsoredAdRow): SponsoredAd {
  const active = Boolean(row.active);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    sponsor: row.sponsor,
    shop_name: row.sponsor,
    link_url: row.link_url || '',
    image_url: row.image_url || '',
    active,
    owner_uid: row.owner_uid || undefined,
    status: mapAdStatus(row.status, active),
    updated: row.updated,
  };
}

function mapExtendedAdRow(row: ExtendedAdRow): SponsoredAd {
  const active = Boolean(row.active);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    sponsor: row.shop_name,
    shop_name: row.shop_name,
    county: row.county || undefined,
    town: row.town || undefined,
    exact_location: row.exact_location || undefined,
    contact_info: row.contact_info || undefined,
    offer_policy: row.offer_policy || undefined,
    payment_method: row.payment_method || undefined,
    link_url: row.link_url || '',
    image_url: row.image_url || '',
    active,
    owner_uid: row.owner_uid,
    owner_username: row.owner_username || undefined,
    ...(row.owner_business_type ? { owner_business_type: row.owner_business_type } : {}),
    ...(row.verified_b2b_supplier ? { verified_b2b_supplier: true } : {}),
    status: mapAdStatus(row.status, active),
    amount_kes: row.amount_kes || 100,
    mpesa_receipt: row.mpesa_receipt || undefined,
    ...(row.ad_tier ? { ad_tier: getAdTierSpec(row.ad_tier).id } : {}),
    ...(row.tier_label ? { tier_label: row.tier_label } : {}),
    ...(row.duration_days ? { duration_days: row.duration_days } : {}),
    ...(row.priority_rank ? { priority_rank: row.priority_rank } : {}),
    ...(row.expires_at ? { expires_at: row.expires_at } : {}),
    ...(row.promo_badge ? { promo_badge: row.promo_badge } : {}),
    ...(typeof row.promo_price_kes === 'number' && row.promo_price_kes > 0
      ? { promo_price_kes: row.promo_price_kes }
      : {}),
    ...(typeof row.original_price_kes === 'number' && row.original_price_kes > 0
      ? { original_price_kes: row.original_price_kes }
      : {}),
    ...(row.valid_until ? { valid_until: row.valid_until } : {}),
    updated: row.updated,
  };
}

async function listAllAdsEdge(db: D1Database, knownMarketRev?: string | null): Promise<SponsoredAd[]> {
  await ensureExtendedTables(db);
  const rev = knownMarketRev !== undefined ? knownMarketRev : await kvGet(db, 'market:rev');
  if (rev && cachedAdsProjection && cachedAdsProjection.rev === rev) {
    return cachedAdsProjection.ads;
  }
  const extRows = await db
    .prepare('SELECT * FROM ads ORDER BY updated DESC LIMIT ?')
    .bind(MAX_ADS)
    .all<ExtendedAdRow>();
  const legacyRows = await db
    .prepare('SELECT * FROM sponsored_ads ORDER BY updated DESC LIMIT ?')
    .bind(MAX_ADS)
    .all<SponsoredAdRow>();
  const byId = new Map<string, SponsoredAd>();
  for (const r of legacyRows.results) {
    byId.set(r.id, mapAdRow(r));
  }
  for (const r of extRows.results) {
    byId.set(r.id, mapExtendedAdRow(r));
  }
  const result = Array.from(byId.values())
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''))
    .slice(0, MAX_ADS);
  if (rev) {
    cachedAdsProjection = { rev, ads: result };
  }
  return result;
}

async function listOwnerAdsEdge(db: D1Database, ownerUid: string): Promise<SponsoredAd[]> {
  await ensureExtendedTables(db);
  const [extRows, legacyRows] = await Promise.all([
    db
      .prepare('SELECT * FROM ads WHERE owner_uid = ? ORDER BY updated DESC LIMIT 50')
      .bind(ownerUid)
      .all<ExtendedAdRow>(),
    db
      .prepare('SELECT * FROM sponsored_ads WHERE owner_uid = ? ORDER BY updated DESC LIMIT 50')
      .bind(ownerUid)
      .all<SponsoredAdRow>(),
  ]);
  const byId = new Map<string, SponsoredAd>();
  for (const r of legacyRows.results) {
    byId.set(r.id, mapAdRow(r));
  }
  for (const r of extRows.results) {
    byId.set(r.id, mapExtendedAdRow(r));
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''))
    .slice(0, 50);
}

async function upsertExtendedAdEdge(db: D1Database, ad: SponsoredAd): Promise<void> {
  await ensureExtendedTables(db);
  const status = mapAdStatus(ad.status || null, Boolean(ad.active));
  const activeFlag = status === 'published' && ad.active ? 1 : 0;
  await db
    .prepare(
      'INSERT OR REPLACE INTO ads (id, owner_uid, owner_username, owner_business_type, verified_b2b_supplier, shop_name, county, town, exact_location, contact_info, title, description, offer_policy, payment_method, link_url, image_url, status, active, amount_kes, mpesa_receipt, ad_tier, tier_label, duration_days, priority_rank, expires_at, promo_badge, promo_price_kes, original_price_kes, valid_until, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      ad.id,
      ad.owner_uid || '',
      ad.owner_username || null,
      ad.owner_business_type || null,
      ad.verified_b2b_supplier ? 1 : 0,
      ad.shop_name || ad.sponsor,
      ad.county || null,
      ad.town || null,
      ad.exact_location || null,
      ad.contact_info || null,
      ad.title,
      ad.description,
      ad.offer_policy || null,
      ad.payment_method || null,
      ad.link_url || '',
      ad.image_url || '',
      status,
      activeFlag,
      ad.amount_kes || 100,
      ad.mpesa_receipt || null,
      ad.ad_tier || null,
      ad.tier_label || null,
      ad.duration_days ?? null,
      ad.priority_rank ?? null,
      ad.expires_at || null,
      ad.promo_badge || null,
      typeof ad.promo_price_kes === 'number' && ad.promo_price_kes > 0 ? ad.promo_price_kes : null,
      typeof ad.original_price_kes === 'number' && ad.original_price_kes > 0 ? ad.original_price_kes : null,
      ad.valid_until || null,
      ad.updated
    )
    .run();
}

async function listShopStaffEdge(db: D1Database, shopUid: string): Promise<VendorStaffMember[]> {
  await ensureExtendedTables(db);
  const rows = await db
    .prepare('SELECT id, shop_uid, name, role, active, status, created, contract_end FROM shop_staff WHERE shop_uid = ? ORDER BY created ASC')
    .bind(shopUid)
    .all<{ id: string; shop_uid: string; name: string; role: 'owner' | 'manager' | 'cashier'; active: number; status?: string | null; created: string; contract_end?: string | null }>();
  return rows.results.map((r) => ({
    id: r.id,
    shop_uid: r.shop_uid,
    name: r.name,
    role: r.role,
    active: Boolean(r.active),
    status: r.status === 'paused_by_downgrade' ? 'paused_by_downgrade' : 'active',
    created: r.created,
    contract_end: r.contract_end || null,
  }));
}

// ---------- Messaging Helpers ----------
function makePeerThreadId(uidA: string, uidB: string): string {
  return uidA < uidB ? `peer:${uidA}:${uidB}` : `peer:${uidB}:${uidA}`;
}

function isIncomingMsg(kind: 'support' | 'peer' | 'announcement', side: string, m: ChatMessage): boolean {
  if (kind === 'announcement') return side !== 'admin' && m.from === 'admin';
  if (kind === 'peer') return m.from !== side && m.from !== 'system';
  return side === 'admin' ? m.from === 'user' || m.from === 'system' : m.from === 'admin';
}

async function resolveTargetThread(
  db: D1Database,
  user: DbUserRow,
  threadArg?: string | null
): Promise<{
  kind: 'support' | 'peer' | 'announcement';
  threadId: string;
  peerName: string;
  otherUid: string | null;
  side: string;
}> {
  const cleanArg = String(threadArg || '').trim();
  if (cleanArg === ANNOUNCEMENTS_THREAD_ID) {
    return {
      kind: 'announcement',
      threadId: ANNOUNCEMENTS_THREAD_ID,
      peerName: 'Maze Announcements',
      otherUid: null,
      side: user.admin ? 'admin' : user.uid,
    };
  }
  if (cleanArg.startsWith('peer:')) {
    const parts = cleanArg.split(':');
    if (parts.length !== 3) throw new EdgeApiError(400, 'Invalid peer conversation');
    const [, u1, u2] = parts;
    if (user.uid !== u1 && user.uid !== u2) throw new EdgeApiError(403, 'Not allowed');
    const otherUid = user.uid === u1 ? u2 : u1;
    const other = await db
      .prepare('SELECT uid, username, role, vendor_profile, msg_visible, pending FROM users WHERE uid = ? AND pending = 0')
      .bind(otherUid)
      .first<{
        uid: string;
        username: string;
        role: string;
        vendor_profile: string | null;
        msg_visible: number;
      }>();
    if (!other) throw new EdgeApiError(404, 'User not found');
    const canonicalId = makePeerThreadId(u1, u2);
    const otherProf = parseVendorProfile(other.vendor_profile);
    const isVendorRecipient = other.role === 'vendor' || Boolean(otherProf?.shop_name);
    if (!other.msg_visible && !isVendorRecipient) {
      const existing = await db
        .prepare('SELECT thread_id FROM chat_threads WHERE thread_id = ?')
        .bind(canonicalId)
        .first();
      if (!existing) {
        throw new EdgeApiError(403, 'This user is not accepting direct message requests');
      }
    }
    return {
      kind: 'peer',
      threadId: canonicalId,
      peerName: other.username,
      otherUid,
      side: user.uid,
    };
  }

  if (user.admin) {
    if (!cleanArg) throw new EdgeApiError(404, 'Conversation not found');
    const target = await db
      .prepare('SELECT uid, username FROM users WHERE uid = ? AND admin = 0 AND pending = 0')
      .bind(cleanArg)
      .first<{ uid: string; username: string }>();
    if (!target) throw new EdgeApiError(404, 'Conversation not found');
    return {
      kind: 'support',
      threadId: target.uid,
      peerName: target.username,
      otherUid: target.uid,
      side: 'admin',
    };
  }

  if (cleanArg && cleanArg !== user.uid) throw new EdgeApiError(403, 'Not allowed');
  return {
    kind: 'support',
    threadId: user.uid,
    peerName: 'Maze Support',
    otherUid: null,
    side: 'user',
  };
}

async function addSystemMessageEdge(db: D1Database, uid: string, body: string): Promise<void> {
  const row = await db
    .prepare('SELECT messages, participants FROM chat_threads WHERE thread_id = ?')
    .bind(uid)
    .first<{ messages: string; participants: string }>();
  const messages: ChatMessage[] = row ? JSON.parse(row.messages) : [];
  const stamp = nowUtcIso();
  messages.push({
    id: `sys${Date.now().toString(36)}${messages.length}`,
    thread_id: uid,
    from: 'system',
    body: body.slice(0, MAX_MSG_BODY),
    created: stamp,
    received: stamp,
    delivered: null,
    read: null,
  });
  const trimmed = messages.slice(-MAX_MSG_THREAD);
  await db
    .prepare('INSERT OR REPLACE INTO chat_threads (thread_id, kind, participants, messages, updated) VALUES (?, ?, ?, ?, ?)')
    .bind(uid, 'support', row?.participants || JSON.stringify([uid]), JSON.stringify(trimmed), stamp)
    .run();
  await kvBump(db, `msgmark:${uid}`);
  await kvBump(db, 'msgmark:global');
}

// ---------- Sync Change Validation ----------
function validateSyncChange(change: unknown): SyncChange {
  if (!change || typeof change !== 'object' || Array.isArray(change)) {
    throw new EdgeApiError(400, 'Invalid change');
  }
  const rec = change as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length !== 4 || !('kind' in rec && 'key' in rec && 'base' in rec && 'new' in rec)) {
    throw new EdgeApiError(400, 'Invalid change');
  }
  const kind = rec.kind;
  const key = rec.key;
  const nextVal = rec.new;
  if (typeof kind !== 'string' || !VALID_KINDS.has(kind) || typeof key !== 'string') {
    throw new EdgeApiError(400, 'Invalid change');
  }
  if (nextVal !== null && nextVal !== undefined) {
    if (kind in LISTS) {
      const idField = LISTS[kind as keyof typeof LISTS];
      if (!nextVal || typeof nextVal !== 'object' || Array.isArray(nextVal)) {
        throw new EdgeApiError(400, 'Invalid change');
      }
      const val = (nextVal as Record<string, unknown>)[idField];
      if (typeof val !== 'string' || (kind === 'products' ? val.toLowerCase() : val) !== key) {
        throw new EdgeApiError(400, 'Invalid change');
      }
    } else if (kind === 'habits' || kind === 'custom_categories' || kind === 'custom_cadences') {
      if (nextVal !== key) throw new EdgeApiError(400, 'Invalid change');
    } else if (kind === 'habit_day') {
      const parts = key.split(SEP);
      if (nextVal !== true || parts.length !== 3 || !/^\d+$/.test(parts[2])) {
        throw new EdgeApiError(400, 'Invalid change');
      }
    } else {
      const parts = key.split(SEP);
      if (parts.length !== 2 || parts[1] === 'habit_days') {
        throw new EdgeApiError(400, 'Invalid change');
      }
    }
  }
  return {
    kind: kind as SyncChange['kind'],
    key,
    base: rec.base,
    new: rec.new,
  };
}

// ---------- Main Edge Router ----------
setIotaHost({
  sales: async (env, uid) => (await loadVendorStateForReport(env.DB, uid, { products: false })).sales,
  products: (env, uid) => loadCatalogue(env.DB, uid),
  async household(env, uid) {
    const row = await env.DB.prepare('SELECT payload FROM household_ledgers WHERE uid = ?')
      .bind(uid)
      .first<{ payload: string }>();
    return row ? withStaticProducts(decodeZ<Partial<HouseholdData>>(row.payload)) : emptyHouseholdData();
  },
  callApi(env, caller, method, path, body) {
    const headers = new Headers(caller.headers);
    headers.delete('content-length');
    headers.set('content-type', 'application/json');
    return handleWorkerRequest(
      new Request(new URL(path, caller.url), { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }),
      env
    );
  },
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const resp = withSecurityHeaders(await handleWorkerRequest(request, env));
    if (new URL(request.url).pathname.startsWith('/api/')) {
      return withCors(request, resp, env);
    }
    return resp;
  },
  async scheduled(
    _controller: { scheduledTime: number; cron: string },
    env: Env,
    ctx: { waitUntil(promise: Promise<unknown>): void }
  ): Promise<void> {
    classifyRuntimeEnvironment(env);
    ctx.waitUntil(runScheduledJobsBatch(env));
  },
};

async function handleWorkerRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (!pathname.startsWith('/api/')) {
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Maze Edge Worker active', { status: 200 });
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  try {
    const runtimeEnv = classifyRuntimeEnvironment(env);
    const strictSecrets = runtimeEnv.isStrictSecrets;
    const moduleRouter = getModuleRouter(env);
    const moduleResponse = await moduleRouter.handle(request, env);
    if (moduleResponse) return moduleResponse;

    // ---------- Health & Public Runtime Config (no D1 dependency) ----------
      if (pathname === '/api/ping' && request.method === 'GET') {
        return json({ ok: true, edge: 'cloudflare-d1' });
      }

      if (pathname === '/api/firebase-config' && request.method === 'GET') {
        const projectId = (env.FIREBASE_PROJECT_ID || '').trim();
        if (runtimeEnv.isStagingOrPreview && projectId === 'maze-nyumba-yangu') {
          return json(
            {
              error: 'Production Firebase configuration cannot be served in staging or preview.',
              code: 'INVALID_ENVIRONMENT_CONFIG',
            },
            500,
            { 'Cache-Control': 'no-store' }
          );
        }
        const appId = (env.FIREBASE_APP_ID || '').trim();
        const firestoreDatabaseId = (env.FIREBASE_FIRESTORE_DB_ID || '').trim();
        return json(
          {
            apiKey: (env.FIREBASE_API_KEY || '').trim(),
            authDomain: (env.FIREBASE_AUTH_DOMAIN || '').trim(),
            projectId,
            ...(appId ? { appId } : {}),
            ...(firestoreDatabaseId ? { firestoreDatabaseId } : {}),
          },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

    await ensureExtendedTables(env.DB, env);
    // ---------- Public Info ----------

      if (pathname === '/api/policies' && request.method === 'GET') {
        const hit = await edgeCacheGet(request);
        if (hit) return hit;
        return edgeCachePut(request, json({ policies: await getPolicies(env.DB) }), 120);
      }

      if (pathname === '/api/pricing' && request.method === 'GET') {
        const hit = await edgeCacheGet(request);
        if (hit) return hit;
        const pol = await getPolicies(env.DB);
        const pricing = normalizePlatformPricing(pol.pricing, pol.updated);
        return edgeCachePut(request, json({ pricing }), 60);
      }

      if (pathname === '/api/releases' && request.method === 'GET') {
        const hit = await edgeCacheGet(request);
        if (hit) return hit;
        return edgeCachePut(request, json(await fetchLiveReleases(env.DB)), 300);
      }

      if (pathname === '/api/session' && request.method === 'GET') {
        const { token } = extractToken(request);
        if (!token) return json({ error: 'Not signed in' }, 401);
        const digest = await sha256Hex(token);
        const nowSec = Math.floor(Date.now() / 1000);
        const user = await firstWithSessionScope<DbUserRow & { session_scope?: string }>(env.DB, `SELECT u.*, s.scope AS session_scope FROM sessions s JOIN users u ON s.uid = u.uid WHERE s.digest = ? AND s.expires > ? ${SESSION_IDLE_CLAUSE}`, [digest, nowSec, nowSec]);
        if (!user) {
          return json({ error: 'Please sign in again' }, 401, { 'Set-Cookie': clearCookieHeader(request) });
        }
        // Apply the same secret + activation-fingerprint checks used by protected business routes.
        // A blanket production rejection here would block every activated Dev account during
        // post-company-login session restoration, even when its credentials were valid.
        try {
          assertTestAccountEnabledForAuth(user.uid, env);
          await assertTestAccountProductionActivated(user.uid, env.DB, env);
        } catch (err) {
          if (!isTestAccountsDisabledError(err)) throw err;
          return json(
            {
              error: err instanceof Error ? err.message : 'Development test accounts are disabled in production.',
              code: 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION',
            },
            403,
            { 'Set-Cookie': clearCookieHeader(request) }
          );
        }
        if (user.pending || user.approved === 0) {
          return json({ error: 'Please sign in again' }, 401, { 'Set-Cookie': clearCookieHeader(request) });
        }
        // Record activity only for a session that is actually accepted (after the test-account gate).
        await touchSessionActivity(env.DB, digest, nowSec);
        if (user.session_scope === 'signin' || (await staffTokenState(env.DB, request, digest, user.uid)) !== 'ok') {
          // No vault envelope and no data until a role signs in.
          return json({ ...formatSessionReply(user, token, null), signin_only: true });
        }
        const vaultEnv = await fetchVaultEnvelope(env.DB, user.uid);
        return json(formatSessionReply(user, token, vaultEnv));
      }

      // Stream binary R2 encrypted attachments BEFORE JSON body parsing
      if (pathname === '/api/vault/files' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        const rows = await env.DB.prepare(
          'SELECT file_id, size_bytes, mime_type, created_at FROM encrypted_files WHERE user_id = ? ORDER BY created_at DESC LIMIT 200'
        )
          .bind(user.uid)
          .all<{ file_id: string; size_bytes: number; mime_type: string; created_at: number }>();
        return json({ files: rows.results });
      }

      if (pathname.startsWith('/api/vault/files/')) {
        const fileId = pathname.slice('/api/vault/files/'.length).trim();
        if (!FILE_ID_RE.test(fileId)) {
          return json({ error: 'Invalid encrypted file ID' }, 400);
        }
        const { user } = await requireSession(request, env);
        const r2Key = `${user.uid}/${fileId}.enc`;
        if (request.method === 'PUT') {
          const contentLenHeader = request.headers.get('content-length');
          const contentLen = contentLenHeader ? Number.parseInt(contentLenHeader, 10) : null;
          if (contentLen !== null && (!Number.isFinite(contentLen) || contentLen > MAX_ENCRYPTED_BLOB_WIRE_BYTES)) {
            return json({ error: 'Encrypted attachment exceeds 2 MB cap' }, 413);
          }
          if (contentLen !== null && contentLen < 40) {
            return json({ error: 'Encrypted attachment is too small' }, 400);
          }
          if (!request.body) {
            return json({ error: 'Missing binary body' }, 400);
          }
          const mimeType = String(request.headers.get('x-file-mime') || 'image/webp').slice(0, 80);
          const rawBuf = new Uint8Array(await request.arrayBuffer());
          const storedSize = rawBuf.byteLength;
          if (storedSize > MAX_ENCRYPTED_BLOB_WIRE_BYTES || storedSize < 40) {
            return json(
              { error: storedSize > MAX_ENCRYPTED_BLOB_WIRE_BYTES ? 'Encrypted attachment exceeds 2 MB cap' : 'Encrypted attachment is invalid' },
              storedSize > MAX_ENCRYPTED_BLOB_WIRE_BYTES ? 413 : 400
            );
          }
          let backend: 'r2' | 'inline_d1' = 'inline_d1';
          let inlineFallback: string | null = null;
          if (env.VAULT_R2 && typeof env.VAULT_R2.put === 'function') {
            await env.VAULT_R2.put(r2Key, rawBuf, {
              httpMetadata: { contentType: 'application/octet-stream' },
            });
            backend = 'r2';
          } else {
            if (storedSize > 950 * 1024) {
              return json({ error: 'VAULT_R2 is absent; inline fallback supports attachments up to 950 KB' }, 413);
            }
            let bin = '';
            for (let i = 0; i < rawBuf.length; i += 0x8000) {
              bin += String.fromCharCode(...rawBuf.subarray(i, i + 0x8000));
            }
            inlineFallback = btoa(bin);
          }
          const createdAt = Math.floor(Date.now() / 1000);
          await env.DB.prepare(
            'INSERT OR REPLACE INTO encrypted_files (file_id, user_id, r2_key, size_bytes, mime_type, created_at, inline_fallback, storage_backend) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          )
            .bind(fileId, user.uid, r2Key, storedSize, mimeType, createdAt, inlineFallback, backend)
            .run();
          return json({
            ok: true,
            storage_backend: backend,
            file: { file_id: fileId, size_bytes: storedSize, mime_type: mimeType, created_at: createdAt },
          });
        }
        if (request.method === 'GET') {
          const meta = await env.DB.prepare(
            'SELECT r2_key, inline_fallback FROM encrypted_files WHERE file_id = ? AND user_id = ?'
          )
            .bind(fileId, user.uid)
            .first<{ r2_key: string; inline_fallback: string | null }>();
          if (!meta) return json({ error: 'Encrypted attachment not found' }, 404);
          if (env.VAULT_R2 && typeof env.VAULT_R2.get === 'function') {
            const obj = await env.VAULT_R2.get(meta.r2_key);
            if (obj) {
              return new Response(obj.body, {
                status: 200,
                headers: {
                  'Content-Type': 'application/octet-stream',
                  'Cache-Control': 'private, max-age=31536000, immutable',
                },
              });
            }
          }
          if (meta.inline_fallback) {
            const rawStr = atob(meta.inline_fallback);
            const out = new Uint8Array(rawStr.length);
            for (let i = 0; i < rawStr.length; i += 1) out[i] = rawStr.charCodeAt(i);
            return new Response(out, {
              status: 200,
              headers: {
                'Content-Type': 'application/octet-stream',
                'Cache-Control': 'private, max-age=31536000, immutable',
              },
            });
          }
          return json({ error: 'Encrypted attachment not found' }, 404);
        }
        if (request.method === 'DELETE') {
          if (env.VAULT_R2 && typeof env.VAULT_R2.delete === 'function') {
            await env.VAULT_R2.delete(r2Key).catch(() => undefined);
          }
          await env.DB.prepare('DELETE FROM encrypted_files WHERE file_id = ? AND user_id = ?')
            .bind(fileId, user.uid)
            .run();
          return json({ ok: true });
        }
      }

      // F-07: capture the raw request text once so webhook callback routes can
      // verify HMAC signatures over the exact bytes that were sent.
      let requestBodyText = '';
      const body: Record<string, unknown> = {};
      if (request.method === 'POST' || request.method === 'DELETE') {
        requestBodyText = await request.text();
        try {
          const parsed = JSON.parse(requestBodyText || '{}') as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            Object.assign(body, parsed as Record<string, unknown>);
          }
        } catch {
          // non-JSON body: keep the empty object (matches previous behavior)
        }
      }

      // ---------- Auth, Recovery & Account Security ----------
      if (pathname === '/api/sign-in' && request.method === 'POST') {
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        if (!username || username.length > MAX_USERNAME_LEN || !password || password.length > MAX_PASSWORD_LEN) {
          return json({ error: 'Enter a username and password' }, 400);
        }
        const { userKey, ipKey } = await gateLoginLimit(request, env.DB, username);
        const user = await verifyCredentials(env.DB, username, password, false, env);
        if (!user) {
          await kvCountFailure(env.DB, `rl:${userKey}`, WINDOW_SECONDS);
          await kvCountFailure(env.DB, `rl:${ipKey}`, WINDOW_SECONDS);
          return json({ error: 'Wrong username or password.' }, 401);
        }
        await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(`rl:${userKey}`).run();
        if (mailerConfigured(env) && !user.email_verified) {
          throw new EdgeApiError(403, 'Add and verify your email to continue.', 'email_required');
        }
        // Every vendor login must complete the company ID + password step, regardless of portal entry point.
        const signinOnly = !user.admin && (user.role === 'vendor' || body.dashboard_only === true);
        // Business accounts (vendor role) get the device session length set by the IT admin and the
        // 30-minute high-risk idle limit. Consumer accounts keep the defaults.
        const isBusinessAccount = user.role === 'vendor';
        const token = await createSession(request, env.DB, user.uid, signinOnly ? 'signin' : 'full', {
          deviceHours: isBusinessAccount ? await deviceSessionHoursFor(env.DB, user.uid) : undefined,
          tier: isBusinessAccount ? 'high' : 'normal',
        });
        const headers: Record<string, string> = {};
        if (body.web_cookie !== false) {
          headers['Set-Cookie'] = sessionCookieHeader(request, token, body.remember !== false);
        }
        if (signinOnly) {
          return json({ ...formatSessionReply(user, token, null), signin_only: true }, 200, headers);
        }
        const vaultEnv = await fetchVaultEnvelope(env.DB, user.uid);
        return json(formatSessionReply(user, token, vaultEnv), 200, headers);
      }

      if (pathname === '/api/auth/firebase' && request.method === 'POST') {
        const idToken = String(body.id_token || '').trim();
        if (!idToken) return json({ error: 'Missing Firebase ID token' }, 400);

        let claims: Awaited<ReturnType<typeof verifyFirebaseIdToken>>;
        try {
          claims = await verifyFirebaseIdToken(
            idToken,
            (env.FIREBASE_PROJECT_ID || '').trim() || undefined,
            { allowDefaultProjectFallback: runtimeEnv.isProduction }
          );
        } catch (err) {
          return json(
            { error: err instanceof Error ? err.message : 'Invalid Firebase authentication token' },
            401
          );
        }

        const requestedRole: 'consumer' | 'vendor' = body.role === 'vendor' ? 'vendor' : 'consumer';
        const cleanEmail = claims.email ? claims.email.trim().toLowerCase() : null;
        const cleanPhone = claims.phone_number ? claims.phone_number.trim() : null;

        let existing = await env.DB.prepare('SELECT * FROM users WHERE firebase_uid = ? LIMIT 1')
          .bind(claims.uid)
          .first<DbUserRow>();
        if (!existing && cleanEmail && claims.email_verified) {
          existing = await env.DB.prepare(
            'SELECT * FROM users WHERE email = ? AND email_verified = 1 LIMIT 1'
          )
            .bind(cleanEmail)
            .first<DbUserRow>();
        }
        if (!existing && cleanPhone) {
          existing = await env.DB.prepare('SELECT * FROM users WHERE phone_number = ? LIMIT 1')
            .bind(cleanPhone)
            .first<DbUserRow>();
        }

        if (existing) {
          assertTestAccountEnabledForAuth(existing.uid, env);
          if (isTestAccountUid(existing.uid)) await assertProductionTestAccountsActivated(env);
          if (existing.approved === 0) {
            return json({ error: 'Your account is awaiting admin approval.' }, 403);
          }
          await env.DB.prepare(
            'UPDATE users SET firebase_uid = COALESCE(firebase_uid, ?), phone_number = COALESCE(phone_number, ?), email = COALESCE(email, ?), email_verified = CASE WHEN email IS NULL AND ? = 1 THEN 1 ELSE email_verified END, pending = 0, pending_email = NULL, auth_provider = COALESCE(NULLIF(auth_provider, \'\'), ?) WHERE uid = ?'
          )
            .bind(
              claims.uid,
              cleanPhone,
              claims.email_verified ? cleanEmail : null,
              claims.email_verified && cleanEmail ? 1 : 0,
              claims.provider,
              existing.uid
            )
            .run();
          const refreshed =
            (await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(existing.uid).first<DbUserRow>()) ||
            existing;
          const signinOnly = !refreshed.admin && (refreshed.role === 'vendor' || body.dashboard_only === true);
          const token = await createSession(request, env.DB, refreshed.uid, signinOnly ? 'signin' : 'full');
          const headers: Record<string, string> = {};
          if (body.web_cookie !== false) {
            headers['Set-Cookie'] = sessionCookieHeader(request, token, body.remember !== false);
          }
          if (signinOnly) return json({ ...formatSessionReply(refreshed, token, null), signin_only: true }, 200, headers);
          const vaultEnv = await fetchVaultEnvelope(env.DB, refreshed.uid);
          return json(formatSessionReply(refreshed, token, vaultEnv), 200, headers);
        }

        if (requestedRole === 'vendor' && !body.vendor_profile) {
          return json(
            {
              error: 'County, town, and exact location are required for business accounts',
              code: 'vendor_profile_required',
            },
            400
          );
        }
        const rawVendorProfile = body.vendor_profile
          ? normalizeVendorProfile(body.vendor_profile, requestedRole === 'vendor')
          : null;
        const vendorProfile =
          requestedRole === 'vendor'
            ? attachGrowthTrialDatesEdge(rawVendorProfile)
            : rawVendorProfile;
        if (requestedRole === 'vendor' && !vendorProfile) {
          return json(
            {
              error: 'County, town, and exact location are required for business accounts',
              code: 'vendor_profile_required',
            },
            400
          );
        }

        const emailLocal = cleanEmail ? cleanEmail.split('@')[0] : '';
        const phoneSuffix = cleanPhone ? cleanPhone.replace(/\D+/g, '').slice(-4) : '';
        const rawCandidate =
          claims.name || emailLocal || (phoneSuffix ? `Member_${phoneSuffix}` : 'Member_User');
        const sanitizedBase = rawCandidate
          .replace(/[^A-Za-z0-9 _.\-]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 24);
        const safeInitial =
          sanitizedBase.length >= 2 && validateUsernamePolicy(sanitizedBase).ok
            ? sanitizedBase
            : makeSafeFallbackUsername(phoneSuffix || randomHex(2));

        let candidate = safeInitial;
        for (let attempt = 0; attempt < 10; attempt += 1) {
          const taken = await env.DB.prepare('SELECT uid FROM users WHERE username = ? LIMIT 1')
            .bind(candidate)
            .first();
          if (!taken && USERNAME_RE.test(candidate) && validateUsernamePolicy(candidate).ok) break;
          candidate = makeSafeFallbackUsername(randomHex(3));
        }
        if (!USERNAME_RE.test(candidate) || !validateUsernamePolicy(candidate).ok) {
          candidate = `Member_${randomHex(4)}`;
        }

        const nowSec = Math.floor(Date.now() / 1000);
        await pruneExpiredPendingUsersEdge(env.DB, nowSec);
        const isFirst = !(await hasActiveVerifiedAdminEdge(env.DB));
        const uid = randomHex(10);
        const dummyPass = randomHex(32);
        const hash = await hashPasswordArgon2id(dummyPass);
        const emailVerifiedInt = Boolean(cleanEmail && claims.email_verified) || claims.provider === 'phone' ? 1 : 0;

        await env.DB.prepare(
          'INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, pending_email, created, created_ts, previous_usernames, firebase_uid, phone_number, auth_provider, has_local_password) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, 0)'
        )
          .bind(
            uid,
            candidate,
            '',
            0,
            hash,
            isFirst ? 1 : 0,
            isFirst ? 'admin' : requestedRole,
            requestedRole === 'vendor' ? 1 : 0,
            vendorProfile ? JSON.stringify(vendorProfile) : null,
            cleanEmail,
            emailVerifiedInt,
            todayIso(env),
            nowSec,
            '[]',
            claims.uid,
            cleanPhone,
            claims.provider
          )
          .run();

        if (!isFirst && requestedRole === 'vendor') {
          await applyOnboardingCoaTemplate(env.DB, uid, vendorProfile?.business_type).catch(
            () => undefined
          );
        }

        const created = await env.DB.prepare('SELECT * FROM users WHERE uid = ?')
          .bind(uid)
          .first<DbUserRow>();
        const signinOnly = Boolean(created && !created.admin && (created.role === 'vendor' || body.dashboard_only === true));
        const token = await createSession(request, env.DB, uid, signinOnly ? 'signin' : 'full');
        const headers: Record<string, string> = {};
        if (body.web_cookie !== false) {
          headers['Set-Cookie'] = sessionCookieHeader(request, token, body.remember !== false);
        }
        return json(signinOnly ? { ...formatSessionReply(created!, token, null), signin_only: true } : formatSessionReply(created!, token, null), 200, headers);
      }

      if (pathname === '/api/signup' && request.method === 'POST') {
        if (body.accepted_terms === false) {
          return json({ error: 'Please accept the Terms of Service and Privacy Policy' }, 400);
        }
        const ipKey = `s:${(await sha256Hex(clientIp(request))).slice(0, 32)}`;
        const wait = await checkRateLimit(env.DB, [[ipKey, SIGNUP_IP_LIMIT]]);
        if (wait > 0) {
          throw new EdgeApiError(
            429,
            `Too many sign-up attempts. Try again in about ${Math.floor(wait / 60) + 1} min.`,
            undefined,
            wait
          );
        }
        await kvCountFailure(env.DB, `rl:${ipKey}`, WINDOW_SECONDS);

        const unameCheck = validateUsernamePolicy(String(body.username || ''));
        if (!unameCheck.ok) {
          return json({ error: unameCheck.error }, 400);
        }
        const username = unameCheck.username;
        const email = normalizeEmail(body.email);
        const password = String(body.password || '');
        const role = body.role === 'vendor' ? 'vendor' : 'consumer';
        if (password.length < MIN_PASSWORD_LEN || password.length > MAX_PASSWORD_LEN) {
          return json({ error: `Password must be at least ${MIN_PASSWORD_LEN} characters` }, 400);
        }
        const rawVendorProfile = body.vendor_profile
          ? normalizeVendorProfile(body.vendor_profile, role === 'vendor')
          : null;
        const vendorProfile =
          role === 'vendor' ? attachGrowthTrialDatesEdge(rawVendorProfile) : rawVendorProfile;
        if (role === 'vendor' && !vendorProfile) {
          return json({ error: 'County, town, and exact location are required for vendor accounts' }, 400);
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const vaultInit = body.vault_envelope ? sanitizeVaultInit(body.vault_envelope) : null;
        await env.DB.prepare(
          'DELETE FROM encrypted_vaults WHERE user_id IN (SELECT uid FROM users WHERE pending = 1 AND created_ts < ?)'
        )
          .bind(nowSec - PENDING_SECONDS)
          .run();
        await env.DB.prepare('DELETE FROM users WHERE pending = 1 AND created_ts < ?')
          .bind(nowSec - PENDING_SECONDS)
          .run();

        const existingUser = await env.DB.prepare('SELECT uid FROM users WHERE username = ?')
          .bind(username)
          .first();
        if (existingUser) return json({ error: 'That username is already taken' }, 400);
        const existingEmail = await env.DB.prepare(
          'SELECT uid FROM users WHERE email = ? AND email_verified = 1'
        )
          .bind(email)
          .first();
        if (existingEmail) return json({ error: 'That email is already registered' }, 400);

        const isFirst = !(await hasActiveVerifiedAdminEdge(env.DB));
        const uid = randomHex(10);
        const hash = await hashPasswordArgon2id(password);

        await env.DB.prepare(
          'INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, pending_email, created, created_ts, previous_usernames) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, 0, 1, ?, ?, ?, ?)'
        )
          .bind(
            uid,
            username,
            '',
            0,
            hash,
            isFirst ? 1 : 0,
            isFirst ? 'admin' : role,
            role === 'vendor' ? 1 : 0,
            vendorProfile ? JSON.stringify(vendorProfile) : null,
            email,
            todayIso(env),
            nowSec,
            '[]'
          )
          .run();

        if (vaultInit) {
          await env.DB.prepare(
            'INSERT OR REPLACE INTO encrypted_vaults (user_id, vault_salt, wrapped_dek_pw, wrapped_dek_recovery, vault_ciphertext, version, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
          )
            .bind(
              uid,
              vaultInit.vault_salt,
              vaultInit.wrapped_dek_pw,
              vaultInit.wrapped_dek_recovery,
              vaultInit.vault_ciphertext,
              nowSec
            )
            .run();
        }

        await issueOtpCode(env, uid, username, email, 'verify');
        return json({ pending: true, email: maskEmail(email), cooldown: RESEND_COOLDOWN });
      }

      if (pathname === '/api/set-email' && request.method === 'POST') {
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        const { userKey, ipKey } = await gateLoginLimit(request, env.DB, username);
        const user = await verifyCredentials(env.DB, username, password, true, env);
        if (!user) {
          await kvCountFailure(env.DB, `rl:${userKey}`, WINDOW_SECONDS);
          await kvCountFailure(env.DB, `rl:${ipKey}`, WINDOW_SECONDS);
          return json({ error: 'Wrong username or password.' }, 401);
        }
        await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(`rl:${userKey}`).run();
        const email = normalizeEmail(body.email);
        const taken = await env.DB.prepare(
          'SELECT uid FROM users WHERE email = ? AND email_verified = 1 AND uid != ?'
        )
          .bind(email, user.uid)
          .first();
        if (taken) return json({ error: 'That email is already registered' }, 400);
        await env.DB.prepare('UPDATE users SET pending_email = ? WHERE uid = ?').bind(email, user.uid).run();
        await issueOtpCode(env, user.uid, user.username, email, 'verify');
        return json({ pending: true, email: maskEmail(email), cooldown: RESEND_COOLDOWN });
      }

      if (pathname === '/api/resend-code' && request.method === 'POST') {
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        const { userKey, ipKey } = await gateLoginLimit(request, env.DB, username);
        const user = await verifyCredentials(env.DB, username, password, true, env);
        if (!user) {
          await kvCountFailure(env.DB, `rl:${userKey}`, WINDOW_SECONDS);
          await kvCountFailure(env.DB, `rl:${ipKey}`, WINDOW_SECONDS);
          return json({ error: 'Wrong username or password.' }, 401);
        }
        await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(`rl:${userKey}`).run();
        if (!user.pending_email) return json({ error: 'There is no email waiting to be verified' }, 400);
        await issueOtpCode(env, user.uid, user.username, user.pending_email, 'verify');
        return json({ pending: true, email: maskEmail(user.pending_email), cooldown: RESEND_COOLDOWN });
      }

      if (pathname === '/api/verify-email' && request.method === 'POST') {
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        const code = String(body.code || '');
        const { userKey, ipKey } = await gateLoginLimit(request, env.DB, username);
        const user = await verifyCredentials(env.DB, username, password, true, env);
        if (!user) {
          await kvCountFailure(env.DB, `rl:${userKey}`, WINDOW_SECONDS);
          await kvCountFailure(env.DB, `rl:${ipKey}`, WINDOW_SECONDS);
          return json({ error: 'Wrong username or password.' }, 401);
        }
        await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(`rl:${userKey}`).run();
        if (!user.pending_email) return json({ error: 'There is no email waiting to be verified' }, 400);
        await verifyOtpCode(env.DB, user.uid, user.pending_email, code, 'verify');

        const taken = await env.DB.prepare(
          'SELECT uid FROM users WHERE email = ? AND email_verified = 1 AND uid != ?'
        )
          .bind(user.pending_email, user.uid)
          .first();
        if (taken) return json({ error: 'That email is already registered' }, 400);

        const promoteAdmin = !(await hasActiveVerifiedAdminEdge(env.DB)) && !isTestAccountUid(user.uid);
        const existingProf = parseVendorProfile(user.vendor_profile);
        const nextProf =
          user.role === 'vendor' && existingProf
            ? attachGrowthTrialDatesEdge(existingProf, existingProf)
            : existingProf;
        await env.DB.prepare(
          'UPDATE users SET email = ?, email_verified = 1, pending = 0, pending_email = NULL, admin = CASE WHEN ? = 1 THEN 1 ELSE admin END, role = CASE WHEN ? = 1 THEN \'admin\' ELSE role END, vendor_profile = COALESCE(?, vendor_profile) WHERE uid = ?'
        )
          .bind(
            user.pending_email,
            promoteAdmin ? 1 : 0,
            promoteAdmin ? 1 : 0,
            nextProf ? JSON.stringify(nextProf) : null,
            user.uid
          )
          .run();

        const refreshed = await env.DB.prepare('SELECT * FROM users WHERE uid = ?')
          .bind(user.uid)
          .first<DbUserRow>();
        if (!promoteAdmin && (refreshed?.role || user.role) === 'vendor') {
          await applyOnboardingCoaTemplate(env.DB, user.uid, nextProf?.business_type).catch(
            () => undefined
          );
        }
        const finalUser = refreshed || user;
        const signinOnly = !finalUser.admin && (finalUser.role === 'vendor' || body.dashboard_only === true);
        const token = await createSession(request, env.DB, user.uid, signinOnly ? 'signin' : 'full');
        const headers: Record<string, string> = {};
        if (body.web_cookie !== false) {
          headers['Set-Cookie'] = sessionCookieHeader(request, token, body.remember !== false);
        }
        if (signinOnly) return json({ ...formatSessionReply(finalUser, token, null), signin_only: true }, 200, headers);
        const vaultEnv = await fetchVaultEnvelope(env.DB, user.uid);
        return json(formatSessionReply(finalUser, token, vaultEnv), 200, headers);
      }

      if (pathname === '/api/forgot-password/start' && request.method === 'POST') {
        const ipKey = `rp:${(await sha256Hex(clientIp(request))).slice(0, 32)}`;
        const wait = await checkRateLimit(env.DB, [[ipKey, SIGNUP_IP_LIMIT]]);
        if (wait > 0) {
          throw new EdgeApiError(
            429,
            `Too many reset attempts. Try again in about ${Math.floor(wait / 60) + 1} min.`,
            undefined,
            wait
          );
        }
        await kvCountFailure(env.DB, `rl:${ipKey}`, WINDOW_SECONDS);
        const identifier = String(body.identifier || '').trim();
        if (!identifier) return json({ error: 'Enter your username or verified email address' }, 400);

        const user = await env.DB.prepare(
          'SELECT * FROM users WHERE username = ? OR (email = ? AND email_verified = 1) LIMIT 1'
        )
          .bind(identifier, identifier.toLowerCase())
          .first<DbUserRow>();
        assertTestAccountEnabledForAuth(user?.uid, env);
        if (user && isTestAccountUid(user.uid)) await assertProductionTestAccountsActivated(env);
        if (!user || user.pending || !user.email_verified || !user.email) {
          return json(
            { error: 'No verified email is linked to that account. Contact support if you need help.' },
            400
          );
        }
        await issueOtpCode(env, user.uid, user.username, user.email, 'reset');
        return json({ sent: true, username: user.username, email: maskEmail(user.email), cooldown: RESEND_COOLDOWN });
      }

      if (pathname === '/api/forgot-password/envelope' && request.method === 'POST') {
        const ipKey = `rp:${(await sha256Hex(clientIp(request))).slice(0, 32)}`;
        const wait = await checkRateLimit(env.DB, [[ipKey, SIGNUP_IP_LIMIT]]);
        if (wait > 0) {
          throw new EdgeApiError(
            429,
            `Too many reset attempts. Try again in about ${Math.floor(wait / 60) + 1} min.`,
            undefined,
            wait
          );
        }
        await kvCountFailure(env.DB, `rl:${ipKey}`, WINDOW_SECONDS);
        const identifier = String(body.identifier || '').trim();
        const code = String(body.code || '');
        const user = await env.DB.prepare(
          'SELECT * FROM users WHERE username = ? OR (email = ? AND email_verified = 1) LIMIT 1'
        )
          .bind(identifier, identifier.toLowerCase())
          .first<DbUserRow>();
        assertTestAccountEnabledForAuth(user?.uid, env);
        if (user && isTestAccountUid(user.uid)) await assertProductionTestAccountsActivated(env);
        if (!user || user.pending || !user.email_verified || !user.email) {
          return json({ error: 'Account or verified email not found' }, 400);
        }
        await verifyOtpCode(env.DB, user.uid, user.email, code, 'reset');
        const resetToken = randomHex(24);
        const tokenHash = await sha256Hex(resetToken);
        await kvSet(env.DB, `resetproof:${user.uid}`, tokenHash, 600);
        const vault = await env.DB.prepare(
          'SELECT vault_salt, wrapped_dek_recovery FROM encrypted_vaults WHERE user_id = ?'
        )
          .bind(user.uid)
          .first<{ vault_salt: string; wrapped_dek_recovery: string }>();
        return json({
          ok: true,
          reset_token: resetToken,
          username: user.username,
          vault_salt: vault?.vault_salt || null,
          wrapped_dek_recovery: vault?.wrapped_dek_recovery || null,
        });
      }

      if (pathname === '/api/forgot-password/confirm' && request.method === 'POST') {
        const identifier = String(body.identifier || '').trim();
        const resetToken = typeof body.reset_token === 'string' ? body.reset_token.trim() : '';
        const code = String(body.code || '');
        const newPassword = String(body.new_password || '');
        const nextWrappedPw =
          typeof body.wrapped_dek_pw === 'string' ? body.wrapped_dek_pw.trim() : '';
        const user = await env.DB.prepare(
          'SELECT * FROM users WHERE username = ? OR (email = ? AND email_verified = 1) LIMIT 1'
        )
          .bind(identifier, identifier.toLowerCase())
          .first<DbUserRow>();
        assertTestAccountEnabledForAuth(user?.uid, env);
        if (user && isTestAccountUid(user.uid)) await assertProductionTestAccountsActivated(env);
        if (newPassword.length < MIN_PASSWORD_LEN || newPassword.length > MAX_PASSWORD_LEN) {
          return json({ error: `Password must be at least ${MIN_PASSWORD_LEN} characters` }, 400);
        }
        if (!user || user.pending || !user.email_verified || !user.email) {
          return json({ error: 'Account or verified email not found' }, 400);
        }
        if (resetToken) {
          const expectedHash = await kvGet(env.DB, `resetproof:${user.uid}`);
          const actualHash = await sha256Hex(resetToken);
          if (!expectedHash || !constantTimeEqualHex(expectedHash, actualHash)) {
            return json({ error: 'Reset session expired. Request a new 6-digit reset code.' }, 400);
          }
          await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(`resetproof:${user.uid}`).run();
        } else {
          await verifyOtpCode(env.DB, user.uid, user.email, code, 'reset');
        }
        if (nextWrappedPw) {
          if (nextWrappedPw.length < 32 || nextWrappedPw.length > 512) {
            return json({ error: 'Invalid wrapped vault key' }, 400);
          }
          await env.DB.prepare(
            'UPDATE encrypted_vaults SET wrapped_dek_pw = ?, updated_at = ? WHERE user_id = ?'
          )
            .bind(nextWrappedPw, Math.floor(Date.now() / 1000), user.uid)
            .run();
        }
        const hash = await hashPasswordArgon2id(newPassword);
        await env.DB.prepare(
          "UPDATE users SET salt = '', iterations = 0, hash = ?, has_local_password = 1 WHERE uid = ?"
        )
          .bind(hash, user.uid)
          .run();
        await env.DB.prepare('DELETE FROM sessions WHERE uid = ?').bind(user.uid).run();
        return json({ ok: true, username: user.username });
      }

      if (pathname === '/api/change-password' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await requireAccountOwner(request, env, user);
        const currentPassword = String(body.current_password || '');
        const newPassword = String(body.new_password || '');
        const nextWrappedPw =
          typeof body.wrapped_dek_pw === 'string' ? body.wrapped_dek_pw.trim() : '';
        if (user.has_local_password !== 0) {
          const verified = await verifyCredentials(env.DB, user.username, currentPassword, true, env);
          if (!verified) return json({ error: 'Current password is incorrect' }, 401);
        }
        if (newPassword.length < MIN_PASSWORD_LEN || newPassword.length > MAX_PASSWORD_LEN) {
          return json({ error: `Password must be at least ${MIN_PASSWORD_LEN} characters` }, 400);
        }
        if (nextWrappedPw) {
          if (nextWrappedPw.length < 32 || nextWrappedPw.length > 512) {
            return json({ error: 'Invalid wrapped vault key' }, 400);
          }
          await env.DB.prepare(
            'UPDATE encrypted_vaults SET wrapped_dek_pw = ?, updated_at = ? WHERE user_id = ?'
          )
            .bind(nextWrappedPw, Math.floor(Date.now() / 1000), user.uid)
            .run();
        }
        const hash = await hashPasswordArgon2id(newPassword);
        await env.DB.prepare(
          "UPDATE users SET salt = '', iterations = 0, hash = ?, has_local_password = 1 WHERE uid = ?"
        )
          .bind(hash, user.uid)
          .run();
        // The replacement session must stay tied to whoever signed in; otherwise it would work with no staff token.
        const oldDigest = await sha256Hex(extractToken(request).token || '');
        const claims = await verifyStaffToken(oldDigest, String(request.headers.get('x-staff-token') || '').trim(), user.uid);
        await env.DB.prepare('DELETE FROM sessions WHERE uid = ?').bind(user.uid).run();
        const newToken = await createSession(request, env.DB, user.uid);
        let staffToken: string | null = null;
        if (claims) {
          const newDigest = await sha256Hex(newToken);
          await env.DB.prepare('UPDATE sessions SET staff_required = 1 WHERE digest = ?').bind(newDigest).run();
          staffToken = await staffTokenFor(env.DB, newDigest, user.uid, claims.sid);
        }
        const headers: Record<string, string> = {};
        if (parseCookies(request)[SESSION_COOKIE] || body.web_cookie) {
          headers['Set-Cookie'] = sessionCookieHeader(request, newToken, true);
        }
        return json({ ok: true, token: newToken, ...(staffToken ? { staff_token: staffToken } : {}) }, 200, headers);
      }

      if (pathname === '/api/username' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await requireAccountOwner(request, env, user);
        const unameCheck = validateUsernamePolicy(String(body.new_username || ''), {
          allowAdminOwned: Boolean(user.admin),
        });
        if (!unameCheck.ok) {
          return json({ error: unameCheck.error }, 400);
        }
        const nextName = unameCheck.username;
        if (nextName === user.username) {
          return json({ error: 'That is already your username' }, 400);
        }
        const conflict = await env.DB.prepare('SELECT uid FROM users WHERE username = ? AND uid != ?')
          .bind(nextName, user.uid)
          .first();
        if (conflict) return json({ error: 'That username is already taken' }, 400);

        let prevList: string[] = [];
        try {
          prevList = JSON.parse(user.previous_usernames || '[]');
        } catch {
          prevList = [];
        }
        prevList = [...prevList, user.username].slice(-10);
        await env.DB.prepare('UPDATE users SET username = ?, previous_usernames = ? WHERE uid = ?')
          .bind(nextName, JSON.stringify(prevList), user.uid)
          .run();
        await env.DB.prepare('UPDATE vendor_listings SET vendor_username = ? WHERE vendor_uid = ?')
          .bind(nextName, user.uid)
          .run();
        return json({ username: nextName });
      }

      if (pathname === '/api/profile/settings' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (typeof body.msg_visible === 'boolean') await requireAccountOwner(request, env, user);
        let nextVisible = Boolean(user.msg_visible);
        let nextRole = user.role || (user.admin ? 'admin' : 'consumer');
        let nextProfile = parseVendorProfile(user.vendor_profile);

        if ((body.enable_vendor === true || 'vendor_profile' in body) && nextRole !== 'vendor' && !user.admin) {
          return json({ error: 'Household accounts cannot be promoted to Business accounts. Sign in or register with a separate Business account.', code: 'BUSINESS_ACCOUNT_REQUIRED' }, 403);
        }
        // Shop settings are business-wide. A signed-in staff member needs branches.manage to change them;
        // the username visibility switch is not part of the shop profile.
        if ('vendor_profile' in body || body.enable_vendor === true) {
          await requireLegacyPermission(request, env, 'branches.manage');
        }
        if (typeof body.msg_visible === 'boolean') nextVisible = body.msg_visible;
        const existingProf = parseVendorProfile(user.vendor_profile);
        if ('vendor_profile' in body) {
          const normalized = normalizeVendorProfile(
            body.vendor_profile,
            Boolean(body.enable_vendor || nextRole === 'vendor')
          );
          nextProfile = lockBusinessType(
            existingProf,
            nextRole === 'vendor' ? attachGrowthTrialDatesEdge(normalized, existingProf) : normalized
          );
        } else if (nextRole === 'vendor' && nextProfile) {
          nextProfile = attachGrowthTrialDatesEdge(nextProfile, existingProf);
        }

        await env.DB.prepare(
          'UPDATE users SET msg_visible = ?, role = ?, vendor_profile = ? WHERE uid = ?'
        )
          .bind(
            nextVisible ? 1 : 0,
            nextRole,
            nextProfile ? JSON.stringify(nextProfile) : null,
            user.uid
          )
          .run();

        if (nextRole === 'vendor') {
          await applyOnboardingCoaTemplate(env.DB, user.uid, nextProfile?.business_type).catch(
            () => undefined
          );
        }
        const refreshed = await env.DB.prepare('SELECT * FROM users WHERE uid = ?')
          .bind(user.uid)
          .first<DbUserRow>();
        if (refreshed && refreshed.vendor_profile) {
          await rebuildVendorListings(env.DB, refreshed, await loadCatalogue(env.DB, refreshed.uid));
          await touchVendorStateVersionEdge(env.DB, refreshed.uid);
        }

        return json({
          msg_visible: nextVisible,
          role: nextRole,
          vendor_profile: nextProfile,
        });
      }

      if (pathname === '/api/sessions' && request.method === 'GET') {
        const { user, token } = await requireSession(request, env);
        await requireAccountOwner(request, env, user);
        const currentDigest = await sha256Hex(token);
        const nowSec = Math.floor(Date.now() / 1000);
        const rows = await env.DB.prepare(
          'SELECT digest, id, device_label, created, last_seen FROM sessions WHERE uid = ? AND expires > ? ORDER BY created DESC'
        )
          .bind(user.uid, nowSec)
          .all<{ digest: string; id: string; device_label: string; created: string; last_seen: string }>();

        const sessions: ActiveSessionInfo[] = rows.results.map((r) => ({
          id: r.id || r.digest.slice(0, 12),
          device_label: r.device_label || 'Maze Device',
          created: r.created || '',
          last_seen: r.last_seen || r.created || '',
          current: r.digest === currentDigest,
        }));
        sessions.sort((a, b) => (a.current === b.current ? b.created.localeCompare(a.created) : a.current ? -1 : 1));
        return json({ sessions });
      }

      if (pathname === '/api/sessions/revoke' && request.method === 'POST') {
        const { user, token } = await requireSession(request, env, body);
        await requireAccountOwner(request, env, user);
        const cleanId = String(body.id || '').trim();
        if (!cleanId) return json({ error: 'Missing session id' }, 400);
        const currentDigest = await sha256Hex(token);
        const target = await env.DB.prepare('SELECT digest FROM sessions WHERE uid = ? AND id = ?')
          .bind(user.uid, cleanId)
          .first<{ digest: string }>();
        if (!target) return json({ error: 'Session not found' }, 404);
        if (target.digest === currentDigest) {
          return json({ error: 'Use Sign Out to end your current session' }, 400);
        }
        await env.DB.prepare('DELETE FROM sessions WHERE digest = ? AND uid = ?').bind(target.digest, user.uid).run();
        const nowSec = Math.floor(Date.now() / 1000);
        const rows = await env.DB.prepare(
          'SELECT digest, id, device_label, created, last_seen FROM sessions WHERE uid = ? AND expires > ? ORDER BY created DESC'
        )
          .bind(user.uid, nowSec)
          .all<{ digest: string; id: string; device_label: string; created: string; last_seen: string }>();
        const sessions: ActiveSessionInfo[] = rows.results.map((r) => ({
          id: r.id || r.digest.slice(0, 12),
          device_label: r.device_label || 'Maze Device',
          created: r.created || '',
          last_seen: r.last_seen || r.created || '',
          current: r.digest === currentDigest,
        }));
        return json({ ok: true, sessions });
      }

      if (pathname === '/api/account/delete' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await requireAccountOwner(request, env, user);
        const password = String(body.password || '');
        const confirm = typeof body.confirm === 'string' ? body.confirm : '';
        const firebaseIdToken =
          typeof body.firebase_id_token === 'string' ? body.firebase_id_token.trim() : '';
        if (user.has_local_password === 0) {
          const hasConfirm = confirm === 'DELETE';
          let hasValidToken = false;
          if (!hasConfirm && firebaseIdToken) {
            const claims = await verifyFirebaseIdToken(
              firebaseIdToken,
              (env.FIREBASE_PROJECT_ID || '').trim() || undefined,
              { allowDefaultProjectFallback: runtimeEnv.isProduction }
            ).catch(() => null);
            if (claims && user.firebase_uid && claims.uid === user.firebase_uid) {
              hasValidToken = true;
            }
          }
          if (!hasConfirm && !hasValidToken) {
            return json({ error: 'Type DELETE to confirm account deletion' }, 400);
          }
        } else {
          if (!password) {
            return json({ error: 'Enter your current password to confirm account deletion' }, 400);
          }
          const verified = await verifyCredentials(env.DB, user.username, password, true, env);
          if (!verified) return json({ error: 'Wrong username or password.' }, 401);
        }
        if (user.admin) {
          const others = await env.DB.prepare('SELECT uid FROM users WHERE uid != ? AND pending = 0 LIMIT 1')
            .bind(user.uid)
            .first();
          if (others) {
            return json({ error: 'Remove other accounts before deleting the admin account' }, 400);
          }
        }
        await env.DB.prepare('DELETE FROM sessions WHERE uid = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM household_ledgers WHERE uid = ?').bind(user.uid).run();
        for (const table of ['iota_messages', 'iota_actions', 'iota_conversations', 'iota_events', 'iota_usage', 'iota_limits']) {
          await env.DB.prepare(`DELETE FROM ${table} WHERE uid = ?`).bind(user.uid).run();
        }
        if (env.VAULT_R2) {
          const fRows = await env.DB.prepare('SELECT r2_key FROM encrypted_files WHERE user_id = ?')
            .bind(user.uid)
            .all<{ r2_key: string }>();
          for (const fr of fRows.results) {
            await env.VAULT_R2.delete(fr.r2_key).catch(() => undefined);
          }
        }
        await env.DB.prepare('DELETE FROM encrypted_files WHERE user_id = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM encrypted_vaults WHERE user_id = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM vendor_states WHERE uid = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM vendor_listings WHERE vendor_uid = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM shop_staff WHERE shop_uid = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM ads WHERE owner_uid = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM mpesa_payments WHERE owner_uid = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM pos_keys WHERE uid = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM pos_sync_events WHERE uid = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM chat_threads WHERE thread_id = ?').bind(user.uid).run();
        await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(`msgmark:${user.uid}`).run();
        await env.DB.prepare('DELETE FROM users WHERE uid = ?').bind(user.uid).run();
        await kvBump(env.DB, 'vendor:rev');
        await kvBump(env.DB, 'market:rev');
        return json({ ok: true }, 200, { 'Set-Cookie': clearCookieHeader(request) });
      }

      if (pathname === '/api/sign-out' && request.method === 'POST') {
        const { token, viaCookie } = extractToken(request);
        assertCsrfIfCookie(request, viaCookie);
        if (token) {
          const digest = await sha256Hex(token);
          await env.DB.prepare('DELETE FROM sessions WHERE digest = ?').bind(digest).run();
        }
        return json({ ok: true }, 200, { 'Set-Cookie': clearCookieHeader(request) });
      }

      // ---------- Offline-First Household Sync ----------
      if (pathname === '/api/sync' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        let rawChanges: unknown;
        if (typeof body.changes_z === 'string') {
          rawChanges = decodeZ(body.changes_z);
        } else if ('changes' in body) {
          rawChanges = body.changes;
        } else {
          return json({ error: 'Missing list of changes' }, 400);
        }
        if (!Array.isArray(rawChanges) || rawChanges.length > MAX_CHANGES) {
          return json({ error: 'Invalid list of changes' }, 400);
        }

        const row = await env.DB.prepare('SELECT payload, rev FROM household_ledgers WHERE uid = ?')
          .bind(user.uid)
          .first<{ payload: string; rev: number }>();
        const currentRev = row?.rev ?? 0;
        const policies = await getPolicies(env.DB);
        const compressed = Boolean(body.compressed);

        const clientRev = body.rev;
        const clientPolTs = body.policies_updated;
        if (rawChanges.length === 0 && typeof clientRev === 'number' && Number.isInteger(clientRev) && clientRev === currentRev) {
          const reply: Record<string, unknown> = { changed: false, rev: currentRev };
          if (clientPolTs !== undefined && clientPolTs !== null && policies.updated !== clientPolTs) {
            if (compressed) reply.policies_z = encodeZ(policies);
            else reply.policies = policies;
          }
          return json(reply);
        }

        const validated = rawChanges.map(validateSyncChange);
        const hydrated: HouseholdData = row
          ? withStaticProducts(decodeZ<Partial<HouseholdData>>(row.payload))
          : emptyHouseholdData();

        const { data: merged, conflicts } = applyChanges(hydrated, validated);
        const compact = stripStaticProducts(merged);
        const nextRev = currentRev + 1;
        await env.DB.prepare(
          'INSERT OR REPLACE INTO household_ledgers (uid, payload, rev, updated) VALUES (?, ?, ?, ?)'
        )
          .bind(user.uid, encodeZ(compact), nextRev, nowUtcIso())
          .run();

        if (compressed) {
          return json({
            changed: true,
            rev: nextRev,
            data_z: encodeZ(compact),
            policies_z: encodeZ(policies),
            conflicts,
          });
        }
        return json({ changed: true, rev: nextRev, data: merged, policies, conflicts });
      }

      // ---------- Zero-Knowledge E2EE Single-Row D1 Vault Routes (Zero Server Crypto) ----------
      if (pathname === '/api/vault/envelope' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await requireAccountOwner(request, env, user);
        const init = sanitizeVaultInit(body);
        if (!init) return json({ error: 'Missing encrypted vault envelope' }, 400);
        const existing = await env.DB.prepare(
          'SELECT user_id FROM encrypted_vaults WHERE user_id = ?'
        )
          .bind(user.uid)
          .first();
        if (existing) return json({ error: 'Encrypted vault already initialized' }, 409);
        const nowSec = Math.floor(Date.now() / 1000);
        await env.DB.prepare(
          'INSERT INTO encrypted_vaults (user_id, vault_salt, wrapped_dek_pw, wrapped_dek_recovery, vault_ciphertext, version, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
        )
          .bind(
            user.uid,
            init.vault_salt,
            init.wrapped_dek_pw,
            init.wrapped_dek_recovery,
            init.vault_ciphertext,
            nowSec
          )
          .run();
        return json({
          ok: true,
          vault_envelope: {
            vault_salt: init.vault_salt,
            wrapped_dek_pw: init.wrapped_dek_pw,
            has_recovery: true,
            version: 1,
            updated_at: nowSec,
          },
        });
      }

      if (pathname === '/api/vault/disable' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await requireAccountOwner(request, env, user);
        if (user.has_local_password !== 0) {
          const password = String(body.password || '');
          const verified = await verifyCredentials(env.DB, user.username, password, true, env);
          if (!verified) {
            return json({ error: 'Current password is required to disable encryption' }, 401);
          }
        } else {
          const confirm = typeof body.confirm === 'string' ? body.confirm : '';
          const firebaseIdToken =
            typeof body.firebase_id_token === 'string' ? body.firebase_id_token.trim() : '';
          const hasConfirm = confirm === 'DISABLE';
          let hasValidToken = false;
          if (!hasConfirm && firebaseIdToken) {
            const claims = await verifyFirebaseIdToken(
              firebaseIdToken,
              (env.FIREBASE_PROJECT_ID || '').trim() || undefined,
              { allowDefaultProjectFallback: runtimeEnv.isProduction }
            ).catch(() => null);
            if (claims && user.firebase_uid && claims.uid === user.firebase_uid) {
              hasValidToken = true;
            }
          }
          if (!hasConfirm && !hasValidToken) {
            return json({ error: 'Confirm disabling end-to-end encryption' }, 400);
          }
        }
        await env.DB.prepare('DELETE FROM encrypted_vaults WHERE user_id = ?').bind(user.uid).run();
        return json({ ok: true });
      }

      if (pathname === '/api/vault/pull' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await requireAccountOwner(request, env, user);
        const row = await env.DB.prepare(
          'SELECT vault_salt, wrapped_dek_pw, vault_ciphertext, version, updated_at FROM encrypted_vaults WHERE user_id = ?'
        )
          .bind(user.uid)
          .first<{
            vault_salt: string;
            wrapped_dek_pw: string;
            vault_ciphertext: string;
            version: number;
            updated_at: number;
          }>();
        if (!row) {
          return json({
            exists: false,
            vault_salt: null,
            wrapped_dek_pw: null,
            vault_ciphertext: '',
            version: 0,
            updated_at: 0,
          });
        }
        return json({
          exists: true,
          vault_salt: row.vault_salt,
          wrapped_dek_pw: row.wrapped_dek_pw,
          vault_ciphertext: row.vault_ciphertext,
          version: row.version,
          updated_at: row.updated_at,
        });
      }

      if (pathname === '/api/vault/push' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await requireAccountOwner(request, env, user);
        const vaultCiphertext = String(body.vault_ciphertext || '').trim();
        if (!vaultCiphertext || vaultCiphertext.length > 8_000_000) {
          return json({ error: 'Invalid encrypted vault ciphertext' }, 400);
        }
        const expectedVersion =
          typeof body.expected_version === 'number' && Number.isInteger(body.expected_version)
            ? body.expected_version
            : 0;
        const row = await env.DB.prepare(
          'SELECT vault_ciphertext, version, updated_at FROM encrypted_vaults WHERE user_id = ?'
        )
          .bind(user.uid)
          .first<{ vault_ciphertext: string; version: number; updated_at: number }>();
        if (!row) {
          return json({ error: 'Encrypted vault envelope not initialized' }, 404);
        }
        const isInitialEmptyPush = !row.vault_ciphertext && (expectedVersion === 0 || expectedVersion === 1);
        if (!isInitialEmptyPush && row.version !== expectedVersion) {
          return json(
            {
              error: 'Vault updated on another device',
              code: 'vault_conflict',
              vault_ciphertext: row.vault_ciphertext,
              version: row.version,
              updated_at: row.updated_at,
            },
            409
          );
        }
        const nextVersion = isInitialEmptyPush ? 1 : row.version + 1;
        const nowSec = Math.floor(Date.now() / 1000);
        const updRes = await env.DB.prepare(
          'UPDATE encrypted_vaults SET vault_ciphertext = ?, version = ?, updated_at = ? WHERE user_id = ? AND version = ?'
        )
          .bind(vaultCiphertext, nextVersion, nowSec, user.uid, row.version)
          .run();
        if (updRes.meta && updRes.meta.changes === 0) {
          const latest = await env.DB.prepare(
            'SELECT vault_ciphertext, version, updated_at FROM encrypted_vaults WHERE user_id = ?'
          )
            .bind(user.uid)
            .first<{ vault_ciphertext: string; version: number; updated_at: number }>();
          return json(
            {
              error: 'Vault updated on another device',
              code: 'vault_conflict',
              vault_ciphertext: latest?.vault_ciphertext || row.vault_ciphertext,
              version: latest?.version || row.version,
              updated_at: latest?.updated_at || row.updated_at,
            },
            409
          );
        }
        return json({ ok: true, version: nextVersion, updated_at: nowSec });
      }

      // ---------- Community Market Prices & Vendor Marketplace ----------
      async function buildMarketFeed(user: DbUserRow, clientRev: number | null, compressed: boolean) {
        const revRaw = await kvGet(env.DB, 'market:rev');
        const rev = revRaw ? Number.parseInt(revRaw, 10) || 1 : 1;
        if (clientRev !== null && clientRev === rev && rev > 0) {
          return { changed: false as const, rev };
        }
        const priceRows = await env.DB.prepare('SELECT * FROM market_prices ORDER BY date DESC, rowid DESC LIMIT ?')
          .bind(MARKET_MAX_ENTRIES)
          .all<MarketPriceRow>();
        const ownerUids = Array.from(
          new Set(
            priceRows.results
              .filter((r) => !r.anonymous && r.display_name !== 'Anonymous' && Boolean(r.owner_uid))
              .map((r) => r.owner_uid as string)
          )
        );
        const visibleByUid = new Map<string, boolean>();
        for (let i = 0; i < ownerUids.length; i += 80) {
          const chunk = ownerUids.slice(i, i + 80);
          const placeholders = chunk.map(() => '?').join(',');
          const visRows = await env.DB.prepare(
            `SELECT uid, msg_visible FROM users WHERE pending = 0 AND uid IN (${placeholders})`
          )
            .bind(...chunk)
            .all<{ uid: string; msg_visible: number }>();
          for (const r of visRows.results) {
            visibleByUid.set(r.uid, Boolean(r.msg_visible));
          }
        }

        const prices: MarketPriceEntry[] = priceRows.results.map((r) => {
          const isAnon = Boolean(r.anonymous || r.display_name === 'Anonymous');
          const isMine = r.owner_uid
            ? r.owner_uid === user.uid
            : !isAnon && r.display_name.toLowerCase() === user.username.toLowerCase();
          const allowMsg = !isAnon && !isMine && r.owner_uid ? Boolean(visibleByUid.get(r.owner_uid)) : false;
          return {
            id: r.id,
            product: r.product,
            brand: r.brand || '',
            qty: r.qty,
            unit: r.unit,
            store: r.store,
            price: r.price,
            display_name: r.display_name,
            date: r.date,
            anonymous: isAnon,
            is_mine: isMine,
            owner_uid: !isAnon ? r.owner_uid || undefined : undefined,
            allow_message: allowMsg,
            entry_type: r.entry_type === 'subscription' ? 'subscription' : 'purchase',
            ...(r.image_url ? { image_url: r.image_url } : {}),
          };
        });

        const allAds = await listAllAdsEdge(env.DB, revRaw);
        const liveAds = sortLiveAds(allAds.filter((a) => isAdLive(a)));
        const adOwnerUidsToHydrate = Array.from(
          new Set(
            liveAds
              .filter((a) => Boolean(a.owner_uid) && !a.owner_business_type)
              .map((a) => a.owner_uid as string)
          )
        );
        const ownerMetaByUid = new Map<string, { bizType?: string; verifiedB2b?: boolean }>();
        if (adOwnerUidsToHydrate.length > 0) {
          for (let i = 0; i < adOwnerUidsToHydrate.length; i += 80) {
            const chunk = adOwnerUidsToHydrate.slice(i, i + 80);
            const placeholders = chunk.map(() => '?').join(',');
            const ownerRows = await env.DB.prepare(
              `SELECT uid, vendor_profile FROM users WHERE uid IN (${placeholders})`
            )
              .bind(...chunk)
              .all<{ uid: string; vendor_profile: string | null }>();
            for (const row of ownerRows.results) {
              const p = parseVendorProfile(row.vendor_profile);
              if (p) {
                ownerMetaByUid.set(row.uid, {
                  bizType: p.business_type ? normalizeBusinessVerticalId(p.business_type) : undefined,
                  verifiedB2b: Boolean(p.verified_b2b_supplier),
                });
              }
            }
          }
        }
        const ads = liveAds.map((ad) => {
          if (ad.owner_business_type || !ad.owner_uid) return ad;
          const meta = ownerMetaByUid.get(ad.owner_uid);
          if (!meta) return ad;
          return {
            ...ad,
            ...(meta.bizType ? { owner_business_type: meta.bizType } : {}),
            ...(meta.verifiedB2b ? { verified_b2b_supplier: true } : {}),
          };
        });

        if (compressed) {
          return {
            changed: true,
            rev,
            prices_z: encodeZ({ entries: prices }),
            ads_z: encodeZ({ ads }),
          };
        }
        return { changed: true, rev, prices, ads };
      }

      if (pathname === '/api/market/prices' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        const revQ = url.searchParams.get('rev');
        const clientRev = revQ && /^\d+$/.test(revQ) ? Number.parseInt(revQ, 10) : null;
        const compressed = url.searchParams.get('compressed') === '1' || url.searchParams.get('compressed') === 'true';
        return json(await buildMarketFeed(user, clientRev, compressed));
      }

      async function handleDeleteMarketPrice(user: DbUserRow, targetId: string, reason?: string) {
        const cleanId = String(targetId || '').trim();
        if (!cleanId) return json({ error: 'Missing price id' }, 400);
        const found = await env.DB.prepare('SELECT * FROM market_prices WHERE id = ?')
          .bind(cleanId)
          .first<MarketPriceRow>();
        if (!found) return json({ error: 'Market price entry not found' }, 404);
        const canDelete =
          Boolean(user.admin) ||
          (found.owner_uid ? found.owner_uid === user.uid : !found.anonymous && found.display_name.toLowerCase() === user.username.toLowerCase());
        if (!canDelete) {
          return json({ error: 'You can only remove market prices you shared.' }, 403);
        }
        await env.DB.prepare('DELETE FROM market_prices WHERE id = ?').bind(cleanId).run();
        const rev = await kvBump(env.DB, 'market:rev');
        if (user.admin) {
          let targetUid = found.owner_uid || '';
          if (!targetUid && !found.anonymous && found.display_name) {
            const owner = await env.DB.prepare('SELECT uid FROM users WHERE username = ?')
              .bind(found.display_name)
              .first<{ uid: string }>();
            if (owner) targetUid = owner.uid;
          }
          if (targetUid && targetUid !== user.uid) {
            const cleanReason = String(reason || '').trim().slice(0, 300) || 'Violated community price guidelines';
            const brandTxt = found.brand ? ` (${found.brand})` : '';
            await addSystemMessageEdge(
              env.DB,
              targetUid,
              `Moderation notice: Your shared market price for "${found.product}${brandTxt}" at ${found.store} was removed by Admin. Reason: ${cleanReason}.`
            );
          }
        }
        return json({ ok: true, deleted: cleanId, rev });
      }

      if (pathname === '/api/market/prices' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (body.action === 'delete') {
          return handleDeleteMarketPrice(user, String(body.id || ''), typeof body.reason === 'string' ? body.reason : undefined);
        }
        if (body.action === 'fetch' || (!('product' in body) && 'rev' in body)) {
          const clientRev = typeof body.rev === 'number' && Number.isInteger(body.rev) ? body.rev : null;
          return json(await buildMarketFeed(user, clientRev, Boolean(body.compressed)));
        }
        let entry: MarketPriceEntry;
        try {
          entry = normalizeMarketEntry(body, user.username, randomHex(5), todayIso(env), user.uid);
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Invalid price entry' }, 400);
        }
        await env.DB.prepare(
          'INSERT INTO market_prices (id, owner_uid, product, brand, qty, unit, store, price, display_name, date, anonymous, entry_type, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(
            entry.id,
            user.uid,
            entry.product,
            entry.brand || '',
            entry.qty,
            entry.unit,
            entry.store,
            entry.price,
            entry.display_name,
            entry.date,
            entry.anonymous ? 1 : 0,
            entry.entry_type || 'purchase',
            entry.image_url || null
          )
          .run();
        const rev = await kvBump(env.DB, 'market:rev');
        return json({
          ok: true,
          entry: {
            ...entry,
            is_mine: true,
            owner_uid: entry.anonymous ? undefined : user.uid,
            allow_message: false,
          },
          rev,
        });
      }

      if (pathname === '/api/market/prices/update' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const targetId = String(body.id || '').trim();
        if (!targetId) return json({ error: 'Missing price id' }, 400);
        const found = await env.DB.prepare('SELECT * FROM market_prices WHERE id = ?')
          .bind(targetId)
          .first<MarketPriceRow>();
        if (!found) return json({ error: 'Market price entry not found' }, 404);
        const canEdit =
          Boolean(user.admin) ||
          (found.owner_uid
            ? found.owner_uid === user.uid
            : !found.anonymous && found.display_name.toLowerCase() === user.username.toLowerCase());
        if (!canEdit) {
          return json({ error: 'You can only edit market prices you shared.' }, 403);
        }

        const nextAnon =
          body.anonymous !== undefined ? Boolean(body.anonymous) : Boolean(found.anonymous);
        const ownerDisplayName =
          found.display_name && found.display_name !== 'Anonymous'
            ? found.display_name
            : user.username;
        let updated: MarketPriceEntry;
        try {
          updated = normalizeMarketEntry(
            {
              ...found,
              ...body,
              anonymous: nextAnon,
            },
            ownerDisplayName,
            found.id,
            found.date,
            found.owner_uid || user.uid
          );
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Invalid market price entry' }, 400);
        }

        await env.DB.prepare(
          'UPDATE market_prices SET product = ?, brand = ?, qty = ?, unit = ?, store = ?, price = ?, display_name = ?, date = ?, anonymous = ?, entry_type = ?, image_url = ? WHERE id = ?'
        )
          .bind(
            updated.product,
            updated.brand || '',
            updated.qty,
            updated.unit,
            updated.store,
            updated.price,
            updated.display_name,
            updated.date,
            updated.anonymous ? 1 : 0,
            updated.entry_type || 'purchase',
            updated.image_url || null,
            found.id
          )
          .run();
        const rev = await kvBump(env.DB, 'market:rev');
        const isAnon = Boolean(updated.anonymous || updated.display_name === 'Anonymous');
        const isMine = updated.owner_uid
          ? updated.owner_uid === user.uid
          : !isAnon && updated.display_name.toLowerCase() === user.username.toLowerCase();
        return json({
          ok: true,
          entry: {
            ...updated,
            is_mine: isMine,
            owner_uid: !isAnon ? updated.owner_uid || undefined : undefined,
            allow_message: false,
          },
          rev,
        });
      }

      if (pathname === '/api/market/prices/delete' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        return handleDeleteMarketPrice(user, String(body.id || ''), typeof body.reason === 'string' ? body.reason : undefined);
      }

      if (pathname.startsWith('/api/market/prices/') && request.method === 'DELETE') {
        const { user } = await requireSession(request, env, body);
        const priceId = decodeURIComponent(pathname.slice('/api/market/prices/'.length));
        return handleDeleteMarketPrice(user, priceId, typeof body.reason === 'string' ? body.reason : undefined);
      }

      if (pathname === '/api/market/prices/report' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const cleanId = String(body.id || '').trim();
        const cleanReason = String(body.reason || '').trim().slice(0, 300);
        if (!cleanId) return json({ error: 'Missing listing id' }, 400);
        if (!cleanReason) return json({ error: 'Please explain why you are reporting this listing' }, 400);
        const entry = await env.DB.prepare('SELECT * FROM market_prices WHERE id = ?')
          .bind(cleanId)
          .first<MarketPriceRow>();
        if (!entry) return json({ error: 'Market price listing not found' }, 404);
        await addSystemMessageEdge(
          env.DB,
          user.uid,
          `[Listing Report] User @${user.username} reported listing #${entry.id} ("${entry.product}" at ${entry.store}, Ksh ${entry.price}, shared by ${entry.display_name}). Reason: ${cleanReason}`
        );
        return json({ ok: true });
      }

      if (pathname === '/api/market/vendors' && request.method === 'GET') {
        await requireSession(request, env);
        await ensureExtendedTables(env.DB);
        const revQ = url.searchParams.get('rev');
        const clientRev = revQ && /^\d+$/.test(revQ) ? Number.parseInt(revQ, 10) : null;
        const compressed = url.searchParams.get('compressed') === '1' || url.searchParams.get('compressed') === 'true';
        const q = (url.searchParams.get('q') || '').trim();
        const canonicalKey = (url.searchParams.get('canonical_key') || '').trim();
        const category = (url.searchParams.get('category') || '').trim();
        const county = (url.searchParams.get('county') || '').trim();
        const town = (url.searchParams.get('town') || '').trim();
        const b2bOnly = url.searchParams.get('b2b_only') === '1' || url.searchParams.get('b2b_only') === 'true';
        const limit = Math.min(500, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '300', 10) || 300));
        const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') || '0', 10) || 0);
        const hasFilter = Boolean(q || canonicalKey || category || county || town || b2bOnly || offset > 0);

        const revRaw = await kvGet(env.DB, 'vendor:rev');
        const rev = revRaw ? Number.parseInt(revRaw, 10) || 1 : 1;
        if (!hasFilter && clientRev !== null && clientRev === rev && rev > 0) {
          return json({ changed: false, rev });
        }
        if (!hasFilter && compressed && limit === 300 && rev > 0 && cachedVendorFeed && cachedVendorFeed.rev === rev) {
          return json(
            { changed: true, rev, vendors_z: cachedVendorFeed.vendorsZ },
            200,
            { 'Cache-Control': 'private, max-age=15' }
          );
        }

        // A canonical key, a town or wholesale-only is narrower than county or category: "+" keeps SQLite
        // off their indexes so it uses the narrower one.
        const narrower = Boolean(canonicalKey || town || b2bOnly);
        const whereParts: string[] = [];
        const binds: unknown[] = [];
        if (b2bOnly) {
          whereParts.push(B2B_LISTING_SQL);
        }
        if (canonicalKey) {
          whereParts.push('canonical_key = ?');
          binds.push(canonicalKey);
        }
        if (category) {
          whereParts.push(narrower ? 'LOWER(+category) = LOWER(?)' : 'LOWER(category) = LOWER(?)');
          binds.push(category);
        }
        if (county) {
          whereParts.push(narrower ? 'LOWER(+county) = LOWER(?)' : 'LOWER(county) = LOWER(?)');
          binds.push(county);
        }
        if (town) {
          whereParts.push('LOWER(town) = LOWER(?)');
          binds.push(town);
        }
        if (q) {
          const likePattern = `%${q.toLowerCase()}%`;
          const canonQuery = buildCanonicalProductKey(q);
          if (canonQuery) {
            whereParts.push(
              '(LOWER(product) LIKE ? OR LOWER(COALESCE(brand, \'\')) LIKE ? OR LOWER(COALESCE(specs, \'\')) LIKE ? OR LOWER(shop_name) LIKE ? OR LOWER(COALESCE(custom_fields, \'\')) LIKE ? OR COALESCE(barcode, \'\') LIKE ? OR canonical_key = ?)'
            );
            binds.push(likePattern, likePattern, likePattern, likePattern, likePattern, likePattern, canonQuery);
          } else {
            whereParts.push(
              '(LOWER(product) LIKE ? OR LOWER(COALESCE(brand, \'\')) LIKE ? OR LOWER(COALESCE(specs, \'\')) LIKE ? OR LOWER(shop_name) LIKE ? OR LOWER(COALESCE(custom_fields, \'\')) LIKE ? OR COALESCE(barcode, \'\') LIKE ?)'
            );
            binds.push(likePattern, likePattern, likePattern, likePattern, likePattern, likePattern);
          }
        }

        const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
        const sql = `SELECT * FROM vendor_listings ${whereSql} ORDER BY price ASC, updated DESC LIMIT ? OFFSET ?`;
        let rows: { results: VendorListingRow[] };
        const ftsTokens = q
          ? q
              .replace(/[^\w\s]/g, ' ')
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .map((tok) => `"${tok}"*`)
              .join(' ')
          : '';
        if (ftsTokens) {
          try {
            // A common word can match most of the marketplace, and reading every match to sort it by price
            // costs several rows per listing. Past the cap, walk listings in price order and stop at a full page.
            const matched = await env.DB.prepare(
              `SELECT COUNT(*) AS n FROM (SELECT 1 FROM vendor_listings_fts WHERE vendor_listings_fts MATCH ? LIMIT ${SEARCH_MATCH_CAP + 1})`
            )
              .bind(ftsTokens)
              .first<{ n: number }>();
            const common = Number(matched?.n || 0) > SEARCH_MATCH_CAP;
            const ftsWhere: string[] = [];
            const ftsBinds: unknown[] = [];
            if (common) {
              for (const word of q.replace(/[^\w\s]/g, ' ').trim().toLowerCase().split(/\s+/).filter(Boolean)) {
                ftsWhere.push(
                  `(${SEARCHED_COLUMNS.map((column) => `LOWER(COALESCE(${column}, '')) LIKE ?`).join(' OR ')})`
                );
                ftsBinds.push(...SEARCHED_COLUMNS.map(() => `%${word}%`));
              }
            } else {
              ftsWhere.push('id IN (SELECT listing_id FROM vendor_listings_fts WHERE vendor_listings_fts MATCH ?)');
              ftsBinds.push(ftsTokens);
            }
            if (b2bOnly) {
              ftsWhere.push(B2B_LISTING_SQL);
            }
            if (canonicalKey) {
              ftsWhere.push('canonical_key = ?');
              ftsBinds.push(canonicalKey);
            }
            if (category) {
              ftsWhere.push(common && !narrower ? 'LOWER(category) = LOWER(?)' : 'LOWER(+category) = LOWER(?)');
              ftsBinds.push(category);
            }
            if (county) {
              ftsWhere.push(common && !narrower ? 'LOWER(county) = LOWER(?)' : 'LOWER(+county) = LOWER(?)');
              ftsBinds.push(county);
            }
            if (town) {
              ftsWhere.push('LOWER(town) = LOWER(?)');
              ftsBinds.push(town);
            }
            rows = await env.DB.prepare(
              `SELECT * FROM vendor_listings WHERE ${ftsWhere.join(' AND ')} ORDER BY price ASC, updated DESC LIMIT ? OFFSET ?`
            )
              .bind(...ftsBinds, limit, offset)
              .all<VendorListingRow>();
          } catch {
            rows = await env.DB.prepare(sql)
              .bind(...binds, limit, offset)
              .all<VendorListingRow>();
          }
        } else {
          rows = await env.DB.prepare(sql)
            .bind(...binds, limit, offset)
            .all<VendorListingRow>();
        }

        const listings: VendorListing[] = rows.results.map((r) => {
          let parsedCustomFields: Record<string, string> | undefined;
          if (r.custom_fields) {
            try {
              const obj = JSON.parse(r.custom_fields) as Record<string, unknown>;
              parsedCustomFields = sanitizeCustomFields(obj);
            } catch {
              parsedCustomFields = undefined;
            }
          }
          const bizType =
            r.business_type
              ? normalizeBusinessVerticalId(r.business_type)
              : normalizeBusinessVerticalId(r.category);
          return {
            id: r.id,
            vendor_uid: r.vendor_uid,
            vendor_username: r.vendor_username,
            ...(r.vendor_icon ? { vendor_icon: r.vendor_icon } : {}),
            business_type: bizType,
            ...(r.verified_b2b_supplier ? { verified_b2b_supplier: true } : {}),
            shop_name: r.shop_name,
            county: r.county,
            town: r.town,
            exact_location: r.exact_location,
            contact_info: r.contact_info || undefined,
            allow_message: Boolean(r.allow_message),
            product: r.product,
            brand: r.brand || undefined,
            ...(r.barcode ? { barcode: r.barcode } : {}),
            canonical_key:
              (r.canonical_key || '').trim() || buildCanonicalProductKey(r.product, r.brand || undefined, r.unit),
            ...(r.specs ? { specs: r.specs } : {}),
            ...(r.item_mode ? { item_mode: r.item_mode } : {}),
            ...(parsedCustomFields ? { custom_fields: parsedCustomFields } : {}),
            ...(r.image_url ? { image_url: r.image_url } : {}),
            category: r.category,
            unit: r.unit,
            price: r.price,
            ...(typeof r.promo_price === 'number' && r.promo_price > 0 && r.promo_price < r.price
              ? { promo_price: r.promo_price }
              : {}),
            ...(r.promo_label ? { promo_label: r.promo_label } : {}),
            ...(typeof r.promo_discount_pct === 'number' && r.promo_discount_pct > 0
              ? { promo_discount_pct: r.promo_discount_pct }
              : {}),
            ...(r.promo_ends_at ? { promo_ends_at: r.promo_ends_at } : {}),
            units_remaining: r.units_remaining,
            ...(r.has_safety_buffer ? { has_safety_buffer: true } : {}),
            ...(r.initial_stock !== undefined && r.initial_stock !== null
              ? { initial_stock: r.initial_stock }
              : {}),
            stock_display_mode: r.stock_display_mode === 'relative' ? 'relative' : 'exact',
            updated: r.updated,
          };
        });

        const publishedListings = await applyCommercePublishFilterToListings(env.DB, listings);
        const rated = await attachShelfCategories(env, await attachListingRatings(env.DB, publishedListings));

        if (compressed) {
          const vendorsZ = encodeZ({ listings: rated });
          if (!hasFilter && limit === 300 && rev > 0) {
            cachedVendorFeed = { rev, vendorsZ };
          }
          return json(
            { changed: true, rev, vendors_z: vendorsZ },
            200,
            { 'Cache-Control': 'private, max-age=15' }
          );
        }
        return json({ changed: true, rev, listings: rated }, 200, { 'Cache-Control': 'private, max-age=15' });
      }

      if (pathname === '/api/consumer/basket-optimize' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const rawItems = Array.isArray(body.trip_items) ? body.trip_items : [];
        const tripItems: BasketTripDemandItem[] = rawItems
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((x) => ({
            product: String(x.product || '').trim().slice(0, 120),
            qty: Math.max(1, Number(x.qty || 1) || 1),
            unit: typeof x.unit === 'string' ? x.unit.slice(0, 20) : undefined,
            est_price: x.est_price !== undefined ? Number(x.est_price) || 0 : undefined,
          }))
          .filter((x) => x.product.length > 0);
        const loc =
          body.consumer_location && typeof body.consumer_location === 'object'
            ? (body.consumer_location as ConsumerLocationPreference)
            : null;
        const maxDistanceKm =
          body.max_distance_km !== undefined && Number.isFinite(Number(body.max_distance_km))
            ? Number(body.max_distance_km)
            : undefined;
        const limit =
          body.limit !== undefined && Number.isFinite(Number(body.limit))
            ? Number(body.limit)
            : 6;
        const rows = loc?.county
          ? await env.DB.prepare('SELECT * FROM vendor_listings WHERE LOWER(county) = LOWER(?) AND units_remaining > 0 ORDER BY price ASC LIMIT 500')
              .bind(loc.county)
              .all<VendorListingRow>()
          : await env.DB.prepare('SELECT * FROM vendor_listings WHERE units_remaining > 0 ORDER BY price ASC LIMIT 500')
              .all<VendorListingRow>();
        const vendorListings: VendorListing[] = rows.results.map((r) => ({
          id: r.id,
          vendor_uid: r.vendor_uid,
          vendor_username: r.vendor_username,
          ...(r.vendor_icon ? { vendor_icon: r.vendor_icon } : {}),
          business_type: r.business_type
            ? normalizeBusinessVerticalId(r.business_type)
            : normalizeBusinessVerticalId(r.category),
          shop_name: r.shop_name,
          county: r.county,
          town: r.town,
          exact_location: r.exact_location,
          contact_info: r.contact_info || undefined,
          allow_message: Boolean(r.allow_message),
          product: r.product,
          brand: r.brand || undefined,
          ...(r.barcode ? { barcode: r.barcode } : {}),
          canonical_key:
            (r.canonical_key || '').trim() || buildCanonicalProductKey(r.product, r.brand || undefined, r.unit),
          ...(r.specs ? { specs: r.specs } : {}),
          ...(r.image_url ? { image_url: r.image_url } : {}),
          category: r.category,
          unit: r.unit,
          price: r.price,
          units_remaining: r.units_remaining,
          ...(r.initial_stock !== undefined && r.initial_stock !== null ? { initial_stock: r.initial_stock } : {}),
          stock_display_mode: r.stock_display_mode === 'relative' ? 'relative' : 'exact',
          updated: r.updated,
        }));
        return json(
          optimizeConsumerBasket({
            tripItems,
            vendorListings,
            consumerLocation: loc,
            maxDistanceKm,
            limit,
          })
        );
      }

      if (pathname === '/api/catalog/search' && request.method === 'GET') {
        const limited = publicIpRateLimit(request, 'catalog', 90, 60_000);
        if (limited) return limited;
        const hit = await edgeCacheGet(request);
        if (hit) return hit;
        await ensureExtendedTables(env.DB);
        const q = (url.searchParams.get('q') || '').trim();
        const department = (url.searchParams.get('department') || '').trim();
        const county = (url.searchParams.get('county') || '').trim();
        const canonicalKey = (url.searchParams.get('canonical_key') || '').trim();
        const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
        const limit = Math.min(80, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '40', 10) || 40));

        const seededRow = await env.DB.prepare('SELECT id FROM canonical_catalog LIMIT 1').first<{ id: string }>();
        if (seededRow && (q || canonicalKey)) {
          const whereParts: string[] = [];
          const binds: unknown[] = [];
          if (department && department !== 'All') {
            whereParts.push('department = ?');
            binds.push(department);
          }
          if (county) {
            whereParts.push('LOWER(COALESCE(county, \'\')) = LOWER(?)');
            binds.push(county);
          }
          if (canonicalKey) {
            whereParts.push('canonical_key = ?');
            binds.push(canonicalKey);
          }
          if (q) {
            const likeQ = `%${q.toLowerCase()}%`;
            const cKey = buildCanonicalProductKey(q);
            whereParts.push(
              cKey
                ? '(canonical_key LIKE ? OR LOWER(name) LIKE ? OR LOWER(COALESCE(brand, \'\')) LIKE ? OR LOWER(COALESCE(specs, \'\')) LIKE ? OR COALESCE(barcode, \'\') = ?)'
                : '(LOWER(name) LIKE ? OR LOWER(COALESCE(brand, \'\')) LIKE ? OR LOWER(COALESCE(specs, \'\')) LIKE ? OR COALESCE(barcode, \'\') = ?)'
            );
            if (cKey) binds.push(`%${cKey}%`);
            binds.push(likeQ, likeQ, likeQ, q);
          }
          const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
          const offset = (page - 1) * limit;
          const dbRows = await env.DB.prepare(
            `SELECT * FROM canonical_catalog ${whereSql} ORDER BY ref_price ASC LIMIT ? OFFSET ?`
          )
            .bind(...binds, limit, offset)
            .all<CanonicalCatalogRow>();

          if (dbRows.results.length > 0) {
            const stats = getCatalogUniverseStats();
            const items = dbRows.results.map((r) => ({
              id: r.id,
              canonical_key: r.canonical_key,
              name: r.name,
              ...(r.barcode ? { barcode: r.barcode } : {}),
              department: r.department as VendorListing['category'] & never,
              category: r.category,
              ...(r.brand ? { brand: r.brand } : {}),
              unit: r.unit,
              ...(r.specs ? { specs: r.specs } : {}),
              ref_price: r.ref_price,
              store_hint: r.store_hint || 'Kenyan Markets & Shops',
              ...(r.county ? { county: r.county } : {}),
            }));
            return edgeCachePut(
              request,
              json({
                items,
                total: Math.max(items.length + offset, stats.total > 0 ? items.length : 0),
                catalog_universe_total: stats.total,
                department_counts: stats.departmentCounts,
                page,
                limit,
                total_pages: Math.max(1, page + (items.length === limit ? 1 : 0)),
              }),
              300
            );
          }
        }

        const result = searchKenyaCatalog500k({ q, department, county, canonicalKey, page, limit });
        return edgeCachePut(request, json(result), 300);
      }

      if (pathname === '/api/routes' && request.method === 'GET') {
        const limited = publicIpRateLimit(request, 'routes', 90, 60_000);
        if (limited) return limited;
        const hit = await edgeCacheGet(request);
        if (hit) return hit;
        const q = (url.searchParams.get('q') || '').trim();
        const originCounty = (url.searchParams.get('origin_county') || '').trim();
        const originTown = (url.searchParams.get('origin_town') || '').trim();
        const destinationCounty = (url.searchParams.get('destination_county') || '').trim();
        const destinationTown = (url.searchParams.get('destination_town') || '').trim();
        const mode = (url.searchParams.get('mode') || '').trim();
        const limit = Math.min(80, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '30', 10) || 30));

        const routes = searchKenyaRoutes({
          q,
          originCounty,
          destinationCounty,
          mode,
          limit,
        });
        const estimate =
          originCounty || originTown || destinationCounty || destinationTown
            ? estimateKenyaCorridorFare({
                originCounty,
                originTown,
                destinationCounty,
                destinationTown,
                mode: (mode || undefined) as Parameters<typeof estimateKenyaCorridorFare>[0]['mode'],
              })
            : null;
        return edgeCachePut(request, json({ routes, estimate }), 600);
      }

      // ---------- Local Community Events Endpoints ----------
      if (pathname === '/api/events' && request.method === 'GET') {
        const hit = await edgeCacheGet(request);
        if (hit) return hit;
        await ensureExtendedTables(env.DB);
        const countyFilter = (url.searchParams.get('county') || '').trim();
        const today = todayIso(env);
        const rows = countyFilter
          ? await env.DB.prepare(
              'SELECT * FROM events WHERE event_date >= ? AND LOWER(county) = LOWER(?) ORDER BY is_featured DESC, event_date ASC, created DESC LIMIT 100'
            )
              .bind(today, countyFilter)
              .all<EventRow>()
          : await env.DB.prepare(
              'SELECT * FROM events WHERE event_date >= ? ORDER BY is_featured DESC, event_date ASC, created DESC LIMIT 100'
            )
              .bind(today)
              .all<EventRow>();

        const events: LocalEvent[] = rows.results.map((r) => ({
          id: r.id,
          owner_uid: r.owner_uid,
          owner_username: r.owner_username,
          title: r.title,
          category: r.category,
          ...(r.event_type ? { event_type: r.event_type } : {}),
          ...(r.dress_code ? { dress_code: r.dress_code } : {}),
          county: r.county,
          venue: r.venue,
          event_date: r.event_date,
          event_time: r.event_time,
          entry_fee_kes: Number(r.entry_fee_kes) || 0,
          total_seats: Number(r.total_seats ?? 0) || 0,
          tickets_sold: Number(r.tickets_sold ?? 0) || 0,
          setup_cost_kes: Number(r.setup_cost_kes ?? 0) || 0,
          ...(r.linked_sku_id ? { linked_sku_id: r.linked_sku_id } : {}),
          description: r.description,
          organizer_name: r.organizer_name,
          is_featured: Boolean(r.is_featured),
          mpesa_receipt: r.mpesa_receipt || undefined,
          created: r.created,
          updated: r.updated,
          expires_at: r.expires_at || undefined,
        }));
        return edgeCachePut(request, json({ events }), 60);
      }

      if (pathname === '/api/events' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        const title = String(body.title ?? '').trim().slice(0, 100);
        const category = String(body.category ?? 'Community & Charity').trim().slice(0, 40) || 'Community & Charity';
        const eventType = String(body.event_type ?? '').trim().slice(0, 60) || undefined;
        const dressCode = String(body.dress_code ?? '').trim().slice(0, 60) || undefined;
        const county = String(body.county ?? '').trim().slice(0, 40);
        const venue = String(body.venue ?? '').trim().slice(0, 120);
        const eventDate = String(body.event_date ?? '').trim().slice(0, 10);
        const eventTime = String(body.event_time ?? '10:00').trim().slice(0, 20) || '10:00';
        const organizerName = String(body.organizer_name ?? user.username).trim().slice(0, 80);
        const description = String(body.description ?? '').trim().slice(0, 600);
        const entryFee = Math.max(0, Math.min(1_000_000, Math.round(Number(body.entry_fee_kes ?? 0) || 0)));
        const totalSeats = Math.max(0, Math.min(100_000, Math.round(Number(body.total_seats ?? 0) || 0)));
        const setupCostKes = Math.max(0, Math.min(100_000_000, Math.round(Number(body.setup_cost_kes ?? 0) || 0)));
        const linkedSkuId = String(body.linked_sku_id ?? '').trim().slice(0, 64) || undefined;

        if (title.length < 2) return json({ error: 'Event title must be at least 2 characters' }, 400);
        if (!isValidKenyanCounty(county)) return json({ error: 'Select a valid Kenyan county' }, 400);
        if (venue.length < 2) return json({ error: 'Enter a valid venue or estate' }, 400);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return json({ error: 'Enter a valid event date (YYYY-MM-DD)' }, 400);
        if (eventDate < todayIso(env)) return json({ error: 'Event date cannot be in the past' }, 400);
        if (organizerName.length < 2) return json({ error: 'Enter organizer name' }, 400);

        const existingId = String(body.id || '').trim();
        let existingRow: EventRow | null = null;
        if (existingId) {
          existingRow = await env.DB.prepare('SELECT * FROM events WHERE id = ?')
            .bind(existingId)
            .first<EventRow>();
          if (existingRow && existingRow.owner_uid !== user.uid && !user.admin) {
            return json({ error: 'You cannot edit another organizer event' }, 403);
          }
        }

        const stamp = nowUtcIso();
        const eventId = existingRow ? existingRow.id : existingId || `evt_${randomHex(5)}`;
        const isFeatured = existingRow ? Boolean(existingRow.is_featured) : false;
        const expiresAt = `${eventDate}T23:59:59Z`;
        const rawSold =
          body.tickets_sold !== undefined
            ? Math.round(Number(body.tickets_sold) || 0)
            : Number(existingRow?.tickets_sold ?? 0) || 0;
        const ticketsSold =
          totalSeats > 0 ? Math.max(0, Math.min(totalSeats, rawSold)) : Math.max(0, Math.min(100_000, rawSold));
        const finalLinkedSkuId = linkedSkuId || existingRow?.linked_sku_id || undefined;

        await env.DB.prepare(
          'INSERT OR REPLACE INTO events (id, owner_uid, owner_username, title, category, event_type, dress_code, county, venue, event_date, event_time, entry_fee_kes, total_seats, tickets_sold, setup_cost_kes, linked_sku_id, description, organizer_name, is_featured, mpesa_receipt, created, updated, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(
            eventId,
            existingRow ? existingRow.owner_uid : user.uid,
            existingRow ? existingRow.owner_username : user.username,
            title,
            category,
            eventType || null,
            dressCode || null,
            county,
            venue,
            eventDate,
            eventTime,
            entryFee,
            totalSeats,
            ticketsSold,
            setupCostKes,
            finalLinkedSkuId || null,
            description,
            organizerName,
            isFeatured ? 1 : 0,
            existingRow?.mpesa_receipt || null,
            existingRow?.created || stamp,
            stamp,
            expiresAt
          )
          .run();

        const event: LocalEvent = {
          id: eventId,
          owner_uid: existingRow ? existingRow.owner_uid : user.uid,
          owner_username: existingRow ? existingRow.owner_username : user.username,
          title,
          category,
          ...(eventType ? { event_type: eventType } : {}),
          ...(dressCode ? { dress_code: dressCode } : {}),
          county,
          venue,
          event_date: eventDate,
          event_time: eventTime,
          entry_fee_kes: entryFee,
          total_seats: totalSeats,
          tickets_sold: ticketsSold,
          setup_cost_kes: setupCostKes,
          ...(finalLinkedSkuId ? { linked_sku_id: finalLinkedSkuId } : {}),
          description,
          organizer_name: organizerName,
          is_featured: isFeatured,
          mpesa_receipt: existingRow?.mpesa_receipt || undefined,
          created: existingRow?.created || stamp,
          updated: stamp,
          expires_at: expiresAt,
        };
        await edgeCacheDeleteByPath(request.url, '/api/events');
        return json({ ok: true, event });
      }

      if (pathname.startsWith('/api/events/') && pathname.endsWith('/tickets') && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        const eventId = decodeURIComponent(pathname.slice('/api/events/'.length, -'/tickets'.length));
        const r = await env.DB.prepare('SELECT * FROM events WHERE id = ?')
          .bind(eventId)
          .first<EventRow>();
        if (!r) return json({ error: 'Event not found' }, 404);
        if (r.owner_uid !== user.uid && !user.admin) {
          return json({ error: 'Not allowed to update tickets for this event' }, 403);
        }
        const totalSeats = Math.max(0, Number(r.total_seats ?? 0) || 0);
        const currentSold = Math.max(0, Number(r.tickets_sold ?? 0) || 0);
        let nextSold = currentSold;
        if (body.tickets_sold !== undefined && Number.isFinite(Number(body.tickets_sold))) {
          nextSold = Math.round(Number(body.tickets_sold));
        } else if (body.delta !== undefined && Number.isFinite(Number(body.delta))) {
          nextSold = currentSold + Math.round(Number(body.delta));
        } else {
          return json({ error: 'Provide tickets_sold or delta' }, 400);
        }
        if (nextSold < 0) nextSold = 0;
        if (totalSeats > 0 && nextSold > totalSeats) nextSold = totalSeats;
        const stamp = nowUtcIso();
        await env.DB.prepare('UPDATE events SET tickets_sold = ?, updated = ? WHERE id = ?')
          .bind(nextSold, stamp, eventId)
          .run();
        const event: LocalEvent = {
          id: r.id,
          owner_uid: r.owner_uid,
          owner_username: r.owner_username,
          title: r.title,
          category: r.category,
          ...(r.event_type ? { event_type: r.event_type } : {}),
          ...(r.dress_code ? { dress_code: r.dress_code } : {}),
          county: r.county,
          venue: r.venue,
          event_date: r.event_date,
          event_time: r.event_time,
          entry_fee_kes: Number(r.entry_fee_kes) || 0,
          total_seats: totalSeats,
          tickets_sold: nextSold,
          setup_cost_kes: Number(r.setup_cost_kes ?? 0) || 0,
          ...(r.linked_sku_id ? { linked_sku_id: r.linked_sku_id } : {}),
          description: r.description,
          organizer_name: r.organizer_name,
          is_featured: Boolean(r.is_featured),
          mpesa_receipt: r.mpesa_receipt || undefined,
          created: r.created,
          updated: stamp,
          expires_at: r.expires_at || undefined,
        };
        await edgeCacheDeleteByPath(request.url, '/api/events');
        return json({ ok: true, event });
      }

      if (pathname.startsWith('/api/events/') && !pathname.endsWith('/status') && !pathname.endsWith('/tickets') && request.method === 'DELETE') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        const eventId = decodeURIComponent(pathname.slice('/api/events/'.length));
        const row = await env.DB.prepare('SELECT owner_uid FROM events WHERE id = ?')
          .bind(eventId)
          .first<{ owner_uid: string }>();
        if (!row) return json({ error: 'Event not found' }, 404);
        if (row.owner_uid !== user.uid && !user.admin) return json({ error: 'Not allowed' }, 403);
        await env.DB.prepare('DELETE FROM events WHERE id = ?').bind(eventId).run();
        await edgeCacheDeleteByPath(request.url, '/api/events');
        return json({ ok: true, deleted: eventId });
      }

      if (pathname === '/api/events/feature-request' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        const phone = normalizeKenyaMsisdn(body.phone);
        const title = String(body.title ?? '').trim().slice(0, 100);
        const category = String(body.category ?? 'Community & Charity').trim().slice(0, 40) || 'Community & Charity';
        const eventType = String(body.event_type ?? '').trim().slice(0, 60) || undefined;
        const dressCode = String(body.dress_code ?? '').trim().slice(0, 60) || undefined;
        const county = String(body.county ?? '').trim().slice(0, 40);
        const venue = String(body.venue ?? '').trim().slice(0, 120);
        const eventDate = String(body.event_date ?? '').trim().slice(0, 10);
        const eventTime = String(body.event_time ?? '10:00').trim().slice(0, 20) || '10:00';
        const organizerName = String(body.organizer_name ?? user.username).trim().slice(0, 80);
        const description = String(body.description ?? '').trim().slice(0, 600);
        const entryFee = Math.max(0, Math.min(1_000_000, Math.round(Number(body.entry_fee_kes ?? 0) || 0)));
        const totalSeats = Math.max(0, Math.min(100_000, Math.round(Number(body.total_seats ?? 0) || 0)));
        const setupCostKes = Math.max(0, Math.min(100_000_000, Math.round(Number(body.setup_cost_kes ?? 0) || 0)));
        const linkedSkuId = String(body.linked_sku_id ?? '').trim().slice(0, 64) || undefined;

        if (title.length < 2) return json({ error: 'Event title must be at least 2 characters' }, 400);
        if (!isValidKenyanCounty(county)) return json({ error: 'Select a valid Kenyan county' }, 400);
        if (venue.length < 2) return json({ error: 'Enter a valid venue or estate' }, 400);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return json({ error: 'Enter a valid event date (YYYY-MM-DD)' }, 400);
        if (eventDate < todayIso(env)) return json({ error: 'Event date cannot be in the past' }, 400);
        if (organizerName.length < 2) return json({ error: 'Enter organizer name' }, 400);

        const eventId = String(body.id || '').trim() || `evt_${randomHex(5)}`;
        const existingRow = await env.DB.prepare('SELECT * FROM events WHERE id = ?')
          .bind(eventId)
          .first<EventRow>();
        if (existingRow && existingRow.owner_uid !== user.uid && !user.admin) {
          return json({ error: 'Not allowed' }, 403);
        }

        const stamp = nowUtcIso();
        const expiresAt = `${eventDate}T23:59:59Z`;
        const rawSold =
          body.tickets_sold !== undefined
            ? Math.round(Number(body.tickets_sold) || 0)
            : Number(existingRow?.tickets_sold ?? 0) || 0;
        const ticketsSold =
          totalSeats > 0 ? Math.max(0, Math.min(totalSeats, rawSold)) : Math.max(0, Math.min(100_000, rawSold));
        const finalLinkedSkuId = linkedSkuId || existingRow?.linked_sku_id || undefined;

        await env.DB.prepare(
          'INSERT OR REPLACE INTO events (id, owner_uid, owner_username, title, category, event_type, dress_code, county, venue, event_date, event_time, entry_fee_kes, total_seats, tickets_sold, setup_cost_kes, linked_sku_id, description, organizer_name, is_featured, mpesa_receipt, created, updated, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(
            eventId,
            existingRow ? existingRow.owner_uid : user.uid,
            existingRow ? existingRow.owner_username : user.username,
            title,
            category,
            eventType || null,
            dressCode || null,
            county,
            venue,
            eventDate,
            eventTime,
            entryFee,
            totalSeats,
            ticketsSold,
            setupCostKes,
            finalLinkedSkuId || null,
            description,
            organizerName,
            existingRow?.is_featured ? 1 : 0,
            existingRow?.mpesa_receipt || null,
            existingRow?.created || stamp,
            stamp,
            expiresAt
          )
          .run();

        const event: LocalEvent = {
          id: eventId,
          owner_uid: existingRow ? existingRow.owner_uid : user.uid,
          owner_username: existingRow ? existingRow.owner_username : user.username,
          title,
          category,
          ...(eventType ? { event_type: eventType } : {}),
          ...(dressCode ? { dress_code: dressCode } : {}),
          county,
          venue,
          event_date: eventDate,
          event_time: eventTime,
          entry_fee_kes: entryFee,
          total_seats: totalSeats,
          tickets_sold: ticketsSold,
          setup_cost_kes: setupCostKes,
          ...(finalLinkedSkuId ? { linked_sku_id: finalLinkedSkuId } : {}),
          description,
          organizer_name: organizerName,
          is_featured: Boolean(existingRow?.is_featured),
          mpesa_receipt: existingRow?.mpesa_receipt || undefined,
          created: existingRow?.created || stamp,
          updated: stamp,
          expires_at: expiresAt,
        };

        const policies = await getPolicies(env.DB);
        const eventBoost = resolveEventBoostPricing(policies.pricing);
        const feeKes = eventBoost.amount_kes;
        const baseUrl = resolveWorkerBaseUrl(request);
        const [stkMap, darajaKek] = await Promise.all([
          loadPlatformStkMapEdge(env.DB),
          resolveWorkerDarajaKekSecret(env),
        ]);
        const cbToken = generateCallbackToken();
        const cbHash = hashCallbackToken(cbToken);
        let stkRes: { checkoutRequestId: string; merchantRequestId?: string; customerMessage?: string };
        try {
          stkRes = await triggerPlatformStkPush({
            purpose: 'events',
            storedMap: stkMap,
            kekSecret: darajaKek,
            requireExplicitKek: strictSecrets,
            envFallback: platformStkEnvFallbackEdge(env),
            baseUrl,
            callbackToken: cbToken,
            phone,
            amount: feeKes,
            transactionDesc: `Maze Event ${eventId}`.slice(0, 20),
          });
        } catch (err) {
          if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
          const code = (err as { code?: string })?.code;
          const status = (err as { status?: number })?.status;
          const msg = err instanceof Error ? err.message : 'Safaricom M-Pesa Express STK push failed';
          await appendFailedStkLogEdge(env.DB, {
            id: `fstk_${Date.now().toString(36)}_${randomHex(3)}`,
            owner_uid: user.uid,
            username: user.username,
            shop_name: organizerName,
            payment_purpose: 'EVENT_BOOST',
            phone,
            amount_kes: feeKes,
            error_message: msg,
            created_at: nowUtcIso(),
          });
          if (code === 'mpesa_not_configured' || status === 503) {
            return json(
              {
                error:
                  'M-Pesa Express payment gateway is not configured on this server yet. Your event has been posted cleanly as a free community listing.',
                code: 'mpesa_not_configured',
                event,
              },
              503
            );
          }
          return json({ error: msg }, 502);
        }

        await env.DB.prepare(
          'INSERT OR REPLACE INTO mpesa_payments (checkout_request_id, merchant_request_id, ad_id, owner_uid, phone, amount, payment_purpose, status, created, updated, callback_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(
            stkRes.checkoutRequestId,
            stkRes.merchantRequestId || null,
            `event:${eventId}`,
            user.uid,
            phone,
            feeKes,
            'EVENT_BOOST',
            'pending',
            stamp,
            stamp,
            cbHash
          )
          .run();

        return json({
          ok: true,
          event,
          checkout_request_id: stkRes.checkoutRequestId,
          merchant_request_id: stkRes.merchantRequestId,
          amount_kes: feeKes,
          customer_message: stkRes.customerMessage || 'Check your phone to enter your M-Pesa PIN.',
        });
      }

      if (pathname.startsWith('/api/events/') && pathname.endsWith('/status') && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        const eventId = decodeURIComponent(pathname.slice('/api/events/'.length, -'/status'.length));
        let r = await env.DB.prepare('SELECT * FROM events WHERE id = ?')
          .bind(eventId)
          .first<EventRow>();
        if (!r) return json({ error: 'Event not found' }, 404);
        if (r.owner_uid !== user.uid && !user.admin) return json({ error: 'Not allowed' }, 403);
        let pRow = await env.DB.prepare(
          'SELECT * FROM mpesa_payments WHERE ad_id = ? ORDER BY created DESC LIMIT 1'
        )
          .bind(`event:${eventId}`)
          .first<MpesaPaymentRow>();

        if (pRow && pRow.status === 'pending' && pRow.checkout_request_id) {
          try {
            const [stkMap, darajaKek] = await Promise.all([
              loadPlatformStkMapEdge(env.DB),
              resolveWorkerDarajaKekSecret(env),
            ]);
            const qRes = await queryPlatformStkStatus({
              purpose: 'events',
              storedMap: stkMap,
              kekSecret: darajaKek,
              requireExplicitKek: strictSecrets,
              envFallback: platformStkEnvFallbackEdge(env),
              baseUrl: resolveWorkerBaseUrl(request),
              checkoutRequestId: pRow.checkout_request_id,
            });
            if (!qRes.pending && qRes.resultCode !== undefined) {
              await settleMpesaPaymentFromStkQueryEdge(env, pRow, qRes, null);
              const [refreshedEvt, refreshedPay] = await Promise.all([
                env.DB.prepare('SELECT * FROM events WHERE id = ?').bind(eventId).first<EventRow>(),
                env.DB.prepare('SELECT * FROM mpesa_payments WHERE checkout_request_id = ?')
                  .bind(pRow.checkout_request_id)
                  .first<MpesaPaymentRow>(),
              ]);
              if (refreshedEvt) r = refreshedEvt;
              if (refreshedPay) pRow = refreshedPay;
            }
          } catch (err) {
            if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
          }
        }

        const event: LocalEvent = {
          id: r.id,
          owner_uid: r.owner_uid,
          owner_username: r.owner_username,
          title: r.title,
          category: r.category,
          ...(r.event_type ? { event_type: r.event_type } : {}),
          ...(r.dress_code ? { dress_code: r.dress_code } : {}),
          county: r.county,
          venue: r.venue,
          event_date: r.event_date,
          event_time: r.event_time,
          entry_fee_kes: Number(r.entry_fee_kes) || 0,
          total_seats: Number(r.total_seats ?? 0) || 0,
          tickets_sold: Number(r.tickets_sold ?? 0) || 0,
          setup_cost_kes: Number(r.setup_cost_kes ?? 0) || 0,
          ...(r.linked_sku_id ? { linked_sku_id: r.linked_sku_id } : {}),
          description: r.description,
          organizer_name: r.organizer_name,
          is_featured: Boolean(r.is_featured),
          mpesa_receipt: r.mpesa_receipt || undefined,
          created: r.created,
          updated: r.updated,
          expires_at: r.expires_at || undefined,
        };
        const payment: MpesaPaymentRecord | null = pRow
          ? {
              checkout_request_id: pRow.checkout_request_id,
              merchant_request_id: pRow.merchant_request_id || undefined,
              ad_id: pRow.ad_id,
              owner_uid: pRow.owner_uid,
              phone: pRow.phone,
              amount: pRow.amount,
              status: pRow.status === 'completed' || pRow.status === 'failed' ? pRow.status : 'pending',
              mpesa_receipt: pRow.mpesa_receipt || undefined,
              result_code: pRow.result_code ?? undefined,
              result_desc: pRow.result_desc || undefined,
              created: pRow.created,
              updated: pRow.updated,
            }
          : null;
        return json({ event, payment });
      }

      // ---------- Maze Business & POS Endpoints ----------
      if (pathname === '/api/business/state' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        const since = String(url.searchParams.get('since') || '').trim();
        if (since) {
          const verRow = await env.DB
            .prepare('SELECT updated FROM vendor_states WHERE uid = ?')
            .bind(user.uid)
            .first<{ updated: string }>();
          const currentVer = verRow?.updated || 'init';
          if (currentVer === since) {
            return json({ unchanged: true, state_version: currentVer });
          }
        }
        // Bring older product codes onto the current rule before they are shown.
        const businessType = parseVendorProfile(user.vendor_profile)?.business_type;
        const loaded = await loadVendorStateWithVersion(env.DB, user.uid);
        const needsCodes =
          Boolean(businessType) && assignProductCodes(loaded.state.skus.map((sku) => ({ ...sku })), businessType).length > 0;
        const current = needsCodes
          ? await mutateVendorStateEdge(env.DB, user.uid, () => ({ changed: true, result: undefined }), undefined, NO_ROWS)
          : loaded;
        const [{ state, version }, ads, staff, policies, subPayRows] = await Promise.all([
          adoptRowStore(env, user.uid, businessType, await current),
          listOwnerAdsEdge(env.DB, user.uid),
          listShopStaffEdge(env.DB, user.uid),
          getPolicies(env.DB),
          env.DB
            .prepare('SELECT * FROM subscription_payments WHERE uid = ? ORDER BY created_at DESC LIMIT 15')
            .bind(user.uid)
            .all<SubscriptionPaymentRow>(),
        ]);
        const pos: PosConnectorStatus = {
          configured: Boolean(state.pos_key_hash),
          key_prefix: state.pos_key_prefix || null,
          last_sync: state.pos_last_sync || null,
          events: state.pos_events,
        };
        const etims_config = sanitizePublicEtimsConfig(
          state.etims_config,
          Boolean(state.etims_cmc_enc),
          state.etims_cmc_masked || undefined
        );
        const profile = parseVendorProfile(user.vendor_profile);
        const baseUrl = resolveWorkerBaseUrl(request);
        const darajaKek = await resolveWorkerDarajaKekSecret(env);
        const darajaSecrets = decryptDarajaSecrets(state.daraja_secrets_enc, darajaKek, {
          requireExplicitKek: strictSecrets,
        });
        const daraja_config = sanitizePublicDarajaConfig(
          state.daraja_config ||
            (profile?.mpesa_till_or_paybill
              ? { shortcode: profile.mpesa_till_or_paybill, shortcode_type: 'till' }
              : null),
          darajaSecrets,
          baseUrl
        );
        const cardKek = await resolveWorkerCardKekSecret(env);
        const cardSecrets = decryptCardSecrets(state.card_secrets_enc, cardKek, {
          requireExplicitKek: strictSecrets,
        });
        const card_ecr_config = sanitizePublicCardEcrConfig(
          state.card_ecr_config || { terminals: defaultCardTerminals() },
          cardSecrets,
          baseUrl
        );
        const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
        let currentStaff = staff;
        let entitlements = await computeVendorEntitlementsEdge(env.DB, user, state, pricing, currentStaff);
        if (!entitlements.exempt && currentStaff.length > 0) {
          const reconciled = await reconcileStaffForEntitlementsEdge(env.DB, user.uid, entitlements, currentStaff);
          if (reconciled !== currentStaff) {
            currentStaff = reconciled;
            entitlements = await computeVendorEntitlementsEdge(env.DB, user, state, pricing, currentStaff);
          }
        }
        let offlineLicense = state.license || null;
        const subTier: SubscriptionTierId = normalizeSubscriptionTierId(state.subscription_tier || 'free');
        const subBilling: 'monthly' | 'annual' = state.subscription_billing === 'annual' ? 'annual' : 'monthly';
        if (!offlineLicense || offlineLicense.payload.tier !== entitlements.effective_tier) {
          try {
            offlineLicense = await issueWorkerSignedLicense(
              env,
              user.uid,
              entitlements.effective_tier,
              subBilling,
              pricing
            );
            await mutateVendorStateEdge(env.DB, user.uid, (doc) => {
              doc.license = offlineLicense;
              doc.subscription_tier = subTier;
              doc.subscription_billing = subBilling;
              return { changed: true, result: undefined };
            }, undefined, NO_ROWS);
          } catch (err) {
            if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
            offlineLicense = state.license || null;
          }
        }
        const subscription_payments = (subPayRows.results || []).map(mapSubscriptionPaymentRow);
        return json({
          unchanged: false,
          state_version: version || 'init',
          // Products and sales of a row-store business are read from /api/business/rows.
          ...(state.rows_store
            ? { rows: { business: user.uid, epoch: state.row_epoch || '', seq: state.row_seq || 0 } }
            : {}),
          profile,
          msg_visible: Boolean(user.msg_visible),
          skus: state.skus,
          restocks: state.restocks,
          b2b_restock_orders: state.b2b_restock_orders || [],
          incoming_b2b_orders: state.incoming_b2b_orders || [],
          incoming_b2b_unread_count: (state.incoming_b2b_orders || []).filter((o) => o.status === 'PENDING_SUPPLIER').length,
          sales: state.sales,
          dispatches: state.dispatches || [],
          staff: currentStaff,
          ads,
          pos,
          etims_config,
          etims_queue: state.etims_queue || [],
          daraja_config,
          pos_stk_attempts: (state.pos_stk_attempts || []).slice(0, 30).map(omitCallbackTokenHash),
          mpesa_c2b_pool: (state.mpesa_c2b_pool || []).slice(0, 40),
          card_ecr_config,
          pos_card_attempts: (state.pos_card_attempts || []).slice(0, 30).map(omitCallbackTokenHash),
          active_shift: (state.shifts || []).map((sh) => blindShiftView(sh)).find((sh) => sh.status === 'OPEN') || null,
          shifts: (state.shifts || []).slice(0, 30).map((sh) => blindShiftView(sh)),
          shift_movements: (state.shift_movements || []).slice(0, 120),
          pos_audit_events: (state.pos_audit_events || []).slice(0, 150),
          offline_license: offlineLicense,
          subscription_tier: entitlements.effective_tier,
          subscription_billing: subBilling,
          subscription_paid_until: entitlements.paid_until,
          subscription_override: state.subscription_override || null,
          subscription_payments,
          entitlements,
          server_now_ms: Date.now(),
        });
      }

      if (pathname === '/api/business/rows' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        const cursor = (name: string, size: number) => {
          const raw = url.searchParams.get(name);
          if (!raw) return null;
          try {
            const value = JSON.parse(raw) as unknown;
            const valid =
              Array.isArray(value) &&
              value.length === size &&
              Number.isFinite(value[0]) &&
              value.slice(1).every((part) => typeof part === 'string' && part.length <= 200);
            if (valid) return value;
          } catch {
            /* reported below */
          }
          throw new EdgeApiError(400, 'Invalid sync position.');
        };
        return json(
          await readRowChanges(env.DB, user.uid, {
            p: (cursor('p', 2) || [-1, '']) as RowCursors['p'],
            s: cursor('s', 2) as RowCursors['s'],
            d: (cursor('d', 3) || [0, '', '']) as RowCursors['d'],
          })
        );
      }

      if (pathname === '/api/business/skus/bulk' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'inventory.adjust', typeof body.branch_id === 'string' ? body.branch_id : 'main');
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const deleteIds = new Set<string>(
          Array.isArray(body.delete_ids) ? body.delete_ids.map((id) => String(id || '').trim()).filter(Boolean) : []
        );
        const rows = Array.isArray(body.upserts) ? body.upserts : [];
        const stamp = nowUtcIso();
        const touchedIds = new Set<string>(deleteIds);
        const preparedRows: Array<{ id: string; raw: Record<string, unknown>; name: string }> = [];
        for (const raw of rows) {
          if (!raw || typeof raw !== 'object') continue;
          const r = raw as Record<string, unknown>;
          const name = String(r.name ?? '').trim().slice(0, 100);
          if (!name) continue;
          const cost = Number(r.cost_price ?? 0);
          const sell = Number(r.sell_price ?? 0);
          const units = Number(r.units_remaining ?? 0);
          if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(sell) || sell < 0) {
            return json({ error: `Invalid price for "${name}"` }, 400);
          }
          if (!Number.isFinite(units) || units < 0) {
            return json({ error: `Units remaining cannot be negative for "${name}"` }, 400);
          }
          const id = String(r.id || '').trim() || randomHex(5);
          preparedRows.push({ id, raw: r, name });
        }
        const allowance = await reserveImportRows(env.DB, user.uid, preparedRows.length + deleteIds.size, new Date(), async () =>
          Boolean(await kvGet(env.DB, importWaiverKey(user.uid))) && (await effectiveTierEdge(env, user)) === 'enterprise'
        );
        if (allowance.ok === false) return json({ error: allowance.error, code: allowance.code }, allowance.status);
        const [policies, overrideRec, staffRows] = await Promise.all([
          getPolicies(env.DB),
          loadVendorOverrideEdge(env.DB, user.uid),
          listShopStaffEdge(env.DB, user.uid),
        ]);
        const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
        const profile = parseVendorProfile(user.vendor_profile);

        const productRows: SaleRows = {
          lookup: {
            productIds: [...deleteIds, ...preparedRows.map((row) => row.id)],
            productCodes: preparedRows.map((row) => String(row.raw.sku_code || '').trim().slice(0, 40)).filter(Boolean),
          },
        };
        const { state, version, changedProductIds } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          touchedIds.clear();
          for (const dId of deleteIds) touchedIds.add(dId);
          const catalogueAfterDelete = s.rows_store
            ? (s.product_count || 0) - s.skus.filter((item) => deleteIds.has(item.id)).length
            : undefined;

          const remainingAfterDeleteIds = new Set(
            s.skus.filter((item) => !deleteIds.has(item.id)).map((item) => item.id)
          );
          const entitlements = resolveEffectiveBusinessEntitlements({
            uid: user.uid,
            username: user.username,
            admin: Boolean(user.admin),
            businessType: profile?.business_type,
            storedTier: s.subscription_tier,
            billing: s.subscription_billing,
            paidUntil: resolveVendorPaidUntilEdge(user, s),
            pricing,
            etimsEnabled: s.etims_enabled,
            etimsExpiresAt: s.etims_expires_at || null,
            etimsSource: s.etims_source || null,
            etimsOverrideReason: s.etims_override_reason || null,
            override: overrideRec || s.subscription_override || null,
            skuCount: s.rows_store ? s.product_count || 0 : s.skus.length,
            staff: staffRows,
          });
          try {
            assertWithinSkuQuota({
              existingCount: catalogueAfterDelete,
              entitlements,
              existingSkuIdsAfterDelete: remainingAfterDeleteIds,
              incomingUpsertIds: preparedRows.map((p) => p.id),
            });
          } catch (err) {
            if (err instanceof QuotaExceededError) {
              throw new EdgeApiError(402, err.message, 'quota_exceeded');
            }
            throw err;
          }

          if (deleteIds.size > 0) {
            s.skus = s.skus.filter((item) => !deleteIds.has(item.id));
          }
          // Index existing and newly-added products once. Repeated findIndex() calls
          // made a 4,000-row import quadratic and repeated unshift() copied the array.
          const existingSkuIndexes = new Map<string, number>();
          s.skus.forEach((item, index) => existingSkuIndexes.set(item.id, index));
          const newSkuIndexes = new Map<string, number>();
          const newSkus: VendorSku[] = [];
          for (const { id, raw: r, name } of preparedRows) {
            touchedIds.add(id);
            const sentCode = String(r.sku_code || '').trim().slice(0, 40);
            const cost = Number(r.cost_price ?? 0);
            const sell = Number(r.sell_price ?? 0);
            const units = Number(r.units_remaining ?? 0);
            const reorder = Number(r.reorder_level ?? 5);
            const existingIdx = existingSkuIndexes.get(id);
            const newIdx = newSkuIndexes.get(id);
            const existingSku =
              existingIdx !== undefined
                ? s.skus[existingIdx]
                : newIdx !== undefined
                  ? newSkus[newIdx]
                  : undefined;
            // A device with an old copy may still send the code this product had before renumbering.
            const skuCode =
              existingSku && (!sentCode || sentCode === existingSku.previous_code) ? existingSku.sku_code : sentCode;
            const roundedUnits = Math.round(units * 1000) / 1000;
            const explicitInit =
              r.initial_stock !== undefined &&
              Number.isFinite(Number(r.initial_stock)) &&
              Number(r.initial_stock) >= 0
                ? Math.round(Number(r.initial_stock) * 1000) / 1000
                : undefined;
            const initialStock =
              explicitInit !== undefined
                ? explicitInit
                : !existingSku
                ? roundedUnits
                : roundedUnits > (existingSku.initial_stock ?? 0)
                ? roundedUnits
                : existingSku.initial_stock ?? Math.max(roundedUnits, existingSku.units_remaining ?? 0);
            const cleanBrand = String(r.brand || '').trim().slice(0, 60) || undefined;
            const cleanUnit = String(r.unit || 'unit(s)').trim().slice(0, 20);
            const itemMode = String(r.item_mode || '').trim().slice(0, 60) || undefined;
            const customFields = sanitizeCustomFields(r.custom_fields);
            const imageUrl = sanitizeProductPhotoDataUrl(r.image_url);
            const rawSpecs = String(r.specs || '').trim();
            const cleanSpecs = buildSpecsFromCustomFields(customFields, rawSpecs).slice(0, 280) || undefined;
            const canonicalKey =
              String(r.canonical_key || '').trim() || buildCanonicalProductKey(name, cleanBrand, cleanUnit);
            const cleanCategory = String(r.category || 'General').trim().slice(0, 50);
            const vertDefaults = getEtimsVerticalDefaults(cleanCategory);
            const explicitTaxOverride =
              r.tax_override === true
                ? true
                : r.tax_override === false
                  ? false
                  : existingSku?.tax_override;
            const taxTyCd =
              explicitTaxOverride === false
                ? undefined
                : r.tax_ty_cd
                  ? normalizeKraTaxType(r.tax_ty_cd, vertDefaults.defaultTaxTyCd)
                  : existingSku?.tax_ty_cd;
            const itemClsCd =
              String(r.item_cls_cd || existingSku?.item_cls_cd || '').trim().slice(0, 10) || undefined;
            const kraItemCd =
              String(r.kra_item_cd || existingSku?.kra_item_cd || '').trim().toUpperCase().slice(0, 20) || undefined;
            const pkgUnitCd =
              String(r.pkg_unit_cd || existingSku?.pkg_unit_cd || '').trim().toUpperCase().slice(0, 5) || undefined;
            const qtyUnitCd =
              String(r.qty_unit_cd || existingSku?.qty_unit_cd || '').trim().toUpperCase().slice(0, 5) || undefined;
            const skuSafetyBuffer =
              r.stock_safety_buffer !== undefined &&
              r.stock_safety_buffer !== '' &&
              Number.isFinite(Number(r.stock_safety_buffer))
                ? Math.max(0, Math.min(500, Math.round(Number(r.stock_safety_buffer))))
                : undefined;
            const rawPromoPrice =
              r.promo_price !== undefined &&
              r.promo_price !== null &&
              r.promo_price !== '' &&
              Number.isFinite(Number(r.promo_price))
                ? Math.round(Number(r.promo_price) * 100) / 100
                : undefined;
            const promoPriceNum =
              rawPromoPrice !== undefined && rawPromoPrice > 0 && rawPromoPrice < sell
                ? rawPromoPrice
                : undefined;
            const promoDiscountPct =
              promoPriceNum && sell > 0
                ? r.promo_discount_pct !== undefined &&
                  r.promo_discount_pct !== '' &&
                  Number.isFinite(Number(r.promo_discount_pct)) &&
                  Number(r.promo_discount_pct) > 0
                  ? Math.max(1, Math.min(95, Math.round(Number(r.promo_discount_pct))))
                  : Math.max(1, Math.min(95, Math.round(((sell - promoPriceNum) / sell) * 100)))
                : undefined;
            const promoLabel = String(r.promo_label || '').trim().slice(0, 40) || undefined;
            const promoEndsAt =
              promoPriceNum && r.promo_ends_at
                ? String(r.promo_ends_at).trim().slice(0, 32) || undefined
                : undefined;
            const sku: VendorSku = {
              id,
              sku_code: skuCode,
              barcode: String(r.barcode || '').trim().slice(0, 40) || undefined,
              canonical_key: canonicalKey || undefined,
              specs: cleanSpecs,
              item_mode: itemMode,
              custom_fields: customFields,
              image_url: imageUrl,
              name,
              brand: cleanBrand,
              category: cleanCategory,
              unit: cleanUnit,
              cost_price: cost,
              sell_price: sell,
              ...(promoPriceNum ? { promo_price: promoPriceNum } : {}),
              ...(promoDiscountPct ? { promo_discount_pct: promoDiscountPct } : {}),
              ...(promoLabel ? { promo_label: promoLabel } : {}),
              ...(promoEndsAt ? { promo_ends_at: promoEndsAt } : {}),
              units_remaining: roundedUnits,
              ...(skuSafetyBuffer !== undefined ? { stock_safety_buffer: skuSafetyBuffer } : {}),
              initial_stock: initialStock,
              reorder_level: Math.max(0, Math.round(reorder)),
              published: r.published === undefined ? true : Boolean(r.published),
              contact_info: String(r.contact_info || '').trim().slice(0, 80) || undefined,
              ...(r.linked_event_id
                ? { linked_event_id: String(r.linked_event_id).trim().slice(0, 64) }
                : existingSku?.linked_event_id
                  ? { linked_event_id: existingSku.linked_event_id }
                  : {}),
              ...(existingSku?.previous_code ? { previous_code: existingSku.previous_code } : {}),
              ...(taxTyCd ? { tax_ty_cd: taxTyCd } : {}),
              ...(explicitTaxOverride !== undefined ? { tax_override: explicitTaxOverride } : {}),
              ...(itemClsCd ? { item_cls_cd: itemClsCd } : {}),
              ...(kraItemCd ? { kra_item_cd: kraItemCd } : {}),
              ...(pkgUnitCd ? { pkg_unit_cd: pkgUnitCd } : {}),
              ...(qtyUnitCd ? { qty_unit_cd: qtyUnitCd } : {}),
              updated: stamp,
            };
            if (existingIdx !== undefined) {
              s.skus[existingIdx] = sku;
            } else if (newIdx !== undefined) {
              newSkus[newIdx] = sku;
            } else {
              newSkuIndexes.set(id, newSkus.length);
              newSkus.push(sku);
            }
          }
          // Preserve the previous unshift ordering without copying the array per row.
          if (newSkus.length > 0) s.skus = [...newSkus.reverse(), ...s.skus];
          return { changed: true, result: undefined };
        }, undefined, productRows);
        if (state.rows_store) {
          // Listings and copies are only rewritten for products that really changed.
          touchedIds.clear();
          for (const id of changedProductIds || []) touchedIds.add(id);
        }
        // Best-effort batched sync to normalized vendor_skus if business has normalized rows
        const skuById = new Map(state.skus.map((x) => [x.id, x]));
        const normSyncStmts: D1PreparedStatement[] = [];
        for (const tid of touchedIds) {
          const sku = skuById.get(tid);
          if (!sku) {
            normSyncStmts.push(
              env.DB
                .prepare('UPDATE vendor_skus SET deleted_at = ?, updated_at = ? WHERE business_id = ? AND id = ?')
                .bind(stamp, stamp, user.uid, tid)
            );
          } else {
            normSyncStmts.push(
              env.DB
                .prepare(
                  `UPDATE vendor_skus
                   SET sell_price_minor = ?, promo_price_minor = ?, promo_label = ?, image_url = ?, published = ?, updated_at = ?
                   WHERE business_id = ? AND id = ?`
                )
                .bind(
                  kesToMinor(sku.sell_price),
                  sku.promo_price && sku.promo_price > 0 ? kesToMinor(sku.promo_price) : null,
                  sku.promo_label || null,
                  sku.image_url || null,
                  sku.published !== false ? 1 : 0,
                  stamp,
                  user.uid,
                  sku.id
                )
            );
          }
        }
        if (normSyncStmts.length > 0) {
          const CHUNK_SIZE = 50;
          if (typeof env.DB.batch === 'function') {
            for (let i = 0; i < normSyncStmts.length; i += CHUNK_SIZE) {
              await env.DB.batch(normSyncStmts.slice(i, i + CHUNK_SIZE)).catch(() => undefined);
            }
          } else {
            for (const st of normSyncStmts) {
              await st.run().catch(() => undefined);
            }
          }
        }
        await upsertVendorQuotaSnapshotEdge(env.DB, user.uid, {
          skuCount: state.rows_store ? state.product_count || 0 : state.skus.length,
        });
        const vendor_rev = await syncTouchedVendorListingsEdge(env.DB, user, state.skus, touchedIds, true, true);
        return json({
          ...(state.rows_store ? { delta: true, removed_sku_ids: [...deleteIds] } : {}),
          skus: state.rows_store ? state.skus.filter((sku) => touchedIds.has(sku.id)) : state.skus,
          vendor_rev,
          state_version: version,
        });
      }

      if (pathname === '/api/business/restocks' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'purchases.create', typeof body.branch_id === 'string' ? body.branch_id : 'main');
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const itemsRaw = body.items;
        if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
          return json({ error: 'Add at least one restock or expense item' }, 400);
        }
        const cleanDate = String(body.date || todayIso(env)).slice(0, 10) || todayIso(env);
        const stamp = nowUtcIso();
        const validExpenseModes = new Set<VendorExpenseMode>([
          'resale_stock',
          'ingredient_supply',
          'fleet_expense',
          'service_consumable',
          'event_expense',
        ]);
        for (const raw of itemsRaw) {
          if (!raw || typeof raw !== 'object') continue;
          const r = raw as Record<string, unknown>;
          const itemName = String(r.item_name ?? r.name ?? '').trim().slice(0, 100);
          if (!itemName) return json({ error: 'Item name is required for restock purchases' }, 400);
          const qty = Number(r.qty ?? 0);
          const unitCost = Number(r.unit_cost ?? 0);
          if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
            return json({ error: `Enter valid quantity & unit cost for "${itemName}"` }, 400);
          }
        }
        const [restockPolicies, restockOverride, restockStaff] = await Promise.all([
          getPolicies(env.DB),
          loadVendorOverrideEdge(env.DB, user.uid),
          listShopStaffEdge(env.DB, user.uid),
        ]);
        const restockPricing = normalizePlatformPricing(restockPolicies.pricing, restockPolicies.updated);
        const restockProfile = parseVendorProfile(user.vendor_profile);
        await assertAccountingPeriodOpenEdge(env.DB, user.uid, periodYmFromDate(cleanDate));
        const touchedSkuIds = new Set<string>();
        const newSkuIds = new Set<string>();
        const stockLines = itemsRaw
          .filter((raw): raw is Record<string, unknown> => Boolean(raw) && typeof raw === 'object')
          .filter((line) => line.add_to_skus !== false);
        const restockRows: SaleRows = {
          lookup: {
            productIds: stockLines.map((line) => String(line.sku_id || '').trim()).filter(Boolean),
            productNames: stockLines
              .filter((line) => !String(line.sku_id || '').trim())
              .map((line) => productNameKey(String(line.item_name ?? line.name ?? '').trim().slice(0, 100))),
          },
        };
        const { state, version, result: restockResult } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          touchedSkuIds.clear();
          newSkuIds.clear();
          const entitlements = resolveEffectiveBusinessEntitlements({
            uid: user.uid,
            username: user.username,
            admin: Boolean(user.admin),
            businessType: restockProfile?.business_type,
            storedTier: s.subscription_tier,
            billing: s.subscription_billing,
            paidUntil: resolveVendorPaidUntilEdge(user, s),
            growthTrialStartedAt: restockProfile?.growth_trial_started_at || null,
            growthTrialEndsAt: restockProfile?.growth_trial_ends_at || null,
            etimsEnabled: s.etims_enabled,
            etimsExpiresAt: s.etims_expires_at || null,
            etimsSource: s.etims_source || null,
            etimsOverrideReason: s.etims_override_reason || null,
            pricing: restockPricing,
            override: restockOverride || s.subscription_override || null,
            skuCount: s.rows_store ? s.product_count || 0 : s.skus.length,
            staff: restockStaff,
          });
          const added: VendorRestockPurchase[] = [];
          for (const raw of itemsRaw) {
            if (!raw || typeof raw !== 'object') continue;
            const r = raw as Record<string, unknown>;
            const itemName = String(r.item_name ?? r.name ?? '').trim().slice(0, 100);
            if (!itemName) continue;
            const qty = Number(r.qty ?? 0);
            const unitCost = Number(r.unit_cost ?? 0);
            const supplier = String(r.supplier || 'Wholesale').trim().slice(0, 80);
            const category = String(r.category || 'Inventory').trim().slice(0, 50);
            const skuId = String(r.sku_id || '').trim();
            const addToSkus = r.add_to_skus !== false;
            const rawMode = String(r.expense_mode || '').trim() as VendorExpenseMode;
            const expenseMode: VendorExpenseMode = validExpenseModes.has(rawMode)
              ? rawMode
              : addToSkus
                ? 'resale_stock'
                : 'ingredient_supply';
            const customFields = sanitizeCustomFields(r.custom_fields);
            if (r.payment_status === 'credit' && entitlements.feature_gates.credit_ledger_mode === 'read_only') {
              throw new EdgeApiError(
                402,
                'Supplier credit purchases are locked in Read-Only mode on the Free plan. Pay directly or manage your plan on Maze Web.',
                'quota_exceeded'
              );
            }

            let sku: VendorSku | undefined;
            if (addToSkus) {
              sku = skuId
                ? s.skus.find((k) => k.id === skuId)
                : s.skus.find((k) => k.name.toLowerCase() === itemName.toLowerCase());

              if (sku) {
                const wacAfter = computeWeightedAverageCost(
                  sku.units_remaining,
                  sku.cost_price,
                  qty,
                  unitCost
                );
                sku.units_remaining = Math.round((sku.units_remaining + qty) * 1000) / 1000;
                if (sku.units_remaining > (sku.initial_stock ?? 0)) {
                  sku.initial_stock = sku.units_remaining;
                }
                sku.cost_price = wacAfter;
                if (r.sell_price !== undefined && Number(r.sell_price) >= 0) {
                  sku.sell_price = Number(r.sell_price);
                }
                sku.updated = stamp;
              } else {
                const newId = randomHex(5);
                try {
                  assertWithinSkuQuota({
                    entitlements,
                    existingCount: s.rows_store ? (s.product_count || 0) + newSkuIds.size : undefined,
                    existingSkuIdsAfterDelete: new Set(s.skus.map((k) => k.id)),
                    incomingUpsertIds: [newId],
                  });
                } catch (err) {
                  if (err instanceof QuotaExceededError) {
                    throw new EdgeApiError(402, err.message, 'quota_exceeded');
                  }
                  throw err;
                }
                const cleanBrand = String(r.brand || '').trim().slice(0, 60) || undefined;
                const cleanUnit = String(r.unit || 'unit(s)').trim().slice(0, 20);
                const newSku: VendorSku = {
                  id: newId,
                  sku_code: '', // numbered when the state is saved
                  canonical_key: buildCanonicalProductKey(itemName, cleanBrand, cleanUnit) || undefined,
                  specs: String(r.specs || '').trim().slice(0, 240) || undefined,
                  name: itemName,
                  brand: cleanBrand,
                  category,
                  unit: cleanUnit,
                  cost_price: unitCost,
                  sell_price:
                    r.sell_price !== undefined && Number(r.sell_price) >= 0
                      ? Number(r.sell_price)
                      : Math.round(unitCost * 1.2),
                  units_remaining: qty,
                  initial_stock: qty,
                  reorder_level: 5,
                  published: true,
                  updated: stamp,
                };
                s.skus.unshift(newSku);
                sku = newSku;
                newSkuIds.add(newSku.id);
              }
              if (sku) touchedSkuIds.add(sku.id);
            }
            const paymentStatus = r.payment_status === 'credit' ? 'credit' : 'paid';
            const totalCost = Math.round(qty * unitCost * 100) / 100;
            const vatEligible = r.vat_eligible === undefined ? false : Boolean(r.vat_eligible);
            const rTaxTyCd = r.tax_ty_cd ? normalizeKraTaxType(r.tax_ty_cd, 'B') : undefined;
            const computedInputVat =
              r.input_vat_amount !== undefined && Number.isFinite(Number(r.input_vat_amount))
                ? Math.max(0, roundHalfUp2(Number(r.input_vat_amount)))
                : vatEligible
                  ? calculateEtimsLineTax({
                      qty: 1,
                      unitPrice: totalCost,
                      taxTyCd: rTaxTyCd || 'B',
                      taxInclusive: true,
                    }).taxAmt
                  : 0;
            const supplierPinRaw = String(r.supplier_kra_pin || '').trim().toUpperCase().slice(0, 20);
            const etimsCuInvcNo = String(r.etims_cu_invc_no || '').trim().slice(0, 60);
            added.push({
              id: randomHex(5),
              sku_id: sku?.id,
              item_name: itemName,
              supplier,
              category,
              qty,
              unit_cost: unitCost,
              total_cost: totalCost,
              date: String(r.date || cleanDate).slice(0, 10),
              note: String(r.note || '').trim().slice(0, 160) || undefined,
              payment_status: paymentStatus,
              paid: r.paid === undefined ? paymentStatus !== 'credit' : Boolean(r.paid),
              expense_mode: expenseMode,
              ...(rTaxTyCd ? { tax_ty_cd: rTaxTyCd } : {}),
              ...(vatEligible ? { vat_eligible: true } : {}),
              ...(computedInputVat > 0 ? { input_vat_amount: computedInputVat } : {}),
              ...(supplierPinRaw ? { supplier_kra_pin: supplierPinRaw } : {}),
              ...(etimsCuInvcNo ? { etims_cu_invc_no: etimsCuInvcNo } : {}),
              ...(customFields ? { custom_fields: customFields } : {}),
            });
          }
          s.restocks = [...added, ...s.restocks];
          return { changed: added.length > 0, result: added };
        }, undefined, restockRows);
        if (touchedSkuIds.size > 0) {
          if (newSkuIds.size > 0) {
            await upsertVendorQuotaSnapshotEdge(env.DB, user.uid, {
              skuCount: state.rows_store ? state.product_count || 0 : state.skus.length,
            });
          }
          await syncTouchedVendorListingsEdge(
            env.DB,
            user,
            state.skus,
            touchedSkuIds,
            true,
            newSkuIds.size > 0
          );
        }
        if (Array.isArray(restockResult) && restockResult.length > 0) {
          const coa = await ensureBusinessCoaSeededEdge(env.DB, user.uid, restockProfile?.business_type);
          const rstJournal = buildJournalForRestocksAndExpenses({
            journalId: `j_rst_${randomHex(5)}`,
            businessId: user.uid,
            entryDate: cleanDate,
            restocks: restockResult,
            createdBy: user.username,
            coa,
          });
          await postBalancedJournalEdge(env.DB, rstJournal, coa);
        }
        return json({
          ...(state.rows_store ? { delta: true } : {}),
          skus: state.skus,
          restocks: state.restocks,
          state_version: version,
        });
      }

      if (pathname === '/api/business/restocks/manage' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'purchases.create', typeof body.branch_id === 'string' ? body.branch_id : 'main');
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const id = String(body.id || '').trim();
        const action = body.action === 'delete' ? 'delete' : 'update';
        if (!id) return json({ error: 'Missing restock id' }, 400);
        const stamp = nowUtcIso();
        const touchedSkuIds = new Set<string>();
        const { state, version } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          touchedSkuIds.clear();
          const idx = s.restocks.findIndex((r) => r.id === id);
          if (idx < 0) throw new EdgeApiError(404, 'Restock record not found');
          const existing = s.restocks[idx];
          const sku = existing.sku_id ? s.skus.find((k) => k.id === existing.sku_id) : undefined;
          if (action === 'delete') {
            if (sku) {
              sku.units_remaining = Math.max(0, Math.round((sku.units_remaining - existing.qty) * 1000) / 1000);
              sku.updated = stamp;
              touchedSkuIds.add(sku.id);
            }
            s.restocks.splice(idx, 1);
          } else {
            const nextQty = body.qty !== undefined ? Number(body.qty) : existing.qty;
            const nextCost = body.unit_cost !== undefined ? Number(body.unit_cost) : existing.unit_cost;
            if (!Number.isFinite(nextQty) || nextQty <= 0 || !Number.isFinite(nextCost) || nextCost < 0) {
              throw new EdgeApiError(400, 'Enter valid quantity and unit cost');
            }
            const deltaQty = nextQty - existing.qty;
            if (sku) {
              sku.units_remaining = Math.max(0, Math.round((sku.units_remaining + deltaQty) * 1000) / 1000);
              sku.cost_price = nextCost;
              sku.updated = stamp;
              touchedSkuIds.add(sku.id);
            }
            const payStatus =
              body.payment_status === 'credit' || body.payment_status === 'paid'
                ? body.payment_status
                : existing.payment_status || 'paid';
            s.restocks[idx] = {
              ...existing,
              supplier:
                body.supplier !== undefined
                  ? String(body.supplier).trim().slice(0, 80) || existing.supplier
                  : existing.supplier,
              category:
                body.category !== undefined
                  ? String(body.category).trim().slice(0, 50) || existing.category
                  : existing.category,
              qty: nextQty,
              unit_cost: nextCost,
              total_cost: Math.round(nextQty * nextCost * 100) / 100,
              date: body.date !== undefined ? String(body.date).slice(0, 10) || existing.date : existing.date,
              note: body.note !== undefined ? String(body.note).trim().slice(0, 160) || undefined : existing.note,
              payment_status: payStatus,
              paid: body.paid !== undefined ? Boolean(body.paid) : payStatus !== 'credit',
            };
          }
          return { changed: true, result: undefined };
        }, undefined, {
          lookup: (s) => ({ productIds: s.restocks.filter((r) => r.id === id && r.sku_id).map((r) => r.sku_id!) }),
        });
        await syncTouchedVendorListingsEdge(env.DB, user, state.skus, touchedSkuIds, false);
        return json({
          ...(state.rows_store ? { delta: true } : {}),
          skus: state.skus,
          restocks: state.restocks,
          state_version: version,
        });
      }

      async function syncOrderToBuyerAndSupplierEdge(order: B2bRestockOrder): Promise<void> {
        if (order.buyer_business_id) {
          await mutateVendorStateEdge(env.DB, order.buyer_business_id, (doc) => {
            const list = [...(doc.b2b_restock_orders || [])];
            const idx = list.findIndex((o) => o.id === order.id);
            if (idx >= 0) list[idx] = order;
            else list.unshift(order);
            doc.b2b_restock_orders = list;
            return { changed: true, result: null };
          }, undefined, NO_ROWS).catch(() => undefined);
        }
        if (order.supplier_business_id && order.supplier_business_id !== order.buyer_business_id) {
          await mutateVendorStateEdge(env.DB, order.supplier_business_id, (doc) => {
            const list = [...(doc.incoming_b2b_orders || [])];
            const idx = list.findIndex((o) => o.id === order.id);
            if (idx >= 0) list[idx] = order;
            else list.unshift(order);
            doc.incoming_b2b_orders = list;
            return { changed: true, result: null };
          }, undefined, NO_ROWS).catch(() => undefined);
        }
      }

      async function applySupplierB2bActionEdge(
        supplierUser: DbUserRow,
        actionPayload: Record<string, unknown>
      ) {
        const orderId = String(actionPayload.order_id || actionPayload.id || actionPayload.order_code || '').trim();
        const action = String(actionPayload.action || '').trim().toLowerCase();
        const allowedActions = ['accept', 'modify', 'decline', 'complete'];
        if (!orderId || !allowedActions.includes(action)) {
          throw new EdgeApiError(400, 'Valid order_id and supplier action (accept, modify, decline, complete) required.');
        }
        const stamp = nowUtcIso();
        const { result } = await mutateVendorStateEdge(env.DB, supplierUser.uid, (doc) => {
          const incoming = [...(doc.incoming_b2b_orders || [])];
          const idx = incoming.findIndex(
            (o) => o.id === orderId || o.order_code === orderId || o.po_number === orderId
          );
          if (idx < 0) throw new EdgeApiError(404, 'Incoming B2B restock order not found.');
          const cur = incoming[idx];
          if (cur.supplier_business_id && cur.supplier_business_id !== supplierUser.uid) {
            throw new EdgeApiError(403, 'Not authorized to manage this supplier order.');
          }
          if (
            cur.status === 'RECEIVED' ||
            cur.status === 'PARTIALLY_RECEIVED' ||
            cur.status === 'SHORT_DELIVERY_FLAGGED'
          ) {
            throw new EdgeApiError(409, 'Buyer has already verified stock receipt for this order.');
          }

          let nextItems = cur.items;
          let nextTotal = cur.total_ordered_kes;
          if (action === 'modify' && Array.isArray(actionPayload.items)) {
            const qtyByLineId = new Map<string, number>();
            for (const row of actionPayload.items) {
              if (!row || typeof row !== 'object') continue;
              const r = row as Record<string, unknown>;
              const lid = String(r.line_id || '').trim();
              const q = Number(r.ordered_qty ?? r.qty ?? 0);
              if (lid && Number.isFinite(q) && q > 0) {
                qtyByLineId.set(lid, Math.round(q * 1000) / 1000);
              }
            }
            nextItems = cur.items.map((it) => {
              const updatedQty = qtyByLineId.get(it.line_id);
              return updatedQty !== undefined ? { ...it, ordered_qty: updatedQty } : it;
            });
            nextTotal =
              Math.round(
                nextItems.reduce((sum, it) => sum + it.ordered_qty * it.unit_cost, 0) * 100
              ) / 100;
          }

          const nextStatus: B2bRestockOrderStatus =
            action === 'decline'
              ? 'DECLINED'
              : action === 'complete'
                ? 'COMPLETED'
                : 'ACCEPTED';

          const updated: B2bRestockOrder = {
            ...cur,
            items: nextItems,
            total_ordered_kes: nextTotal,
            status: nextStatus,
            ...(nextStatus === 'ACCEPTED' ? { accepted_at: cur.accepted_at || stamp } : {}),
            ...(action === 'modify' ? { supplier_modified_at: stamp } : {}),
            ...(nextStatus === 'DECLINED'
              ? {
                  declined_at: stamp,
                  ...(actionPayload.decline_reason
                    ? { decline_reason: String(actionPayload.decline_reason).trim().slice(0, 180) }
                    : {}),
                }
              : {}),
            ...(nextStatus === 'COMPLETED'
              ? {
                  completed_at: stamp,
                  delivered_by_wholesaler_at: cur.delivered_by_wholesaler_at || stamp,
                  ...(actionPayload.pos_receipt_id ? { pos_receipt_id: String(actionPayload.pos_receipt_id).trim() } : {}),
                  ...(actionPayload.pos_receipt_no ? { pos_receipt_no: String(actionPayload.pos_receipt_no).trim() } : {}),
                  ...(actionPayload.etims_cu_invc_no
                    ? { etims_cu_invc_no: String(actionPayload.etims_cu_invc_no).trim() }
                    : {}),
                }
              : {}),
            updated_at: stamp,
          };
          incoming[idx] = updated;
          doc.incoming_b2b_orders = incoming;
          return {
            changed: true,
            result: {
              order: updated,
              incoming_b2b_orders: incoming,
              incoming_unread_count: incoming.filter((o) => o.status === 'PENDING_SUPPLIER').length,
            },
          };
        }, undefined, NO_ROWS);
        await syncOrderToBuyerAndSupplierEdge(result.order);
        return { ok: true, ...result };
      }

      if (pathname === '/api/business/b2b-restock-orders' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        const state = await loadVendorState(env.DB, user.uid);
        const incoming = state.incoming_b2b_orders || [];
        return json({
          ok: true,
          b2b_restock_orders: state.b2b_restock_orders || [],
          incoming_b2b_orders: incoming,
          incoming_unread_count: incoming.filter((o) => o.status === 'PENDING_SUPPLIER').length,
        });
      }

      if (pathname === '/api/business/b2b-restock-orders' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const poStaffActor = await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const supplierBizId = body.supplier_business_id ? String(body.supplier_business_id).trim() : undefined;
        if (supplierBizId && supplierBizId === user.uid) {
          return json({ error: 'Cannot submit a B2B restock order to your own business.' }, 400);
        }
        const supplierRow = supplierBizId
          ? await env.DB.prepare('SELECT uid, username, vendor_profile FROM users WHERE uid = ?')
              .bind(supplierBizId)
              .first<{ uid: string; username: string; vendor_profile: string | null }>()
          : null;
        const supProfile = supplierRow ? parseVendorProfile(supplierRow.vendor_profile) : null;
        const supplierName = String(
          body.supplier_name || supProfile?.shop_name || 'Wholesale Supplier'
        )
          .trim()
          .slice(0, 80);
        if (!supplierName) return json({ error: 'Supplier name is required.' }, 400);
        const itemsRaw = Array.isArray(body.items) ? body.items : [];
        if (itemsRaw.length === 0) return json({ error: 'Add at least one item to the B2B purchase order.' }, 400);
        const stamp = nowUtcIso();
        const cleanItems: B2bRestockOrderItem[] = [];
        let totalOrderedKes = 0;
        for (const rawItem of itemsRaw) {
          if (!rawItem || typeof rawItem !== 'object') continue;
          const r = rawItem as Record<string, unknown>;
          const itemName = String(r.item_name ?? r.name ?? '').trim().slice(0, 100);
          if (!itemName) return json({ error: 'Every PO line must include an item name.' }, 400);
          const orderedQty = Number(r.ordered_qty ?? r.qty ?? 0);
          const unitCost = Number(r.unit_cost ?? 0);
          if (!Number.isFinite(orderedQty) || orderedQty <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
            return json({ error: `Enter valid ordered quantity and unit cost for "${itemName}".` }, 400);
          }
          totalOrderedKes = Math.round((totalOrderedKes + orderedQty * unitCost) * 100) / 100;
          cleanItems.push({
            line_id: String(r.line_id || '').trim() || `ln_${randomHex(4)}`,
            ...(r.sku_id ? { sku_id: String(r.sku_id).trim() } : {}),
            ...(r.listing_id ? { listing_id: String(r.listing_id).trim() } : {}),
            item_name: itemName,
            ...(r.brand ? { brand: String(r.brand).trim().slice(0, 60) } : {}),
            category: String(r.category || 'Inventory').trim().slice(0, 50),
            unit: String(r.unit || 'unit(s)').trim().slice(0, 20),
            ...(r.units_per_case ? { units_per_case: String(r.units_per_case).trim().slice(0, 40) } : {}),
            ...(r.moq !== undefined && Number(r.moq) > 0 ? { moq: Math.round(Number(r.moq)) } : {}),
            ordered_qty: Math.round(orderedQty * 1000) / 1000,
            unit_cost: Math.round(unitCost * 100) / 100,
            ...(r.sell_price !== undefined && Number(r.sell_price) >= 0 ? { sell_price: Number(r.sell_price) } : {}),
          });
        }
        const orderCode =
          String(body.order_code || '').trim().toUpperCase().slice(0, 24) ||
          `B2B-${randomHex(2).toUpperCase()}`;
        const poNumber =
          String(body.po_number || '').trim().toUpperCase().slice(0, 32) ||
          `PO-${orderCode.replace(/^B2B-/, '')}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
        const initialStatus: B2bRestockOrderStatus =
          body.status === 'DELIVERED'
            ? 'DELIVERED'
            : body.status === 'DISPATCHED'
              ? 'DISPATCHED'
              : body.status === 'ORDERED'
                ? 'ORDERED'
                : supplierBizId
                  ? 'PENDING_SUPPLIER'
                  : 'ORDERED';

        const buyerProfile = parseVendorProfile(user.vendor_profile);
        const buyerBusinessName = String(
          body.buyer_business_name || buyerProfile?.shop_name || user.username
        )
          .trim()
          .slice(0, 80);
        const buyerLocation = String(
          body.buyer_location ||
            [buyerProfile?.exact_location, buyerProfile?.town, buyerProfile?.county]
              .filter(Boolean)
              .join(', ')
        )
          .trim()
          .slice(0, 140);
        const buyerPhone = String(
          body.buyer_phone || buyerProfile?.contact_info || user.phone_number || ''
        )
          .trim()
          .slice(0, 32);

        const supplierPayHints = [
          supProfile?.mpesa_till_or_paybill ? `M-Pesa Till/Paybill: ${supProfile.mpesa_till_or_paybill}` : '',
          supProfile?.bank_account_hint ? `Bank: ${supProfile.bank_account_hint}` : '',
          supProfile?.contact_info ? `Tel: ${supProfile.contact_info}` : '',
        ]
          .filter(Boolean)
          .join(' · ');

        const fulfillmentType = String(body.fulfillment_type || 'Depot Pickup').trim().slice(0, 60);
        const notes = String(body.notes || '').trim().slice(0, 240) || undefined;

        const order: B2bRestockOrder = {
          id: `b2b_${Date.now().toString(36)}_${randomHex(4)}`,
          order_code: orderCode,
          po_number: poNumber,
          buyer_business_id: user.uid,
          ...(buyerBusinessName ? { buyer_business_name: buyerBusinessName } : {}),
          ...(buyerLocation ? { buyer_location: buyerLocation } : {}),
          ...(buyerPhone ? { buyer_phone: buyerPhone } : {}),
          ...(supplierBizId ? { supplier_business_id: supplierBizId } : {}),
          supplier_name: supplierName,
          ...(body.supplier_contact || supProfile?.contact_info
            ? {
                supplier_contact: String(body.supplier_contact || supProfile?.contact_info || '')
                  .trim()
                  .slice(0, 80),
              }
            : {}),
          ...(body.supplier_kra_pin || supProfile?.kra_pin
            ? {
                supplier_kra_pin: String(body.supplier_kra_pin || supProfile?.kra_pin || '')
                  .trim()
                  .toUpperCase()
                  .slice(0, 20),
              }
            : {}),
          ...(supplierPayHints ? { supplier_payment_instructions: supplierPayHints } : {}),
          fulfillment_type: fulfillmentType,
          ...(notes ? { notes } : {}),
          ...(body.linked_marketplace_order_code
            ? { linked_marketplace_order_code: String(body.linked_marketplace_order_code).trim().toUpperCase().slice(0, 32) }
            : {}),
          status: initialStatus,
          payment_status: body.payment_status === 'paid' ? 'paid' : 'credit',
          vat_eligible: Boolean(body.vat_eligible),
          ...(body.expected_date ? { expected_date: String(body.expected_date).slice(0, 10) } : {}),
          ...(initialStatus === 'DELIVERED' ? { delivered_by_wholesaler_at: stamp } : {}),
          short_delivery_flagged: false,
          total_ordered_kes: totalOrderedKes,
          items: cleanItems,
          created_at: stamp,
          updated_at: stamp,
        };
        const poTotalMinor = kesToMinor(totalOrderedKes);
        const poBranchId =
          typeof body.branch_id === 'string' && body.branch_id.trim()
            ? body.branch_id.trim().slice(0, 48)
            : 'main';
        const poActorUid = poStaffActor.actorUid;
        const poActorRole = poStaffActor.actorRole;
        const poRuleRes = await enforceRules({
          db: env.DB,
          businessId: user.uid,
          branchId: poBranchId,
          flow: 'purchase_order',
          asOfDate: todayIso(env),
          actorUid: poActorUid,
          actorName: user.username,
          actorRole: poActorRole,
          metrics: {
            po_total_minor: poTotalMinor,
            item_count: cleanItems.length,
          },
          entityType: 'purchase_order',
          entityId: poNumber,
          summary: `Purchase Order ${poNumber} to ${supplierName} (KES ${totalOrderedKes.toFixed(2)})`,
          amountMinor: poTotalMinor,
          payload: {
            po_number: poNumber,
            supplier_name: supplierName,
            total_ordered_kes: totalOrderedKes,
            item_count: cleanItems.length,
          },
          approvalId: typeof body.approval_id === 'string' ? body.approval_id : undefined,
        });
        if (!poRuleRes.allowed) {
          return json(
            {
              error: poRuleRes.message || 'Purchase order requires governance approval.',
              code: poRuleRes.code || 'APPROVAL_REQUIRED',
              approval: poRuleRes.approval || null,
              outcome: poRuleRes.outcome,
            },
            poRuleRes.status || 409
          );
        }

        const { state } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.b2b_restock_orders = [order, ...(s.b2b_restock_orders || [])].slice(0, 300);
          return { changed: true, result: order };
        }, undefined, NO_ROWS);
        if (supplierBizId) {
          await mutateVendorStateEdge(env.DB, supplierBizId, (s) => {
            s.incoming_b2b_orders = [order, ...(s.incoming_b2b_orders || [])].slice(0, 300);
            return { changed: true, result: null };
          }, undefined, NO_ROWS).catch(() => undefined);
        }
        await appendAuditEventD1(env.DB, {
          businessId: user.uid,
          branchId: poBranchId,
          eventType: 'PURCHASE_ORDER_CREATED',
          entityType: 'purchase_order',
          entityId: order.id,
          actorUid: poActorUid,
          actorRole: poActorRole,
          payload: {
            po_number: order.po_number,
            supplier_name: order.supplier_name,
            total_ordered_kes: order.total_ordered_kes,
          },
          createdAt: stamp,
        });
        return json({
          ...(state.rows_store ? { delta: true } : {}),
          ok: true,
          order,
          b2b_restock_orders: state.b2b_restock_orders || [],
          skus: state.skus,
        });
      }

      if (pathname === '/api/business/b2b-restock-orders/supplier-action' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const result = await applySupplierB2bActionEdge(user, body);
        return json(result);
      }

      if (pathname === '/api/business/b2b-restock-orders/status' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const orderId = String(body.order_id || body.id || '').trim();
        const rawStatus = String(body.status || '').trim().toUpperCase();
        const allowed: B2bRestockOrderStatus[] = [
          'ORDERED',
          'DISPATCHED',
          'DELIVERED',
          'CANCELLED',
          'PENDING_SUPPLIER',
          'ACCEPTED',
          'DECLINED',
          'COMPLETED',
        ];
        if (!orderId || !allowed.includes(rawStatus as B2bRestockOrderStatus)) {
          return json({ error: 'Valid order_id and status required.' }, 400);
        }
        const nextStatus = rawStatus as B2bRestockOrderStatus;
        const stamp = nowUtcIso();
        const { state, result: updatedOrder } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          const orders = s.b2b_restock_orders || [];
          const idx = orders.findIndex(
            (o) => o.id === orderId || o.po_number === orderId || o.order_code === orderId
          );
          if (idx < 0) throw new EdgeApiError(404, 'B2B restock order not found.');
          const cur = orders[idx];
          if (
            cur.status === 'RECEIVED' ||
            cur.status === 'PARTIALLY_RECEIVED' ||
            cur.status === 'SHORT_DELIVERY_FLAGGED'
          ) {
            throw new EdgeApiError(409, 'Verified order status cannot be reverted.');
          }
          // Explicitly NEVER increments inventory, WAC, or ERP journal on DELIVERED/COMPLETED.
          const updated: B2bRestockOrder = {
            ...cur,
            status: nextStatus,
            ...(nextStatus === 'DELIVERED' || nextStatus === 'COMPLETED'
              ? { delivered_by_wholesaler_at: cur.delivered_by_wholesaler_at || stamp }
              : {}),
            ...(nextStatus === 'COMPLETED' ? { completed_at: stamp } : {}),
            updated_at: stamp,
          };
          orders[idx] = updated;
          s.b2b_restock_orders = orders;
          return { changed: true, result: updated };
        }, undefined, NO_ROWS);
        if (updatedOrder.supplier_business_id) {
          await syncOrderToBuyerAndSupplierEdge(updatedOrder);
        }
        return json({
          ...(state.rows_store ? { delta: true } : {}),
          ok: true,
          order: updatedOrder,
          b2b_restock_orders: state.b2b_restock_orders || [],
          skus: state.skus,
        });
      }

      if (pathname === '/api/business/b2b-restock-orders/receive' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const orderId = String(body.order_id || body.id || '').trim();
        if (!orderId) return json({ error: 'Missing B2B restock order_id.' }, 400);
        const linesRawInput = Array.isArray(body.lines) ? body.lines : [];
        const confirmAll = body.confirm_all === true;
        if (linesRawInput.length === 0 && !confirmAll) {
          return json({ error: 'Submit physical verification lines for received items.' }, 400);
        }
        const receivedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.received_date || ''))
          ? String(body.received_date)
          : todayIso(env);
        const stamp = nowUtcIso();
        const paymentStatus: 'paid' | 'credit' = body.payment_status === 'paid' ? 'paid' : 'credit';
        const orderVatEligible = body.vat_eligible === true;
        const supplierKraPin = String(body.supplier_kra_pin || '').trim().toUpperCase().slice(0, 20) || undefined;
        const etimsCuInvcNo = String(body.etims_cu_invc_no || '').trim().slice(0, 60) || undefined;
        const verifiedBy = String(body.verified_by || user.username).trim().slice(0, 60) || user.username;

        const [policies, overrideRec, staffRows] = await Promise.all([
          getPolicies(env.DB),
          loadVendorOverrideEdge(env.DB, user.uid),
          listShopStaffEdge(env.DB, user.uid),
        ]);
        const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
        const profile = parseVendorProfile(user.vendor_profile);
        await assertAccountingPeriodOpenEdge(env.DB, user.uid, periodYmFromDate(receivedDate));
        const touchedSkuIds = new Set<string>();
        const newSkuIds = new Set<string>();

        const receiveRows: SaleRows = {
          lookup: (s) => {
            const order = (s.b2b_restock_orders || []).find(
              (o) => o.id === orderId || o.po_number === orderId || o.order_code === orderId
            );
            const items = order?.items || [];
            const sent = linesRawInput.map((line) => String((line as Record<string, unknown> | null)?.sku_id || ''));
            return {
              productIds: [...sent, ...items.map((item) => item.sku_id || '')].filter(Boolean),
              productNames: items.map((item) => item.item_name),
            };
          },
        };
        const { state, result: receiveResult } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          touchedSkuIds.clear();
          newSkuIds.clear();
          const entitlements = resolveEffectiveBusinessEntitlements({
            uid: user.uid,
            username: user.username,
            admin: Boolean(user.admin),
            businessType: profile?.business_type,
            storedTier: s.subscription_tier,
            billing: s.subscription_billing,
            paidUntil: resolveVendorPaidUntilEdge(user, s),
            growthTrialStartedAt: profile?.growth_trial_started_at || null,
            growthTrialEndsAt: profile?.growth_trial_ends_at || null,
            etimsEnabled: s.etims_enabled,
            etimsExpiresAt: s.etims_expires_at || null,
            etimsSource: s.etims_source || null,
            etimsOverrideReason: s.etims_override_reason || null,
            pricing,
            override: overrideRec || s.subscription_override || null,
            skuCount: s.rows_store ? s.product_count || 0 : s.skus.length,
            staff: staffRows,
          });
          if (paymentStatus === 'credit' && entitlements.feature_gates.credit_ledger_mode === 'read_only') {
            throw new EdgeApiError(
              402,
              'Supplier credit purchases are locked in Read-Only mode on the Free plan. Select Paid or upgrade your plan.',
              'quota_exceeded'
            );
          }
          const orders = s.b2b_restock_orders || [];
          const orderIdx = orders.findIndex(
            (o) => o.id === orderId || o.po_number === orderId || o.order_code === orderId
          );
          if (orderIdx < 0) throw new EdgeApiError(404, 'B2B restock order not found.');
          const curOrder = orders[orderIdx];
          if (
            curOrder.status === 'RECEIVED' ||
            curOrder.status === 'PARTIALLY_RECEIVED' ||
            curOrder.status === 'SHORT_DELIVERY_FLAGGED'
          ) {
            throw new EdgeApiError(409, `Order ${curOrder.po_number} has already been physically verified.`);
          }
          if (curOrder.status === 'CANCELLED' || curOrder.status === 'DECLINED') {
            throw new EdgeApiError(409, `Order ${curOrder.po_number} is ${curOrder.status.toLowerCase()} and cannot be stocked in.`);
          }

          const effectiveLines =
            linesRawInput.length > 0
              ? linesRawInput
              : curOrder.items.map((item) => ({
                  line_id: item.line_id,
                  sku_id: item.sku_id,
                  actual_qty_received: item.ordered_qty,
                  damaged_short_qty: 0,
                  unit_cost: item.unit_cost,
                  sell_price: item.sell_price,
                }));

          const byLineId = new Map<string, Record<string, unknown>>();
          for (const lr of effectiveLines) {
            if (!lr || typeof lr !== 'object') continue;
            const obj = lr as Record<string, unknown>;
            const lid = String(obj.line_id || '').trim();
            if (lid) byLineId.set(lid, obj);
          }

          const addedRestocks: VendorRestockPurchase[] = [];
          let anyShort = false;
          let totalReceivedQty = 0;
          let totalReceivedKes = 0;
          const updatedItems: B2bRestockOrderItem[] = [];

          for (const item of curOrder.items) {
            const input = byLineId.get(item.line_id) || {};
            const actualQty = Number(
              input.actual_qty_received !== undefined ? input.actual_qty_received : item.ordered_qty
            );
            const damagedQty = Number(input.damaged_short_qty ?? 0);
            const unitCost = Number(input.unit_cost !== undefined ? input.unit_cost : item.unit_cost);
            if (
              !Number.isFinite(actualQty) ||
              actualQty < 0 ||
              !Number.isFinite(damagedQty) ||
              damagedQty < 0 ||
              !Number.isFinite(unitCost) ||
              unitCost < 0
            ) {
              throw new EdgeApiError(400, `Invalid quantity or cost for "${item.item_name}".`);
            }
            const cleanActual = Math.round(actualQty * 1000) / 1000;
            const cleanDamaged = Math.round(damagedQty * 1000) / 1000;
            const cleanCost = Math.round(unitCost * 100) / 100;
            const batchNo = String(input.batch_no || '').trim().slice(0, 48) || undefined;
            const expiryDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.expiry_date || ''))
              ? String(input.expiry_date)
              : undefined;
            const shortNote = String(input.short_delivery_note || '').trim().slice(0, 160) || undefined;
            const isShort = cleanActual < item.ordered_qty || cleanDamaged > 0;
            if (isShort) anyShort = true;
            totalReceivedQty += cleanActual;

            let sku =
              (input.sku_id ? s.skus.find((k) => k.id === String(input.sku_id)) : undefined) ||
              (item.sku_id && item.sku_id !== item.listing_id?.split(':')[1]
                ? s.skus.find((k) => k.id === item.sku_id)
                : undefined) ||
              s.skus.find((k) => k.name.toLowerCase() === item.item_name.toLowerCase());

            const prevUnits = sku ? Math.max(0, Number(sku.units_remaining || 0)) : 0;
            const prevCost = sku ? Math.max(0, Number(sku.cost_price || 0)) : 0;
            const wacAfter =
              cleanActual > 0
                ? computeWeightedAverageCost(prevUnits, prevCost, cleanActual, cleanCost)
                : prevCost;

            if (cleanActual > 0) {
              if (sku) {
                sku.units_remaining = Math.round((prevUnits + cleanActual) * 1000) / 1000;
                if (sku.units_remaining > (sku.initial_stock ?? 0)) sku.initial_stock = sku.units_remaining;
                sku.cost_price = wacAfter;
                if (input.sell_price !== undefined && Number(input.sell_price) >= 0) {
                  sku.sell_price = Number(input.sell_price);
                }
                if (batchNo || expiryDate) {
                  sku.custom_fields = {
                    ...(sku.custom_fields || {}),
                    ...(batchNo ? { batch_no: batchNo } : {}),
                    ...(expiryDate ? { expiry: expiryDate } : {}),
                  };
                }
                sku.updated = stamp;
              } else {
                const newId = randomHex(5);
                try {
                  assertWithinSkuQuota({
                    entitlements,
                    existingCount: s.rows_store ? (s.product_count || 0) + newSkuIds.size : undefined,
                    existingSkuIdsAfterDelete: new Set(s.skus.map((k) => k.id)),
                    incomingUpsertIds: [newId],
                  });
                } catch (err) {
                  if (err instanceof QuotaExceededError) throw new EdgeApiError(402, err.message, 'quota_exceeded');
                  throw err;
                }
                const newSku: VendorSku = {
                  id: newId,
                  sku_code: '', // numbered when the state is saved
                  canonical_key: buildCanonicalProductKey(item.item_name, item.brand, item.unit) || undefined,
                  name: item.item_name,
                  ...(item.brand ? { brand: item.brand } : {}),
                  category: item.category || 'Inventory',
                  unit: item.unit || 'unit(s)',
                  cost_price: wacAfter,
                  sell_price:
                    input.sell_price !== undefined && Number(input.sell_price) >= 0
                      ? Number(input.sell_price)
                      : item.sell_price && item.sell_price >= 0
                        ? item.sell_price
                        : Math.round(cleanCost * 1.2),
                  units_remaining: cleanActual,
                  initial_stock: cleanActual,
                  reorder_level: 5,
                  published: true,
                  ...(batchNo || expiryDate
                    ? {
                        custom_fields: {
                          ...(batchNo ? { batch_no: batchNo } : {}),
                          ...(expiryDate ? { expiry: expiryDate } : {}),
                        },
                      }
                    : {}),
                  updated: stamp,
                };
                s.skus.unshift(newSku);
                sku = newSku;
                newSkuIds.add(newSku.id);
              }
              if (sku) touchedSkuIds.add(sku.id);

              const lineTotal = roundHalfUp2(cleanActual * cleanCost);
              totalReceivedKes = roundHalfUp2(totalReceivedKes + lineTotal);
              const lineVat =
                input.vat_eligible === true || (input.vat_eligible === undefined && orderVatEligible);
              const taxTyCd = input.tax_ty_cd ? normalizeKraTaxType(input.tax_ty_cd, 'B') : undefined;
              const computedInputVat = lineVat
                ? calculateEtimsLineTax({
                    qty: 1,
                    unitPrice: lineTotal,
                    taxTyCd: taxTyCd || 'B',
                    taxInclusive: true,
                  }).taxAmt
                : 0;

              addedRestocks.push({
                id: randomHex(5),
                sku_id: sku?.id,
                item_name: item.item_name,
                supplier: curOrder.supplier_name,
                category: item.category || 'Inventory',
                qty: cleanActual,
                unit_cost: cleanCost,
                total_cost: lineTotal,
                date: receivedDate,
                note:
                  shortNote ||
                  `B2B PO ${curOrder.po_number} verified (${cleanActual}/${item.ordered_qty}${cleanDamaged > 0 ? `, ${cleanDamaged} damaged/short` : ''})`,
                payment_status: paymentStatus,
                paid: paymentStatus !== 'credit',
                expense_mode: 'resale_stock',
                ...(taxTyCd ? { tax_ty_cd: taxTyCd } : {}),
                ...(lineVat ? { vat_eligible: true } : {}),
                ...(computedInputVat > 0 ? { input_vat_amount: computedInputVat } : {}),
                ...(supplierKraPin || curOrder.supplier_kra_pin
                  ? { supplier_kra_pin: supplierKraPin || curOrder.supplier_kra_pin }
                  : {}),
                ...(etimsCuInvcNo || curOrder.etims_cu_invc_no
                  ? { etims_cu_invc_no: etimsCuInvcNo || curOrder.etims_cu_invc_no }
                  : {}),
                b2b_order_id: curOrder.id,
                po_number: curOrder.po_number,
                ordered_qty: item.ordered_qty,
                actual_qty_received: cleanActual,
                damaged_short_qty: cleanDamaged,
                short_delivery_flagged: isShort,
                ...(isShort ? { short_delivery_resolved: false } : {}),
                ...(shortNote ? { short_delivery_note: shortNote } : {}),
                ...(batchNo ? { batch_no: batchNo } : {}),
                ...(expiryDate ? { expiry_date: expiryDate } : {}),
                wac_before: prevCost,
                wac_after: wacAfter,
                verified_by: verifiedBy,
                verified_at: stamp,
              });
            }

            updatedItems.push({
              ...item,
              ...(sku?.id ? { sku_id: sku.id } : {}),
              actual_qty_received: cleanActual,
              damaged_short_qty: cleanDamaged,
              verified_unit_cost: cleanCost,
              ...(batchNo ? { batch_no: batchNo } : {}),
              ...(expiryDate ? { expiry_date: expiryDate } : {}),
              short_delivery_flagged: isShort,
              ...(shortNote ? { short_delivery_note: shortNote } : {}),
              wac_before: prevCost,
              wac_after: wacAfter,
            });
          }

          if (totalReceivedQty <= 0 && !anyShort) {
            throw new EdgeApiError(400, 'Enter actual received or damaged/short quantities before submitting.');
          }

          const nextStatus: B2bRestockOrderStatus = anyShort
            ? totalReceivedQty === 0
              ? 'SHORT_DELIVERY_FLAGGED'
              : 'PARTIALLY_RECEIVED'
            : 'RECEIVED';
          const journalId =
            addedRestocks.length > 0 ? `j_b2b_${curOrder.id.slice(-10)}_${randomHex(3)}` : undefined;
          const updatedOrder: B2bRestockOrder = {
            ...curOrder,
            status: nextStatus,
            payment_status: paymentStatus,
            vat_eligible: orderVatEligible,
            ...(supplierKraPin ? { supplier_kra_pin: supplierKraPin } : {}),
            ...(etimsCuInvcNo ? { etims_cu_invc_no: etimsCuInvcNo } : {}),
            received_verified_at: stamp,
            received_verified_by: verifiedBy,
            short_delivery_flagged: anyShort,
            ...(anyShort ? { supplier_followup_status: 'open' as const } : {}),
            total_received_kes: totalReceivedKes,
            items: updatedItems,
            ...(journalId ? { journal_id: journalId } : {}),
            updated_at: stamp,
          };
          orders[orderIdx] = updatedOrder;
          s.b2b_restock_orders = orders;
          if (addedRestocks.length > 0) {
            s.restocks = [...addedRestocks, ...s.restocks];
          }
          return { changed: true, result: { updatedOrder, addedRestocks, journalId } };
        }, undefined, receiveRows);

        if (touchedSkuIds.size > 0) {
          if (newSkuIds.size > 0) {
            await upsertVendorQuotaSnapshotEdge(env.DB, user.uid, {
              skuCount: state.rows_store ? state.product_count || 0 : state.skus.length,
            });
          }
          await syncTouchedVendorListingsEdge(
            env.DB,
            user,
            state.skus,
            touchedSkuIds,
            true,
            newSkuIds.size > 0
          );
        }
        if (receiveResult.updatedOrder.supplier_business_id) {
          await syncOrderToBuyerAndSupplierEdge(receiveResult.updatedOrder);
        }
        let postedJournal: JournalEntryRecord | null = null;
        if (receiveResult.addedRestocks.length > 0 && receiveResult.journalId) {
          const coa = await ensureBusinessCoaSeededEdge(env.DB, user.uid, profile?.business_type);
          postedJournal = buildJournalForRestocksAndExpenses({
            journalId: receiveResult.journalId,
            businessId: user.uid,
            entryDate: receivedDate,
            restocks: receiveResult.addedRestocks,
            createdBy: verifiedBy,
            coa,
          });
          await postBalancedJournalEdge(env.DB, postedJournal, coa);
        }
        return json({
          ...(state.rows_store ? { delta: true } : {}),
          ok: true,
          order: receiveResult.updatedOrder,
          b2b_restock_orders: state.b2b_restock_orders || [],
          skus: state.skus,
          restocks: state.restocks,
          journal: postedJournal,
        });
      }

      if (pathname === '/api/business/b2b-restock-orders/followup' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const orderId = String(body.order_id || body.id || '').trim();
        if (!orderId) return json({ error: 'Missing order_id.' }, 400);
        const note = String(body.note || 'Supplier follow-up resolved').trim().slice(0, 200);
        const stamp = nowUtcIso();
        const { state, result: updatedOrder } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          const orders = s.b2b_restock_orders || [];
          const idx = orders.findIndex(
            (o) => o.id === orderId || o.po_number === orderId || o.order_code === orderId
          );
          if (idx < 0) throw new EdgeApiError(404, 'B2B restock order not found.');
          orders[idx] = {
            ...orders[idx],
            status: 'RECEIVED',
            short_delivery_resolved: true,
            supplier_followup_status: 'resolved',
            supplier_followup_note: note,
            updated_at: stamp,
          };
          s.b2b_restock_orders = orders;
          for (const r of s.restocks) {
            if (r.b2b_order_id === orders[idx].id) r.short_delivery_resolved = true;
          }
          return { changed: true, result: orders[idx] };
        }, undefined, NO_ROWS);
        if (updatedOrder.supplier_business_id) {
          await syncOrderToBuyerAndSupplierEdge(updatedOrder);
        }
        return json({
          ok: true,
          order: updatedOrder,
          b2b_restock_orders: state.b2b_restock_orders || [],
          restocks: state.restocks,
        });
      }

      if (pathname === '/api/business/sales' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'sales.create', typeof body.branch_id === 'string' ? body.branch_id : 'main');
        const { user } = await requireSession(request, env, body);
        const saleStaffActor = await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const itemsRaw = body.items;
        if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
          return json({ error: 'Select at least one SKU sale' }, 400);
        }
        const loyaltyCustomerId =
          typeof body.loyalty_customer_id === 'string'
            ? body.loyalty_customer_id.trim().slice(0, 64)
            : '';
        if (loyaltyCustomerId) {
          const loyaltyCustRow = await env.DB
            .prepare('SELECT id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(user.uid, loyaltyCustomerId)
            .first<{ id: string }>();
          if (!loyaltyCustRow) {
            return json({ error: 'Selected loyalty customer was not found for this business.' }, 404);
          }
        }
        const cleanDate = String(body.date || todayIso(env)).slice(0, 10) || todayIso(env);
        const stamp = nowUtcIso();
        let requestedReceiptId = '';
        let requestedSaleUuid = '';
        for (const raw of itemsRaw) {
          if (raw && typeof raw === 'object') {
            const rid = (raw as Record<string, unknown>).receipt_id;
            const suid = (raw as Record<string, unknown>).sale_uuid;
            if (!requestedReceiptId && typeof rid === 'string' && rid.trim()) {
              requestedReceiptId = rid.trim().slice(0, 48);
            }
            if (!requestedSaleUuid && typeof suid === 'string' && suid.trim()) {
              requestedSaleUuid = suid.trim().slice(0, 64);
            }
          }
        }
        // Pre-reserve KRA invoice number outside CAS retry loop only if shop has eTIMS auto-fiscalize enabled
        const preSnapshot = await loadVendorStateWithVersion(env.DB, user.uid);
        const preState = preSnapshot.state;
        let saleRows: SaleRows | undefined;
        if (preState.rows_store) {
          const lines = itemsRaw.filter((raw): raw is Record<string, unknown> => Boolean(raw) && typeof raw === 'object');
          const lookup: SaleLookup = {
            productIds: lines.map((line) => String(line.sku_id || '').trim()).filter(Boolean),
            saleUuid: requestedSaleUuid || undefined,
            receiptId: requestedReceiptId || undefined,
            paymentRefs: lines
              .flatMap((line) => [line.c2b_trans_id, line.payment_reference])
              .map((value) => String(value || '').trim().toUpperCase().slice(0, 64))
              .filter(Boolean),
          };
          saleRows = { lookup, initial: await readSaleContext(env.DB, user.uid, lookup) };
          hydrateSaleRows(preState, saleRows.initial!);
        }
        const preCfg = sanitizePublicEtimsConfig(
          preState.etims_config,
          Boolean(preState.etims_cmc_enc),
          preState.etims_cmc_masked || undefined
        );
        const preIdempotentMatch =
          (requestedSaleUuid && preState.sales.find((s) => s.sale_uuid === requestedSaleUuid)) ||
          (requestedReceiptId && preState.sales.find((s) => s.receipt_id === requestedReceiptId)) ||
          null;
        if (preIdempotentMatch) {
          return json({
            ...(saleRows ? { delta: true } : {}),
            skus: preState.skus,
            sales: saleRows
              ? preState.sales.filter((s) => s.receipt_id === preIdempotentMatch.receipt_id)
              : preState.sales,
            receipt_id: preIdempotentMatch.receipt_id || requestedReceiptId,
            etims_config: preCfg,
            etims_queue: preState.etims_queue || [],
            mpesa_c2b_pool: (preState.mpesa_c2b_pool || []).slice(0, 40),
            idempotent_replay: true,
          });
        }
        let preCatalogTotalMinor = 0;
        let preSaleTotalMinor = 0;
        let preDiscountMinor = 0;
        let firstCashierId = '';
        for (const raw of itemsRaw) {
          if (!raw || typeof raw !== 'object') continue;
          const r = raw as Record<string, unknown>;
          const sku = preState.skus.find((k) => k.id === String(r.sku_id || '').trim());
          if (!sku) continue;
          const qty = Math.max(0, Number(r.qty ?? 0));
          const unitPrice =
            r.unit_price !== undefined && Number(r.unit_price) >= 0
              ? Number(r.unit_price)
              : sku.sell_price;
          const catalogUnitPrice =
            r.catalog_unit_price !== undefined && Number(r.catalog_unit_price) >= 0
              ? Number(r.catalog_unit_price)
              : sku.sell_price;
          const preTaxTyCd = r.tax_ty_cd
            ? normalizeKraTaxType(
                r.tax_ty_cd,
                effectiveTaxTypeForSku(sku, preCfg.tax_regime, preCfg.default_tax_ty_cd, preCfg, cleanDate)
              )
            : effectiveTaxTypeForSku(sku, preCfg.tax_regime, preCfg.default_tax_ty_cd, preCfg, cleanDate);
          const preTaxCalc =
            preCfg.prices_tax_inclusive === false
              ? calculateEtimsLineTax({
                  qty,
                  unitPrice,
                  taxTyCd: preTaxTyCd,
                  taxInclusive: false,
                })
              : null;
          const lineTotalMinor = kesToMinor(
            preTaxCalc ? preTaxCalc.totAmt : roundHalfUp2(qty * unitPrice)
          );
          const lineCatalogMinor = kesToMinor(roundHalfUp2(qty * catalogUnitPrice));
          const lineDiscMinor =
            r.discount_amount !== undefined && Number(r.discount_amount) >= 0
              ? kesToMinor(Number(r.discount_amount))
              : Math.max(0, lineCatalogMinor - lineTotalMinor);
          preSaleTotalMinor += lineTotalMinor;
          preCatalogTotalMinor += Math.max(lineTotalMinor, lineCatalogMinor);
          preDiscountMinor += lineDiscMinor;
          if (!firstCashierId && typeof r.cashier_id === 'string' && r.cashier_id.trim()) {
            firstCashierId = r.cashier_id.trim().slice(0, 64);
          }
        }
        const preDiscountBps =
          preCatalogTotalMinor > 0
            ? Math.round((preDiscountMinor * 10000) / preCatalogTotalMinor)
            : 0;
        const saleBranchId =
          typeof body.branch_id === 'string' && body.branch_id.trim()
            ? body.branch_id.trim().slice(0, 48)
            : 'main';
        const saleActorUid =
          saleStaffActor.staffId ||
          firstCashierId ||
          saleStaffActor.actorUid;
        const saleActorRole = saleStaffActor.actorRole;
        const saleApprovalId =
          typeof body.approval_id === 'string' ? body.approval_id : undefined;

        // Both POS governance flows use the same tenant rule snapshot. Load/seed once
        // per sale request, then evaluate the discount and sale flows independently.
        const saleBusinessRules = await ensureBusinessRulesSeeded(env.DB, user.uid);

        if (preDiscountMinor > 0) {
          const discRule = await enforceRules({
            db: env.DB,
            businessId: user.uid,
            branchId: saleBranchId,
            flow: 'pos_discount',
            asOfDate: cleanDate,
            actorUid: saleActorUid,
            actorName: user.username,
            actorRole: saleActorRole,
            metrics: {
              discount_pct_bps: preDiscountBps,
              discount_amount_minor: preDiscountMinor,
              sale_total_minor: preSaleTotalMinor,
            },
            entityType: 'pos_discount',
            entityId: requestedReceiptId || requestedSaleUuid || 'pos_cart',
            summary: `POS discount ${(preDiscountBps / 100).toFixed(1)}% (KES ${(preDiscountMinor / 100).toFixed(2)})`,
            amountMinor: preDiscountMinor,
            payload: {
              receipt_id: requestedReceiptId || null,
              sale_uuid: requestedSaleUuid || null,
              discount_pct_bps: preDiscountBps,
            },
            approvalId: saleApprovalId,
            rules: saleBusinessRules,
          });
          if (!discRule.allowed) {
            return json(
              {
                error: discRule.message || 'POS discount blocked or requires approval.',
                code: discRule.code || 'APPROVAL_REQUIRED',
                approval: discRule.approval || null,
                outcome: discRule.outcome,
              },
              discRule.status || 409
            );
          }
        }

        const saleRule = await enforceRules({
          db: env.DB,
          businessId: user.uid,
          branchId: saleBranchId,
          flow: 'pos_sale',
          asOfDate: cleanDate,
          actorUid: saleActorUid,
          actorName: user.username,
          actorRole: saleActorRole,
          metrics: {
            sale_total_minor: preSaleTotalMinor,
            discount_pct_bps: preDiscountBps,
          },
          entityType: 'pos_sale',
          entityId: requestedReceiptId || requestedSaleUuid || 'pos_cart',
          summary: `POS sale KES ${(preSaleTotalMinor / 100).toFixed(2)}`,
          amountMinor: preSaleTotalMinor,
          payload: {
            receipt_id: requestedReceiptId || null,
            item_count: itemsRaw.length,
          },
          approvalId: saleApprovalId,
          rules: saleBusinessRules,
        });
        if (!saleRule.allowed) {
          return json(
            {
              error: saleRule.message || 'POS sale blocked or requires approval.',
              code: saleRule.code || 'APPROVAL_REQUIRED',
              approval: saleRule.approval || null,
              outcome: saleRule.outcome,
            },
            saleRule.status || 409
          );
        }

        const wantsAutoFiscalize =
          preCfg.mode !== 'disabled' &&
          Boolean(preCfg.auto_fiscalize_pos) &&
          Boolean(preCfg.tin) &&
          itemsRaw.some((raw) => raw && typeof raw === 'object' && (raw as Record<string, unknown>).auto_fiscalize !== false);
        const reservedInvcNo = wantsAutoFiscalize
          ? await nextEtimsInvcNoEdge(env.DB, user.uid, preCfg.last_invc_no)
          : null;
        // Credit entitlement data is only needed for an unpaid credit sale. Ordinary cash,
        // card, M-Pesa and other non-credit POS checkouts must not read platform pricing,
        // subscription overrides or the full staff roster.
        const hasUnpaidCreditLine = itemsRaw.some((raw) => {
          if (!raw || typeof raw !== 'object') return false;
          const line = raw as Record<string, unknown>;
          const paymentMethod = sanitizeSalePaymentMethod(line.payment_method, 'cash');
          return paymentMethod === 'credit' && (line.paid === undefined || !Boolean(line.paid));
        });
        const creditEntitlementContext = hasUnpaidCreditLine
          ? await Promise.all([
              getPolicies(env.DB),
              loadVendorOverrideEdge(env.DB, user.uid),
              listShopStaffEdge(env.DB, user.uid),
            ]).then(([policies, override, staff]) => ({
              pricing: normalizePlatformPricing(policies.pricing, policies.updated),
              override,
              staff,
            }))
          : null;

        await assertAccountingPeriodOpenEdge(env.DB, user.uid, periodYmFromDate(cleanDate));
        const touchedSkuIds = new Set<string>();
        // Selling below list price needs a supervisor, where the business has turned that on.
        if (saleStaffActor.staffId) {
          const priced = (itemsRaw as Record<string, unknown>[]).flatMap((r) => {
            const sku = preState.skus.find((k) => k.id === String(r?.sku_id || '').trim());
            if (!sku || r.unit_price === undefined) return [];
            return [{ skuId: sku.id, qty: Math.max(0, Number(r.qty ?? 0)), unitPrice: Number(r.unit_price), sellPrice: sku.sell_price, promoPrice: sku.promo_price }];
          });
          const belowMinor = await belowListMinor(env.DB, user.uid, priced);
          if (belowMinor > 0) {
            const refusal = await checkTillApproval(env.DB, {
              businessId: user.uid,
              action: 'price_override',
              staffId: saleStaffActor.staffId,
              role: saleStaffActor.actorRole,
              amountMinor: belowMinor,
              terminalId: body.terminal_id,
              grantId: body.approval_grant_id,
            });
            if (refusal) return json(refusal, 403);
          }
        }

        const { state: committedState, result: commitMeta, version: committedVersion } = await mutateVendorStateEdge(
          env.DB,
          user.uid,
          (s) => {
            touchedSkuIds.clear();
            const cfg = sanitizePublicEtimsConfig(
              s.etims_config,
              Boolean(s.etims_cmc_enc),
              s.etims_cmc_masked || undefined
            );
            const casIdempotentMatch =
              (requestedSaleUuid && s.sales.find((row) => row.sale_uuid === requestedSaleUuid)) ||
              (requestedReceiptId && s.sales.find((row) => row.receipt_id === requestedReceiptId)) ||
              null;
            if (casIdempotentMatch) {
              return {
                changed: false,
                result: {
                  idempotentReplay: true,
                  batchReceiptId: casIdempotentMatch.receipt_id || requestedReceiptId,
                  batchReceiptNo: casIdempotentMatch.receipt_no || '',
                  addedSales: [] as VendorSale[],
                  pendingQueueItem: null as EtimsQueueItem | null,
                  cfg,
                  incomingAudit: [] as PosAuditEvent[],
                },
              };
            }
            const added: VendorSale[] = [];
            const etimsLines: Array<{ sku: VendorSku; qty: number; unitPrice: number; taxTyCd: KraTaxTypeCode }> = [];
            let batchReceiptId = requestedReceiptId || `rcpt_${randomHex(5)}`;
            let batchReceiptNo = `MZ-${cleanDate.replace(/-/g, '')}-${randomHex(2).toUpperCase()}`;
            let batchPm: SalePaymentMethod = 'cash';
            let batchCustName: string | undefined;
            let batchCustPhone: string | undefined;
            let batchCustPin: string | undefined;
            let batchCashierName: string | undefined;
            let batchPaymentRef: string | undefined;
            let batchC2bTransId: string | undefined;
            let batchCreditDueDate: string | undefined;
            let batchCreditPaid = false;
            let shouldAutoFiscalize = false;
            let sumSplitCash = 0;
            let sumSplitMpesa = 0;
            let sumSplitCard = 0;
            let sumSplitWallet = 0;
            let sumSplitBank = 0;

            const sellerProfile = parseVendorProfile(user.vendor_profile);
            const stockDisplayMode = sellerProfile?.stock_display_mode === 'relative' ? 'relative' : 'exact';
            for (const raw of itemsRaw) {
              if (!raw || typeof raw !== 'object') continue;
              const r = raw as Record<string, unknown>;
              const skuId = String(r.sku_id || '').trim();
              const sku = s.skus.find((k) => k.id === skuId);
              if (!sku) throw new EdgeApiError(404, 'Selected SKU not found');
              const qty = Number(r.qty ?? 0);
              if (!Number.isFinite(qty) || qty <= 0) {
                throw new EdgeApiError(400, `Quantity must be above 0 for "${sku.name}"`);
              }
              const unitPrice =
                r.unit_price !== undefined && Number(r.unit_price) >= 0 ? Number(r.unit_price) : sku.sell_price;
              const prevUnits = sku.units_remaining;
              sku.units_remaining = Math.max(0, Math.round((sku.units_remaining - qty) * 1000) / 1000);
              sku.updated = stamp;
              const safetyBuf =
                sku.stock_safety_buffer !== undefined
                  ? sku.stock_safety_buffer
                  : sellerProfile?.stock_safety_buffer ?? 0;
              if (!shouldSkipRelativeListingWrite(prevUnits, sku.units_remaining, sku.reorder_level, safetyBuf, stockDisplayMode)) {
                touchedSkuIds.add(sku.id);
              }

              if (typeof r.receipt_id === 'string' && r.receipt_id.trim()) {
                batchReceiptId = r.receipt_id.trim().slice(0, 48);
              }
              if (typeof r.receipt_no === 'string' && r.receipt_no.trim()) {
                batchReceiptNo = r.receipt_no.trim().slice(0, 48);
              }

              const resolvedTax = effectiveTaxTypeForSku(sku, cfg.tax_regime, cfg.default_tax_ty_cd, cfg, cleanDate);
              const taxTyCd = r.tax_ty_cd
                ? normalizeKraTaxType(r.tax_ty_cd, resolvedTax)
                : resolvedTax;
              const taxCalc = calculateEtimsLineTax({
                qty,
                unitPrice,
                taxTyCd,
                taxInclusive: cfg.prices_tax_inclusive,
              });

              const total = cfg.prices_tax_inclusive === false ? taxCalc.totAmt : roundHalfUp2(qty * unitPrice);
              const cogs = roundHalfUp2(qty * sku.cost_price);
              const pm = sanitizeSalePaymentMethod(r.payment_method, 'cash');
              batchPm = pm;

              const custPinRaw = String(r.customer_kra_pin || '').trim().toUpperCase().slice(0, 20);
              if (custPinRaw && !isValidKraPin(custPinRaw)) {
                throw new EdgeApiError(
                  400,
                  'Customer KRA PIN must follow Kenyan PIN format (e.g. A001234567Z or P051234567A)'
                );
              }
              const custName = String(r.customer_name || '').trim().slice(0, 60) || undefined;
              const custPhone = String(r.customer_phone || '').trim().slice(0, 24) || undefined;
              const rawDue = String(r.credit_due_date || '').trim();
              const creditDueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDue) ? rawDue : undefined;
              const cashierName = typeof r.cashier_name === 'string' ? r.cashier_name.slice(0, 60) : undefined;
              if (custName) batchCustName = custName;
              if (custPhone) batchCustPhone = custPhone;
              if (custPinRaw) batchCustPin = custPinRaw;
              if (creditDueDate) batchCreditDueDate = creditDueDate;
              if (cashierName) batchCashierName = cashierName;

              etimsLines.push({ sku, qty, unitPrice, taxTyCd });
              if (r.auto_fiscalize !== false && cfg.mode !== 'disabled' && cfg.auto_fiscalize_pos && cfg.tin) {
                shouldAutoFiscalize = true;
              }

              const paymentProvider = String(r.payment_provider || '').trim().slice(0, 64) || undefined;
              const paymentReference = String(r.payment_reference || '').trim().toUpperCase().slice(0, 64) || undefined;
              const c2bTransId = String(r.c2b_trans_id || '').trim().toUpperCase().slice(0, 40) || undefined;
              const captureMode: SaleCaptureMode = sanitizeCaptureMode(r.capture_mode, 'MANUAL');
              const bankRail = sanitizeBankTransferRail(r.bank_rail);
              const bankAccountId = String(r.bank_account_id || '').trim().slice(0, 48) || undefined;
              const rawSettlement = sanitizeBankSettlementStatus(r.settlement_status);
              // Bank transfers require an explicit reconciliation action. Never trust
              // a settlement flag supplied by the browser or the selected bank rail.
              const settlementStatus: BankSettlementStatus | undefined =
                pm === 'bank_transfer' || (pm === 'split' && Number(r.bank_amount || 0) > 0.01)
                  ? 'pending_clearance'
                  : rawSettlement;
              if (paymentReference) batchPaymentRef = paymentReference;
              if (c2bTransId) batchC2bTransId = c2bTransId;

              const cashAmt =
                r.cash_amount !== undefined && Number.isFinite(Number(r.cash_amount))
                  ? Number(r.cash_amount)
                  : pm === 'cash'
                    ? total
                    : 0;
              const mpesaAmt =
                r.mpesa_amount !== undefined && Number.isFinite(Number(r.mpesa_amount))
                  ? Number(r.mpesa_amount)
                  : pm === 'mpesa'
                    ? total
                    : 0;
              const cardAmt =
                r.card_amount !== undefined && Number.isFinite(Number(r.card_amount))
                  ? Number(r.card_amount)
                  : pm === 'card'
                    ? total
                    : 0;
              const walletAmt =
                r.wallet_amount !== undefined && Number.isFinite(Number(r.wallet_amount))
                  ? Number(r.wallet_amount)
                  : pm === 'wallet_qr'
                    ? total
                    : 0;
              const bankAmt =
                r.bank_amount !== undefined && Number.isFinite(Number(r.bank_amount))
                  ? Number(r.bank_amount)
                  : pm === 'bank_transfer'
                    ? total
                    : 0;

              sumSplitCash += cashAmt;
              sumSplitMpesa += mpesaAmt;
              sumSplitCard += cardAmt;
              sumSplitWallet += walletAmt;
              sumSplitBank += bankAmt;

              const requiresBankClearance =
                pm === 'bank_transfer' || (pm === 'split' && bankAmt > 0.01);
              const isPaidLine = requiresBankClearance
                ? false
                : r.paid === undefined ? pm !== 'credit' : Boolean(r.paid);
              if (pm === 'credit' && isPaidLine) {
                throw new EdgeApiError(
                  409,
                  'Select the payment method used to settle this sale instead of marking a credit sale as paid.',
                  'PAYMENT_CONFIRMATION_REQUIRED'
                );
              }
              if (pm === 'credit' && isPaidLine) batchCreditPaid = true;

              const catalogUnitPrice =
                r.catalog_unit_price !== undefined && Number(r.catalog_unit_price) >= 0
                  ? Number(r.catalog_unit_price)
                  : sku.sell_price;
              const rawDiscount =
                r.discount_amount !== undefined && Number(r.discount_amount) >= 0
                  ? roundHalfUp2(Number(r.discount_amount))
                  : catalogUnitPrice > unitPrice
                    ? roundHalfUp2((catalogUnitPrice - unitPrice) * qty)
                    : 0;
              const activeOpenShift = (s.shifts || []).find((sh) => sh.status === 'OPEN');
              const rowShiftId =
                typeof r.shift_id === 'string' && r.shift_id.trim()
                  ? r.shift_id.trim().slice(0, 48)
                  : activeOpenShift?.id;

              added.push({
                id: randomHex(5),
                receipt_id: batchReceiptId,
                receipt_no: batchReceiptNo,
                sku_id: sku.id,
                sku_name: sku.name,
                ...(sku.image_url ? { image_url: sku.image_url } : {}),
                qty,
                unit_price: unitPrice,
                catalog_unit_price: catalogUnitPrice,
                ...(rawDiscount > 0 ? { discount_amount: rawDiscount } : {}),
                cost_price: sku.cost_price,
                total,
                profit: roundHalfUp2(total - cogs),
                channel: 'manual',
                date: String(r.date || cleanDate).slice(0, 10),
                created_at: stamp,
                ...(rowShiftId ? { shift_id: rowShiftId } : {}),
                note: String(r.note || '').trim().slice(0, 160) || undefined,
                payment_method: pm,
                capture_mode: captureMode,
                ...(c2bTransId ? { c2b_trans_id: c2bTransId } : {}),
                cash_amount: cashAmt,
                mpesa_amount: mpesaAmt,
                card_amount: cardAmt,
                wallet_amount: walletAmt,
                bank_amount: bankAmt,
                ...(paymentProvider ? { payment_provider: paymentProvider } : {}),
                ...(paymentReference ? { payment_reference: paymentReference } : {}),
                ...(bankRail ? { bank_rail: bankRail } : {}),
                ...(bankAccountId ? { bank_account_id: bankAccountId } : {}),
                ...(settlementStatus ? { settlement_status: settlementStatus } : {}),
                customer_name: custName,
                ...(custPhone ? { customer_phone: custPhone } : {}),
                ...(custPinRaw ? { customer_kra_pin: custPinRaw } : {}),
                ...(creditDueDate ? { credit_due_date: creditDueDate } : {}),
                paid: isPaidLine,
                ...(pm === 'credit' && isPaidLine ? { credit_paid_amount: total, credit_settled_at: stamp } : {}),
                cashier_id: typeof r.cashier_id === 'string' ? r.cashier_id.slice(0, 40) : undefined,
                cashier_name: cashierName,
                tax_ty_cd: taxTyCd,
                taxable_amount: taxCalc.taxblAmt,
                tax_amount: taxCalc.taxAmt,
                ...(requestedSaleUuid ? { sale_uuid: requestedSaleUuid } : {}),
                rcpt_ty_cd: 'S',
              });
            }

            // A payment reference or client-supplied settlement flag is not proof of payment.
            // Resolve every non-cash tender against server-side payment records before
            // committing stock, sales, journals, or a receipt.
            const stkCheckoutId = String(itemsRaw
              .map((raw) => raw && typeof raw === 'object' ? String((raw as Record<string, unknown>).stk_checkout_request_id || '') : '')
              .find(Boolean) || '').trim();
            const cardAttemptId = String(itemsRaw
              .map((raw) => raw && typeof raw === 'object' ? String((raw as Record<string, unknown>).card_attempt_id || '') : '')
              .find(Boolean) || '').trim();
            const confirmationError = () =>
              new EdgeApiError(409, 'Payment confirmation is required before this sale can be completed.', 'PAYMENT_CONFIRMATION_REQUIRED');
            const saleAmount = added.reduce((total, row) => total + Number(row.total || 0), 0);
            if (batchPm === 'cash' && sumSplitCash < saleAmount - 0.01) {
              throw new EdgeApiError(400, 'Cash received must cover the sale total.');
            }
            if (batchPm === 'split') {
              const splitTenderTotal = sumSplitCash + sumSplitMpesa + sumSplitCard + sumSplitWallet + sumSplitBank;
              if (splitTenderTotal < saleAmount - 2.01) {
                throw new EdgeApiError(400, 'Split payment amounts do not cover the sale total.');
              }
              if (sumSplitCash <= 0.01 && splitTenderTotal > saleAmount + 2.01) {
                throw new EdgeApiError(400, 'Split payment amounts exceed the sale total.');
              }
            }

            const c2bExpectedAmount =
              batchPm === 'wallet_qr' ? sumSplitWallet :
              batchPm === 'split' ? sumSplitWallet + (stkCheckoutId ? 0 : sumSplitMpesa) :
              sumSplitMpesa;
            const expectedC2bShortcodes = new Set(
              [s.daraja_config?.shortcode, s.daraja_config?.store_shortcode, sellerProfile?.mpesa_till_or_paybill]
                .map((value) => String(value || '').trim())
                .filter(Boolean)
            );
            const c2bMatch = batchC2bTransId && c2bExpectedAmount > 0.01 && expectedC2bShortcodes.size > 0
              ? (s.mpesa_c2b_pool || []).find((tx) =>
                  tx.trans_id === batchC2bTransId &&
                  expectedC2bShortcodes.has(String(tx.short_code || '').trim()) &&
                  tx.status === 'UNCLAIMED' &&
                  Math.abs(Number(tx.amount || 0) - c2bExpectedAmount) <= 0.01
                )
              : undefined;
            const stkMatch = stkCheckoutId && sumSplitMpesa > 0.01
              ? (s.pos_stk_attempts || []).find((attempt) =>
                  attempt.checkout_request_id === stkCheckoutId &&
                  attempt.owner_uid === user.uid &&
                  attempt.status === 'completed' &&
                  !attempt.claimed_receipt_id &&
                  Boolean(attempt.mpesa_receipt) &&
                  attempt.mpesa_receipt?.toUpperCase() === batchPaymentRef &&
                  Math.abs(Number(attempt.amount || 0) - sumSplitMpesa) <= 0.01
                )
              : undefined;

            if (batchPm === 'mpesa' && !c2bMatch && !stkMatch) throw confirmationError();
            if (batchPm === 'wallet_qr' && !c2bMatch) throw confirmationError();
            if (batchPm === 'split') {
              if (sumSplitMpesa > 0.01 && !stkMatch && !c2bMatch) throw confirmationError();
              if (sumSplitWallet > 0.01 && !c2bMatch) throw confirmationError();
            }

            if (batchPm === 'card' || (batchPm === 'split' && sumSplitCard > 0.01)) {
              const cardMatch = cardAttemptId
                ? (s.pos_card_attempts || []).find((attempt) =>
                    attempt.attempt_id === cardAttemptId &&
                    attempt.owner_uid === user.uid &&
                    attempt.status === 'APPROVED' &&
                    !attempt.claimed_receipt_id &&
                    Math.abs(Number(attempt.amount || 0) - sumSplitCard) <= 0.01
                  )
                : undefined;
              if (!cardMatch) throw confirmationError();
              cardMatch.claimed_receipt_id = batchReceiptId;
            }
            if (stkMatch) {
              stkMatch.claimed_receipt_id = batchReceiptId;
            }

            // Bank-funded sales are recorded for reconciliation, but remain unpaid
            // and cannot produce a receipt until an authorized clearance action.
            if (batchPm === 'credit') {
              if (!batchCustName) {
                throw new EdgeApiError(400, 'Customer name is required for Credit (Accounts Receivable) sales');
              }
              if (!batchCreditPaid && !batchCreditDueDate) {
                throw new EdgeApiError(400, 'Select a payment due date for unpaid Credit sales');
              }
              if (!batchCreditPaid) {
                const profForSale = parseVendorProfile(user.vendor_profile);
                const ent = resolveEffectiveBusinessEntitlements({
                  uid: user.uid,
                  username: user.username,
                  admin: Boolean(user.admin),
                  businessType: profForSale?.business_type,
                  storedTier: s.subscription_tier,
                  billing: s.subscription_billing,
                  paidUntil: resolveVendorPaidUntilEdge(user, s),
                  growthTrialStartedAt: profForSale?.growth_trial_started_at || null,
                  growthTrialEndsAt: profForSale?.growth_trial_ends_at || null,
                  etimsEnabled: s.etims_enabled,
                  etimsExpiresAt: s.etims_expires_at || null,
                  etimsSource: s.etims_source || null,
                  etimsOverrideReason: s.etims_override_reason || null,
                  pricing: creditEntitlementContext!.pricing,
                  override: creditEntitlementContext!.override || s.subscription_override || null,
                  // In row mode this is only the products sold; it does not affect the credit gate.
                  skuCount: s.skus.length,
                  staff: creditEntitlementContext!.staff,
                });
                if (ent.feature_gates.credit_ledger_mode === 'read_only') {
                  throw new EdgeApiError(
                    402,
                    'New Deni/Credit sales are locked in Read-Only mode on the Free plan. Existing credit repayments remain enabled; manage your plan on Maze Web.',
                    'quota_exceeded'
                  );
                }
              }
            }

            const lockRef = batchC2bTransId || batchPaymentRef;
            if (
              lockRef &&
              (batchPm === 'mpesa' ||
                batchPm === 'wallet_qr' ||
                batchPm === 'card' ||
                batchPm === 'split')
            ) {
              const claimedC2b = (s.mpesa_c2b_pool || []).find(
                (tx) => tx.trans_id === lockRef && tx.status === 'CLAIMED' && tx.claimed_receipt_id !== batchReceiptId
              );
              if (claimedC2b) {
                throw new EdgeApiError(
                  409,
                  `Transaction ${lockRef} was already claimed by receipt ${claimedC2b.claimed_receipt_id || 'earlier checkout'}.`
                );
              }
              const dupSale = findDuplicatePaymentReference(s.sales, lockRef, batchReceiptId, batchPm);
              if (dupSale) {
                throw new EdgeApiError(
                  409,
                  `Payment reference ${lockRef} has already been recorded on receipt ${dupSale.receipt_no || dupSale.receipt_id || dupSale.id}.`
                );
              }
            }

            const c2bNeedle = batchC2bTransId || batchPaymentRef;
            if (c2bNeedle && Array.isArray(s.mpesa_c2b_pool)) {
              const poolTx = s.mpesa_c2b_pool.find(
                (tx) => tx.trans_id === c2bNeedle && tx.status === 'UNCLAIMED'
              );
              if (poolTx) {
                poolTx.status = 'CLAIMED';
                poolTx.claimed_receipt_id = batchReceiptId;
                poolTx.claimed_sale_id = added[0]?.id;
                for (const row of added) {
                  if (!row.c2b_trans_id) row.c2b_trans_id = poolTx.trans_id;
                }
              }
            }

            let pendingQueueItem: EtimsQueueItem | null = null;
            if (shouldAutoFiscalize && cfg.mode !== 'disabled' && cfg.tin) {
              const nextInvcNo = reservedInvcNo || Math.max(1, Number(cfg.last_invc_no || 0) + 1);
              cfg.last_invc_no = Math.max(Number(cfg.last_invc_no || 0), nextInvcNo);
              s.etims_config = cfg;

              const resolvedPmtTyCd =
                batchPm === 'split'
                  ? resolveSplitPrimaryKraCode({
                      cash: sumSplitCash,
                      mpesa: sumSplitMpesa,
                      card: sumSplitCard,
                      wallet: sumSplitWallet,
                      bank: sumSplitBank,
                    })
                  : mapPaymentMethodToKraCode(batchPm);

              const { payload: etimsPayload, totals: etimsTotals } = buildSaveTrnsSalesOsdcPayload({
                tin: cfg.tin,
                bhfId: cfg.bhf_id,
                invcNo: nextInvcNo,
                rcptTyCd: 'S',
                paymentMethod: batchPm,
                salesDateIso: cleanDate,
                customerName: batchCustName,
                customerKraPin: batchCustPin,
                cashierName: batchCashierName,
                taxInclusive: cfg.prices_tax_inclusive,
                lines: etimsLines,
              });
              etimsPayload.pmtTyCd = resolvedPmtTyCd;

              const initMeta: EtimsReceiptMetadata = {
                receipt_id: batchReceiptId,
                receipt_no: batchReceiptNo,
                mode: cfg.mode,
                env: cfg.env,
                status: cfg.mode === 'vscu' ? 'vscu_queued' : 'pending_oscu',
                queued_offline: true,
                tin: cfg.tin,
                bhf_id: cfg.bhf_id,
                invc_no: nextInvcNo,
                rcpt_ty_cd: 'S',
                pmt_ty_cd: resolvedPmtTyCd,
                tot_taxbl_amt: etimsTotals.totTaxblAmt,
                tot_tax_amt: etimsTotals.totTaxAmt,
                tot_amt: etimsTotals.totAmt,
                error_message:
                  cfg.mode === 'vscu' ? 'Queued for local VSCU signing daemon' : 'Pending KRA OSCU transmission',
              };
              for (const row of added) {
                row.etims = { ...initMeta };
              }
              pendingQueueItem = {
                id: `eq_${randomHex(5)}`,
                receipt_id: batchReceiptId,
                receipt_no: batchReceiptNo,
                invc_no: nextInvcNo,
                rcpt_ty_cd: 'S',
                mode: cfg.mode,
                date: cleanDate,
                total_amt: etimsTotals.totAmt,
                tax_amt: etimsTotals.totTaxAmt,
                payload: etimsPayload,
                status: 'pending',
                attempts: 0,
                created: stamp,
                updated: stamp,
              };
              s.etims_queue = [pendingQueueItem, ...(s.etims_queue || [])].slice(0, 400);
            }

            s.sales = [...added, ...s.sales];
            const activeOpenShift = (s.shifts || []).find((sh) => sh.status === 'OPEN');
            const incomingAudit = sanitizeAuditEventsInput(body.audit_events, {
              shiftId: added[0]?.shift_id || activeOpenShift?.id,
              staffId: added[0]?.cashier_id,
              staffName: batchCashierName || user.username,
              nowIso: stamp,
              makeId: () => `aud_${randomHex(5)}`,
            });
            for (const line of added) {
              if (
                line.catalog_unit_price &&
                line.unit_price < line.catalog_unit_price - 0.01 &&
                !incomingAudit.some(
                  (ev) => ev.event_type === 'PRICE_OVERRIDE' && ev.sku_id === line.sku_id && ev.receipt_no === line.receipt_no
                )
              ) {
                incomingAudit.push({
                  id: `aud_${randomHex(5)}`,
                  ...(line.shift_id ? { shift_id: line.shift_id } : {}),
                  event_type: 'PRICE_OVERRIDE',
                  sku_id: line.sku_id,
                  sku_name: line.sku_name,
                  qty: line.qty,
                  original_amount: roundHalfUp2(line.catalog_unit_price * line.qty),
                  adjusted_amount: line.total,
                  delta_amount: roundHalfUp2((line.catalog_unit_price - line.unit_price) * line.qty),
                  receipt_no: line.receipt_no,
                  reason: 'POS price override at counter',
                  ...(line.cashier_id ? { staff_id: line.cashier_id } : {}),
                  staff_name: line.cashier_name || batchCashierName || user.username,
                  created_at: stamp,
                });
              }
            }
            if (incomingAudit.length > 0) {
              s.pos_audit_events = [...incomingAudit, ...(s.pos_audit_events || [])].slice(0, 400);
            }
            return {
              changed: true,
              result: {
                idempotentReplay: false,
                batchReceiptId,
                batchReceiptNo,
                addedSales: added,
                pendingQueueItem,
                cfg,
                incomingAudit,
              },
            };
          },
          preSnapshot,
          saleRows
        );

        let finalState = committedState;
        let finalVersion = committedVersion;
        if (commitMeta.idempotentReplay) {
          return json({
            ...(saleRows ? { delta: true } : {}),
            skus: finalState.skus,
            sales: saleRows
              ? finalState.sales.filter((s) => s.receipt_id === commitMeta.batchReceiptId)
              : finalState.sales,
            receipt_id: commitMeta.batchReceiptId,
            etims_config: commitMeta.cfg,
            etims_queue: finalState.etims_queue || [],
            mpesa_c2b_pool: (finalState.mpesa_c2b_pool || []).slice(0, 40),
            idempotent_replay: true,
            state_version: finalVersion,
          });
        }
        if (requestedSaleUuid) {
          await env.DB
            .prepare(
              'INSERT OR IGNORE INTO vendor_sale_uuids (uid, sale_uuid, receipt_id, receipt_no, created_at) VALUES (?, ?, ?, ?, ?)'
            )
            .bind(user.uid, requestedSaleUuid, commitMeta.batchReceiptId, commitMeta.batchReceiptNo, stamp)
            .run()
            .catch(() => undefined);
        }
        await appendAuditEventD1(env.DB, {
          businessId: user.uid,
          branchId: saleBranchId,
          eventType: 'POS_SALE_RECORDED',
          entityType: 'pos_sale',
          entityId: commitMeta.batchReceiptId,
          actorUid: saleActorUid,
          actorRole: saleActorRole,
          payload: {
            receipt_id: commitMeta.batchReceiptId,
            receipt_no: commitMeta.batchReceiptNo,
            line_count: commitMeta.addedSales.length,
            sale_total_minor: preSaleTotalMinor,
            discount_minor: preDiscountMinor,
          },
          createdAt: stamp,
        }).catch((err) => {
          console.warn('[pos/audit_events]', err);
          return null;
        });

        if (commitMeta.pendingQueueItem && commitMeta.pendingQueueItem.mode === 'oscu') {
          const etimsKek = await resolveWorkerEtimsKekSecret(env);
          const cmcKey = decryptEtimsCmcKey(finalState.etims_cmc_enc, etimsKek, {
            requireExplicitKek: strictSecrets,
          });
          const txResult = await transmitOscuSalesReceipt({
            baseUrlOverride: env.KRA_ETIMS_OSCU_BASE_URL,
            env: commitMeta.cfg.env,
            tin: commitMeta.cfg.tin,
            bhfId: commitMeta.cfg.bhf_id,
            cmcKey,
            receiptId: commitMeta.batchReceiptId,
            receiptNo: commitMeta.batchReceiptNo,
            invcNo: commitMeta.pendingQueueItem.invc_no,
            rcptTyCd: 'S',
            payload: commitMeta.pendingQueueItem.payload,
            nowIso: nowUtcIso(),
          });
          const nowStamp = nowUtcIso();
          const oscuUpdate = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
            for (const row of s.sales) {
              if (row.receipt_id === commitMeta.batchReceiptId) {
                row.etims = {
                  ...txResult.metadata,
                  tot_taxbl_amt: row.etims?.tot_taxbl_amt,
                  tot_tax_amt: row.etims?.tot_tax_amt,
                  tot_amt: row.etims?.tot_amt,
                };
              }
            }
            s.etims_queue = (s.etims_queue || []).map((q) =>
              q.id === commitMeta.pendingQueueItem!.id
                ? {
                    ...q,
                    status: txResult.fiscalized ? ('synced' as const) : ('pending' as const),
                    attempts: q.attempts + 1,
                    last_error: txResult.errorMessage,
                    updated: nowStamp,
                  }
                : q
            );
            if (txResult.fiscalized && s.etims_config) {
              s.etims_config.last_synced_at = nowStamp;
            }
            return { changed: true, result: undefined };
          }, undefined, saleRows && { lookup: { productIds: [], receiptId: commitMeta.batchReceiptId } });
          // In row mode the second save reads no products, so keep the ones just sold.
          finalState = saleRows ? { ...oscuUpdate.state, skus: committedState.skus } : oscuUpdate.state;
          finalVersion = oscuUpdate.version;
        }

        await syncTouchedVendorListingsEdge(env.DB, user, finalState.skus, touchedSkuIds, false);
        // Auto-post balanced Double-Entry Journal + redeem optional Affiliate / Online Order code
        if (Array.isArray(commitMeta.addedSales) && commitMeta.addedSales.length > 0) {
          const sellerProf = parseVendorProfile(user.vendor_profile);
          let coa: CoaAccount[] = [];
          try {
            coa = await ensureBusinessCoaSeededEdge(env.DB, user.uid, sellerProf?.business_type);
            const posJournal = buildJournalForPosSalesBatch({
              journalId: `j_pos_${commitMeta.batchReceiptId}`,
              businessId: user.uid,
              businessType: sellerProf?.business_type,
              entryDate: cleanDate,
              receiptId: commitMeta.batchReceiptId,
              receiptNo: commitMeta.batchReceiptNo,
              sales: commitMeta.addedSales,
              createdBy: commitMeta.addedSales[0]?.cashier_name || user.username,
              coa,
            });
            await postBalancedJournalEdge(env.DB, posJournal, coa);
          } catch (err) {
            console.warn('[pos/erp_posting]', err);
          }
          const redeemCode = typeof body.redeem_code === 'string' ? body.redeem_code.trim() : '';
          if (redeemCode) {
            const totalOrderKes = commitMeta.addedSales.reduce((acc, row) => acc + Number(row.total || 0), 0);
            const kraNo =
              commitMeta.addedSales[0]?.etims?.receipt_no ||
              (commitMeta.addedSales[0]?.etims?.cur_rcpt_no
                ? String(commitMeta.addedSales[0]?.etims?.cur_rcpt_no)
                : commitMeta.batchReceiptNo);
            await redeemAffiliateCodeOnSaleEdge({
              db: env.DB,
              user,
              redeemCode,
              saleId: commitMeta.addedSales[0]?.id || commitMeta.batchReceiptId,
              kraRcptNo: kraNo,
              actualOrderTotalKes: totalOrderKes,
              coa,
            }).catch(() => undefined);
          }
          const cleanB2bOrderId = typeof body.b2b_order_id === 'string' ? body.b2b_order_id.trim() : '';
          if (cleanB2bOrderId) {
            await applySupplierB2bActionEdge(user, {
              order_id: cleanB2bOrderId,
              action: 'complete',
              pos_receipt_id: commitMeta.batchReceiptId,
              pos_receipt_no: commitMeta.batchReceiptNo,
              etims_cu_invc_no: commitMeta.addedSales[0]?.etims?.cu_invc_no,
            }).catch(() => undefined);
          }
        }
        let loyaltyAwardResult: {
          customer_id: string;
          earned_points: number;
          points_balance: number;
        } | null = null;
        if (loyaltyCustomerId && Array.isArray(commitMeta.addedSales) && commitMeta.addedSales.length > 0) {
          const totalOrderKes = commitMeta.addedSales.reduce((acc, row) => acc + Number(row.total || 0), 0);
          const totalOrderMinor = Math.max(0, Math.round(totalOrderKes * 100));
          if (totalOrderMinor > 0) {
            try {
              const bizRow = await env.DB
                .prepare('SELECT legal_entity_id FROM businesses WHERE id = ? LIMIT 1')
                .bind(user.uid)
                .first<{ legal_entity_id: string | null }>()
                .catch(() => null);
              const awardRes = await awardLoyaltyPointsForSale(
                env.DB as unknown as Parameters<typeof awardLoyaltyPointsForSale>[0],
                {
                  businessId: user.uid,
                  legalEntityId: bizRow?.legal_entity_id || user.uid,
                  branchId: saleBranchId,
                  customerId: loyaltyCustomerId,
                  spendMinor: totalOrderMinor,
                  entryDate: cleanDate,
                  referenceType: 'POS_SALE',
                  referenceId: commitMeta.batchReceiptId,
                  referenceNo: commitMeta.batchReceiptNo,
                  idempotencyKey: `pos_loy_${commitMeta.batchReceiptId}`,
                  actorUid: saleActorUid,
                }
              );
              loyaltyAwardResult = {
                customer_id: loyaltyCustomerId,
                earned_points: awardRes.earned_points,
                points_balance: awardRes.points_balance,
              };
            } catch (err) {
              console.warn('[pos/loyalty_award]', err);
            }
          }
        }
        if (Array.isArray(commitMeta.incomingAudit) && commitMeta.incomingAudit.length > 0) {
          await ensureExtendedTables(env.DB);
          const auditStmts = commitMeta.incomingAudit.map((ev) =>
            env.DB
              .prepare(
                'INSERT OR IGNORE INTO pos_audit_events (id, tenant_id, shift_id, event_type, sku_id, sku_name, qty, original_amount, adjusted_amount, delta_amount, receipt_no, reason, staff_id, staff_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
              )
              .bind(
                ev.id,
                user.uid,
                ev.shift_id || null,
                ev.event_type,
                ev.sku_id || null,
                ev.sku_name || null,
                ev.qty ?? null,
                ev.original_amount ?? null,
                ev.adjusted_amount ?? null,
                ev.delta_amount ?? null,
                ev.receipt_no || null,
                ev.reason || null,
                ev.staff_id || null,
                ev.staff_name,
                ev.created_at
              )
          );
          if (typeof env.DB.batch === 'function') {
            await env.DB.batch(auditStmts).catch(() => undefined);
          }
        }
        return json({
          ...(saleRows ? { delta: true } : {}),
          skus: finalState.skus,
          sales: saleRows
            ? finalState.sales.filter((s) => s.receipt_id === commitMeta.batchReceiptId)
            : finalState.sales,
          receipt_id: commitMeta.batchReceiptId,
          etims_config: sanitizePublicEtimsConfig(
            finalState.etims_config,
            Boolean(finalState.etims_cmc_enc),
            finalState.etims_cmc_masked || undefined
          ),
          etims_queue: finalState.etims_queue || [],
          mpesa_c2b_pool: (finalState.mpesa_c2b_pool || []).slice(0, 40),
          pos_audit_events: (finalState.pos_audit_events || []).slice(0, 150),
          state_version: finalVersion,
          ...(loyaltyAwardResult
            ? {
                loyalty_customer_id: loyaltyAwardResult.customer_id,
                loyalty_earned_points: loyaltyAwardResult.earned_points,
                loyalty_points_balance: loyaltyAwardResult.points_balance,
              }
            : {}),
        });
      }

      if (pathname === '/api/business/sales/manage' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const voidStaffActor = await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const id = String(body.id || '').trim();
        const action =
          body.action === 'delete'
            ? 'delete'
            : body.action === 'confirm_bank_clearance'
              ? 'confirm_bank_clearance'
              : body.action === 'record_credit_payment'
                ? 'record_credit_payment'
                : 'update';
        await requireLegacyPermission(request, env, action === 'delete' ? 'sales.void' : 'sales.create', typeof body.branch_id === 'string' ? body.branch_id : 'main');
        if (!id) return json({ error: 'Missing sale id' }, 400);
        const manageRows: SaleRows = {
          lookup: {
            productIds: [],
            saleIds: [id],
            productsOfSales: true,
            paymentRefs: [body.payment_reference, body.reference]
              .map((value) => String(value || '').trim().toUpperCase().slice(0, 64))
              .filter(Boolean),
          },
        };
        const stamp = nowUtcIso();
        const voidBranchId =
          typeof body.branch_id === 'string' && body.branch_id.trim()
            ? body.branch_id.trim().slice(0, 48)
            : 'main';
        const voidActorUid =
          voidStaffActor.staffId ||
          (typeof body.staff_id === 'string' && body.staff_id.trim()
            ? body.staff_id.trim().slice(0, 64)
            : '') ||
          voidStaffActor.actorUid;
        const voidActorRole = voidStaffActor.actorRole;
        let voidedSaleTotalMinor = 0;
        let voidedReceiptNo = '';
        if (action === 'delete') {
          const preVoidState = await loadVendorStateForRows(env.DB, user.uid, manageRows);
          const targetVoidSale = preVoidState.sales.find((row) => row.id === id);
          if (targetVoidSale) {
            voidedSaleTotalMinor = kesToMinor(Number(targetVoidSale.total || 0));
            voidedReceiptNo = targetVoidSale.receipt_no || targetVoidSale.receipt_id || id;
            const voidRule = await enforceRules({
              db: env.DB,
              businessId: user.uid,
              branchId: voidBranchId,
              flow: 'pos_void',
              asOfDate: todayIso(env),
              actorUid: voidActorUid,
              actorName: String(body.staff_name || user.username),
              actorRole: voidActorRole,
              metrics: {
                void_amount_minor: voidedSaleTotalMinor,
                sale_total_minor: voidedSaleTotalMinor,
              },
              entityType: 'pos_void',
              entityId: id,
              summary: `Void POS sale ${targetVoidSale.sku_name} (${voidedReceiptNo})`,
              amountMinor: voidedSaleTotalMinor,
              payload: {
                sale_id: id,
                receipt_no: voidedReceiptNo,
                reason: body.reason || null,
              },
              approvalId: typeof body.approval_id === 'string' ? body.approval_id : undefined,
            });
            if (!voidRule.allowed) {
              return json(
                {
                  error: voidRule.message || 'POS void requires governance approval.',
                  code: voidRule.code || 'APPROVAL_REQUIRED',
                  approval: voidRule.approval || null,
                  outcome: voidRule.outcome,
                },
                voidRule.status || 409
              );
            }
          }
        }
        if (action === 'delete' || action === 'update') {
          const before = (await loadVendorStateForRows(env.DB, user.uid, manageRows)).sales.find((row) => row.id === id);
          if (before) {
            const nextTotal = action === 'delete'
              ? 0
              : Number(body.qty ?? before.qty) * Number(body.unit_price ?? before.unit_price);
            const removedMinor = kesToMinor(Math.max(0, Number(before.qty) * Number(before.unit_price) - nextTotal) || 0);
            if (removedMinor > 0) {
              const refusal = await checkTillApproval(env.DB, {
                businessId: user.uid,
                action: 'line_void',
                staffId: voidStaffActor.staffId,
                role: voidStaffActor.actorRole,
                amountMinor: removedMinor,
                terminalId: body.terminal_id,
                grantId: body.approval_grant_id,
              });
              if (refusal) return json(refusal, 403);
            }
          }
        }
        if (action === 'confirm_bank_clearance' && !['owner', 'manager', 'accountant', 'admin'].includes(voidStaffActor.actorRole)) {
          throw new EdgeApiError(403, 'Only an owner, manager, or accountant can confirm a bank payment.');
        }
        if (action === 'record_credit_payment') {
          const creditPayDate = String(body.date || stamp.slice(0, 10)).slice(0, 10);
          await assertAccountingPeriodOpenEdge(env.DB, user.uid, periodYmFromDate(creditPayDate));
        }
        const touchedSkuIds = new Set<string>();
        const { state, version, result: manageMeta } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          touchedSkuIds.clear();
          let creditPayMeta: { saleId: string; amount: number; method: CreditRepaymentRecord['method']; date: string; customer?: string } | null = null;
          const idx = s.sales.findIndex((row) => row.id === id);
          if (idx < 0) throw new EdgeApiError(404, 'Sale record not found');
          const existing = s.sales[idx];
          const sku = s.skus.find((k) => k.id === existing.sku_id);
          const isFiscalized =
            existing.etims?.status === 'fiscalized' ||
            existing.etims?.status === 'vscu_signed' ||
            existing.etims?.status === 'credit_note' ||
            existing.rcpt_ty_cd === 'R';

          if (action === 'confirm_bank_clearance') {
            const targetReceiptKey = existing.receipt_id || existing.id;
            const nextStatus: BankSettlementStatus =
              sanitizeBankSettlementStatus(body.settlement_status) || 'verified';
            for (const row of s.sales) {
              if ((row.receipt_id || row.id) === targetReceiptKey) {
                row.settlement_status = nextStatus;
                row.paid = nextStatus === 'verified';
              }
            }
          } else if (action === 'record_credit_payment') {
            const targetReceiptKey = existing.receipt_id || existing.id;
            const receiptLines = s.sales.filter(
              (row) => (row.receipt_id || row.id) === targetReceiptKey && row.rcpt_ty_cd !== 'R'
            );
            const receiptTotal = receiptLines.reduce((acc, row) => acc + Number(row.total || 0), 0);
            const alreadyPaid = receiptLines.reduce(
              (acc, row) => acc + Number(row.credit_paid_amount ?? (row.paid ? row.total : 0)),
              0
            );
            const remainingDue = Math.max(0, roundHalfUp2(receiptTotal - alreadyPaid));
            if (remainingDue <= 0.01) {
              throw new EdgeApiError(400, 'Credit invoice is already fully settled');
            }
            const rawAmt = Number(body.amount);
            const payAmount =
              Number.isFinite(rawAmt) && rawAmt > 0
                ? Math.min(remainingDue, roundHalfUp2(rawAmt))
                : remainingDue;
            const methodRaw = String(body.method || 'cash');
            const payMethod: CreditRepaymentRecord['method'] =
              methodRaw === 'mpesa' ||
              methodRaw === 'bank_transfer' ||
              methodRaw === 'card' ||
              methodRaw === 'wallet_qr'
                ? methodRaw
                : 'cash';
            const payRef = String(body.reference || '').trim().toUpperCase().slice(0, 64) || undefined;
            if (payMethod === 'bank_transfer' && (!payRef || payRef.length < 3)) {
              throw new EdgeApiError(400, 'Bank Transfer / PesaLink reference is required for bank repayment');
            }
            if (payRef && payMethod !== 'cash') {
              const dup = findDuplicatePaymentReference(s.sales, payRef, targetReceiptKey, payMethod);
              if (dup) {
                throw new EdgeApiError(
                  409,
                  `Reference ${payRef} is already recorded on receipt ${dup.receipt_no || dup.receipt_id || dup.id}.`
                );
              }
            }
            const payDate = String(body.date || stamp.slice(0, 10)).slice(0, 10);
            const payNote = String(body.note || '').trim().slice(0, 120) || undefined;
            const repayment: CreditRepaymentRecord = {
              id: `cr_${randomHex(4)}`,
              amount: payAmount,
              method: payMethod,
              ...(payRef ? { reference: payRef } : {}),
              date: payDate,
              ...(payNote ? { note: payNote } : {}),
            };
            const fullySettled = alreadyPaid + payAmount >= receiptTotal - 0.02;
            let toAllocate = payAmount;
            for (let i = 0; i < receiptLines.length; i++) {
              const line = receiptLines[i];
              const linePaid = Number(line.credit_paid_amount ?? (line.paid ? line.total : 0));
              const lineDue = Math.max(0, roundHalfUp2(line.total - linePaid));
              const alloc =
                fullySettled
                  ? lineDue
                  : i === receiptLines.length - 1
                    ? Math.min(lineDue, roundHalfUp2(toAllocate))
                    : Math.min(lineDue, roundHalfUp2((lineDue / Math.max(remainingDue, 0.01)) * payAmount));
              toAllocate = Math.max(0, roundHalfUp2(toAllocate - alloc));
              line.credit_paid_amount = roundHalfUp2(linePaid + alloc);
              if (fullySettled || line.credit_paid_amount >= line.total - 0.01) {
                line.paid = true;
                line.credit_settled_at = stamp;
              }
            }
            if (receiptLines[0]) {
              receiptLines[0].credit_payments = [...(receiptLines[0].credit_payments || []), repayment];
            }
            creditPayMeta = {
              saleId: existing.id,
              amount: payAmount,
              method: payMethod,
              date: payDate,
              customer: existing.customer_name,
            };
          } else if (action === 'delete') {
            if (isFiscalized) {
              throw new EdgeApiError(
                409,
                'Fiscalized KRA eTIMS receipts cannot be deleted. Issue a KRA Credit Note instead.'
              );
            }
            if (sku) {
              sku.units_remaining = Math.round((sku.units_remaining + existing.qty) * 1000) / 1000;
              sku.updated = stamp;
              touchedSkuIds.add(sku.id);
            }
            s.sales.splice(idx, 1);
            const voidEvent: PosAuditEvent = {
              id: `aud_${randomHex(5)}`,
              ...(existing.shift_id ? { shift_id: existing.shift_id } : {}),
              event_type: 'SALE_VOIDED',
              sku_id: existing.sku_id,
              sku_name: existing.sku_name,
              qty: existing.qty,
              original_amount: existing.total,
              adjusted_amount: 0,
              delta_amount: existing.total,
              receipt_no: existing.receipt_no || existing.receipt_id,
              reason: String(body.reason || 'Deleted non-fiscalized sale entry').trim().slice(0, 140),
              staff_id: typeof body.staff_id === 'string' ? body.staff_id.slice(0, 48) : existing.cashier_id,
              staff_name: String(body.staff_name || existing.cashier_name || user.username).trim().slice(0, 60),
              created_at: stamp,
            };
            s.pos_audit_events = [voidEvent, ...(s.pos_audit_events || [])].slice(0, 400);
          } else {
            const nextQty = body.qty !== undefined ? Number(body.qty) : existing.qty;
            const nextPrice = body.unit_price !== undefined ? Number(body.unit_price) : existing.unit_price;
            if (!Number.isFinite(nextQty) || nextQty <= 0 || !Number.isFinite(nextPrice) || nextPrice < 0) {
              throw new EdgeApiError(400, 'Enter valid quantity and unit price');
            }
            const pm = sanitizeSalePaymentMethod(body.payment_method, existing.payment_method || 'cash');
            if (
              isFiscalized &&
              (Math.abs(nextQty - existing.qty) > 0.0001 ||
                Math.abs(nextPrice - existing.unit_price) > 0.001 ||
                pm !== (existing.payment_method || 'cash'))
            ) {
              throw new EdgeApiError(
                409,
                'Fiscalized KRA eTIMS receipts cannot have quantities, prices, or tender altered. Issue a KRA Credit Note instead.'
              );
            }
            if (sku && !isFiscalized) {
              const restoreDelta = existing.qty - nextQty;
              if (Math.abs(restoreDelta) > 0.0001) {
                sku.units_remaining = Math.max(0, Math.round((sku.units_remaining + restoreDelta) * 1000) / 1000);
                sku.updated = stamp;
                touchedSkuIds.add(sku.id);
              }
            }
            const total = roundHalfUp2(nextQty * nextPrice);
            const cogs = roundHalfUp2(nextQty * existing.cost_price);
            const nextRef =
              body.payment_reference !== undefined
                ? String(body.payment_reference).trim().toUpperCase().slice(0, 64) || undefined
                : existing.payment_reference;
            if (
              nextRef &&
              (pm === 'mpesa' || pm === 'wallet_qr' || pm === 'card' || pm === 'bank_transfer' || pm === 'split')
            ) {
              const dup = findDuplicatePaymentReference(s.sales, nextRef, existing.receipt_id || existing.id, pm);
              if (dup) {
                throw new EdgeApiError(
                  409,
                  `Payment reference ${nextRef} has already been recorded on receipt ${dup.receipt_no || dup.receipt_id || dup.id}.`
                );
              }
            }
            const nextPaid = body.paid !== undefined ? Boolean(body.paid) : pm !== 'credit';
            s.sales[idx] = {
              ...existing,
              qty: nextQty,
              unit_price: nextPrice,
              total,
              profit: roundHalfUp2(total - cogs),
              date: body.date !== undefined ? String(body.date).slice(0, 10) || existing.date : existing.date,
              note: body.note !== undefined ? String(body.note).trim().slice(0, 160) || undefined : existing.note,
              payment_method: pm,
              cash_amount:
                body.cash_amount !== undefined ? Number(body.cash_amount) : pm === 'cash' ? total : existing.cash_amount,
              mpesa_amount:
                body.mpesa_amount !== undefined ? Number(body.mpesa_amount) : pm === 'mpesa' ? total : existing.mpesa_amount,
              card_amount:
                body.card_amount !== undefined ? Number(body.card_amount) : pm === 'card' ? total : existing.card_amount,
              wallet_amount:
                body.wallet_amount !== undefined ? Number(body.wallet_amount) : pm === 'wallet_qr' ? total : existing.wallet_amount,
              bank_amount:
                body.bank_amount !== undefined ? Number(body.bank_amount) : pm === 'bank_transfer' ? total : existing.bank_amount,
              payment_provider:
                body.payment_provider !== undefined
                  ? String(body.payment_provider).trim().slice(0, 64) || undefined
                  : existing.payment_provider,
              payment_reference: nextRef,
              bank_rail:
                body.bank_rail !== undefined ? sanitizeBankTransferRail(body.bank_rail) : existing.bank_rail,
              settlement_status:
                body.settlement_status !== undefined
                  ? sanitizeBankSettlementStatus(body.settlement_status)
                  : existing.settlement_status,
              customer_name:
                body.customer_name !== undefined
                  ? String(body.customer_name).trim().slice(0, 60) || undefined
                  : existing.customer_name,
              customer_phone:
                body.customer_phone !== undefined
                  ? String(body.customer_phone).trim().slice(0, 24) || undefined
                  : existing.customer_phone,
              customer_kra_pin:
                body.customer_kra_pin !== undefined
                  ? String(body.customer_kra_pin).trim().toUpperCase().slice(0, 20) || undefined
                  : existing.customer_kra_pin,
              credit_due_date:
                body.credit_due_date !== undefined
                  ? (/^\d{4}-\d{2}-\d{2}$/.test(String(body.credit_due_date).trim())
                      ? String(body.credit_due_date).trim()
                      : undefined)
                  : existing.credit_due_date,
              paid: nextPaid,
              ...(pm === 'credit' && nextPaid && !existing.credit_settled_at
                ? { credit_paid_amount: total, credit_settled_at: stamp }
                : {}),
            };
          }
          return { changed: true, result: creditPayMeta };
        }, undefined, manageRows);
        await syncTouchedVendorListingsEdge(env.DB, user, state.skus, touchedSkuIds, false);
        if (manageMeta) {
          const prof = parseVendorProfile(user.vendor_profile);
          const coa = await ensureBusinessCoaSeededEdge(env.DB, user.uid, prof?.business_type);
          const deniJournal = buildJournalForDeniPayment({
            journalId: `j_deni_${randomHex(5)}`,
            businessId: user.uid,
            entryDate: manageMeta.date,
            saleId: manageMeta.saleId,
            amountKes: manageMeta.amount,
            method: manageMeta.method,
            customerName: manageMeta.customer,
            createdBy: user.username,
            coa,
          });
          await postBalancedJournalEdge(env.DB, deniJournal, coa);
        }
        if (action === 'delete') {
          await appendAuditEventD1(env.DB, {
            businessId: user.uid,
            branchId: voidBranchId,
            eventType: 'POS_SALE_VOIDED',
            entityType: 'pos_void',
            entityId: id,
            actorUid: voidActorUid,
            actorRole: voidActorRole,
            payload: {
              sale_id: id,
              receipt_no: voidedReceiptNo,
              void_amount_minor: voidedSaleTotalMinor,
              reason: body.reason || null,
            },
            createdAt: stamp,
          });
        }
        return json({
          ...(state.rows_store ? { delta: true, removed_sale_ids: action === 'delete' ? [id] : [] } : {}),
          skus: state.skus,
          sales: state.sales,
          pos_audit_events: (state.pos_audit_events || []).slice(0, 150),
          state_version: version,
        });
      }

      if (pathname === '/api/business/shifts/open' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'shifts.manage', typeof body.branch_id === 'string' ? body.branch_id : 'main');
        const { user } = await requireSession(request, env, body);
        const registerName = String(body.register_name || 'Counter 1').trim().slice(0, 60) || 'Counter 1';
        const openingFloat = Math.max(0, roundHalfUp2(Number(body.opening_float_kes ?? 0) || 0));
        const openedById =
          typeof body.opened_by_id === 'string' && body.opened_by_id.trim()
            ? body.opened_by_id.trim().slice(0, 48)
            : undefined;
        const openedByName =
          String(body.opened_by_name || user.username).trim().slice(0, 60) || user.username;
        const stamp = nowUtcIso();
        const { state, result, version } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.shifts = s.shifts || [];
          const alreadyOpen = s.shifts.find((sh) => sh.status === 'OPEN');
          if (alreadyOpen) {
            throw new EdgeApiError(
              409,
              `Shift ${alreadyOpen.z_report_seq} (${alreadyOpen.register_name}) is already open. Close it before opening a new shift.`
            );
          }
          const nextSeq = Math.max(Number(s.shift_seq_counter || 0), s.shifts.length) + 1;
          s.shift_seq_counter = nextSeq;
          const shift: RegisterShift = {
            id: `shf_${randomHex(5)}`,
            register_name: registerName,
            z_report_seq: `Z-${String(nextSeq).padStart(4, '0')}`,
            status: 'OPEN',
            ...(openedById ? { opened_by_id: openedById } : {}),
            opened_by_name: openedByName,
            opened_at: stamp,
            opening_float_kes: openingFloat,
          };
          s.shifts = [shift, ...s.shifts].slice(0, 60);
          return { changed: true, result: shift };
        }, undefined, NO_ROWS);
        await ensureExtendedTables(env.DB);
        await env.DB
          .prepare(
            'INSERT OR REPLACE INTO register_shifts (id, tenant_id, register_name, z_report_seq, status, opened_by_id, opened_by_name, opened_at, opening_float_kes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(
            result.id,
            user.uid,
            result.register_name,
            result.z_report_seq,
            result.status,
            result.opened_by_id || null,
            result.opened_by_name,
            result.opened_at,
            result.opening_float_kes
          )
          .run()
          .catch(() => undefined);
        return json({
          active_shift: result,
          shifts: (state.shifts || []).slice(0, 30).map((sh) => blindShiftView(sh)),
          state_version: version,
        });
      }

      if (pathname === '/api/business/shifts/movement' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'shifts.manage', typeof body.branch_id === 'string' ? body.branch_id : 'main');
        const { user } = await requireSession(request, env, body);
        const rawType = String(body.type || '').trim();
        const mType: ShiftCashMovementType =
          rawType === 'SAFE_DROP'
            ? 'SAFE_DROP'
            : rawType === 'FLOAT_TOPUP'
              ? 'FLOAT_TOPUP'
              : 'PAYOUT_EXPENSE';
        const amountKes = roundHalfUp2(Number(body.amount_kes ?? 0) || 0);
        if (!Number.isFinite(amountKes) || amountKes <= 0) {
          return json({ error: 'Enter a cash movement amount greater than 0' }, 400);
        }
        const reason = String(body.reason || '').trim().slice(0, 140);
        if (reason.length < 2) {
          return json({ error: 'Enter a reason/description for this cash drawer movement' }, 400);
        }
        const recordedById =
          typeof body.recorded_by_id === 'string' && body.recorded_by_id.trim()
            ? body.recorded_by_id.trim().slice(0, 48)
            : undefined;
        const recordedByName =
          String(body.recorded_by_name || user.username).trim().slice(0, 60) || user.username;
        const authorizedBy =
          String(body.authorized_by || user.username).trim().slice(0, 60) || undefined;
        if (mType === 'SAFE_DROP') {
          const dropActor = await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
          const refusal = await checkTillApproval(env.DB, {
            businessId: user.uid,
            action: 'cash_drop',
            staffId: dropActor.staffId,
            role: dropActor.actorRole,
            amountMinor: kesToMinor(amountKes),
            terminalId: body.terminal_id,
            grantId: body.approval_grant_id,
          });
          if (refusal) return json(refusal, 403);
        }
        const stamp = nowUtcIso();
        const { state, result, version } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.shifts = s.shifts || [];
          const targetShift =
            (typeof body.shift_id === 'string' &&
              s.shifts.find((sh) => sh.id === body.shift_id && sh.status === 'OPEN')) ||
            s.shifts.find((sh) => sh.status === 'OPEN');
          if (!targetShift) {
            throw new EdgeApiError(
              400,
              'Open a register shift first before recording a till payout or safe drop'
            );
          }
          const movement: ShiftCashMovement = {
            id: `mov_${randomHex(5)}`,
            shift_id: targetShift.id,
            type: mType,
            amount_kes: amountKes,
            reason,
            ...(recordedById ? { recorded_by_id: recordedById } : {}),
            recorded_by_name: recordedByName,
            ...(authorizedBy ? { authorized_by: authorizedBy } : {}),
            created_at: stamp,
          };
          s.shift_movements = [movement, ...(s.shift_movements || [])].slice(0, 300);
          return { changed: true, result: movement };
        }, undefined, NO_ROWS);
        await ensureExtendedTables(env.DB);
        await env.DB
          .prepare(
            'INSERT OR IGNORE INTO shift_cash_movements (id, tenant_id, shift_id, movement_type, amount_kes, reason, recorded_by_id, recorded_by_name, authorized_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(
            result.id,
            user.uid,
            result.shift_id,
            result.type,
            result.amount_kes,
            result.reason,
            result.recorded_by_id || null,
            result.recorded_by_name,
            result.authorized_by || null,
            result.created_at
          )
          .run()
          .catch(() => undefined);
        return json({
          movement: result,
          shift_movements: (state.shift_movements || []).slice(0, 120),
          state_version: version,
        });
      }

      if (pathname === '/api/business/shifts/close' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'shifts.manage', typeof body.branch_id === 'string' ? body.branch_id : 'main');
        const { user } = await requireSession(request, env, body);
        const denominations = sanitizeDenominations(body.denominations);
        const hasDenom = Boolean(
          denominations &&
            (denominations.kes_1000 > 0 ||
              denominations.kes_500 > 0 ||
              denominations.kes_200 > 0 ||
              denominations.kes_100 > 0 ||
              denominations.kes_50 > 0 ||
              denominations.coins_kes > 0)
        );
        const rawDeclared =
          body.declared_cash_kes !== undefined && body.declared_cash_kes !== ''
            ? roundHalfUp2(Math.max(0, Number(body.declared_cash_kes) || 0))
            : hasDenom
              ? computeCashDenominationsTotal(denominations)
              : NaN;
        if (!Number.isFinite(rawDeclared) || rawDeclared < 0) {
          return json({ error: 'Enter the counted cash in drawer before closing the shift' }, 400);
        }
        const closedById =
          typeof body.closed_by_id === 'string' && body.closed_by_id.trim()
            ? body.closed_by_id.trim().slice(0, 48)
            : undefined;
        const closedByName =
          String(body.closed_by_name || user.username).trim().slice(0, 60) || user.username;
        const verifiedByName =
          String(body.verified_by_name || user.username).trim().slice(0, 60) || undefined;
        const closingNotes = String(body.closing_notes || '').trim().slice(0, 200) || undefined;
        const stamp = nowUtcIso();

        const { state, result, version } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.shifts = s.shifts || [];
          const openIdx = s.shifts.findIndex((sh) =>
            typeof body.shift_id === 'string' && body.shift_id.trim()
              ? sh.id === body.shift_id && sh.status === 'OPEN'
              : sh.status === 'OPEN'
          );
          if (openIdx < 0) {
            throw new EdgeApiError(404, 'No active open register shift found to close');
          }
          const targetShift = s.shifts[openIdx];
          const extraAudit = sanitizeAuditEventsInput(body.pending_audit_events, {
            shiftId: targetShift.id,
            staffId: closedById,
            staffName: closedByName,
            nowIso: stamp,
            makeId: () => `aud_${randomHex(5)}`,
          });
          if (extraAudit.length > 0) {
            s.pos_audit_events = [...extraAudit, ...(s.pos_audit_events || [])].slice(0, 400);
          }
          const preReport = summarizeElaborateZReport({
            skus: s.skus,
            restocks: s.restocks,
            sales: s.sales,
            allSalesForDebtCollections: s.sales,
            shift: { ...targetShift, closed_at: stamp },
            movements: s.shift_movements || [],
            auditEvents: s.pos_audit_events || [],
            unclaimedMpesaPool: (s.mpesa_c2b_pool || []).filter((tx) => tx.status === 'UNCLAIMED'),
            etimsConfig: s.etims_config,
            reportType: 'Z',
            printedBy: closedByName,
          });
          const expectedCash = preReport.cash_drawer.expected_cash_in_drawer;
          const variance = roundHalfUp2(rawDeclared - expectedCash);
          const finalizedShift: RegisterShift = {
            ...targetShift,
            status: 'CLOSED',
            ...(closedById ? { closed_by_id: closedById } : {}),
            closed_by_name: closedByName,
            ...(verifiedByName ? { verified_by_name: verifiedByName } : {}),
            closed_at: stamp,
            expected_cash_kes: expectedCash,
            declared_cash_kes: rawDeclared,
            cash_variance_kes: variance,
            ...(denominations ? { denominations } : {}),
            ...(closingNotes ? { closing_notes: closingNotes } : {}),
            sale_count: preReport.shift_summary.saleCount,
            net_revenue_kes: preReport.waterfall.net_sales_incl_vat,
          };
          s.shifts[openIdx] = blindShiftView(finalizedShift);
          const finalReport = summarizeElaborateZReport({
            skus: s.skus,
            restocks: s.restocks,
            sales: s.sales,
            allSalesForDebtCollections: s.sales,
            shift: finalizedShift,
            movements: s.shift_movements || [],
            auditEvents: s.pos_audit_events || [],
            unclaimedMpesaPool: (s.mpesa_c2b_pool || []).filter((tx) => tx.status === 'UNCLAIMED'),
            etimsConfig: s.etims_config,
            reportType: 'Z',
            printedBy: closedByName,
          });
          return {
            changed: true,
            result: { finalizedShift, finalReport, extraAudit },
          };
        }, undefined, {
          lookup: (s) => {
            const open = (s.shifts || []).find(
              (sh) => sh.status === 'OPEN' && (!(typeof body.shift_id === 'string' && body.shift_id.trim()) || sh.id === body.shift_id)
            );
            return open
              ? { productIds: [], shiftId: open.id, repaidSince: open.opened_at.slice(0, 10), productsOfSales: true }
              : { productIds: [] };
          },
        });

        await ensureExtendedTables(env.DB);
        const closeBatch: D1PreparedStatement[] = [
          env.DB
            .prepare(
              'INSERT OR REPLACE INTO register_shifts (id, tenant_id, register_name, z_report_seq, status, opened_by_id, opened_by_name, closed_by_id, closed_by_name, verified_by_name, opened_at, closed_at, opening_float_kes, expected_cash_kes, declared_cash_kes, cash_variance_kes, denominations_json, closing_notes, z_report_snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(
              result.finalizedShift.id,
              user.uid,
              result.finalizedShift.register_name,
              result.finalizedShift.z_report_seq,
              'CLOSED',
              result.finalizedShift.opened_by_id || null,
              result.finalizedShift.opened_by_name,
              result.finalizedShift.closed_by_id || null,
              result.finalizedShift.closed_by_name || null,
              result.finalizedShift.verified_by_name || null,
              result.finalizedShift.opened_at,
              result.finalizedShift.closed_at || stamp,
              result.finalizedShift.opening_float_kes,
              result.finalizedShift.expected_cash_kes ?? 0,
              result.finalizedShift.declared_cash_kes ?? 0,
              result.finalizedShift.cash_variance_kes ?? 0,
              result.finalizedShift.denominations
                ? JSON.stringify(result.finalizedShift.denominations)
                : null,
              result.finalizedShift.closing_notes || null,
              JSON.stringify(result.finalReport)
            ),
          ...result.extraAudit.map((ev) =>
            env.DB
              .prepare(
                'INSERT OR IGNORE INTO pos_audit_events (id, tenant_id, shift_id, event_type, sku_id, sku_name, qty, original_amount, adjusted_amount, delta_amount, receipt_no, reason, staff_id, staff_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
              )
              .bind(
                ev.id,
                user.uid,
                ev.shift_id || null,
                ev.event_type,
                ev.sku_id || null,
                ev.sku_name || null,
                ev.qty ?? null,
                ev.original_amount ?? null,
                ev.adjusted_amount ?? null,
                ev.delta_amount ?? null,
                ev.receipt_no || null,
                ev.reason || null,
                ev.staff_id || null,
                ev.staff_name,
                ev.created_at
              )
          ),
        ];
        if (typeof env.DB.batch === 'function') {
          await env.DB.batch(closeBatch).catch(() => undefined);
        }

        return json({
          closed_shift: blindShiftView(result.finalizedShift),
          active_shift: null,
          shifts: (state.shifts || []).slice(0, 30).map((sh) => blindShiftView(sh)),
          pos_audit_events: (state.pos_audit_events || []).slice(0, 150),
          receipt: blindCloseReceipt(result.finalizedShift),
          state_version: version,
        });
      }

      if (pathname === '/api/business/shifts/variance' && request.method === 'GET') {
        // Expected cash and variance for one shift. Requires till.variance_view; every read and every denial is audited.
        const ctx = await requireBusiness(request, env);
        const shiftId = String(url.searchParams.get('shift_id') || '').trim().slice(0, 64);
        const auditAccess = async (eventType: string) => {
          await env.DB.prepare(
            'INSERT INTO pos_audit_events (id, tenant_id, shift_id, event_type, reason, staff_id, staff_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          )
            .bind(
              `pae_${crypto.randomUUID()}`,
              ctx.uid,
              shiftId || null,
              eventType,
              'till.variance_view',
              ctx.staff_id,
              ctx.username,
              nowUtcIso()
            )
            .run();
        };
        try {
          requirePermission(ctx, 'till.variance_view');
        } catch (err) {
          await auditAccess('till_variance_denied');
          throw err;
        }
        if (!shiftId) return json({ error: 'shift_id is required' }, 400);
        const row = await env.DB.prepare(
          'SELECT id, z_report_seq, register_name, status, opened_at, closed_at, closed_by_name, declared_cash_kes, expected_cash_kes, cash_variance_kes FROM register_shifts WHERE id = ? AND tenant_id = ?'
        )
          .bind(shiftId, ctx.uid)
          .first<{
            id: string;
            z_report_seq: string;
            register_name: string;
            status: string;
            opened_at: string;
            closed_at: string | null;
            closed_by_name: string | null;
            declared_cash_kes: number | null;
            expected_cash_kes: number | null;
            cash_variance_kes: number | null;
          }>();
        if (!row) return json({ error: 'Shift not found' }, 404);
        await auditAccess('till_variance_viewed');
        return json({
          shift: {
            id: row.id,
            z_report_seq: row.z_report_seq,
            register_name: row.register_name,
            status: row.status,
            opened_at: row.opened_at,
            closed_at: row.closed_at,
            closed_by_name: row.closed_by_name,
          },
          declared_cash_kes: row.declared_cash_kes,
          expected_cash_kes: row.expected_cash_kes,
          cash_variance_kes: row.cash_variance_kes,
        });
      }

      if (pathname === '/api/business/pos-audit' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const stamp = nowUtcIso();
        const staffId =
          typeof body.staff_id === 'string' && body.staff_id.trim()
            ? body.staff_id.trim().slice(0, 48)
            : undefined;
        const staffName =
          String(body.staff_name || user.username).trim().slice(0, 60) || user.username;
        const eventsRaw = Array.isArray(body.events) ? body.events : [body];
        const { state, result, version } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          const openShift = (s.shifts || []).find((sh) => sh.status === 'OPEN');
          const incoming = sanitizeAuditEventsInput(eventsRaw, {
            shiftId: openShift?.id,
            staffId,
            staffName,
            nowIso: stamp,
            makeId: () => `aud_${randomHex(5)}`,
          });
          if (incoming.length === 0) {
            return { changed: false, result: [] as PosAuditEvent[] };
          }
          s.pos_audit_events = [...incoming, ...(s.pos_audit_events || [])].slice(0, 400);
          return { changed: true, result: incoming };
        }, undefined, NO_ROWS);
        if (result.length > 0) {
          await ensureExtendedTables(env.DB);
          const stmts = result.map((ev) =>
            env.DB
              .prepare(
                'INSERT OR IGNORE INTO pos_audit_events (id, tenant_id, shift_id, event_type, sku_id, sku_name, qty, original_amount, adjusted_amount, delta_amount, receipt_no, reason, staff_id, staff_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
              )
              .bind(
                ev.id,
                user.uid,
                ev.shift_id || null,
                ev.event_type,
                ev.sku_id || null,
                ev.sku_name || null,
                ev.qty ?? null,
                ev.original_amount ?? null,
                ev.adjusted_amount ?? null,
                ev.delta_amount ?? null,
                ev.receipt_no || null,
                ev.reason || null,
                ev.staff_id || null,
                ev.staff_name,
                ev.created_at
              )
          );
          if (typeof env.DB.batch === 'function') {
            await env.DB.batch(stmts).catch(() => undefined);
          }
        }
        return json({
          pos_audit_events: (state.pos_audit_events || []).slice(0, 150),
          state_version: version,
        });
      }

      if (pathname === '/api/business/dispatches' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const vehiclePlate = String(body.vehicle_plate ?? '').trim().toUpperCase().slice(0, 24);
        const driverName = String(body.driver_name ?? '').trim().slice(0, 60);
        const route = String(body.route ?? '').trim().slice(0, 120);
        if (!vehiclePlate || !driverName || !route) {
          return json({ error: 'Vehicle plate, driver name, and route are required' }, 400);
        }
        const seatsTotal = Math.max(1, Math.round(Number(body.seats_total ?? 14) || 14));
        const seatsBooked = Math.max(0, Math.min(seatsTotal, Math.round(Number(body.seats_booked ?? 0) || 0)));
        const rawStatus = String(body.status || 'boarding').trim();
        const status: TransportDispatchRecord['status'] =
          rawStatus === 'en_route' || rawStatus === 'arrived' ? rawStatus : 'boarding';
        const stamp = nowUtcIso();
        const id = String(body.id || '').trim() || `dsp_${randomHex(5)}`;
        const rec: TransportDispatchRecord = {
          id,
          date: String(body.date || todayIso(env)).slice(0, 10) || todayIso(env),
          departure_time: String(body.departure_time || '07:00').trim().slice(0, 20),
          eta: String(body.eta || '').trim().slice(0, 20),
          vehicle_plate: vehiclePlate,
          driver_name: driverName,
          route,
          seats_total: seatsTotal,
          seats_booked: seatsBooked,
          fare_kes: Math.max(0, Number(body.fare_kes ?? 0) || 0),
          fuel_cost_kes: Math.max(0, Number(body.fuel_cost_kes ?? 0) || 0),
          driver_commission_kes: Math.max(0, Number(body.driver_commission_kes ?? 0) || 0),
          maintenance_cost_kes: Math.max(0, Number(body.maintenance_cost_kes ?? 0) || 0),
          stage_fee_kes: Math.max(0, Number(body.stage_fee_kes ?? 0) || 0),
          status,
          note: String(body.note || '').trim().slice(0, 160) || undefined,
          updated: stamp,
        };
        const { state, version } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.dispatches = s.dispatches || [];
          const idx = s.dispatches.findIndex((d) => d.id === id);
          if (idx >= 0) s.dispatches[idx] = rec;
          else s.dispatches.unshift(rec);
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);
        return json({ dispatches: state.dispatches, state_version: version });
      }

      if (pathname === '/api/business/dispatches/manage' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const id = String(body.id || '').trim();
        const action = body.action === 'delete' ? 'delete' : 'update';
        if (!id) return json({ error: 'Missing dispatch id' }, 400);
        const { state, version } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.dispatches = s.dispatches || [];
          const idx = s.dispatches.findIndex((d) => d.id === id);
          if (idx < 0) throw new EdgeApiError(404, 'Dispatch record not found');
          if (action === 'delete') {
            s.dispatches.splice(idx, 1);
          } else {
            const existing = s.dispatches[idx];
            const merged = { ...existing, ...body, id: existing.id };
            const seatsTotal = Math.max(1, Math.round(Number(merged.seats_total ?? 14) || 14));
            const seatsBooked = Math.max(0, Math.min(seatsTotal, Math.round(Number(merged.seats_booked ?? 0) || 0)));
            const rawStatus = String(merged.status || 'boarding').trim();
            s.dispatches[idx] = {
              ...existing,
              date: String(merged.date || existing.date).slice(0, 10),
              departure_time: String(merged.departure_time || existing.departure_time).trim().slice(0, 20),
              eta: String(merged.eta || '').trim().slice(0, 20),
              vehicle_plate: String(merged.vehicle_plate || existing.vehicle_plate).trim().toUpperCase().slice(0, 24),
              driver_name: String(merged.driver_name || existing.driver_name).trim().slice(0, 60),
              route: String(merged.route || existing.route).trim().slice(0, 120),
              seats_total: seatsTotal,
              seats_booked: seatsBooked,
              fare_kes: Math.max(0, Number(merged.fare_kes ?? 0) || 0),
              fuel_cost_kes: Math.max(0, Number(merged.fuel_cost_kes ?? 0) || 0),
              driver_commission_kes: Math.max(0, Number(merged.driver_commission_kes ?? 0) || 0),
              maintenance_cost_kes: Math.max(0, Number(merged.maintenance_cost_kes ?? 0) || 0),
              stage_fee_kes: Math.max(0, Number(merged.stage_fee_kes ?? 0) || 0),
              status: rawStatus === 'en_route' || rawStatus === 'arrived' ? rawStatus : 'boarding',
              note: String(merged.note || '').trim().slice(0, 160) || undefined,
              updated: nowUtcIso(),
            };
          }
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);
        return json({ dispatches: state.dispatches, state_version: version });
      }

      if (pathname === '/api/business/staff' && request.method === 'GET') {
        // The IT admin needs the list to issue sign-ins, without the rest of staff.manage.
        const itAdmin = request.headers.get('x-staff-token') && (await requireBusiness(request, env)).role === 'it_admin';
        if (!itAdmin) {
          await requireLegacyPermission(request, env, 'staff.manage', new URL(request.url).searchParams.get('branch_id') || undefined);
        }
        const { user } = await requireSession(request, env);
        return json({ staff: await listShopStaffEdge(env.DB, user.uid) });
      }

      if (pathname === '/api/business/staff/save' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'staff.manage', typeof body.branch_id === 'string' ? body.branch_id : undefined);
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Business account required' }, 403);
        }
        const staffActor = await resolveStaffActorForBusiness(
          env.DB,
          request,
          {
            uid: user.uid,
            role: user.role,
            admin: user.admin,
          },
          { env }
        );
        if (
          staffActor.actorRole !== 'owner' &&
          staffActor.actorRole !== 'manager' &&
          staffActor.actorRole !== 'hr_manager' &&
          staffActor.actorRole !== 'admin'
        ) {
          return json({ error: 'Only the owner, HR or a manager can manage staff.' }, 403);
        }
        const action = body.action === 'delete' ? 'delete' : 'save';
        const stamp = nowUtcIso();
        if (action === 'delete') {
          const id = String(body.id || '').trim();
          const target = await env.DB.prepare('SELECT role FROM shop_staff WHERE id = ? AND shop_uid = ?')
            .bind(id, user.uid)
            .first<{ role: string }>();
          if (target && (id === staffActor.staffId || !canManageRole(staffActor.actorRole, target.role))) {
            return json({ error: 'You cannot remove yourself or someone at or above your own role.', code: 'ROLE_ABOVE_CLEARANCE' }, 403);
          }
          // Keep the operational identity inactive so HR and payroll history remains linked.
          await env.DB.batch!([
            env.DB.prepare(
              "UPDATE shop_staff SET active = 0, status = 'inactive', credentials_version = COALESCE(credentials_version, 1) + 1 WHERE id = ? AND shop_uid = ?"
            ).bind(id, user.uid),
            env.DB.prepare(
              "UPDATE hr_employees SET status = 'SUSPENDED', updated_at = ? WHERE business_id = ? AND staff_id = ? AND status = 'ACTIVE'"
            ).bind(stamp, user.uid, id),
          ]);
          await env.DB.prepare(
            'UPDATE role_assignments SET active = 0, updated_at = ? WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?)'
          )
            .bind(stamp, user.uid, id, id)
            .run()
            .catch(() => undefined);
          await env.DB.prepare(
            `INSERT INTO role_assignment_events (
              id, business_id, assignment_id, subject_uid, role_id, event_type,
              from_status, to_status, starts_at, expires_at, actor_uid, created_at
            )
            SELECT 'rae_' || id || '_' || ?, business_id, id, subject_uid, role_id, 'revoked',
              status, 'revoked', starts_at, expires_at, ?, ?
            FROM role_assignments
            WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?) AND status <> 'revoked'`
          )
            .bind(stamp, user.uid, stamp, user.uid, id, id)
            .run();
          await env.DB.prepare(
            `UPDATE role_assignments SET status = 'revoked', status_changed_at = ?, status_changed_by = ?
             WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?) AND status <> 'revoked'`
          )
            .bind(stamp, user.uid, user.uid, id, id)
            .run();
          await touchVendorStateVersionEdge(env.DB, user.uid);
          const nextStaff = await listShopStaffEdge(env.DB, user.uid);
          await upsertVendorQuotaSnapshotEdge(env.DB, user.uid, {
            staffCount: nextStaff.filter((s) => s.active !== false).length,
            managerCount: nextStaff.filter((s) => s.active !== false && s.role === 'manager').length,
          });
          return json({ staff: nextStaff });
        }
        const requestedHrEmployeeId = typeof body.hr_employee_id === 'string' ? body.hr_employee_id.trim().slice(0, 64) : '';
        const linkedHrEmployee = requestedHrEmployeeId
          ? await env.DB.prepare(
              'SELECT id, staff_id, employee_code, branch_id, status FROM hr_employees WHERE id = ? AND business_id = ? LIMIT 1'
            ).bind(requestedHrEmployeeId, user.uid).first<{
              id: string; staff_id: string | null; employee_code: string; branch_id: string; status: string;
            }>()
          : null;
        if (requestedHrEmployeeId && !linkedHrEmployee) {
          return json({ error: 'Employee record not found.', code: 'EMPLOYEE_NOT_FOUND' }, 404);
        }
        if (linkedHrEmployee?.staff_id) {
          return json({ error: 'This employee already has a linked staff account.', code: 'EMPLOYEE_ALREADY_LINKED' }, 409);
        }
        if (linkedHrEmployee?.status === 'TERMINATED') {
          return json({ error: 'A terminated employee cannot be provisioned for staff sign-in.', code: 'EMPLOYEE_TERMINATED' }, 409);
        }
        if (linkedHrEmployee) {
          await requireLegacyPermission(request, env, 'staff.manage', linkedHrEmployee.branch_id);
        }
        const id = String(body.id || '').trim() || `st_${requestedHrEmployeeId ? randomHex(16) : randomHex(5)}`;
        const name = String(body.name || '').trim().slice(0, 60);
        if (!name) return json({ error: 'Staff member name is required' }, 400);
        const requested = body.role === undefined || body.role === '' ? 'cashier' : body.role;
        if (!isAssignableRole(requested)) return json({ error: 'Unknown role.', code: 'INVALID_ROLE' }, 400);
        const role = requested as VendorStaffRole;
        if (role === 'owner' && staffActor.actorRole !== 'owner' && staffActor.actorRole !== 'admin') {
          return json({ error: 'Only Owners can assign the owner role.' }, 403);
        }
        const pinRaw = typeof body.pin === 'string' ? body.pin.trim() : '';
        const existing = await env.DB.prepare('SELECT * FROM shop_staff WHERE id = ? AND shop_uid = ?')
          .bind(id, user.uid)
          .first<ShopStaffRow>();
        if (linkedHrEmployee && existing) {
          return json({ error: 'A new staff identity is required to link this employee record.', code: 'STAFF_IDENTITY_EXISTS' }, 409);
        }
        // Ids are unique across all businesses, so never write over another business's row.
        if (!existing && (await env.DB.prepare('SELECT 1 AS taken FROM shop_staff WHERE id = ?').bind(id).first())) {
          return json({ error: 'Staff member not found.' }, 404);
        }
        // Nobody changes their own role, or touches someone at or above their own.
        const isSelf = id === staffActor.staffId;
        const keepsOwnRole = isSelf && existing?.role === role;
        if (
          !keepsOwnRole &&
          (isSelf && staffActor.actorRole !== 'owner' ||
            !canManageRole(staffActor.actorRole, role) ||
            (existing && !canManageRole(staffActor.actorRole, existing.role)))
        ) {
          return json({ error: 'You cannot assign or change a role at or above your own.', code: 'ROLE_ABOVE_CLEARANCE' }, 403);
        }
        // PINs are phased out: no new PIN is accepted. Staff sign in with a company ID and password,
        // issued after saving (POST /api/business/staff/credentials). Existing PIN hashes are kept only for the legacy verify-pin fallback.
        if (pinRaw) {
          return json({ error: 'Till PINs are no longer set. Save the staff member, then issue their company ID and password.' }, 400);
        }
        const active = linkedHrEmployee ? (linkedHrEmployee.status === 'ACTIVE' ? 1 : 0) : (body.active === undefined ? 1 : body.active ? 1 : 0);
        const previousEnd = (existing as { contract_end?: string | null } | null)?.contract_end || null;
        const requestedEnd = body.contract_end === undefined ? previousEnd : parseContractEnd(body.contract_end);
        if (requestedEnd === undefined) {
          return json({ error: 'Enter the contract end date as a real date.', code: 'INVALID_CONTRACT_END' }, 400);
        }
        // The owner has no contract: an end date would lock the business out of its own account.
        const contractEnd = role === 'owner' ? null : requestedEnd;
        if (contractEnd !== previousEnd && isSelf && staffActor.actorRole !== 'owner') {
          return json({ error: 'You cannot change your own contract end date.', code: 'ROLE_ABOVE_CLEARANCE' }, 403);
        }
        const currentStaff = await listShopStaffEdge(env.DB, user.uid);
        const entitlements = await computeVendorEntitlementsEdge(env.DB, user, undefined, undefined, currentStaff);
        try {
          assertWithinStaffQuota({
            entitlements,
            existingStaff: currentStaff,
            nextMember: { id, role, active: Boolean(active) },
          });
        } catch (err) {
          if (err instanceof QuotaExceededError) {
            return json({ error: err.message, code: 'quota_exceeded' }, 402);
          }
          throw err;
        }
        // New staff get an unusable PIN hash (random secret nobody knows), so verify-pin can never sign them in.
        const pinSalt = existing ? existing.pin_salt : randomHex(8);
        const pinHash = existing ? existing.pin_hash : await hashStaffPinEdge(randomHex(16), pinSalt);
        const credentialsChanged =
          Boolean(existing) &&
          (existing!.role !== role || Boolean(existing!.active) !== Boolean(active) || contractEnded(contractEnd));
        const existingVersion = Number((existing as { credentials_version?: number | null } | null)?.credentials_version ?? 1) || 1;
        // New rows start at an epoch-based version so a re-created id can never revive an old token.
        const nextVersion = existing
          ? credentialsChanged
            ? existingVersion + 1
            : existingVersion
          : Math.max(2, Math.floor(Date.now() / 1000));
        // Provision one deterministic ERP employee identity for each operational staff identity.
        const identityHash = await sha256Hex(user.uid + ':' + id);
        const employeeId = linkedHrEmployee?.id || ('emp_staff_' + identityHash.slice(0, 24));
        const employeeCode = linkedHrEmployee?.employee_code || ('EMP-' + identityHash.slice(0, 16).toUpperCase());
        const employeeStatus = active ? 'ACTIVE' : 'SUSPENDED';
        const staffWrite = linkedHrEmployee
          ? env.DB.prepare(
              `INSERT INTO shop_staff (
                 id, shop_uid, name, role, pin_salt, pin_hash, active, status, created, credentials_version, contract_end
               )
               SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
               WHERE EXISTS (
                 SELECT 1 FROM hr_employees
                 WHERE id = ? AND business_id = ? AND staff_id IS NULL AND status <> 'TERMINATED'
               )`
            ).bind(
              id, user.uid, name, role, pinSalt, pinHash, active, active ? 'active' : 'inactive',
              stamp, nextVersion, contractEnd, employeeId, user.uid
            )
          : env.DB.prepare(
              `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created, credentials_version, contract_end)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role, pin_salt = excluded.pin_salt,
                 pin_hash = excluded.pin_hash, active = excluded.active, status = excluded.status,
                 credentials_version = excluded.credentials_version, contract_end = excluded.contract_end
               WHERE shop_staff.shop_uid = excluded.shop_uid`
            ).bind(
              id, user.uid, name, role, pinSalt, pinHash, active, active ? 'active' : 'inactive',
              existing?.created || stamp, nextVersion, contractEnd
            );
        const hrWrite = linkedHrEmployee
          ? env.DB.prepare(
              `UPDATE hr_employees
               SET staff_id = ?, updated_at = ?
               WHERE id = ? AND business_id = ? AND staff_id IS NULL AND status <> 'TERMINATED'
                 AND EXISTS (SELECT 1 FROM shop_staff WHERE id = ? AND shop_uid = ?)`
            ).bind(id, stamp, employeeId, user.uid, id, user.uid)
          : env.DB.prepare(
              `INSERT INTO hr_employees (
                 id, business_id, branch_id, staff_id, employee_code, full_name, department, job_title,
                 employment_type, payment_method, hire_date, status, verification_status, created_by,
                 created_at, updated_at
               ) VALUES (?, ?, 'main', ?, ?, ?, 'Operations', ?, 'PERMANENT', 'MPESA', ?, ?, 'NEEDS_VERIFICATION', ?, ?, ?)
               ON CONFLICT(business_id, staff_id) WHERE staff_id IS NOT NULL AND trim(staff_id) <> ''
               DO UPDATE SET full_name = excluded.full_name, status = CASE WHEN hr_employees.status = 'TERMINATED' THEN 'TERMINATED' WHEN excluded.status = 'SUSPENDED' THEN 'SUSPENDED' ELSE hr_employees.status END, updated_at = excluded.updated_at`
            ).bind(
              employeeId, user.uid, id, employeeCode, name,
              role.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()),
              stamp.slice(0, 10), employeeStatus, staffActor.staffId || user.uid, stamp, stamp
            );
        await env.DB.batch!([staffWrite, hrWrite]);
        if (linkedHrEmployee) {
          const confirmedLink = await env.DB.prepare(
            'SELECT staff_id FROM hr_employees WHERE id = ? AND business_id = ? LIMIT 1'
          ).bind(employeeId, user.uid).first<{ staff_id: string | null }>();
          const confirmedStaff = await env.DB.prepare(
            'SELECT id FROM shop_staff WHERE id = ? AND shop_uid = ? LIMIT 1'
          ).bind(id, user.uid).first<{ id: string }>();
          if (confirmedLink?.staff_id !== id || !confirmedStaff) {
            await env.DB.prepare('DELETE FROM shop_staff WHERE id = ? AND shop_uid = ? AND company_id IS NULL').bind(id, user.uid).run();
            return json({ error: 'The employee record changed during linking. Refresh and try again.', code: 'EMPLOYEE_LINK_CONFLICT' }, 409);
          }
        }

        if (active) {
          await env.DB.prepare(
            'UPDATE role_assignments SET role_id = ?, updated_at = ? WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?)'
          )
            .bind(role, stamp, user.uid, id, id)
            .run()
            .catch(() => undefined);
        } else {
          await env.DB.prepare(
            'UPDATE role_assignments SET active = 0, updated_at = ? WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?)'
          )
            .bind(stamp, user.uid, id, id)
            .run()
            .catch(() => undefined);
          await env.DB.prepare(
            `INSERT INTO role_assignment_events (
              id, business_id, assignment_id, subject_uid, role_id, event_type,
              from_status, to_status, starts_at, expires_at, actor_uid, created_at
            )
            SELECT 'rae_' || id || '_' || ?, business_id, id, subject_uid, role_id, 'revoked',
              status, 'revoked', starts_at, expires_at, ?, ?
            FROM role_assignments
            WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?) AND status <> 'revoked'`
          )
            .bind(stamp, user.uid, stamp, user.uid, id, id)
            .run();
          await env.DB.prepare(
            `UPDATE role_assignments SET status = 'revoked', status_changed_at = ?, status_changed_by = ?
             WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?) AND status <> 'revoked'`
          )
            .bind(stamp, user.uid, user.uid, id, id)
            .run();
        }
        await touchVendorStateVersionEdge(env.DB, user.uid);
        const nextStaff = await listShopStaffEdge(env.DB, user.uid);
        await upsertVendorQuotaSnapshotEdge(env.DB, user.uid, {
          staffCount: nextStaff.filter((s) => s.active !== false).length,
          managerCount: nextStaff.filter((s) => s.active !== false && s.role === 'manager').length,
        });
        return json({ staff: nextStaff });
      }

      // Till approvals: a supervisor approves on the cashier's screen with their own company ID and password.
      if (pathname === '/api/business/approvals/grant' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const ctx = await requireBusiness(request, env);
        const action = body.action;
        const terminalId = typeof body.terminal_id === 'string' ? body.terminal_id.trim().slice(0, 64) : '';
        const amountMinor = Math.round(Number(body.amount_minor));
        if (!ctx.staff_id) return json({ error: 'Sign in with your company ID first.', code: 'FORBIDDEN' }, 403);
        if (!isTillAction(action) || !terminalId || !Number.isFinite(amountMinor) || amountMinor < 0) {
          return json({ error: 'The approval request is incomplete.', code: 'INVALID_APPROVAL' }, 400);
        }
        const companyId = normaliseCompanyId(body.approver_company_id);
        const password = typeof body.approver_password === 'string' ? body.approver_password : '';
        const nowSec = Math.floor(Date.now() / 1000);
        const row = COMPANY_ID_PATTERN.test(companyId)
          ? await env.DB.prepare(
              `SELECT id, shop_uid, name, role, active, password_salt, password_hash, contract_end,
                      lock_stage, failed_attempts, locked_until, permanently_locked
               FROM shop_staff WHERE shop_uid = ? AND company_id = ? AND active = 1 LIMIT 1`
            )
              .bind(user.uid, companyId)
              .first<CompanyLoginRow>()
          : null;
        const state: LockState = row ? lockStateOf(row) : FRESH_LOCK_STATE;
        if (row && blockReason(state, nowSec)) {
          return json({ error: 'This account is paused after too many attempts.', code: 'ACCOUNT_PAUSED' }, 423);
        }
        const candidate = await hashPasswordWeb(password, row?.password_salt || '00'.repeat(16));
        if (!row || !row.password_hash || !constantTimeEqualHex(candidate, row.password_hash)) {
          if (row) await saveLockState(env.DB, user.uid, row.id, afterWrongPassword(state, nowSec));
          return json({ error: 'Company ID or password is not recognised.' }, 401);
        }
        await saveLockState(env.DB, user.uid, row.id, afterCorrectPassword(state));
        if (contractEnded(row.contract_end)) {
          return json({ error: 'This contract has ended. Ask HR.', code: 'CONTRACT_ENDED' }, 403);
        }
        if (row.id === ctx.staff_id) return json({ error: 'Someone else has to approve this.', code: 'SELF_APPROVAL' }, 403);
        if (!canApprove(row.role, amountMinor)) {
          return json({ error: 'This amount is above what that person can approve.', code: 'OVER_LIMIT' }, 403);
        }
        const grant = await createGrant(env.DB, {
          businessId: user.uid,
          branchId: typeof body.branch_id === 'string' && body.branch_id.trim() ? body.branch_id.trim().slice(0, 48) : 'main',
          action,
          terminalId,
          amountMinor,
          requesterStaffId: ctx.staff_id,
          approverStaffId: row.id,
          approverRole: row.role,
        });
        return json({ approval_grant_id: grant.id, expires_at: grant.expires_at });
      }

      if ((pathname === '/api/business/approvals/settings' && request.method === 'GET') || (pathname === '/api/business/approvals/settings' && request.method === 'PUT')) {
        const { user } = await requireSession(request, env);
        const ctx = await requireBusiness(request, env);
        requirePermission(ctx, 'staff.manage');
        if (request.method === 'PUT') {
          const change = (await request.json().catch(() => ({}))) as Record<string, unknown>;
          const aboveMinor = Math.round(Number(change.above_minor ?? 0));
          if (!isTillAction(change.action) || typeof change.required !== 'boolean' || !Number.isFinite(aboveMinor) || aboveMinor < 0) {
            return json({ error: 'Choose an action and whether it needs approval.', code: 'INVALID_APPROVAL' }, 400);
          }
          await saveApprovalSetting(env.DB, user.uid, change.action, change.required, aboveMinor);
        }
        return json({ settings: await listApprovalSettings(env.DB, user.uid) });
      }

      // The owner's own company sign-in is paused: a code to the verified account email reopens it.
      if ((pathname === '/api/business/staff/owner-unlock/request' && request.method === 'POST')
        || (pathname === '/api/business/staff/owner-unlock/confirm' && request.method === 'POST')) {
        const { user } = await requireSession(request, env, body, { allowSignin: true });
        if (user.role !== 'vendor' || !mailerConfigured(env) || !user.email || !user.email_verified) {
          return json({ error: 'This account has no verified email. Use "forgot your ID or password" instead.', code: 'NO_EMAIL' }, 400);
        }
        const companyId = normaliseCompanyId(body.company_id);
        const owner = COMPANY_ID_PATTERN.test(companyId)
          ? await env.DB.prepare("SELECT id FROM shop_staff WHERE shop_uid = ? AND company_id = ? AND role = 'owner' AND active = 1 LIMIT 1")
              .bind(user.uid, companyId)
              .first<{ id: string }>()
          : null;
        if (!owner) return json({ error: 'Only the owner can reopen their sign-in this way.', code: 'OWNER_ONLY' }, 403);
        if (pathname.endsWith('/request')) {
          await issueOtpCode(env, user.uid, user.username, user.email, 'unlock');
          return json({ ok: true, email: maskEmail(user.email) });
        }
        await verifyOtpCode(env.DB, user.uid, user.email, String(body.code || ''), 'unlock');
        await saveLockState(env.DB, user.uid, owner.id, FRESH_LOCK_STATE);
        return json({ ok: true });
      }

      // Staff complete their own password setup using the one-time code issued by HR/IT.
      if (pathname === '/api/business/staff/complete-setup' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body, { allowSignin: true });
        if (user.role !== 'vendor' || !parseVendorProfile(user.vendor_profile)) {
          return json({ error: 'A Business account is required for staff sign-in.', code: 'BUSINESS_ACCOUNT_REQUIRED' }, 403);
        }
        const companyId = normaliseCompanyId(body.company_id);
        const setupCode = typeof body.setup_code === 'string' ? body.setup_code.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        const passwordCheck = checkOwnerCompanyPassword(password, companyId);
        if (!passwordCheck.ok) return json({ error: passwordCheck.message, code: passwordCheck.code }, 400);
        const { userKey, ipKey } = await gateLoginLimit(request, env.DB, `${user.username}:staff-setup:${companyId}`);
        const invite = COMPANY_ID_PATTERN.test(companyId)
          ? await env.DB.prepare(
              `SELECT i.id, i.token_hash, i.expires_at, i.used_at, s.id AS staff_id
               FROM staff_credential_invites i
               JOIN shop_staff s ON s.id = i.staff_id AND s.shop_uid = i.business_id
               WHERE i.business_id = ? AND s.company_id = ? AND s.active = 1
                 AND i.used_at IS NULL AND i.expires_at > ?
               ORDER BY i.created_at DESC, i.id DESC LIMIT 1`
            ).bind(user.uid, companyId, Math.floor(Date.now() / 1000)).first<{ id: string; token_hash: string; expires_at: number; used_at: number | null; staff_id: string }>()
          : null;
        const nowSec = Math.floor(Date.now() / 1000);
        const candidateHash = await sha256Hex(setupCode);
        const valid = Boolean(
          invite &&
          invite.used_at === null &&
          Number(invite.expires_at) > nowSec &&
          constantTimeEqualText(candidateHash, invite.token_hash)
        );
        if (!valid || !invite) {
          await kvCountFailure(env.DB, `rl:${userKey}`, WINDOW_SECONDS);
          await kvCountFailure(env.DB, `rl:${ipKey}`, WINDOW_SECONDS);
          return json({ error: 'Company ID or setup code is not recognised or has expired.' }, 401);
        }
        const salt = randomHex(16);
        const hash = await hashPasswordWeb(password, salt);
        const results = await env.DB.batch!([
          env.DB.prepare(
            `UPDATE shop_staff SET password_salt = ?, password_hash = ?, password_set_at = ?,
               credentials_version = COALESCE(credentials_version, 1) + 1,
               lock_stage = 0, failed_attempts = 0, locked_until = NULL, permanently_locked = 0
             WHERE shop_uid = ? AND id = ? AND company_id = ? AND active = 1
               AND EXISTS (
                 SELECT 1 FROM staff_credential_invites i
                 WHERE i.id = ? AND i.business_id = ? AND i.staff_id = shop_staff.id
                   AND i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > ?
               )
             RETURNING id`
          ).bind(salt, hash, nowSec, user.uid, invite.staff_id, companyId, invite.id, user.uid, candidateHash, nowSec),
          env.DB.prepare(
            'UPDATE staff_credential_invites SET used_at = ? WHERE id = ? AND business_id = ? AND staff_id = ? AND token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING id'
          ).bind(nowSec, invite.id, user.uid, invite.staff_id, candidateHash, nowSec),
        ]);
        if (
          (results[0]?.results?.length ?? 0) !== 1 ||
          (results[1]?.results?.length ?? 0) !== 1
        ) {
          return json({ error: 'Company ID or setup code is not recognised or has expired.' }, 401);
        }
        return json({ ok: true, company_id: companyId });
      }

      // Company ID and password for staff (step 1). The business device session must already exist.
      // A wrong ID, an unknown person and a wrong password return the same 401.
      if (pathname === '/api/business/staff/company-login' && request.method === 'POST') {
        const { user, token } = await requireSession(request, env, body, { allowSignin: true });
        if (user.role !== 'vendor' || !parseVendorProfile(user.vendor_profile)) {
          return json({ error: 'A Business account is required for company sign-in.', code: 'BUSINESS_ACCOUNT_REQUIRED' }, 403);
        }
        const companyId = normaliseCompanyId(body.company_id);
        const password = typeof body.password === 'string' ? body.password : '';
        const nowSec = Math.floor(Date.now() / 1000);
        const row = COMPANY_ID_PATTERN.test(companyId)
          ? await env.DB.prepare(
              `SELECT id, shop_uid, name, role, active, password_salt, password_hash, contract_end,
                      lock_stage, failed_attempts, locked_until, permanently_locked, credentials_version
               FROM shop_staff WHERE shop_uid = ? AND company_id = ? AND active = 1 LIMIT 1`
            )
              .bind(user.uid, companyId)
              .first<CompanyLoginRow>()
          : null;
        const state: LockState = row ? lockStateOf(row) : FRESH_LOCK_STATE;
        const blocked = row ? blockReason(state, nowSec) : null;
        if (blocked?.code === 'PERMANENT') {
          return json({ error: 'This account is paused. Ask your IT admin to reopen it.', code: 'ACCOUNT_PAUSED' }, 423);
        }
        if (blocked?.code === 'COOLDOWN') {
          return json(
            { error: `Too many attempts. Try again in about ${Math.ceil(blocked.retryAfter / 60)} min.`, code: 'COOLDOWN', retry_after: blocked.retryAfter },
            429
          );
        }
        // Always pay one hash, so unknown IDs cost the same as wrong passwords.
        const salt = row?.password_salt || '00'.repeat(16);
        const candidate = await hashPasswordWeb(password, salt);
        const ok = Boolean(row && row.password_hash) && constantTimeEqualHex(candidate, row!.password_hash as string);
        if (!ok || !row) {
          if (row) await saveLockState(env.DB, user.uid, row.id, afterWrongPassword(state, nowSec));
          return json({ error: 'Company ID or password is not recognised.' }, 401);
        }
        if (contractEnded(row.contract_end)) {
          return json({ error: 'This contract has ended. Ask HR.', code: 'CONTRACT_ENDED' }, 403);
        }
        await saveLockState(env.DB, user.uid, row.id, afterCorrectPassword(state));
        await env.DB.prepare('UPDATE sessions SET risk_tier = ? WHERE digest = ?')
          .bind(riskTierForRole(row.role), await sha256Hex(token))
          .run();
        await env.DB.prepare("UPDATE sessions SET scope = 'full', staff_required = 1, expires = MAX(expires, ?) WHERE digest = ? AND scope = 'signin'")
          .bind(nowSec + 12 * 3600, await sha256Hex(token))
          .run();
        const assigned = await env.DB.prepare(
          'SELECT role_id FROM role_assignments WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?) AND active = 1 AND status = \'active\' AND (starts_at IS NULL OR starts_at <= ?) AND (expires_at IS NULL OR expires_at > ?) LIMIT 50'
        )
          .bind(user.uid, row.id, row.id, new Date().toISOString(), new Date().toISOString())
          .all<{ role_id: string }>()
          .catch(() => ({ results: [] as Array<{ role_id: string }> }));
        const roles = Array.from(new Set([row.role, ...(assigned.results || []).map((r) => r.role_id)]));
        const exp = nowSec + STAFF_TOKEN_TTL_SECONDS;
        const staffToken = await signStaffToken(await sha256Hex(token), {
          sid: row.id,
          uid: user.uid,
          exp,
          cv: Number(row.credentials_version ?? 1) || 1,
        });
        return json({
          ok: true,
          staff_token: staffToken,
          staff_token_expires_at: new Date(exp * 1000).toISOString(),
          role: row.role,
          roles,
          unlocked_owner: row.role === 'owner' || row.role === 'manager',
          staff: { id: row.id, name: row.name, role: row.role },
        });
      }

      // Check out: the employee's shift ends. The device session drops back to sign-in only, so the
      // staff token stops working everywhere (the guard refuses sign-in-only sessions) and the next person
      // signs in with their own company ID and password. The owner account session is covered the same way.
      if (pathname === '/api/business/staff/checkout' && request.method === 'POST') {
        const { token } = await requireSession(request, env, body, { allowSignin: true });
        await env.DB.prepare("UPDATE sessions SET scope = 'signin' WHERE digest = ?").bind(await sha256Hex(token)).run();
        return json({ ok: true, signed_out: true });
      }

      // Issue a company ID and a one-time password (HR registers the person; IT admin issues these).
      // The password is returned once and only its salted hash is stored.
      if (pathname === '/api/business/staff/credentials' && request.method === 'POST') {
        // Not staff.manage: the IT admin issues sign-ins without being able to add, edit or remove people.
        const ctx = await requireBusiness(request, env);
        const staffId = String(body.staff_id || '').trim().slice(0, 96);
        const member = staffId
          ? await env.DB.prepare('SELECT id, role FROM shop_staff WHERE shop_uid = ? AND id = ? AND active = 1 LIMIT 1')
              .bind(ctx.business_id, staffId)
              .first<{ id: string; role: string }>()
          : null;
        if (!canIssueCredentials(ctx.role, 'cashier')) {
          return json({ error: 'Only the owner, HR or the IT admin can issue sign-in details.', code: 'FORBIDDEN' }, 403);
        }
        if (!member) return json({ error: 'Staff member not found.' }, 404);
        if (!canIssueCredentials(ctx.role, member.role)) {
          return json({ error: 'You cannot issue sign-in details for someone at or above your own role.', code: 'ROLE_ABOVE_CLEARANCE' }, 403);
        }
        let companyId = '';
        for (let attempt = 0; attempt < 5 && !companyId; attempt += 1) {
          const candidate = generateCompanyId(roleCodeFor(member.role), secureRandomIndex);
          const taken = await env.DB.prepare('SELECT 1 AS taken FROM shop_staff WHERE shop_uid = ? AND company_id = ? LIMIT 1')
            .bind(ctx.business_id, candidate)
            .first();
          if (!taken) companyId = candidate;
        }
        if (!companyId) return json({ error: 'Could not issue a unique company ID. Try again.' }, 503);
        // The employee chooses their own password. This code is random, short-lived and stored only as a hash.
        const setupCode = generatePassword(secureRandomIndex);
        const nowSec = Math.floor(Date.now() / 1000);
        const inviteId = `sci_${randomHex(16)}`;
        const tokenHash = await sha256Hex(setupCode);
        const expiresAt = nowSec + 24 * 60 * 60;
        const results = await env.DB.batch!([
          env.DB.prepare(
            'UPDATE staff_credential_invites SET used_at = ? WHERE business_id = ? AND staff_id = ? AND used_at IS NULL'
          ).bind(nowSec, ctx.business_id, member.id),
          env.DB.prepare(
            `UPDATE shop_staff SET company_id = ?, password_salt = NULL, password_hash = NULL, password_set_at = NULL,
               credentials_version = COALESCE(credentials_version, 1) + 1,
               lock_stage = 0, failed_attempts = 0, locked_until = NULL, permanently_locked = 0
             WHERE shop_uid = ? AND id = ? AND active = 1
             RETURNING id`
          ).bind(companyId, ctx.business_id, member.id),
          env.DB.prepare(
            'INSERT INTO staff_credential_invites (id, business_id, staff_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          ).bind(inviteId, ctx.business_id, member.id, tokenHash, expiresAt, nowSec),
        ]);
        if ((results[1]?.results?.length ?? 0) !== 1) {
          await env.DB.prepare('UPDATE staff_credential_invites SET used_at = ? WHERE business_id = ? AND staff_id = ? AND id = ?').bind(nowSec, ctx.business_id, member.id, inviteId).run();
          return json({ error: 'Staff member changed while issuing the setup code. Retry.' }, 409);
        }
        return json({
          ok: true,
          company_id: companyId,
          setup_code: setupCode,
          expires_at: new Date(expiresAt * 1000).toISOString(),
          shown_once: true,
        });
      }

      // Owner company sign-in: first-time setup, and recovery of a lost ID or password. Every computer
      // knows the account login, so saving needs proof only the owner has: a code sent to the account's
      // verified email (the account password only when this server cannot send email).
      // GET shows the company ID and, once one exists, needs an owner staff session.
      if (pathname === '/api/business/owner-setup' && request.method === 'GET') {
        const access = await ownerSetupAccess(request, env, body);
        if (!access) return json({ error: 'Only the owner can set up the company password.', code: 'OWNER_ONLY' }, 403);
        const row = await env.DB.prepare('SELECT company_id FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1')
          .bind(access.businessId, ownerStaffId(access.businessId))
          .first<{ company_id: string | null }>();
        return json({ ok: true, needs_setup: !row?.company_id, company_id: row?.company_id ?? null });
      }
      if (pathname === '/api/business/owner-setup/code' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body, { allowSignin: true });
        if (user.role !== 'vendor') return json({ error: 'Only the owner can set up the company password.', code: 'OWNER_ONLY' }, 403);
        // Reserved Dev accounts use their account password as owner proof; their placeholder email is not deliverable.
        if (isTestAccountUid(user.uid) || !mailerConfigured(env) || !user.email || !user.email_verified) {
          return json({ ok: true, method: 'password' });
        }
        await issueOtpCode(env, user.uid, user.username, user.email, 'owner');
        return json({ ok: true, method: 'email', email: maskEmail(user.email) });
      }
      if (pathname === '/api/business/owner-setup' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body, { allowSignin: true });
        if (user.role !== 'vendor') return json({ error: 'Only the owner can set up the company password.', code: 'OWNER_ONLY' }, 403);
        const businessId = user.uid;
        const password = typeof body.password === 'string' ? body.password : '';
        const ownerId = ownerStaffId(businessId);
        const existing = await env.DB.prepare('SELECT company_id FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1')
          .bind(businessId, ownerId)
          .first<{ company_id: string | null }>();
        let companyId = existing?.company_id || '';
        for (let attempt = 0; attempt < 5 && !companyId; attempt += 1) {
          const candidate = generateCompanyId(roleCodeFor('owner'), secureRandomIndex);
          const taken = await env.DB.prepare('SELECT 1 AS taken FROM shop_staff WHERE shop_uid = ? AND company_id = ? LIMIT 1')
            .bind(businessId, candidate)
            .first();
          if (!taken) companyId = candidate;
        }
        if (!companyId) return json({ error: 'Could not issue a unique company ID. Try again.', code: 'ID_UNAVAILABLE' }, 503);
        // Check the new password first, so a weak one does not use up the emailed code.
        const check = checkOwnerCompanyPassword(password, companyId);
        if (!check.ok) return json({ error: check.message, code: check.code }, 400);
        // Keep real businesses on verified-email OTP. Reserved Dev accounts prove ownership with their account password.
        if (!isTestAccountUid(user.uid) && mailerConfigured(env) && user.email && user.email_verified) {
          await verifyOtpCode(env.DB, user.uid, user.email, String(body.code || ''), 'owner');
        } else {
          const { userKey, ipKey } = await gateLoginLimit(request, env.DB, user.username);
          const accountPassword = typeof body.account_password === 'string' ? body.account_password : '';
          if (!accountPassword || !(await verifyCredentials(env.DB, user.username, accountPassword, false, env))) {
            await kvCountFailure(env.DB, `rl:${userKey}`, WINDOW_SECONDS);
            await kvCountFailure(env.DB, `rl:${ipKey}`, WINDOW_SECONDS);
            return json({ error: 'Enter the correct account password.', code: 'PROOF_REQUIRED' }, 401);
          }
        }
        const saltBytes = new Uint8Array(16);
        crypto.getRandomValues(saltBytes);
        const salt = [...saltBytes].map((b) => b.toString(16).padStart(2, '0')).join('');
        const hash = await hashPasswordWeb(password, salt);
        const nowIso = new Date().toISOString();
        // The owner row is created on first use. Its PIN fields are unusable random values: owners sign in by company ID only.
        await env.DB.prepare(
          `INSERT OR IGNORE INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created, credentials_version)
           VALUES (?, ?, 'Owner', 'owner', ?, ?, 1, 'active', ?, 2)`
        )
          .bind(ownerId, businessId, randomHex(8), randomHex(16), nowIso)
          .run();
        const updated = await env.DB.prepare(
          `UPDATE shop_staff SET company_id = ?, password_salt = ?, password_hash = ?, password_set_at = ?,
             lock_stage = 0, failed_attempts = 0, locked_until = NULL, permanently_locked = 0,
             active = 1, status = 'active', credentials_version = COALESCE(credentials_version, 1) + 1
           WHERE shop_uid = ? AND id = ?`
        )
          .bind(companyId, salt, hash, Math.floor(Date.now() / 1000), businessId, ownerId)
          .run();
        if (!(updated.meta?.changes ?? 0)) return json({ error: 'Could not save the company password. Try again.' }, 503);
        return json({ ok: true, company_id: companyId });
      }

      // Device session length for the business account (step 2). IT admin or owner (staff.manage).
      if (pathname === '/api/business/security-settings' && request.method === 'GET') {
        const ctx = await requireBusiness(request, env);
        requirePermission(ctx, 'staff.manage');
        return json({
          ok: true,
          device_session_hours: await deviceSessionHoursFor(env.DB, ctx.business_id),
          choices: DEVICE_SESSION_HOURS,
        });
      }
      if (pathname === '/api/business/security-settings' && request.method === 'PUT') {
        const ctx = await requireBusiness(request, env);
        requirePermission(ctx, 'staff.manage');
        // The shared body parser only reads JSON for POST/DELETE, so read this PUT's JSON here.
        const putBody = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const hours = Number(putBody.device_session_hours);
        if (!isDeviceSessionHours(hours)) {
          return json({ error: 'Choose 24 hours, 1 week, 30 days or 90 days.', code: 'INVALID_DEVICE_SESSION' }, 400);
        }
        await env.DB.prepare(
          `INSERT INTO business_security_settings (business_id, device_session_hours, updated_at, updated_by)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(business_id) DO UPDATE SET device_session_hours = excluded.device_session_hours,
             updated_at = excluded.updated_at, updated_by = excluded.updated_by`
        )
          .bind(ctx.business_id, hours, new Date().toISOString(), ctx.uid)
          .run();
        return json({ ok: true, device_session_hours: hours });
      }

      // Reopen a paused account. The owner can reopen anyone; anyone else with staff.manage cannot reopen an IT admin.
      if (pathname === '/api/business/staff/unlock' && request.method === 'POST') {
        const ctx = await requireBusiness(request, env);
        requirePermission(ctx, 'staff.manage');
        const staffId = String(body.staff_id || '').trim().slice(0, 96);
        const member = staffId
          ? await env.DB.prepare('SELECT id, role FROM shop_staff WHERE shop_uid = ? AND id = ? LIMIT 1')
              .bind(ctx.business_id, staffId)
              .first<{ id: string; role: string }>()
          : null;
        if (!member) return json({ error: 'Staff member not found.' }, 404);
        if (member.role === 'it_admin' && ctx.role !== 'owner') {
          return json({ error: 'Only the owner can reopen an IT admin account.', code: 'OWNER_ONLY' }, 403);
        }
        await env.DB.prepare(
          'UPDATE shop_staff SET lock_stage = 0, failed_attempts = 0, locked_until = NULL, permanently_locked = 0 WHERE shop_uid = ? AND id = ?'
        )
          .bind(ctx.business_id, member.id)
          .run();
        return json({ ok: true });
      }

      if (pathname === '/api/business/branding' && request.method === 'GET') {
        // The company's look, shown on every computer signed in to this company, including before staff sign-in.
        const { user } = await requireSession(request, env, undefined, { allowSignin: true });
        const vendor = parseVendorProfile(user.vendor_profile);
        if (user.role !== 'vendor' || !vendor) {
          return json({ error: 'A Business account is required.', code: 'BUSINESS_ACCOUNT_REQUIRED' }, 403);
        }
        const row = await env.DB.prepare(
          'SELECT company_name, logo, about, theme_json, colors_json, details_json FROM business_profile_pages WHERE business_id = ? LIMIT 1'
        ).bind(user.uid).first<Record<string, string | null>>();
        let colors = parseColors(row?.colors_json);
        if (!colors.length) {
          try { colors = parseColors([JSON.parse(row?.theme_json || '{}').accent]); } catch { colors = []; }
        }
        // The signed-in person's role, so screens offer only what it may do. The server still enforces it.
        const actorRole = await resolveStaffActorForBusiness(
          env.DB, request, { uid: user.uid, role: user.role, admin: user.admin }, { env }
        ).then((a) => a.actorRole).catch(() => null);
        return json({
          ok: true,
          actor_role: actorRole,
          branding: {
            company_name: row?.company_name || vendor.shop_name || '',
            logo: isLogoDataUrl(row?.logo) ? row!.logo : '',
            description: row?.about || '',
            colors,
            details: parseDetails(row?.details_json).filter((d) => d.public).map(({ key, value }) => ({ key, value })),
          },
        });
      }

      if (pathname === '/api/business/staff/signin-options' && request.method === 'GET') {
        // Allowed in a sign-in-only session. Returns only what the role picker needs:
        // id, name and roles. Never PIN material, contact details or other businesses.
        const { user } = await requireSession(request, env, undefined, { allowSignin: true });
        if (user.role !== 'vendor' || !parseVendorProfile(user.vendor_profile)) {
          return json({ error: 'A Business account is required for company sign-in.', code: 'BUSINESS_ACCOUNT_REQUIRED' }, 403);
        }
        const staffRes = await env.DB.prepare(
          'SELECT id, name, role FROM shop_staff WHERE shop_uid = ? AND active = 1 ORDER BY name ASC LIMIT 100'
        )
          .bind(user.uid)
          .all<{ id: string; name: string; role: string }>()
          .catch(() => ({ results: [] as Array<{ id: string; name: string; role: string }> }));
        const assignRes = await env.DB.prepare(
          'SELECT staff_id, role_id FROM role_assignments WHERE business_id = ? AND active = 1 AND status = \'active\' AND (starts_at IS NULL OR starts_at <= ?) AND (expires_at IS NULL OR expires_at > ?) AND staff_id IS NOT NULL LIMIT 2000'
        )
          .bind(user.uid, new Date().toISOString(), new Date().toISOString())
          .all<{ staff_id: string; role_id: string }>()
          .catch(() => ({ results: [] as Array<{ staff_id: string; role_id: string }> }));
        const rolesByStaff = new Map<string, Set<string>>();
        for (const a of assignRes.results || []) {
          if (!rolesByStaff.has(a.staff_id)) rolesByStaff.set(a.staff_id, new Set());
          rolesByStaff.get(a.staff_id)!.add(a.role_id);
        }
        return json({
          staff: (staffRes.results || []).map((r) => ({
            id: r.id,
            name: r.name,
            roles: Array.from(new Set([r.role, ...(rolesByStaff.get(r.id) ?? [])])),
          })),
        });
      }
      if (pathname === '/api/business/staff/verify-pin' && request.method === 'POST') {
        // Legacy PIN/owner-password unlock is only for an already-authenticated business session.
        // Initial business access must use company-login, never this alternate path.
        const { user, token } = await requireSession(request, env, body);
        if (user.role !== 'vendor' || !parseVendorProfile(user.vendor_profile)) {
          return json({ error: 'A Business account is required for company sign-in.', code: 'BUSINESS_ACCOUNT_REQUIRED' }, 403);
        }
        const upgradeSession = async () => {
          await env.DB.prepare("UPDATE sessions SET scope = 'full', expires = MAX(expires, ?) WHERE digest = ? AND scope = 'signin'")
            .bind(Math.floor(Date.now() / 1000) + 12 * 3600, await sha256Hex(token))
            .run();
        };
        if (typeof body.password === 'string' && body.password.length > 0) {
          const verified = await verifyCredentials(env.DB, user.username, body.password, true, env);
          if (!verified) return json({ error: 'Incorrect owner password' }, 401);
          await upgradeSession();
          // A company sign-in session only works with a staff token, so hand the owner their own. Without it
          // the app drops the locked person's token and the unlocked till is sent back to company sign-in.
          const ownerToken = await staffTokenFor(env.DB, await sha256Hex(token), user.uid, ownerStaffId(user.uid));
          return json({ ok: true, unlocked_owner: true, staff: null, ...(ownerToken ? { staff_token: ownerToken } : {}) });
        }
        const pin = String(body.pin || '').trim();
        if (!/^\d{4}$/.test(pin)) return json({ error: 'Enter a 4-digit PIN' }, 400);
        const pinKey = `staffpin:${user.uid}`;
        const namedStaffId = String(body.staff_id || '').trim().slice(0, 96);
        if (namedStaffId) {
          // A-3b: the person names themselves; their PIN is checked against their own row only.
          const staffKey = `staffpin:${user.uid}:s:${namedStaffId}`;
          const deviceId = String(request.headers.get('x-device-id') || '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
          // No business-wide key here: one person's wrong PINs lock only their own staff id (and the till they used).
          const keys: Array<[string, number]> = [[staffKey, STAFF_PIN_ATTEMPT_LIMIT]];
          if (deviceId) keys.push([`staffpin:${user.uid}:d:${deviceId}`, STAFF_PIN_DEVICE_ATTEMPT_LIMIT]);
          const wait = await checkRateLimit(env.DB, keys);
          if (wait > 0) {
            throw new EdgeApiError(
              429,
              `Too many wrong PIN attempts. Try again in about ${Math.floor(wait / 60) + 1} min.`,
              undefined,
              wait
            );
          }
          const row = await env.DB.prepare('SELECT * FROM shop_staff WHERE shop_uid = ? AND id = ? AND active = 1 LIMIT 1')
            .bind(user.uid, namedStaffId)
            .first<ShopStaffRow>();
          // Unknown, inactive and wrong-PIN all look identical, and cost the same hash.
          const candidate = await hashStaffPinEdge(pin, row?.pin_salt || 'maze-absent-staff-salt');
          const pinOk = Boolean(row) && constantTimeEqualHex(candidate, row!.pin_hash);
          if (!pinOk) {
            for (const [k] of keys) await kvCountFailure(env.DB, `rl:${k}`, WINDOW_SECONDS);
            return json({ error: 'Invalid staff ID or PIN' }, 401);
          }
          const matchedRow = row as ShopStaffRow;
          const assigned = await env.DB.prepare(
            'SELECT role_id FROM role_assignments WHERE business_id = ? AND (subject_uid = ? OR staff_id = ?) AND active = 1 AND status = \'active\' AND (starts_at IS NULL OR starts_at <= ?) AND (expires_at IS NULL OR expires_at > ?) LIMIT 50'
          )
            .bind(user.uid, matchedRow.id, matchedRow.id, new Date().toISOString(), new Date().toISOString())
            .all<{ role_id: string }>()
            .catch(() => ({ results: [] as Array<{ role_id: string }> }));
          const heldRoles = Array.from(new Set([matchedRow.role, ...(assigned.results || []).map((r) => r.role_id)]));
          const requestedRole = String(body.requested_role || '').trim().slice(0, 64);
          if (requestedRole && !heldRoles.includes(requestedRole)) {
            return json({ error: 'That role is not assigned to you.' }, 403);
          }
          await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(`rl:${staffKey}`).run();
          await upgradeSession();
          await env.DB.prepare('UPDATE sessions SET risk_tier = ? WHERE digest = ?')
            .bind(riskTierForRole(matchedRow.role), await sha256Hex(token))
            .run();
          const namedExp = Math.floor(Date.now() / 1000) + STAFF_TOKEN_TTL_SECONDS;
          const namedToken = await signStaffToken(await sha256Hex(token), {
            sid: matchedRow.id,
            uid: user.uid,
            exp: namedExp,
            cv: Number((matchedRow as { credentials_version?: number | null }).credentials_version ?? 1) || 1,
          });
          return json({
            ok: true,
            staff_token: namedToken,
            staff_token_expires_at: new Date(namedExp * 1000).toISOString(),
            role: requestedRole || matchedRow.role,
            roles: heldRoles,
            unlocked_owner: matchedRow.role === 'owner' || matchedRow.role === 'manager',
            staff: {
              id: matchedRow.id,
              shop_uid: matchedRow.shop_uid,
              name: matchedRow.name,
              role: matchedRow.role,
              active: Boolean(matchedRow.active),
              created: matchedRow.created,
            } satisfies VendorStaffMember,
          });
        }
        const pinWait = await checkRateLimit(env.DB, [[pinKey, STAFF_PIN_ATTEMPT_LIMIT]]);
        if (pinWait > 0) {
          throw new EdgeApiError(
            429,
            `Too many wrong PIN attempts. Try again in about ${Math.floor(pinWait / 60) + 1} min.`,
            undefined,
            pinWait
          );
        }
        const staffRows = await env.DB.prepare('SELECT * FROM shop_staff WHERE shop_uid = ? AND active = 1')
          .bind(user.uid)
          .all<ShopStaffRow>();
        let matched: ShopStaffRow | null = null;
        for (const s of staffRows.results) {
          const candidate = await hashStaffPinEdge(pin, s.pin_salt);
          if (constantTimeEqualHex(candidate, s.pin_hash)) {
            matched = s;
            break;
          }
        }
        if (!matched) {
          await kvCountFailure(env.DB, `rl:${pinKey}`, WINDOW_SECONDS);
          return json({ error: 'Invalid 4-digit Till PIN' }, 401);
        }
        await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(`rl:${pinKey}`).run();
        await upgradeSession();
        const staffTokenExp = Math.floor(Date.now() / 1000) + STAFF_TOKEN_TTL_SECONDS;
        const staffToken = await signStaffToken(await sha256Hex(token), {
          sid: matched.id,
          uid: user.uid,
          exp: staffTokenExp,
          cv: Number((matched as { credentials_version?: number | null }).credentials_version ?? 1) || 1,
        });
        return json({
          ok: true,
          staff_token: staffToken,
          staff_token_expires_at: new Date(staffTokenExp * 1000).toISOString(),
          unlocked_owner: matched.role === 'owner' || matched.role === 'manager',
          staff: {
            id: matched.id,
            shop_uid: matched.shop_uid,
            name: matched.name,
            role: matched.role,
            active: Boolean(matched.active),
            created: matched.created,
          } satisfies VendorStaffMember,
        });
      }

      if (pathname === '/api/business/staff/lock-to' && request.method === 'POST') {
        // The signed-in owner locks the till to a lower-privilege staff member.
        // Never issues manager/owner tokens.
        const { user, token } = await requireSession(request, env, body);
        if (
          request.headers.get('x-staff-id') ||
          request.headers.get('x-staff-role') ||
          (await requireBusiness(request, env)).role !== 'owner'
        ) {
          return json({ error: 'Only the owner can lock the till to a staff member.' }, 403);
        }
        const lockStaffId = String(body.staff_id || '').trim().slice(0, 96);
        if (!lockStaffId) return json({ error: 'staff_id is required' }, 400);
        const lockRow = await env.DB.prepare(
          'SELECT * FROM shop_staff WHERE shop_uid = ? AND id = ? AND active = 1 LIMIT 1'
        )
          .bind(user.uid, lockStaffId)
          .first<ShopStaffRow>();
        if (!lockRow) return json({ error: 'Staff member not found or inactive' }, 404);
        if (!['cashier', 'accountant', 'auditor'].includes(lockRow.role)) {
          return json({ error: 'Managers and owners unlock the till with their PIN.' }, 403);
        }
        const lockExp = Math.floor(Date.now() / 1000) + STAFF_TOKEN_TTL_SECONDS;
        const lockToken = await signStaffToken(await sha256Hex(token), {
          sid: lockRow.id,
          uid: user.uid,
          exp: lockExp,
          cv: Number((lockRow as { credentials_version?: number | null }).credentials_version ?? 1) || 1,
        });
        return json({
          ok: true,
          staff_token: lockToken,
          staff_token_expires_at: new Date(lockExp * 1000).toISOString(),
        });
      }

      if (pathname === '/api/business/ads' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const profile = parseVendorProfile(user.vendor_profile);
        const adId = randomHex(5);
        let ad: SponsoredAd;
        try {
          ad = normalizeAd(
            {
              ...body,
              sponsor: body.sponsor || profile?.shop_name || user.username,
              shop_name: body.shop_name || profile?.shop_name || user.username,
              county: body.county || profile?.county,
              town: body.town || profile?.town,
              exact_location: body.exact_location || profile?.exact_location,
              contact_info: body.contact_info || profile?.contact_info,
              owner_uid: user.uid,
              owner_username: user.username,
              ...(profile?.business_type ? { owner_business_type: normalizeBusinessVerticalId(profile.business_type) } : {}),
              ...(profile?.verified_b2b_supplier ? { verified_b2b_supplier: true } : {}),
              active: Boolean(user.admin && body.active !== false),
              status: user.admin ? 'published' : 'unpaid',
            },
            adId,
            nowUtcIso().slice(0, 19)
          );
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Invalid ad details' }, 400);
        }
        await upsertExtendedAdEdge(env.DB, ad);
        const rev = await kvBump(env.DB, 'market:rev');
        await touchVendorStateVersionEdge(env.DB, user.uid);
        return json({ ad, rev });
      }

      if (pathname === '/api/business/ads/manage' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const adId = String(body.id || '').trim();
        if (!adId) return json({ error: 'Missing promotion id' }, 400);
        const existingList = user.admin ? await listAllAdsEdge(env.DB) : await listOwnerAdsEdge(env.DB, user.uid);
        const existing = existingList.find((a) => a.id === adId);
        if (!existing) return json({ error: 'Promotion not found' }, 404);
        if (existing.owner_uid !== user.uid && !user.admin) {
          return json({ error: 'Not allowed to modify another store promotion' }, 403);
        }
        const action = body.action === 'delete' ? 'delete' : 'update';
        if (action === 'delete') {
          await env.DB.prepare('DELETE FROM ads WHERE id = ?').bind(adId).run();
          await env.DB.prepare('DELETE FROM mpesa_payments WHERE ad_id = ?').bind(adId).run();
          const rev = await kvBump(env.DB, 'market:rev');
          return json({ ok: true, deleted: adId, rev });
        }
        const profile = parseVendorProfile(user.vendor_profile);
        let updated: SponsoredAd;
        try {
          updated = normalizeAd(
            {
              ...existing,
              ...body,
              id: existing.id,
              sponsor: body.sponsor || existing.sponsor || profile?.shop_name || user.username,
              shop_name: body.shop_name || existing.shop_name || profile?.shop_name || user.username,
              county: existing.county || profile?.county,
              town: existing.town || profile?.town,
              exact_location: existing.exact_location || profile?.exact_location,
              contact_info: existing.contact_info || profile?.contact_info,
              owner_uid: existing.owner_uid,
              owner_username: existing.owner_username,
              ...(existing.owner_business_type || profile?.business_type
                ? {
                    owner_business_type: normalizeBusinessVerticalId(
                      existing.owner_business_type || profile?.business_type
                    ),
                  }
                : {}),
              ...(existing.verified_b2b_supplier || profile?.verified_b2b_supplier
                ? { verified_b2b_supplier: true }
                : {}),
              active: existing.active,
              status: existing.status,
              mpesa_receipt: existing.mpesa_receipt,
              amount_kes: existing.amount_kes,
            },
            existing.id,
            nowUtcIso().slice(0, 19)
          );
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Invalid promotion details' }, 400);
        }
        await upsertExtendedAdEdge(env.DB, updated);
        const rev = await kvBump(env.DB, 'market:rev');
        return json({ ad: updated, rev });
      }

      if (pathname === '/api/business/ads/publish-request' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const phone = normalizeKenyaMsisdn(body.phone);
        const adId = String(body.id || '').trim() || `ad_${randomHex(5)}`;
        const policies = await getPolicies(env.DB);
        const tierSpec = resolveAdTierSpec(body.ad_tier, policies.pricing);
        const feeKes = tierSpec.amount_kes;
        const profile = parseVendorProfile(user.vendor_profile);

        let ad: SponsoredAd;
        try {
          ad = normalizeAd(
            {
              ...body,
              id: adId,
              sponsor: body.sponsor || body.shop_name || profile?.shop_name || user.username,
              shop_name: body.shop_name || profile?.shop_name || user.username,
              county: body.county || profile?.county,
              town: body.town || profile?.town,
              exact_location: body.exact_location || profile?.exact_location,
              contact_info: body.contact_info || profile?.contact_info,
              owner_uid: user.uid,
              owner_username: user.username,
              ...(profile?.business_type ? { owner_business_type: normalizeBusinessVerticalId(profile.business_type) } : {}),
              ...(profile?.verified_b2b_supplier ? { verified_b2b_supplier: true } : {}),
              amount_kes: feeKes,
              ad_tier: tierSpec.id,
              tier_label: tierSpec.label,
              duration_days: tierSpec.duration_days,
              priority_rank: tierSpec.priority_rank,
              active: false,
              status: 'unpaid',
            },
            adId,
            nowUtcIso().slice(0, 19)
          );
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Invalid ad details' }, 400);
        }
        await upsertExtendedAdEdge(env.DB, ad);
        await kvBump(env.DB, 'market:rev');

        const baseUrl = resolveWorkerBaseUrl(request);
        const [stkMap, darajaKek] = await Promise.all([
          loadPlatformStkMapEdge(env.DB),
          resolveWorkerDarajaKekSecret(env),
        ]);
        const cbToken = generateCallbackToken();
        const cbHash = hashCallbackToken(cbToken);
        let stkRes: { checkoutRequestId: string; merchantRequestId?: string; customerMessage?: string };
        try {
          stkRes = await triggerPlatformStkPush({
            purpose: 'ads',
            storedMap: stkMap,
            kekSecret: darajaKek,
            requireExplicitKek: strictSecrets,
            envFallback: platformStkEnvFallbackEdge(env),
            baseUrl,
            callbackToken: cbToken,
            phone,
            amount: feeKes,
            transactionDesc: `Maze Ad ${ad.id}`.slice(0, 20),
          });
        } catch (err) {
          if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
          const code = (err as { code?: string })?.code;
          const status = (err as { status?: number })?.status;
          const msg = err instanceof Error ? err.message : 'Safaricom M-Pesa Express STK push failed';
          await appendFailedStkLogEdge(env.DB, {
            id: `fstk_${Date.now().toString(36)}_${randomHex(3)}`,
            owner_uid: user.uid,
            username: user.username,
            shop_name: profile?.shop_name || user.username,
            payment_purpose: 'AD_PROMOTION',
            phone,
            amount_kes: feeKes,
            error_message: msg,
            created_at: nowUtcIso(),
          });
          if (code === 'mpesa_not_configured' || status === 503) {
            return json(
              {
                error:
                  'M-Pesa Express payment gateway is not configured on this server yet. Your ad draft has been saved as Unpaid.',
                code: 'mpesa_not_configured',
              },
              503
            );
          }
          return json({ error: msg }, 502);
        }

        const stamp = nowUtcIso();
        await env.DB.prepare(
          'INSERT OR REPLACE INTO mpesa_payments (checkout_request_id, merchant_request_id, ad_id, owner_uid, phone, amount, payment_purpose, status, created, updated, callback_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
          .bind(
            stkRes.checkoutRequestId,
            stkRes.merchantRequestId || null,
            ad.id,
            user.uid,
            phone,
            feeKes,
            'AD_PROMOTION',
            'pending',
            stamp,
            stamp,
            cbHash
          )
          .run();

        return json({
          ok: true,
          ad,
          checkout_request_id: stkRes.checkoutRequestId,
          merchant_request_id: stkRes.merchantRequestId,
          amount_kes: feeKes,
          customer_message: stkRes.customerMessage || 'Check your phone to enter your M-Pesa PIN.',
        });
      }

      if (pathname.startsWith('/api/business/ads/') && pathname.endsWith('/status') && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        const adId = decodeURIComponent(pathname.slice('/api/business/ads/'.length, -'/status'.length));
        let allAds = await listAllAdsEdge(env.DB);
        let ad = allAds.find((a) => a.id === adId);
        if (!ad) return json({ error: 'Ad not found' }, 404);
        if (ad.owner_uid !== user.uid && !user.admin) return json({ error: 'Not allowed' }, 403);
        let pRow = await env.DB.prepare(
          'SELECT * FROM mpesa_payments WHERE ad_id = ? ORDER BY created DESC LIMIT 1'
        )
          .bind(adId)
          .first<MpesaPaymentRow>();

        if (pRow && pRow.status === 'pending' && pRow.checkout_request_id) {
          try {
            const [stkMap, darajaKek] = await Promise.all([
              loadPlatformStkMapEdge(env.DB),
              resolveWorkerDarajaKekSecret(env),
            ]);
            const qRes = await queryPlatformStkStatus({
              purpose: 'ads',
              storedMap: stkMap,
              kekSecret: darajaKek,
              requireExplicitKek: strictSecrets,
              envFallback: platformStkEnvFallbackEdge(env),
              baseUrl: resolveWorkerBaseUrl(request),
              checkoutRequestId: pRow.checkout_request_id,
            });
            if (!qRes.pending && qRes.resultCode !== undefined) {
              await settleMpesaPaymentFromStkQueryEdge(env, pRow, qRes, null);
              cachedAdsProjection = null;
              allAds = await listAllAdsEdge(env.DB);
              ad = allAds.find((a) => a.id === adId) || ad;
              const refreshedPay = await env.DB.prepare(
                'SELECT * FROM mpesa_payments WHERE checkout_request_id = ?'
              )
                .bind(pRow.checkout_request_id)
                .first<MpesaPaymentRow>();
              if (refreshedPay) pRow = refreshedPay;
            }
          } catch (err) {
            if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
          }
        }

        const payment: MpesaPaymentRecord | null = pRow
          ? {
              checkout_request_id: pRow.checkout_request_id,
              merchant_request_id: pRow.merchant_request_id || undefined,
              ad_id: pRow.ad_id,
              owner_uid: pRow.owner_uid,
              phone: pRow.phone,
              amount: pRow.amount,
              status: pRow.status === 'completed' || pRow.status === 'failed' ? pRow.status : 'pending',
              mpesa_receipt: pRow.mpesa_receipt || undefined,
              result_code: pRow.result_code ?? undefined,
              result_desc: pRow.result_desc || undefined,
              created: pRow.created,
              updated: pRow.updated,
            }
          : null;
        return json({ ad, payment });
      }

      if (
        (pathname === '/api/mpesa/callback' || pathname.startsWith('/api/mpesa/platform-callback/')) &&
        request.method === 'POST'
      ) {
        await ensureExtendedTables(env.DB);
        const routePurpose = pathname.startsWith('/api/mpesa/platform-callback/')
          ? decodeURIComponent(pathname.slice('/api/mpesa/platform-callback/'.length)).trim()
          : '';
        const cbToken = extractCallbackTokenFromRequestUrl(request.url);
        const parsed = parseStkCallbackPayload(body);
        const checkoutId = parsed.checkoutRequestId;
        if (!checkoutId) {
          return json({ ResultCode: 0, ResultDesc: 'Accepted' });
        }

        const [payRow, subRow] = await Promise.all([
          env.DB
            .prepare('SELECT * FROM mpesa_payments WHERE checkout_request_id = ?')
            .bind(checkoutId)
            .first<MpesaPaymentRow>(),
          env.DB
            .prepare('SELECT * FROM subscription_payments WHERE checkout_request_id = ?')
            .bind(checkoutId)
            .first<SubscriptionPaymentRow>(),
        ]);

        if (!payRow && !subRow) {
          return json({ ResultCode: 0, ResultDesc: 'Accepted' });
        }

        const baseUrl = resolveWorkerBaseUrl(request);
        const [stkMap, darajaKek] = await Promise.all([
          loadPlatformStkMapEdge(env.DB),
          resolveWorkerDarajaKekSecret(env),
        ]);

        if (subRow && subRow.status === 'pending') {
          const expectedPurpose = subRow.payment_purpose === 'ETIMS_ADDON' ? 'etims_addon' : 'subscriptions';
          const purposeOk = doesCallbackPurposeMatchRow(
            routePurpose,
            subRow.payment_purpose || 'SUBSCRIPTION'
          );
          const tokenOk =
            !subRow.callback_token_hash || verifyCallbackToken(cbToken, subRow.callback_token_hash);
          const amountOk = doesStkCallbackAmountMatch(parsed, subRow.amount_kes);
          if (purposeOk && tokenOk && amountOk) {
            const qRes = await queryPlatformStkStatus({
              purpose: expectedPurpose,
              storedMap: stkMap,
              kekSecret: darajaKek,
              requireExplicitKek: strictSecrets,
              envFallback: platformStkEnvFallbackEdge(env),
              baseUrl,
              checkoutRequestId: checkoutId,
            }).catch((err) => {
              if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
              return null;
            });
            if (qRes && !qRes.pending && qRes.resultCode !== undefined) {
              await settleSubscriptionPaymentFromQueryEdge(
                env,
                subRow,
                qRes,
                parsed.mpesaReceipt || null,
                'mpesa_stk_callback'
              );
            }
          }
        }

        if (payRow && payRow.status === 'pending') {
          const expectedPurpose =
            payRow.payment_purpose === 'EVENT_BOOST' || payRow.ad_id?.startsWith('event:')
              ? 'events'
              : 'ads';
          const purposeOk = doesCallbackPurposeMatchRow(routePurpose, payRow.payment_purpose, payRow.ad_id);
          const tokenOk =
            !payRow.callback_token_hash || verifyCallbackToken(cbToken, payRow.callback_token_hash);
          const amountOk = doesStkCallbackAmountMatch(parsed, payRow.amount);
          if (purposeOk && tokenOk && amountOk) {
            const qRes = await queryPlatformStkStatus({
              purpose: expectedPurpose,
              storedMap: stkMap,
              kekSecret: darajaKek,
              requireExplicitKek: strictSecrets,
              envFallback: platformStkEnvFallbackEdge(env),
              baseUrl,
              checkoutRequestId: checkoutId,
            }).catch((err) => {
              if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
              return null;
            });
            if (qRes && !qRes.pending && qRes.resultCode !== undefined) {
              await settleMpesaPaymentFromStkQueryEdge(env, payRow, qRes, parsed.mpesaReceipt || null);
            }
          }
        }

        return json({ ResultCode: 0, ResultDesc: 'Accepted' });
      }

      if (pathname === '/api/business/mpesa/config' && request.method === 'GET') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const state = await loadVendorState(env.DB, user.uid);
        const darajaKek = await resolveWorkerDarajaKekSecret(env);
        const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, darajaKek, {
          requireExplicitKek: strictSecrets,
        });
        const profile = parseVendorProfile(user.vendor_profile);
        const config = sanitizePublicDarajaConfig(
          state.daraja_config ||
            (profile?.mpesa_till_or_paybill
              ? { shortcode: profile.mpesa_till_or_paybill, shortcode_type: 'till' }
              : null),
          secrets,
          resolveWorkerBaseUrl(request)
        );
        return json({ config });
      }

      if (pathname === '/api/business/mpesa/config' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const darajaEnv = sanitizeDarajaEnv(body.env);
        const shortcodeType = sanitizeShortcodeType(body.shortcode_type);
        const shortcode = String(body.shortcode || '').trim().slice(0, 24);
        const storeShortcode = String(body.store_shortcode || '').trim().slice(0, 24);
        const acctPrefix = String(body.account_reference_prefix || '').trim().slice(0, 24);
        const clearCreds = body.clear_credentials === true;
        const rawQrImg =
          body.static_qr_image_url !== undefined
            ? sanitizeProductPhotoDataUrl(body.static_qr_image_url)
            : undefined;
        const enabled = body.enabled !== false;
        const stamp = nowUtcIso();
        const baseUrl = resolveWorkerBaseUrl(request);
        const darajaKek = await resolveWorkerDarajaKekSecret(env);
        let retiredDarajaHandle = '';
        const { result: publicCfg } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          const existingSecrets = clearCreds
            ? null
            : decryptDarajaSecrets(s.daraja_secrets_enc, darajaKek, {
                requireExplicitKek: strictSecrets,
              });
          if (!clearCreds && String(s.daraja_secrets_enc || '').trim() && existingSecrets === null) {
            throw new EdgeApiError(
              409,
              'Stored M-Pesa Daraja credentials could not be decrypted with the current security key. Pass clear_credentials: true to replace them.',
              'CREDENTIALS_DECRYPT_FAILED'
            );
          }

          const nextConsumerKey =
            typeof body.consumer_key === 'string' && body.consumer_key.trim()
              ? body.consumer_key.trim()
              : clearCreds ? '' : existingSecrets?.consumer_key || '';
          const nextConsumerSecret =
            typeof body.consumer_secret === 'string' && body.consumer_secret.trim()
              ? body.consumer_secret.trim()
              : clearCreds ? '' : existingSecrets?.consumer_secret || '';
          const nextPasskey =
            typeof body.passkey === 'string' && body.passkey.trim()
              ? body.passkey.trim()
              : clearCreds ? '' : existingSecrets?.passkey || '';

          const mergedSecrets = {
            consumer_key: nextConsumerKey,
            consumer_secret: nextConsumerSecret,
            passkey: nextPasskey,
          };
          const enc = encryptDarajaSecrets(mergedSecrets, darajaKek, {
            requireExplicitKek: strictSecrets,
          });
          const webhookToken = s.daraja_config?.webhook_token || randomHex(16);
          const nextAuthMode = sanitizeWebhookAuthMode(body.auth_mode);
          const staticQrImg =
            body.static_qr_image_url === ''
              ? undefined
              : rawQrImg !== undefined
                ? rawQrImg
                : s.daraja_config?.static_qr_image_url;

          const cfgOut = sanitizePublicDarajaConfig(
            {
              enabled,
              env: darajaEnv,
              shortcode_type: shortcodeType,
              shortcode,
              store_shortcode: storeShortcode,
              account_reference_prefix: acctPrefix,
              webhook_token: webhookToken,
              auth_mode: nextAuthMode,
              // preserve the merchant's existing handle (grace acceptance of the
              // previous token is carried by the kv_store TTL, not the config)
              webhook_handle: s.daraja_config?.webhook_handle,
              webhook_token_rotated_at: s.daraja_config?.webhook_token_rotated_at,
              static_qr_image_url: staticQrImg,
              updated: stamp,
            },
            mergedSecrets,
            baseUrl
          );
          retiredDarajaHandle = String(s.daraja_config?.webhook_handle || '').trim();
          s.daraja_config = cfgOut;
          s.daraja_secrets_enc = enc || null;
          return { changed: true, result: cfgOut };
        }, undefined, NO_ROWS);

        // F-07: token lifetime is 90 days (refreshed on activity), never 5 years.
        const webhookToken = publicCfg.webhook_token || '';
        const webhookHandle = publicCfg.webhook_handle || '';
        if (webhookToken && publicCfg.auth_mode !== 'hmac') {
          await kvSet(env.DB, `daraja_wh:${webhookToken}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
        }
        if (publicCfg.auth_mode === 'hmac' && webhookHandle) {
          await kvSet(env.DB, `daraja_wh_handle:${webhookHandle}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
        } else if (retiredDarajaHandle) {
          // switching away from hmac mode: retire the previous handle mapping
          await env.DB
            .prepare('DELETE FROM kv_store WHERE k = ?')
            .bind(`daraja_wh_handle:${retiredDarajaHandle}`)
            .run()
            .catch(() => undefined);
        }
        if (publicCfg.auth_mode === 'hmac' && webhookToken) {
          // hmac mode: the secret token must never authenticate a URL
          await env.DB
            .prepare('DELETE FROM kv_store WHERE k = ?')
            .bind(`daraja_wh:${webhookToken}`)
            .run()
            .catch(() => undefined);
        }

        const existingProf = parseVendorProfile(user.vendor_profile);
        if (shortcode && existingProf && existingProf.mpesa_till_or_paybill !== shortcode) {
          const nextProf = { ...existingProf, mpesa_till_or_paybill: shortcode };
          await env.DB
            .prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
            .bind(JSON.stringify(nextProf), user.uid)
            .run()
            .catch(() => undefined);
        }

        return json({ ok: true, config: publicCfg });
      }

      // F-07: per-merchant webhook token rotation. Generates a fresh token for the
      // chosen rail; the previous token keeps authenticating URLs only for a short
      // grace window (token mode) so provider callbacks registered with the old URL
      // are not broken mid-transition. In HMAC mode rotation immediately invalidates
      // all previously issued signatures (the token is the signing key).
      if (pathname === '/api/business/webhooks/rotate' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const rail = body.rail === 'card_ecr' ? 'card_ecr' : 'daraja';
        const baseUrl = resolveWorkerBaseUrl(request);
        const stamp = nowUtcIso();

        const { result: rotated } = await mutateVendorStateEdge<{
          prev: string;
          cfg: MerchantDarajaConfig | MerchantCardEcrConfig | null;
        }>(env.DB, user.uid, (s) => {
          if (rail === 'daraja') {
            if (!s.daraja_config) {
              return { changed: false, result: { prev: '', cfg: null } };
            }
            const prev = String(s.daraja_config.webhook_token || '').trim();
            let next = randomHex(16);
            for (let guard = 0; next === prev && guard < 4; guard += 1) next = randomHex(16);
            const cfgOut = sanitizePublicDarajaConfig(
              {
                ...s.daraja_config,
                webhook_token: next,
                webhook_handle: s.daraja_config.webhook_handle,
                webhook_token_rotated_at: stamp,
                updated: stamp,
              },
              null,
              baseUrl
            );
            s.daraja_config = cfgOut;
            return { changed: true, result: { prev, cfg: cfgOut } };
          }
          if (!s.card_ecr_config) {
            return { changed: false, result: { prev: '', cfg: null } };
          }
          const prev = String(s.card_ecr_config.webhook_token || '').trim();
          let next = randomHex(16);
          for (let guard = 0; next === prev && guard < 4; guard += 1) next = randomHex(16);
          const cfgOut = sanitizePublicCardEcrConfig(
            {
              ...s.card_ecr_config,
              webhook_token: next,
              webhook_handle: s.card_ecr_config.webhook_handle,
              webhook_token_rotated_at: stamp,
              updated: stamp,
            },
            null,
            baseUrl
          );
          s.card_ecr_config = cfgOut;
          return { changed: true, result: { prev, cfg: cfgOut } };
        });

        if (!rotated.cfg) {
          return json(
            {
              error:
                rail === 'daraja'
                  ? 'Save your M-Pesa Daraja configuration first (More -> M-Pesa Daraja Setup).'
                  : 'Save your Card ECR configuration first.',
              code: 'webhook_not_configured',
            },
            400
          );
        }

        const cfg = rotated.cfg;
        const prev = rotated.prev;
        const newToken = cfg.webhook_token || '';
        const handle = cfg.webhook_handle || '';
        const isHmac = cfg.auth_mode === 'hmac';
        if (rail === 'daraja') {
          if (!isHmac && newToken) {
            await kvSet(env.DB, `daraja_wh:${newToken}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
            if (prev && prev !== newToken) {
              await kvSet(env.DB, `daraja_wh:${prev}`, user.uid, WEBHOOK_GRACE_SECONDS);
            }
          } else if (newToken) {
            // hmac mode: the token is an HMAC key, never a URL credential
            await env.DB
              .prepare('DELETE FROM kv_store WHERE k = ?')
              .bind(`daraja_wh:${newToken}`)
              .run()
              .catch(() => undefined);
          }
          if (isHmac && handle) {
            await kvSet(env.DB, `daraja_wh_handle:${handle}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
          }
        } else {
          if (!isHmac && newToken) {
            await kvSet(env.DB, `card_ecr_wh:${newToken}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
            if (prev && prev !== newToken) {
              await kvSet(env.DB, `card_ecr_wh:${prev}`, user.uid, WEBHOOK_GRACE_SECONDS);
            }
          } else if (newToken) {
            await env.DB
              .prepare('DELETE FROM kv_store WHERE k = ?')
              .bind(`card_ecr_wh:${newToken}`)
              .run()
              .catch(() => undefined);
          }
          if (isHmac && handle) {
            await kvSet(env.DB, `card_ecr_wh_handle:${handle}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
          }
        }

        return json({
          ok: true,
          rail,
          config: cfg,
          previous_token_grace_seconds: !isHmac && prev && prev !== newToken ? WEBHOOK_GRACE_SECONDS : 0,
        });
      }

      if (pathname === '/api/business/mpesa/stk-push' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const entForStk = await computeVendorEntitlementsEdge(env.DB, user);
        if (!entForStk.feature_gates.daraja_stk_push) {
          return json(
            {
              error:
                'Direct M-Pesa Daraja STK Push requires the Growth plan or higher. Use Simple Till/Paybill QR or manage your plan on Maze Web.',
              code: 'quota_exceeded',
            },
            402
          );
        }
        const phone = normalizeDarajaPhone(String(body.phone || ''));
        if (!phone) {
          return json(
            { error: 'Enter a valid Safaricom M-Pesa phone number (e.g. 0712345678)' },
            400
          );
        }
        const amount = Math.round(Number(body.amount || 0));
        if (!Number.isFinite(amount) || amount < 1 || amount > 500_000) {
          return json({ error: 'Enter a valid M-Pesa STK amount (KES 1 to 500,000)' }, 400);
        }

        const baseUrl = resolveWorkerBaseUrl(request);
        const darajaKek = await resolveWorkerDarajaKekSecret(env);
        const state = await loadVendorState(env.DB, user.uid);
        const cfg = sanitizePublicDarajaConfig(state.daraja_config, null, baseUrl);
        const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, darajaKek, {
          requireExplicitKek: strictSecrets,
        });
        if (
          !cfg.shortcode ||
          !secrets?.consumer_key ||
          !secrets?.consumer_secret ||
          !secrets?.passkey
        ) {
          return json(
            {
              error:
                'Configure your shop Daraja API credentials first (More -> M-Pesa Daraja Setup) or use Simple Till/Paybill QR.',
              code: 'shop_daraja_not_configured',
            },
            400
          );
        }
        // F-07: Safaricom Daraja cannot attach HMAC signature headers to its
        // callbacks, so direct STK push only works in token callback mode.
        if (sanitizeWebhookAuthMode(cfg.auth_mode) === 'hmac') {
          return json(
            {
              error:
                'Direct Daraja STK push requires token callback mode because Safaricom cannot attach HMAC signature headers. Switch auth_mode back to "token" (or rotate the webhook token) and try again.',
              code: 'webhook_hmac_mode_incompatible',
            },
            400
          );
        }

        let webhookToken = cfg.webhook_token || '';
        if (!webhookToken) {
          webhookToken = randomHex(16);
          await mutateVendorStateEdge(env.DB, user.uid, (s) => {
            if (!s.daraja_config || s.daraja_config.webhook_token) return { changed: false, result: undefined };
            s.daraja_config.webhook_token = webhookToken;
            return { changed: true, result: undefined };
          }, undefined, NO_ROWS);
        }
        await kvSet(env.DB, `daraja_wh:${webhookToken}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);

        const baseCallbackUrl =
          cfg.callback_url && /^https?:\/\//i.test(cfg.callback_url)
            ? cfg.callback_url
            : baseUrl
              ? `${baseUrl.replace(/\/+$/, '')}/api/mpesa/shop-callback/${webhookToken}`
              : String(env.MPESA_CALLBACK_URL || '').trim();

        if (!baseCallbackUrl || !/^https?:\/\//i.test(baseCallbackUrl)) {
          return json(
            { error: 'Public HTTPS callback URL is required for Daraja STK Push' },
            400
          );
        }

        const cbToken = generateCallbackToken();
        const cbHash = hashCallbackToken(cbToken);
        const callbackUrl = appendCallbackTokenToUrl(baseCallbackUrl, cbToken);

        const profile = parseVendorProfile(user.vendor_profile);
        const refPrefix = cfg.account_reference_prefix || profile?.shop_name || 'ShopPOS';
        const reference =
          String(body.reference || `${refPrefix}-${Date.now().toString().slice(-4)}`)
            .replace(/[^A-Za-z0-9._-]/g, '')
            .slice(0, 12) || 'ShopPOS';

        let stkRes: {
          checkoutRequestId: string;
          merchantRequestId?: string;
          customerMessage?: string;
        };
        try {
          stkRes = await initiateTenantStkPush({
            uid: user.uid,
            env: cfg.env,
            shortcode: cfg.shortcode,
            storeShortcode: cfg.store_shortcode,
            shortcodeType: cfg.shortcode_type,
            consumerKey: secrets.consumer_key,
            consumerSecret: secrets.consumer_secret,
            passkey: secrets.passkey,
            phone,
            amount,
            callbackUrl,
            accountReference: reference,
            transactionDesc: `${profile?.shop_name || 'Shop'} POS`.slice(0, 20),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Safaricom Daraja STK Push request failed';
          await appendFailedStkLogEdge(env.DB, {
            id: `fstk_${Date.now().toString(36)}_${randomHex(3)}`,
            owner_uid: user.uid,
            username: user.username,
            shop_name: profile?.shop_name || user.username,
            payment_purpose: 'POS_SALE',
            phone,
            amount_kes: amount,
            error_message: msg,
            created_at: nowUtcIso(),
          });
          return json({ error: msg }, 502);
        }

        const stamp = nowUtcIso();
        const attempt: PosStkPaymentAttempt = {
          checkout_request_id: stkRes.checkoutRequestId,
          merchant_request_id: stkRes.merchantRequestId,
          owner_uid: user.uid,
          phone,
          amount,
          reference,
          status: 'pending',
          callback_token_hash: cbHash,
          created: stamp,
          updated: stamp,
        };

        await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.pos_stk_attempts = [attempt, ...(s.pos_stk_attempts || [])].slice(0, 100);
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);

        return json({
          ok: true,
          attempt: omitCallbackTokenHash(attempt),
          customer_message: stkRes.customerMessage || 'Customer prompted to enter M-Pesa PIN.',
        });
      }

      if (pathname.startsWith('/api/business/mpesa/stk-status/') && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const cleanId = decodeURIComponent(
          pathname.slice('/api/business/mpesa/stk-status/'.length)
        ).trim();
        if (!cleanId) {
          return json({ error: 'Missing CheckoutRequestID' }, 400);
        }

        const state = await loadVendorState(env.DB, user.uid);
        const attempt = (state.pos_stk_attempts || []).find(
          (a) => a.checkout_request_id === cleanId
        );
        if (attempt) {
          if (attempt.status === 'pending') {
            const darajaKek = await resolveWorkerDarajaKekSecret(env);
            const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, darajaKek, {
              requireExplicitKek: strictSecrets,
            });
            if (
              state.daraja_config?.shortcode &&
              secrets?.consumer_key &&
              secrets?.consumer_secret &&
              secrets?.passkey
            ) {
              const queried = await queryTenantStkStatus({
                uid: user.uid,
                env: state.daraja_config.env,
                shortcode: state.daraja_config.shortcode,
                storeShortcode: state.daraja_config.store_shortcode,
                consumerKey: secrets.consumer_key,
                consumerSecret: secrets.consumer_secret,
                passkey: secrets.passkey,
                checkoutRequestId: cleanId,
              }).catch(() => null);

              if (queried && !queried.pending && queried.resultCode !== undefined) {
                const nextStatus =
                  queried.resultCode === 0 ? ('completed' as const) : ('failed' as const);
                const stamp = nowUtcIso();
                const { result: updatedAttempt } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
                  const target = (s.pos_stk_attempts || []).find((a) => a.checkout_request_id === cleanId);
                  if (!target || target.status !== 'pending') {
                    return { changed: false, result: target || attempt };
                  }
                  target.status = nextStatus;
                  target.result_code = queried.resultCode;
                  target.result_desc = queried.resultDesc;
                  target.updated = stamp;
                  return { changed: true, result: target };
                }, undefined, NO_ROWS);
                return json({ ok: true, attempt: omitCallbackTokenHash(updatedAttempt) });
              }
            }
          }

          return json({ ok: true, attempt: omitCallbackTokenHash(attempt) });
        }

        await ensureExtendedTables(env.DB);
        let ord = await env.DB
          .prepare('SELECT * FROM marketplace_orders WHERE business_id = ? AND vendor_mpesa_ref = ? LIMIT 1')
          .bind(user.uid, cleanId)
          .first<MarketplaceOrder>();
        if (!ord) {
          return json({ error: 'Checkout request not found for this shop' }, 404);
        }
        const isOrdPending =
          ord.payment_status === 'STK_PENDING_VENDOR_DIRECT' ||
          ord.payment_status === 'PENDING_VENDOR_DIRECT';
        if (isOrdPending) {
          const darajaKek = await resolveWorkerDarajaKekSecret(env);
          const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, darajaKek, {
            requireExplicitKek: strictSecrets,
          });
          if (
            state.daraja_config?.shortcode &&
            secrets?.consumer_key &&
            secrets?.consumer_secret &&
            secrets?.passkey
          ) {
            const queried = await queryTenantStkStatus({
              uid: user.uid,
              env: state.daraja_config.env,
              shortcode: state.daraja_config.shortcode,
              storeShortcode: state.daraja_config.store_shortcode,
              consumerKey: secrets.consumer_key,
              consumerSecret: secrets.consumer_secret,
              passkey: secrets.passkey,
              checkoutRequestId: cleanId,
            }).catch(() => null);
            if (queried && !queried.pending && queried.resultCode !== undefined) {
              const nextPaymentStatus =
                queried.resultCode === 0 ? 'PAID_VENDOR_DIRECT' : 'FAILED_VENDOR_DIRECT';
              const stamp = nowUtcIso();
              await env.DB
                .prepare(
                  "UPDATE marketplace_orders SET payment_status = ?, updated_at = ? WHERE id = ? AND business_id = ? AND payment_status IN ('STK_PENDING_VENDOR_DIRECT', 'PENDING_VENDOR_DIRECT')"
                )
                .bind(nextPaymentStatus, stamp, ord.id, user.uid)
                .run();
              const refreshedOrd = await env.DB
                .prepare('SELECT * FROM marketplace_orders WHERE id = ? AND business_id = ? LIMIT 1')
                .bind(ord.id, user.uid)
                .first<MarketplaceOrder>();
              if (refreshedOrd) ord = refreshedOrd;
            }
          }
        }
        const mappedStatus =
          ord.payment_status === 'PAID_VENDOR_DIRECT' || ord.payment_status === 'PAID_TO_VENDOR'
            ? 'completed'
            : ord.payment_status === 'FAILED_VENDOR_DIRECT'
              ? 'failed'
              : 'pending';
        return json({
          ok: true,
          attempt: {
            checkout_request_id: cleanId,
            owner_uid: user.uid,
            phone: ord.shopper_phone,
            amount: Math.max(1, Math.round(ord.total_kes)),
            reference: ord.order_code,
            status: mappedStatus,
            created: ord.created_at,
            updated: ord.updated_at,
          },
        });
      }

      if (pathname === '/api/business/mpesa/qr' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const state = await loadVendorState(env.DB, user.uid);
        const profile = parseVendorProfile(user.vendor_profile);
        const shortcode =
          String(body.shortcode || '').trim() ||
          state.daraja_config?.shortcode ||
          profile?.mpesa_till_or_paybill ||
          '';
        if (!shortcode) {
          return json(
            {
              error:
                'Enter your M-Pesa Till, Paybill, or Pochi number in M-Pesa Setup before generating a payment QR.',
            },
            400
          );
        }
        const shortcodeType = body.shortcode_type
          ? sanitizeShortcodeType(body.shortcode_type)
          : state.daraja_config?.shortcode_type || 'till';
        const darajaEnv = state.daraja_config?.env || 'sandbox';
        const darajaKek = await resolveWorkerDarajaKekSecret(env);
        const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, darajaKek, {
          requireExplicitKek: strictSecrets,
        });
        const shopName = profile?.shop_name || user.username;
        const amount = Math.max(0, Math.round(Number(body.amount || 0)));
        const reference =
          String(body.reference || state.daraja_config?.account_reference_prefix || shopName)
            .trim()
            .slice(0, 20) || 'POS';

        const qr = await generateTenantDynamicQr({
          uid: user.uid,
          env: darajaEnv,
          shortcode,
          storeShortcode: state.daraja_config?.store_shortcode,
          shortcodeType,
          consumerKey: secrets?.consumer_key,
          consumerSecret: secrets?.consumer_secret,
          shopName,
          amount,
          reference,
        });
        return json({ ok: true, qr });
      }

      if (pathname === '/api/business/mpesa/unclaimed' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const includeClaimed =
          url.searchParams.get('all') === '1' || url.searchParams.get('all') === 'true';
        const state = await loadVendorState(env.DB, user.uid);
        const pool = state.mpesa_c2b_pool || [];
        return json({
          transactions: includeClaimed
            ? pool.slice(0, 50)
            : pool.filter((x) => x.status === 'UNCLAIMED').slice(0, 40),
        });
      }

      if (pathname === '/api/business/mpesa/c2b-simulate' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const state = await loadVendorState(env.DB, user.uid);
        if (runtimeEnv.isProduction || state.daraja_config?.env === 'production') {
          return json({ error: 'C2B sandbox simulation is disabled in Production.' }, 403);
        }
        const amount = Math.round(Number(body.amount || 0) * 100) / 100;
        if (!Number.isFinite(amount) || amount <= 0) {
          return json({ error: 'Enter a positive KES amount' }, 400);
        }
        const profile = parseVendorProfile(user.vendor_profile);
        const shortCode = state.daraja_config?.shortcode || profile?.mpesa_till_or_paybill || '174379';
        const transId = String(body.trans_id || `SIM${randomHex(4).toUpperCase()}`).slice(0, 14);
        const tx = parseDarajaC2bWebhook(
          {
            TransID: transId,
            TransAmount: amount,
            BusinessShortCode: shortCode,
            BillRefNumber: String(body.bill_ref || '').trim().slice(0, 40),
            FirstName: String(body.payer_name || 'Walk-in Test Customer').trim().slice(0, 60),
            MSISDN: '254712345678',
          },
          nowUtcIso()
        );
        if (!tx) return json({ error: 'Invalid simulation payload' }, 400);
        await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          const pool = [...(s.mpesa_c2b_pool || [])];
          if (pool.some((x) => x.trans_id === tx.trans_id)) {
            return { changed: false, result: undefined };
          }
          s.mpesa_c2b_pool = [tx, ...pool].slice(0, 100);
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);
        return json({ ok: true, transaction: tx });
      }

      if (pathname === '/api/business/reports/z-report' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const startIso = String(url.searchParams.get('start') || '').trim().slice(0, 10) || undefined;
        const endIso = String(url.searchParams.get('end') || '').trim().slice(0, 10) || undefined;
        const state = await loadVendorStateForReport(env.DB, user.uid);
        const cfg = sanitizePublicEtimsConfig(
          state.etims_config,
          Boolean(state.etims_cmc_enc),
          state.etims_cmc_masked || undefined
        );
        const filteredSales = state.sales.filter((s) => {
          const d = s.date || '';
          if (startIso && d < startIso) return false;
          if (endIso && d > endIso) return false;
          return true;
        });
        const filteredRestocks = state.restocks.filter((r) => {
          const d = r.date || '';
          if (startIso && d < startIso) return false;
          if (endIso && d > endIso) return false;
          return true;
        });
        return json({
          ok: true,
          start: startIso || null,
          end: endIso || null,
          shift: summarizeShiftPayments(filteredSales),
          summary: summarizeBusiness(state.skus, filteredRestocks, filteredSales, new Date(), {
            etimsConfig: cfg,
          }),
          unclaimed_c2b_count: (state.mpesa_c2b_pool || []).filter((x) => x.status === 'UNCLAIMED').length,
        });
      }

      if (
        (pathname.startsWith('/api/mpesa/shop-callback/') ||
          pathname.startsWith('/api/mpesa/c2b/')) &&
        request.method === 'POST'
      ) {
        const cleanToken = decodeURIComponent(
          pathname.startsWith('/api/mpesa/c2b/')
            ? pathname.slice('/api/mpesa/c2b/'.length)
            : pathname.slice('/api/mpesa/shop-callback/'.length)
        ).trim();
        if (!/^[a-f0-9]{16,64}$/i.test(cleanToken)) return json({ ResultCode: 0, ResultDesc: 'Accepted' });
        // F-07: the path segment is either the (legacy) secret token or, in HMAC
        // mode, a non-secret merchant handle. Both map to the owning merchant.
        let merchantUid = await kvGet(env.DB, `daraja_wh:${cleanToken}`);
        if (!merchantUid) {
          merchantUid = await kvGet(env.DB, `daraja_wh_handle:${cleanToken}`);
        }
        if (!merchantUid) return json({ ResultCode: 0, ResultDesc: 'Accepted' });

        // F-07: HMAC signature verification. In HMAC mode a valid signature over
        // `${timestamp}.${rawBody}` is mandatory; in token mode, requests that carry
        // signature headers must also present a valid one (opt-in hardening).
        const whState = await loadVendorState(env.DB, merchantUid);
        const whTimestamp = request.headers.get(WEBHOOK_TIMESTAMP_HEADER);
        const whSignature = request.headers.get(WEBHOOK_SIGNATURE_HEADER);
        if (
          sanitizeWebhookAuthMode(whState.daraja_config?.auth_mode) === 'hmac' ||
          hasWebhookSignatureHeaders(whTimestamp, whSignature)
        ) {
          const sigOk = await verifyWebhookSignature({
            secret: String(whState.daraja_config?.webhook_token || ''),
            timestampHeader: whTimestamp,
            signatureHeader: whSignature,
            rawBody: requestBodyText,
          });
          if (!sigOk) {
            return json({ error: 'Invalid webhook signature' }, 401);
          }
        }

        const cbToken = extractCallbackTokenFromRequestUrl(request.url);
        const parsed = parseStkCallbackPayload(body);
        const checkoutId = parsed.checkoutRequestId;
        const stamp = nowUtcIso();

        if (checkoutId) {
          const state = await loadVendorState(env.DB, merchantUid);
          const attempt = (state.pos_stk_attempts || []).find(
            (a) => a.checkout_request_id === checkoutId && a.owner_uid === merchantUid
          );
          const darajaKek = await resolveWorkerDarajaKekSecret(env);
          const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, darajaKek, {
            requireExplicitKek: strictSecrets,
          });
          const canQueryTenant = Boolean(
            state.daraja_config?.shortcode &&
              secrets?.consumer_key &&
              secrets?.consumer_secret &&
              secrets?.passkey
          );

          if (attempt) {
            if (attempt.status !== 'pending') {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }
            if (attempt.callback_token_hash && !verifyCallbackToken(cbToken, attempt.callback_token_hash)) {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }
            if (!doesStkCallbackAmountMatch(parsed, attempt.amount)) {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }
            if (!canQueryTenant) {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }
            const queried = await queryTenantStkStatus({
              uid: merchantUid,
              env: state.daraja_config!.env,
              shortcode: state.daraja_config!.shortcode,
              storeShortcode: state.daraja_config!.store_shortcode,
              consumerKey: secrets!.consumer_key,
              consumerSecret: secrets!.consumer_secret,
              passkey: secrets!.passkey,
              checkoutRequestId: checkoutId,
            }).catch(() => null);

            if (!queried || queried.pending || queried.resultCode === undefined) {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }

            await mutateVendorStateEdge(env.DB, merchantUid, (s) => {
              const target = (s.pos_stk_attempts || []).find(
                (a) => a.checkout_request_id === checkoutId && a.owner_uid === merchantUid
              );
              if (!target || target.status !== 'pending') {
                return { changed: false, result: undefined };
              }
              target.status = queried.resultCode === 0 ? 'completed' : 'failed';
              target.result_code = queried.resultCode;
              target.result_desc = String(queried.resultDesc || parsed.resultDesc || '').slice(0, 200);
              if (queried.resultCode === 0 && parsed.mpesaReceipt) {
                target.mpesa_receipt = parsed.mpesaReceipt;
              }
              target.updated = stamp;
              return { changed: true, result: undefined };
            }, undefined, NO_ROWS);
            return json({ ResultCode: 0, ResultDesc: 'Accepted' });
          }

          // Also support public marketplace orders paid via VENDOR_MPESA_STK
          await ensureExtendedTables(env.DB);
          const ord = await env.DB
            .prepare('SELECT * FROM marketplace_orders WHERE business_id = ? AND vendor_mpesa_ref = ? LIMIT 1')
            .bind(merchantUid, checkoutId)
            .first<MarketplaceOrder>();
          if (ord) {
            const isOrdPending =
              ord.payment_status === 'STK_PENDING_VENDOR_DIRECT' ||
              ord.payment_status === 'PENDING_VENDOR_DIRECT';
            if (!isOrdPending) {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }
            if (ord.callback_token_hash && !verifyCallbackToken(cbToken, ord.callback_token_hash)) {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }
            if (!doesStkCallbackAmountMatch(parsed, ord.total_kes)) {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }
            if (!canQueryTenant) {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }
            const queried = await queryTenantStkStatus({
              uid: merchantUid,
              env: state.daraja_config!.env,
              shortcode: state.daraja_config!.shortcode,
              storeShortcode: state.daraja_config!.store_shortcode,
              consumerKey: secrets!.consumer_key,
              consumerSecret: secrets!.consumer_secret,
              passkey: secrets!.passkey,
              checkoutRequestId: checkoutId,
            }).catch(() => null);
            if (!queried || queried.pending || queried.resultCode === undefined) {
              return json({ ResultCode: 0, ResultDesc: 'Accepted' });
            }
            const nextPaymentStatus =
              queried.resultCode === 0 ? 'PAID_VENDOR_DIRECT' : 'FAILED_VENDOR_DIRECT';
            await env.DB
              .prepare(
                "UPDATE marketplace_orders SET payment_status = ?, updated_at = ? WHERE id = ? AND business_id = ? AND payment_status IN ('STK_PENDING_VENDOR_DIRECT', 'PENDING_VENDOR_DIRECT')"
              )
              .bind(nextPaymentStatus, stamp, ord.id, merchantUid)
              .run();
          }
          return json({ ResultCode: 0, ResultDesc: 'Accepted' });
        }

        const c2bTx = parseDarajaC2bWebhook(body, stamp);
        if (c2bTx) {
          await mutateVendorStateEdge(env.DB, merchantUid, (s) => {
            const pool = [...(s.mpesa_c2b_pool || [])];
            if (pool.some((x) => x.trans_id === c2bTx.trans_id)) {
              return { changed: false, result: undefined };
            }
            const alreadyRecorded = s.sales.find(
              (row) =>
                row.rcpt_ty_cd !== 'R' &&
                ((row.payment_reference || '').toUpperCase() === c2bTx.trans_id ||
                  (row.c2b_trans_id || '').toUpperCase() === c2bTx.trans_id)
            );
            if (alreadyRecorded) {
              c2bTx.status = 'CLAIMED';
              c2bTx.claimed_receipt_id = alreadyRecorded.receipt_id;
              c2bTx.claimed_sale_id = alreadyRecorded.id;
            }
            s.mpesa_c2b_pool = [c2bTx, ...pool].slice(0, 100);
            return { changed: true, result: undefined };
          }, undefined, { lookup: { productIds: [], paymentRefs: [c2bTx.trans_id] } });
        }

        return json({ ResultCode: 0, ResultDesc: 'Accepted' });
      }

      // ---------- Multi-Tenant Kenyan Card & PDQ ECR Routes ----------
      if (pathname === '/api/business/card/config' && request.method === 'GET') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const state = await loadVendorState(env.DB, user.uid);
        const cardKek = await resolveWorkerCardKekSecret(env);
        const secrets = decryptCardSecrets(state.card_secrets_enc, cardKek, {
          requireExplicitKek: strictSecrets,
        });
        const config = sanitizePublicCardEcrConfig(
          state.card_ecr_config || { terminals: defaultCardTerminals() },
          secrets,
          resolveWorkerBaseUrl(request)
        );
        return json({ config });
      }

      if (pathname === '/api/business/card/config' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const cloudProvider = sanitizeCloudEcrProvider(body.cloud_provider);
        const cloudEnv: DarajaEnv = body.cloud_env === 'production' ? 'production' : 'sandbox';
        const terminals =
          body.terminals !== undefined ? sanitizeTerminalList(body.terminals) : undefined;
        let cloudEndpointUrl: string | undefined;
        if (body.cloud_endpoint_url !== undefined) {
          try {
            cloudEndpointUrl = validateCloudEcrEndpointUrl(body.cloud_endpoint_url);
          } catch (err) {
            return json(
              { error: err instanceof Error ? err.message : 'Invalid Cloud ECR URL' },
              400
            );
          }
        }
        let localBridgeUrl: string | undefined;
        if (body.local_bridge_url !== undefined) {
          try {
            localBridgeUrl = validateLocalBridgeUrl(body.local_bridge_url);
          } catch (err) {
            return json(
              { error: err instanceof Error ? err.message : 'Invalid Local Bridge URL' },
              400
            );
          }
        }

        const clearCreds = body.clear_credentials === true;
        const stamp = nowUtcIso();
        const baseUrl = resolveWorkerBaseUrl(request);
        const cardKek = await resolveWorkerCardKekSecret(env);
        let retiredCardHandle = '';
        const { result: publicCfg } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          const existingSecrets = clearCreds
            ? null
            : decryptCardSecrets(s.card_secrets_enc, cardKek, {
                requireExplicitKek: strictSecrets,
              });
          if (!clearCreds && String(s.card_secrets_enc || '').trim() && existingSecrets === null) {
            throw new EdgeApiError(
              409,
              'Stored Card ECR credentials could not be decrypted with the current security key. Pass clear_credentials: true to replace them.',
              'CREDENTIALS_DECRYPT_FAILED'
            );
          }
          const nextApiKey = clearCreds
            ? ''
            : typeof body.api_key === 'string' && body.api_key.trim()
              ? body.api_key.trim()
              : existingSecrets?.api_key || '';
          const nextApiSecret = clearCreds
            ? ''
            : typeof body.api_secret === 'string' && body.api_secret.trim()
              ? body.api_secret.trim()
              : existingSecrets?.api_secret || '';
          const mergedSecrets = { api_key: nextApiKey, api_secret: nextApiSecret };
          const enc = encryptCardSecrets(mergedSecrets, cardKek, {
            requireExplicitKek: strictSecrets,
          });
          const webhookToken = s.card_ecr_config?.webhook_token || randomHex(16);
          const nextCardAuthMode = sanitizeWebhookAuthMode(body.auth_mode);

          const cfgOut = sanitizePublicCardEcrConfig(
            {
              default_terminal_id:
                typeof body.default_terminal_id === 'string'
                  ? body.default_terminal_id
                  : s.card_ecr_config?.default_terminal_id,
              terminals:
                terminals !== undefined
                  ? terminals
                  : s.card_ecr_config?.terminals || defaultCardTerminals(),
              cloud_provider: cloudProvider,
              cloud_env: cloudEnv,
              cloud_endpoint_url:
                cloudEndpointUrl !== undefined
                  ? cloudEndpointUrl
                  : s.card_ecr_config?.cloud_endpoint_url,
              local_bridge_url:
                localBridgeUrl !== undefined
                  ? localBridgeUrl
                  : s.card_ecr_config?.local_bridge_url,
              auto_complete_on_approval:
                body.auto_complete_on_approval !== undefined
                  ? Boolean(body.auto_complete_on_approval)
                  : Boolean(s.card_ecr_config?.auto_complete_on_approval),
              webhook_token: webhookToken,
              auth_mode: nextCardAuthMode,
              webhook_handle: s.card_ecr_config?.webhook_handle,
              webhook_token_rotated_at: s.card_ecr_config?.webhook_token_rotated_at,
              updated: stamp,
            },
            mergedSecrets,
            baseUrl
          );

          retiredCardHandle = String(s.card_ecr_config?.webhook_handle || '').trim();
          s.card_ecr_config = cfgOut;
          s.card_secrets_enc = enc || null;
          return { changed: true, result: cfgOut };
        }, undefined, NO_ROWS);
        // F-07: 90-day TTL (refreshed on activity); hmac mode uses handle keys.
        const cardWebhookToken = publicCfg.webhook_token || '';
        const cardWebhookHandle = publicCfg.webhook_handle || '';
        if (cardWebhookToken && publicCfg.auth_mode !== 'hmac') {
          await kvSet(env.DB, `card_ecr_wh:${cardWebhookToken}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
        }
        if (publicCfg.auth_mode === 'hmac' && cardWebhookHandle) {
          await kvSet(env.DB, `card_ecr_wh_handle:${cardWebhookHandle}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
        } else if (retiredCardHandle) {
          // switching away from hmac mode: retire the previous handle mapping
          await env.DB
            .prepare('DELETE FROM kv_store WHERE k = ?')
            .bind(`card_ecr_wh_handle:${retiredCardHandle}`)
            .run()
            .catch(() => undefined);
        }
        if (publicCfg.auth_mode === 'hmac' && cardWebhookToken) {
          await env.DB
            .prepare('DELETE FROM kv_store WHERE k = ?')
            .bind(`card_ecr_wh:${cardWebhookToken}`)
            .run()
            .catch(() => undefined);
        }

        return json({ ok: true, config: publicCfg });
      }

      if (pathname === '/api/business/card/ecr-push' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const amount = Math.round(Number(body.amount || 0) * 100) / 100;
        if (!Number.isFinite(amount) || amount < 1 || amount > 5_000_000) {
          return json({ error: 'Enter a valid card amount (KES 1 to 5,000,000)' }, 400);
        }

        const baseUrl = resolveWorkerBaseUrl(request);
        const cardKek = await resolveWorkerCardKekSecret(env);
        const state = await loadVendorState(env.DB, user.uid);
        const secrets = decryptCardSecrets(state.card_secrets_enc, cardKek, {
          requireExplicitKek: strictSecrets,
        });
        const cfg = sanitizePublicCardEcrConfig(
          state.card_ecr_config || { terminals: defaultCardTerminals() },
          secrets,
          baseUrl
        );

        const terminalId = String(body.terminal_id || cfg.default_terminal_id || '').trim();
        const terminal =
          cfg.terminals.find((t) => t.id === terminalId) ||
          cfg.terminals.find((t) => t.mode === 'ecr_cloud') ||
          cfg.terminals[0];

        // F-07: card ECR cloud providers call back without signature headers, so
        // cloud charges only work in token callback mode.
        if (sanitizeWebhookAuthMode(cfg.auth_mode) === 'hmac') {
          return json(
            {
              error:
                'Card ECR charges require token callback mode because card acquirers cannot attach HMAC signature headers. Switch auth_mode back to "token" (or rotate the webhook token) and try again.',
              code: 'webhook_hmac_mode_incompatible',
            },
            400
          );
        }

        let webhookToken = cfg.webhook_token || '';
        if (!webhookToken) {
          webhookToken = randomHex(16);
          await mutateVendorStateEdge(env.DB, user.uid, (s) => {
            if (s.card_ecr_config?.webhook_token) return { changed: false, result: undefined };
            if (!s.card_ecr_config) s.card_ecr_config = cfg;
            s.card_ecr_config.webhook_token = webhookToken;
            return { changed: true, result: undefined };
          }, undefined, NO_ROWS);
        }
        await kvSet(env.DB, `card_ecr_wh:${webhookToken}`, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);

        const baseCallbackUrl =
          cfg.callback_url && /^https?:\/\//i.test(cfg.callback_url)
            ? cfg.callback_url
            : baseUrl
              ? `${baseUrl.replace(/\/+$/, '')}/api/card/ecr-callback/${webhookToken}`
              : '';

        if (body.sandbox_simulate === true && (runtimeEnv.isProduction || cfg.cloud_env === 'production')) {
          return json({ error: 'Card ECR sandbox simulation is disabled in Production.' }, 403);
        }

        const cbToken = generateCallbackToken();
        const cbHash = hashCallbackToken(cbToken);
        const callbackUrl = baseCallbackUrl ? appendCallbackTokenToUrl(baseCallbackUrl, cbToken) : '';

        const attemptId = `ecr_${Date.now().toString(36)}_${randomHex(5)}`;
        const reference =
          String(body.reference || `CARD-${Date.now().toString().slice(-4)}`)
            .replace(/[^A-Za-z0-9._-]/g, '')
            .slice(0, 24) || 'CARDPOS';

        let result: UnifiedCardPaymentResult;
        try {
          result = await initiateCloudEcrCharge({
            attemptId,
            provider: terminal?.cloud_provider || cfg.cloud_provider,
            env: cfg.cloud_env,
            endpointUrl: cfg.cloud_endpoint_url,
            apiKey: secrets?.api_key,
            apiSecret: secrets?.api_secret,
            amount,
            reference,
            callbackUrl,
            terminal,
            sandboxSimulate: body.sandbox_simulate === true,
          });
        } catch (err) {
          return json(
            {
              error:
                err instanceof Error ? err.message : 'Unable to push amount to Cloud ECR PDQ terminal',
              code: 'shop_card_ecr_failed',
            },
            400
          );
        }

        const storedAttempt: UnifiedCardPaymentResult = {
          ...result,
          owner_uid: user.uid,
          callback_token_hash: cbHash,
        };
        await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.pos_card_attempts = [storedAttempt, ...(s.pos_card_attempts || [])].slice(0, 100);
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);

        return json({ ok: true, result: omitCallbackTokenHash(storedAttempt) });
      }

      if (pathname.startsWith('/api/business/card/ecr-status/') && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        if (user.role !== 'vendor' && !user.admin) {
          return json({ error: 'Vendor account required' }, 403);
        }
        const cleanId = decodeURIComponent(
          pathname.slice('/api/business/card/ecr-status/'.length)
        ).trim();
        if (!cleanId) return json({ error: 'Missing ECR attempt ID' }, 400);

        const state = await loadVendorState(env.DB, user.uid);
        const attempt = (state.pos_card_attempts || []).find((a) => a.attempt_id === cleanId);
        if (!attempt) {
          return json({ error: 'Card ECR attempt not found for this shop' }, 404);
        }
        if (attempt.status === 'PENDING') {
          const cardKek = await resolveWorkerCardKekSecret(env);
          const secrets = decryptCardSecrets(state.card_secrets_enc, cardKek, {
            requireExplicitKek: strictSecrets,
          });
          const cfg = sanitizePublicCardEcrConfig(
            state.card_ecr_config || { terminals: defaultCardTerminals() },
            secrets,
            resolveWorkerBaseUrl(request)
          );
          const terminal =
            cfg.terminals.find((t) => t.id === attempt.terminalId) ||
            cfg.terminals.find((t) => t.mode === 'ecr_cloud') ||
            cfg.terminals[0];
          const queried = await queryCloudEcrChargeStatus({
            attemptId: cleanId,
            provider: terminal?.cloud_provider || cfg.cloud_provider,
            env: cfg.cloud_env,
            endpointUrl: cfg.cloud_endpoint_url,
            apiKey: secrets?.api_key,
            apiSecret: secrets?.api_secret,
            expectedAmount: attempt.amount,
            terminal,
          }).catch(() => null);
          if (queried?.supported && !queried.pending && queried.result) {
            const qRes = queried.result;
            const { result: updatedAttempt } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
              const target = (s.pos_card_attempts || []).find((a) => a.attempt_id === cleanId);
              if (!target || target.status !== 'PENDING') {
                return { changed: false, result: target || attempt };
              }
              target.status = qRes.status;
              if (qRes.rrn) target.rrn = qRes.rrn;
              if (qRes.authCode) target.authCode = qRes.authCode;
              if (qRes.cardScheme) target.cardScheme = qRes.cardScheme;
              if (qRes.maskedPan) target.maskedPan = qRes.maskedPan;
              if (qRes.last4) target.last4 = qRes.last4;
              if (qRes.acquirerBank) target.acquirerBank = qRes.acquirerBank;
              if (qRes.statusMessage) target.statusMessage = qRes.statusMessage;
              target.updated = nowUtcIso();
              return { changed: true, result: target };
            }, undefined, NO_ROWS);
            return json({ ok: true, result: omitCallbackTokenHash(updatedAttempt) });
          }
        }
        return json({ ok: true, result: omitCallbackTokenHash(attempt) });
      }

      if (pathname.startsWith('/api/card/ecr-callback/') && request.method === 'POST') {
        const cleanToken = decodeURIComponent(
          pathname.slice('/api/card/ecr-callback/'.length)
        ).trim();
        if (!/^[a-f0-9]{16,64}$/i.test(cleanToken)) return json({ ok: true });
        // F-07: path segment is the (legacy) secret token or the HMAC-mode handle.
        let merchantUid = await kvGet(env.DB, `card_ecr_wh:${cleanToken}`);
        if (!merchantUid) {
          merchantUid = await kvGet(env.DB, `card_ecr_wh_handle:${cleanToken}`);
        }
        if (!merchantUid) return json({ ok: true });

        // F-07: HMAC signature gate (mandatory in hmac mode; opt-in otherwise).
        const ecrState = await loadVendorState(env.DB, merchantUid);
        const ecrTimestamp = request.headers.get(WEBHOOK_TIMESTAMP_HEADER);
        const ecrSignature = request.headers.get(WEBHOOK_SIGNATURE_HEADER);
        if (
          sanitizeWebhookAuthMode(ecrState.card_ecr_config?.auth_mode) === 'hmac' ||
          hasWebhookSignatureHeaders(ecrTimestamp, ecrSignature)
        ) {
          const sigOk = await verifyWebhookSignature({
            secret: String(ecrState.card_ecr_config?.webhook_token || ''),
            timestampHeader: ecrTimestamp,
            signatureHeader: ecrSignature,
            rawBody: requestBodyText,
          });
          if (!sigOk) {
            return json({ error: 'Invalid webhook signature' }, 401);
          }
        }

        const attemptId = String(
          body.attempt_id || body.OrderTrackingId || body.order_tracking_id || ''
        ).trim();
        if (!attemptId) return json({ ok: true });

        const cbToken = extractCallbackTokenFromRequestUrl(request.url);
        const state = await loadVendorState(env.DB, merchantUid);
        const targetAttempt = (state.pos_card_attempts || []).find(
          (a) => a.attempt_id === attemptId && a.owner_uid === merchantUid
        );
        if (!targetAttempt || targetAttempt.status !== 'PENDING') {
          return json({ ok: true });
        }
        if (
          targetAttempt.callback_token_hash &&
          !verifyCallbackToken(cbToken, targetAttempt.callback_token_hash)
        ) {
          return json({ ok: true });
        }
        const rawCbAmount = body.amount ?? body.Amount;
        if (rawCbAmount !== undefined && rawCbAmount !== null && rawCbAmount !== '') {
          const cbAmt = Number(rawCbAmount);
          if (!Number.isFinite(cbAmt) || Math.abs(cbAmt - targetAttempt.amount) > 0.01) {
            return json({ ok: true });
          }
        }

        const cardKek = await resolveWorkerCardKekSecret(env);
        const secrets = decryptCardSecrets(state.card_secrets_enc, cardKek, {
          requireExplicitKek: strictSecrets,
        });
        const cfg = sanitizePublicCardEcrConfig(
          state.card_ecr_config || { terminals: defaultCardTerminals() },
          secrets,
          resolveWorkerBaseUrl(request)
        );
        const terminal =
          cfg.terminals.find((t) => t.id === targetAttempt.terminalId) ||
          cfg.terminals.find((t) => t.mode === 'ecr_cloud') ||
          cfg.terminals[0];
        const provider = terminal?.cloud_provider || cfg.cloud_provider;

        let authoritativeResult: UnifiedCardPaymentResult | null = null;
        if (provider === 'pesapal_sabi' && !cfg.cloud_endpoint_url) {
          if (!secrets?.api_key || !secrets?.api_secret) {
            return json({ ok: true });
          }
          const queried = await queryCloudEcrChargeStatus({
            attemptId,
            provider,
            env: cfg.cloud_env,
            endpointUrl: cfg.cloud_endpoint_url,
            apiKey: secrets.api_key,
            apiSecret: secrets.api_secret,
            expectedAmount: targetAttempt.amount,
            terminal,
          }).catch(() => null);
          if (!queried?.supported || queried.pending || !queried.result) {
            return json({ ok: true });
          }
          authoritativeResult = queried.result;
        } else {
          if (!targetAttempt.callback_token_hash) {
            return json({ ok: true });
          }
          authoritativeResult = normalizeUnifiedCardResult(body, {
            attemptId: targetAttempt.attempt_id,
            mode: targetAttempt.mode,
            amount: targetAttempt.amount,
            acquirerBank: targetAttempt.acquirerBank,
            cardScheme: targetAttempt.cardScheme,
            terminalId: targetAttempt.terminalId,
            terminalLabel: targetAttempt.terminalLabel,
          });
        }

        const finalResult = authoritativeResult;
        if (!finalResult || finalResult.status === 'PENDING') {
          return json({ ok: true });
        }

        await mutateVendorStateEdge(env.DB, merchantUid, (s) => {
          const target = (s.pos_card_attempts || []).find(
            (a) => a.attempt_id === attemptId && a.owner_uid === merchantUid
          );
          if (!target || target.status !== 'PENDING') return { changed: false, result: undefined };
          target.status = finalResult.status;
          if (finalResult.rrn) target.rrn = finalResult.rrn;
          if (finalResult.authCode) target.authCode = finalResult.authCode;
          if (finalResult.cardScheme) target.cardScheme = finalResult.cardScheme;
          if (finalResult.maskedPan) target.maskedPan = finalResult.maskedPan;
          if (finalResult.last4) target.last4 = finalResult.last4;
          if (finalResult.acquirerBank) target.acquirerBank = finalResult.acquirerBank;
          if (finalResult.statusMessage) target.statusMessage = finalResult.statusMessage;
          target.updated = nowUtcIso();
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);
        return json({ ok: true });
      }

      if (pathname === '/api/business/pos/status' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        const state = await loadVendorState(env.DB, user.uid);
        return json({
          pos: {
            configured: Boolean(state.pos_key_hash),
            key_prefix: state.pos_key_prefix || null,
            last_sync: state.pos_last_sync || null,
            events: state.pos_events,
          },
        });
      }

      if (pathname === '/api/business/pos/key' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env, body);
        const rawKey = `maze_pos_${randomHex(18)}`;
        const keyHash = await sha256Hex(rawKey);
        const prefix = rawKey.slice(0, 14);
        const stamp = nowUtcIso();

        await env.DB.prepare('DELETE FROM pos_keys WHERE uid = ?').bind(user.uid).run();
        await env.DB.prepare('INSERT INTO pos_keys (key_hash, uid, key_prefix, created) VALUES (?, ?, ?, ?)')
          .bind(keyHash, user.uid, prefix, stamp)
          .run();

        const { state } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.pos_key_hash = keyHash;
          s.pos_key_prefix = prefix;
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);

        return json({
          api_key: rawKey,
          pos: {
            configured: true,
            key_prefix: prefix,
            last_sync: state.pos_last_sync || null,
            events: state.pos_events,
          },
        });
      }

      if (pathname === '/api/business/pos/sync' && request.method === 'POST') {
        const headerKey = request.headers.get('x-store-key') || '';
        const authHeader = request.headers.get('authorization') || '';
        const bearerKey = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
        const cleanKey = String(headerKey || bearerKey || '').trim();
        if (!cleanKey.startsWith('maze_pos_')) {
          return json({ error: 'Invalid POS Store Sync API Key' }, 401);
        }
        const keyHash = await sha256Hex(cleanKey);
        const posRow = await env.DB.prepare('SELECT uid FROM pos_keys WHERE key_hash = ?')
          .bind(keyHash)
          .first<{ uid: string }>();
        if (!posRow) {
          return json({ error: 'Invalid or revoked POS Store Sync API Key' }, 401);
        }
        assertTestAccountEnabledForAuth(posRow.uid, env);
        if (isTestAccountUid(posRow.uid)) await assertProductionTestAccountsActivated(env);
        const vendor = await env.DB.prepare('SELECT * FROM users WHERE uid = ?')
          .bind(posRow.uid)
          .first<DbUserRow>();
        if (!vendor) return json({ error: 'Vendor account not found' }, 404);
        assertTestAccountEnabledForAuth(vendor.uid, env);
        if (vendor.pending) return json({ error: 'Vendor account not found' }, 404);

        const eventsRaw = body.events;
        if (!Array.isArray(eventsRaw) || eventsRaw.length === 0 || eventsRaw.length > 250) {
          return json({ error: 'Send between 1 and 250 POS sync events per batch' }, 400);
        }

        const stamp = nowUtcIso();
        const today = todayIso(env);
        const existingDbEvents = await env.DB.prepare(
          'SELECT event_id FROM pos_sync_events WHERE uid = ? ORDER BY created DESC LIMIT 1000'
        )
          .bind(vendor.uid)
          .all<{ event_id: string }>();
        const existingDbSet = new Set(existingDbEvents.results.map((e) => e.event_id));
        const touchedSkuIds = new Set<string>();

        // A till line names its product by code, barcode or name.
        const tillRefs = eventsRaw
          .map((raw) => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}))
          .map((line) => String(line.sku_code || line.barcode || line.sku_name || '').trim().slice(0, 80))
          .filter(Boolean);
        const { state, result: syncRes } = await mutateVendorStateEdge(env.DB, vendor.uid, (s) => {
          touchedSkuIds.clear();
          const seenIds = new Set([...s.pos_events.map((e) => e.event_id), ...existingDbSet]);
          let applied = 0;
          let duplicate = 0;
          let unmatched = 0;
          const newEvents: PosSyncEvent[] = [];

          for (const rawEv of eventsRaw) {
            if (!rawEv || typeof rawEv !== 'object') continue;
            const r = rawEv as Record<string, unknown>;
            const eventId = String(r.event_id || '').trim().slice(0, 64) || randomHex(6);
            const type = r.type === 'restock' || r.type === 'price_update' ? r.type : 'sale';
            const skuRef = String(r.sku_code || r.barcode || r.sku_name || '').trim().slice(0, 80);
            const qty = Number(r.qty ?? 1);

            if (seenIds.has(eventId)) {
              duplicate += 1;
              newEvents.push({
                id: randomHex(4),
                event_id: eventId,
                type,
                sku_ref: skuRef,
                qty,
                status: 'duplicate',
                message: 'Skipped duplicate POS event',
                created: stamp,
              });
              continue;
            }
            seenIds.add(eventId);

            const needle = skuRef.toLowerCase();
            const sku = s.skus.find(
              (k) =>
                (needle && k.sku_code.toLowerCase() === needle) ||
                (needle && (k.barcode || '').toLowerCase() === needle) ||
                (needle && k.name.toLowerCase() === needle)
            ) ?? s.skus.find((k) => needle && (k.previous_code || '').toLowerCase() === needle);

            let evRow: PosSyncEvent;
            if (!sku) {
              unmatched += 1;
              evRow = {
                id: randomHex(4),
                event_id: eventId,
                type,
                sku_ref: skuRef || 'unknown',
                qty,
                status: 'unmatched',
                message: `No SKU matched "${skuRef}"`,
                created: stamp,
              };
            } else if (type === 'sale') {
              const saleQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
              const unitPrice =
                r.unit_price !== undefined && Number(r.unit_price) >= 0 ? Number(r.unit_price) : sku.sell_price;
              sku.units_remaining = Math.max(0, Math.round((sku.units_remaining - saleQty) * 1000) / 1000);
              sku.updated = stamp;
              touchedSkuIds.add(sku.id);
              const total = Math.round(saleQty * unitPrice * 100) / 100;
              const cogs = Math.round(saleQty * sku.cost_price * 100) / 100;
              s.sales.unshift({
                id: randomHex(5),
                sku_id: sku.id,
                sku_name: sku.name,
                qty: saleQty,
                unit_price: unitPrice,
                cost_price: sku.cost_price,
                total,
                profit: Math.round((total - cogs) * 100) / 100,
                channel: 'pos',
                date: String(r.date || today).slice(0, 10),
                note: `POS sync ${eventId}`,
              });
              applied += 1;
              evRow = {
                id: randomHex(4),
                event_id: eventId,
                type,
                sku_ref: sku.sku_code,
                qty: saleQty,
                status: 'applied',
                message: `Deducted ${saleQty} -> ${sku.units_remaining} left`,
                created: stamp,
              };
            } else if (type === 'restock') {
              const addQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
              const unitCost =
                r.unit_cost !== undefined && Number(r.unit_cost) >= 0 ? Number(r.unit_cost) : sku.cost_price;
              sku.units_remaining = Math.round((sku.units_remaining + addQty) * 1000) / 1000;
              if (sku.units_remaining > (sku.initial_stock ?? 0)) {
                sku.initial_stock = sku.units_remaining;
              }
              sku.cost_price = unitCost;
              sku.updated = stamp;
              touchedSkuIds.add(sku.id);
              s.restocks.unshift({
                id: randomHex(5),
                sku_id: sku.id,
                item_name: sku.name,
                supplier: String(r.supplier || 'POS Sync').slice(0, 80),
                category: sku.category,
                qty: addQty,
                unit_cost: unitCost,
                total_cost: Math.round(addQty * unitCost * 100) / 100,
                date: String(r.date || today).slice(0, 10),
                note: `POS restock ${eventId}`,
              });
              applied += 1;
              evRow = {
                id: randomHex(4),
                event_id: eventId,
                type,
                sku_ref: sku.sku_code,
                qty: addQty,
                status: 'applied',
                message: `Added ${addQty} -> ${sku.units_remaining} units`,
                created: stamp,
              };
            } else {
              const nextPrice = Number(r.sell_price ?? r.price ?? -1);
              if (Number.isFinite(nextPrice) && nextPrice >= 0) {
                sku.sell_price = nextPrice;
                sku.updated = stamp;
                touchedSkuIds.add(sku.id);
                applied += 1;
                evRow = {
                  id: randomHex(4),
                  event_id: eventId,
                  type,
                  sku_ref: sku.sku_code,
                  qty: 0,
                  status: 'applied',
                  message: `Price updated to Ksh ${nextPrice}`,
                  created: stamp,
                };
              } else {
                unmatched += 1;
                evRow = {
                  id: randomHex(4),
                  event_id: eventId,
                  type,
                  sku_ref: sku.sku_code,
                  qty: 0,
                  status: 'unmatched',
                  message: 'Invalid price_update amount',
                  created: stamp,
                };
              }
            }
            newEvents.push(evRow);
          }

          s.pos_last_sync = stamp;
          s.pos_events = [...newEvents, ...s.pos_events].slice(0, MAX_POS_EVENTS);
          return { changed: true, result: { applied, duplicate, unmatched, newEvents } };
        }, undefined, {
          lookup: {
            productIds: [],
            productCodes: tillRefs,
            productNames: tillRefs,
            barcodes: tillRefs,
            previousCodes: tillRefs,
          },
        });

        const logStmts: D1PreparedStatement[] = [];
        for (const evRow of syncRes.newEvents) {
          if (evRow.status !== 'duplicate') {
            logStmts.push(
              env.DB.prepare(
                'INSERT OR IGNORE INTO pos_sync_events (id, uid, event_id, type, sku_ref, qty, status, message, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
              ).bind(evRow.id, vendor.uid, evRow.event_id, evRow.type, evRow.sku_ref, evRow.qty, evRow.status, evRow.message, evRow.created)
            );
          }
        }
        if (logStmts.length > 0 && typeof env.DB.batch === 'function') {
          await env.DB.batch(logStmts);
        } else {
          for (const st of logStmts) await st.run();
        }
        if (syncRes.applied > 0) {
          await syncTouchedVendorListingsEdge(env.DB, vendor, state.skus, touchedSkuIds, false);
        }

        return json({
          ok: true,
          applied: syncRes.applied,
          duplicate: syncRes.duplicate,
          unmatched: syncRes.unmatched,
          last_sync: stamp,
          events: state.pos_events,
        });
      }

      if (pathname === '/api/business/etims/config' && request.method === 'GET') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env);
        const state = await loadVendorState(env.DB, user.uid);
        return json({
          etims_config: sanitizePublicEtimsConfig(
            state.etims_config,
            Boolean(state.etims_cmc_enc),
            state.etims_cmc_masked || undefined
          ),
          etims_queue: state.etims_queue || [],
        });
      }

      if (pathname === '/api/business/etims/config' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env, body);
        const mode = body.mode === 'oscu' || body.mode === 'vscu' ? body.mode : 'disabled';
        if (mode !== 'disabled') {
          const ent = await computeVendorEntitlementsEdge(env.DB, user);
          if (!ent.feature_gates.kra_etims) {
            return json(
              {
                error:
                  'KRA eTIMS OSCU/VSCU requires the Growth+ plan or the +KES 1,000/mo eTIMS Add-on. Manage your plan on Maze Web.',
                code: 'quota_exceeded',
              },
              402
            );
          }
        }
        const taxRegime =
          body.tax_regime === 'turnover_tax' || body.tax_regime === 'non_vat'
            ? body.tax_regime
            : 'vat_registered';
        const tin = String(body.tin || '').trim().toUpperCase().slice(0, 20);
        if (mode !== 'disabled' && !isValidKraPin(tin)) {
          return json(
            { error: 'Enter a valid KRA PIN (e.g. A001234567Z or P051234567A) before enabling KRA eTIMS' },
            400
          );
        }
        const defaultTaxTyCd =
          taxRegime === 'non_vat' || taxRegime === 'turnover_tax'
            ? 'D'
            : normalizeKraTaxType(body.default_tax_ty_cd, 'B');
        const plainCmcKey = typeof body.cmc_key === 'string' ? body.cmc_key.trim() : '';
        const clearCmc = body.clear_cmc_key === true || body.clear_credentials === true;
        const curEtimsState = clearCmc ? null : await loadVendorState(env.DB, user.uid);
        const hasExistingCmc = Boolean(String(curEtimsState?.etims_cmc_enc || '').trim());
        const etimsKek =
          plainCmcKey || (!clearCmc && hasExistingCmc)
            ? await resolveWorkerEtimsKekSecret(env)
            : '';
        const { state, result: nextCfg } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          const prevCfg = s.etims_config || defaultEtimsConfig();
          if (clearCmc) {
            s.etims_cmc_enc = null;
            s.etims_cmc_masked = null;
          } else {
            if (String(s.etims_cmc_enc || '').trim()) {
              const existingCmc = etimsKek
                ? decryptEtimsCmcKey(s.etims_cmc_enc, etimsKek, {
                    requireExplicitKek: strictSecrets,
                  })
                : null;
              if (existingCmc === null) {
                throw new EdgeApiError(
                  409,
                  'Stored KRA eTIMS CMC key could not be decrypted with the current security key. Pass clear_credentials: true to replace it.',
                  'CREDENTIALS_DECRYPT_FAILED'
                );
              }
            }
            if (plainCmcKey) {
              s.etims_cmc_enc = encryptEtimsCmcKey(plainCmcKey, etimsKek, {
                requireExplicitKek: strictSecrets,
              });
              s.etims_cmc_masked = maskEtimsCmcKey(plainCmcKey) || '••••••••';
            }
          }
          const cfgOut = sanitizePublicEtimsConfig(
            {
              ...prevCfg,
              mode,
              tax_regime: taxRegime,
              tin,
              bhf_id: String(body.bhf_id || '00').trim().padStart(2, '0').slice(0, 4),
              dvc_srl_no: String(body.dvc_srl_no || '').trim().slice(0, 60),
              env: body.env === 'production' ? 'production' : 'sandbox',
              vscu_endpoint_url: String(body.vscu_endpoint_url || 'http://127.0.0.1:8088').trim().slice(0, 160),
              default_tax_ty_cd: defaultTaxTyCd,
              prices_tax_inclusive: body.prices_tax_inclusive === undefined ? true : Boolean(body.prices_tax_inclusive),
              catering_or_levy_pct: Math.max(0, Math.min(25, Number(body.catering_or_levy_pct || 0) || 0)),
              auto_fiscalize_pos: body.auto_fiscalize_pos === undefined ? true : Boolean(body.auto_fiscalize_pos),
              category_tax_rules:
                body.category_tax_rules !== undefined
                  ? sanitizeCategoryTaxRules(body.category_tax_rules)
                  : prevCfg.category_tax_rules,
              scheduled_tax_rules:
                body.scheduled_tax_rules !== undefined
                  ? sanitizeScheduledTaxRules(body.scheduled_tax_rules)
                  : prevCfg.scheduled_tax_rules,
            },
            Boolean(s.etims_cmc_enc),
            s.etims_cmc_masked || undefined
          );
          s.etims_config = cfgOut;
          return { changed: true, result: cfgOut };
        }, undefined, NO_ROWS);

        const existingProf = parseVendorProfile(user.vendor_profile);
        if (existingProf) {
          const nextProf = {
            ...existingProf,
            ...(tin ? { kra_pin: tin } : {}),
            tax_regime: taxRegime,
            etims_mode: mode,
          };
          await env.DB.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
            .bind(JSON.stringify(nextProf), user.uid)
            .run()
            .catch(() => undefined);
        }

        return json({ etims_config: nextCfg, etims_queue: state.etims_queue || [] });
      }

      if (pathname === '/api/business/etims/init-device' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env, body);
        const ent = await computeVendorEntitlementsEdge(env.DB, user);
        if (!ent.feature_gates.kra_etims) {
          return json(
            {
              error: 'KRA eTIMS OSCU initialization requires the Growth+ plan or active eTIMS Add-on on Maze Web.',
              code: 'quota_exceeded',
            },
            402
          );
        }
        const curState = await loadVendorState(env.DB, user.uid);
        const curCfg = sanitizePublicEtimsConfig(
          curState.etims_config,
          Boolean(curState.etims_cmc_enc),
          curState.etims_cmc_masked || undefined
        );
        const tin = String(body.tin || curCfg.tin || '').trim().toUpperCase().slice(0, 20);
        const bhfId = String(body.bhf_id || curCfg.bhf_id || '00').trim().padStart(2, '0').slice(0, 4);
        const dvcSrlNo = String(body.dvc_srl_no || curCfg.dvc_srl_no || '').trim().slice(0, 60);
        const etimsEnv = body.env === 'production' ? 'production' : body.env === 'sandbox' ? 'sandbox' : curCfg.env;
        if (!isValidKraPin(tin)) {
          return json({ error: 'Enter a valid KRA PIN (TIN) before initializing the OSCU device.' }, 400);
        }
        if (!dvcSrlNo) {
          return json({ error: 'Enter the KRA Device Serial Number (dvcSrlNo) before initializing.' }, 400);
        }

        const initRes = await initOscuDeviceInfo({
          baseUrlOverride: env.KRA_ETIMS_OSCU_BASE_URL,
          env: etimsEnv,
          tin,
          bhfId,
          dvcSrlNo,
        });
        if (!initRes.ok || !initRes.cmcKey) {
          return json({
            ok: false,
            message: initRes.message,
            resultCd: initRes.resultCd,
            etims_config: curCfg,
          });
        }

        const etimsKek = await resolveWorkerEtimsKekSecret(env);
        const encCmc = encryptEtimsCmcKey(initRes.cmcKey, etimsKek, {
          requireExplicitKek: strictSecrets,
        });
        const maskedCmc = maskEtimsCmcKey(initRes.cmcKey) || '••••••••';
        const stamp = nowUtcIso();
        const { result: savedCfg } = await mutateVendorStateEdge(env.DB, user.uid, (doc) => {
          doc.etims_cmc_enc = encCmc;
          doc.etims_cmc_masked = maskedCmc;
          const prevCfg = doc.etims_config || defaultEtimsConfig();
          const nextCfg = sanitizePublicEtimsConfig(
            {
              ...prevCfg,
              mode: 'oscu',
              tin,
              bhf_id: bhfId,
              dvc_srl_no: dvcSrlNo,
              env: etimsEnv,
              last_synced_at: stamp,
            },
            true,
            maskedCmc
          );
          doc.etims_config = nextCfg;
          return { changed: true, result: nextCfg };
        }, undefined, NO_ROWS);

        return json({
          ok: true,
          message: initRes.message,
          sdc_id: initRes.sdcId,
          mrc_no: initRes.mrcNo,
          etims_config: savedCfg,
        });
      }

      if (pathname === '/api/business/etims/test-connection' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'settings.api_credentials');
        const { user } = await requireSession(request, env, body);
        const ent = await computeVendorEntitlementsEdge(env.DB, user);
        if (!ent.feature_gates.kra_etims) {
          return json(
            {
              error: 'KRA eTIMS connection testing requires the Growth+ plan or active eTIMS Add-on.',
              code: 'quota_exceeded',
            },
            402
          );
        }
        const curState = await loadVendorState(env.DB, user.uid);
        const curCfg = sanitizePublicEtimsConfig(
          curState.etims_config,
          Boolean(curState.etims_cmc_enc),
          curState.etims_cmc_masked || undefined
        );
        const mode = body.mode === 'vscu' ? 'vscu' : body.mode === 'oscu' ? 'oscu' : curCfg.mode;
        const tin = String(body.tin || curCfg.tin || '').trim().toUpperCase();
        const bhfId = String(body.bhf_id || curCfg.bhf_id || '00').trim().padStart(2, '0');
        const etimsEnv = body.env === 'production' ? 'production' : body.env === 'sandbox' ? 'sandbox' : curCfg.env;

        if (mode === 'vscu') {
          const vscuUrl = String(body.vscu_endpoint_url || curCfg.vscu_endpoint_url || 'http://127.0.0.1:8088')
            .trim()
            .replace(/\/+$/, '');
          if (!/^https?:\/\//i.test(vscuUrl)) {
            return json({ ok: false, mode: 'vscu', message: 'Enter a valid http:// or https:// VSCU daemon URL.' });
          }
          return json({
            ok: true,
            mode: 'vscu',
            vscu_endpoint_url: vscuUrl,
            message: `VSCU config validated for ${tin || 'PIN'} (${bhfId}). Click Test Local Daemon in POS to probe ${vscuUrl} directly from your LAN.`,
          });
        }

        const cmcKey = decryptEtimsCmcKey(curState.etims_cmc_enc, await resolveWorkerEtimsKekSecret(env), {
          requireExplicitKek: strictSecrets,
        });
        const res = await testOscuConnection({
          baseUrlOverride: env.KRA_ETIMS_OSCU_BASE_URL,
          env: etimsEnv,
          tin,
          bhfId,
          cmcKey,
        });
        return json({ ...res, mode: 'oscu' });
      }

      if (pathname === '/api/business/sales/batch' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        let batch: CompactBatchPayload;
        if (typeof body.payload_gz_b64 === 'string' && body.payload_gz_b64.trim()) {
          batch = await gzipDecompressJsonBase64<CompactBatchPayload>(body.payload_gz_b64.trim());
        } else if (Array.isArray(body.lines)) {
          batch = body as unknown as CompactBatchPayload;
        } else {
          return json({ error: 'Provide payload_gz_b64 or compact batch lines' }, 400);
        }
        const batchId = String(batch.batch_id || '').trim() || `bat_${randomHex(5)}`;
        const branchId = String(batch.branch_id || 'main').trim().slice(0, 48) || 'main';
        await requireLegacyPermission(request, env, 'sales.create', branchId);
        const businessDate = /^\d{4}-\d{2}-\d{2}$/.test(String(batch.business_date || ''))
          ? String(batch.business_date)
          : todayIso(env);
        const lines: CompactBatchSaleLine[] = Array.isArray(batch.lines) ? batch.lines : [];
        if (lines.length === 0) return json({ error: 'Compact batch contains zero sale lines' }, 400);

        const stamp = nowUtcIso();
        const sellerProfile = parseVendorProfile(user.vendor_profile);
        const stockDisplayMode = sellerProfile?.stock_display_mode === 'relative' ? 'relative' : 'exact';
        await assertAccountingPeriodOpenEdge(env.DB, user.uid, periodYmFromDate(businessDate));
        const touchedSkuIds = new Set<string>();
        const { state: batchState, result: batchMeta } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          touchedSkuIds.clear();
          const seen = new Set(s.batch_ids_seen || []);
          if (seen.has(batchId)) {
            return {
              changed: false,
              result: {
                idempotent_replay: true,
                applied_lines: 0,
                gross_total_kes: 0,
                cost_kes: 0,
                tax_kes: 0,
                cash_kes: 0,
                mpesa_kes: 0,
                card_kes: 0,
                credit_kes: 0,
                added_sales: [] as VendorSale[],
              },
            };
          }
          const cfg = sanitizePublicEtimsConfig(
            s.etims_config,
            Boolean(s.etims_cmc_enc),
            s.etims_cmc_masked || undefined
          );
          const added: VendorSale[] = [];
          let grossTotal = 0;
          let costTotal = 0;
          let taxTotal = 0;
          let cashTotal = 0;
          let mpesaTotal = 0;
          let cardTotal = 0;
          let creditTotal = 0;

          for (const ln of lines) {
            if (!ln || typeof ln !== 'object') continue;
            const sku = s.skus.find((k) => k.id === ln.s);
            if (!sku) continue;
            const qty = Number(ln.q || 0);
            if (!Number.isFinite(qty) || qty <= 0) continue;
            const unitPrice = Number(ln.p ?? sku.sell_price);
            const total = roundHalfUp2(
              Number.isFinite(unitPrice) && unitPrice >= 0 ? qty * unitPrice : qty * sku.sell_price
            );
            const cogs = roundHalfUp2(qty * sku.cost_price);
            const prevUnits = sku.units_remaining;
            sku.units_remaining = Math.max(0, Math.round((sku.units_remaining - qty) * 1000) / 1000);
            sku.updated = stamp;
            const safetyBuf =
              sku.stock_safety_buffer !== undefined
                ? sku.stock_safety_buffer
                : sellerProfile?.stock_safety_buffer ?? 0;
            if (!shouldSkipRelativeListingWrite(prevUnits, sku.units_remaining, sku.reorder_level, safetyBuf, stockDisplayMode)) {
              touchedSkuIds.add(sku.id);
            }
            const taxTyCd = ln.t
              ? normalizeKraTaxType(ln.t, effectiveTaxTypeForSku(sku, cfg.tax_regime, cfg.default_tax_ty_cd, cfg, businessDate))
              : effectiveTaxTypeForSku(sku, cfg.tax_regime, cfg.default_tax_ty_cd, cfg, businessDate);
            const taxCalc = calculateEtimsLineTax({
              qty,
              unitPrice: total / qty,
              taxTyCd,
              taxInclusive: cfg.prices_tax_inclusive,
            });
            const pm: SalePaymentMethod = sanitizeSalePaymentMethod(
              ln.m === 'c'
                ? 'cash'
                : ln.m === 'm'
                  ? 'mpesa'
                  : ln.m === 'k'
                    ? 'card'
                    : ln.m === 'b'
                      ? 'bank_transfer'
                      : ln.m === 'r'
                        ? 'credit'
                        : ln.m === 'w'
                          ? 'wallet_qr'
                          : 'split',
              'cash'
            );
            grossTotal += total;
            costTotal += cogs;
            taxTotal += taxCalc.taxAmt;
            if (pm === 'cash') cashTotal += total;
            else if (pm === 'mpesa') mpesaTotal += total;
            else if (pm === 'card') cardTotal += total;
            else if (pm === 'credit') creditTotal += total;

            const receiptId = String(ln.r || `${batchId}_${added.length}`).slice(0, 48);
            const lineDate = ln.ts ? new Date(ln.ts).toISOString().slice(0, 10) : businessDate;
            added.push({
              id: randomHex(5),
              receipt_id: receiptId,
              receipt_no: receiptId,
              sku_id: sku.id,
              sku_name: sku.name,
              ...(sku.image_url ? { image_url: sku.image_url } : {}),
              qty,
              unit_price: roundHalfUp2(total / qty),
              catalog_unit_price: sku.sell_price,
              cost_price: sku.cost_price,
              total,
              profit: roundHalfUp2(total - cogs),
              channel: 'pos',
              date: lineDate,
              created_at: ln.ts ? new Date(ln.ts).toISOString() : stamp,
              payment_method: pm,
              capture_mode: 'OFFLINE_MANUAL',
              cash_amount: pm === 'cash' ? total : 0,
              mpesa_amount: pm === 'mpesa' ? total : 0,
              card_amount: pm === 'card' ? total : 0,
              wallet_amount: pm === 'wallet_qr' ? total : 0,
              bank_amount: pm === 'bank_transfer' ? total : 0,
              paid: pm !== 'credit',
              tax_ty_cd: taxTyCd,
              taxable_amount: taxCalc.taxblAmt,
              tax_amount: taxCalc.taxAmt,
              rcpt_ty_cd: 'S',
              note: `Batch ${branchId} (${batchId})`,
            });
          }

          s.sales = [...added, ...s.sales].slice(0, MAX_VENDOR_LOGS);
          s.batch_ids_seen = [batchId, ...(s.batch_ids_seen || [])].slice(0, 200);
          return {
            changed: true,
            result: {
              idempotent_replay: false,
              applied_lines: added.length,
              gross_total_kes: roundHalfUp2(grossTotal),
              cost_kes: roundHalfUp2(costTotal),
              tax_kes: roundHalfUp2(taxTotal),
              cash_kes: roundHalfUp2(cashTotal),
              mpesa_kes: roundHalfUp2(mpesaTotal),
              card_kes: roundHalfUp2(cardTotal),
              credit_kes: roundHalfUp2(creditTotal),
              added_sales: added,
            },
          };
        }, undefined, {
          lookup: { productIds: lines.map((line) => String((line as { s?: unknown } | null)?.s || '')).filter(Boolean) },
        });

        if (!batchMeta.idempotent_replay) {
          const rawGz =
            typeof body.payload_gz_b64 === 'string' && body.payload_gz_b64.trim()
              ? deflate(JSON.stringify(lines))
              : deflate(JSON.stringify(lines));
          await env.DB
            .prepare(
              'INSERT OR IGNORE INTO pos_receipt_batches (batch_id, uid, branch_id, business_date, line_count, gross_total_kes, items_gz, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(batchId, user.uid, branchId, businessDate, batchMeta.applied_lines, batchMeta.gross_total_kes, rawGz, stamp)
            .run()
            .catch(() => undefined);

          await env.DB
            .prepare(
              `INSERT INTO daily_branch_summary (uid, branch_id, business_date, receipt_count, revenue_kes, cost_kes, profit_kes, cash_kes, mpesa_kes, card_kes, credit_kes, tax_kes, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(uid, branch_id, business_date) DO UPDATE SET
                 receipt_count = receipt_count + excluded.receipt_count,
                 revenue_kes = revenue_kes + excluded.revenue_kes,
                 cost_kes = cost_kes + excluded.cost_kes,
                 profit_kes = profit_kes + excluded.profit_kes,
                 cash_kes = cash_kes + excluded.cash_kes,
                 mpesa_kes = mpesa_kes + excluded.mpesa_kes,
                 card_kes = card_kes + excluded.card_kes,
                 credit_kes = credit_kes + excluded.credit_kes,
                 tax_kes = tax_kes + excluded.tax_kes,
                 updated_at = excluded.updated_at`
            )
            .bind(
              user.uid,
              branchId,
              businessDate,
              batchMeta.applied_lines,
              batchMeta.gross_total_kes,
              batchMeta.cost_kes,
              roundHalfUp2(batchMeta.gross_total_kes - batchMeta.cost_kes),
              batchMeta.cash_kes,
              batchMeta.mpesa_kes,
              batchMeta.card_kes,
              batchMeta.credit_kes,
              batchMeta.tax_kes,
              stamp
            )
            .run()
            .catch(() => undefined);

          if (touchedSkuIds.size > 0) {
            await syncTouchedVendorListingsEdge(env.DB, user, batchState.skus, touchedSkuIds, false);
          }
          if (Array.isArray(batchMeta.added_sales) && batchMeta.added_sales.length > 0) {
            try {
              const prof = parseVendorProfile(user.vendor_profile);
              const coa = await ensureBusinessCoaSeededEdge(env.DB, user.uid, prof?.business_type);
              const bJournal = buildJournalForPosSalesBatch({
                journalId: `j_bat_${batchId}`,
                businessId: user.uid,
                businessType: prof?.business_type,
                entryDate: businessDate,
                receiptId: batchId,
                receiptNo: batchId,
                sales: batchMeta.added_sales,
                createdBy: user.username,
                coa,
              });
              await postBalancedJournalEdge(env.DB, bJournal, coa);
            } catch (err) {
              console.warn('[pos_batch/erp_posting]', err);
            }
          }
        }

        return json({
          ...(batchState.rows_store ? { delta: true } : {}),
          ok: true,
          batch_id: batchId,
          idempotent_replay: batchMeta.idempotent_replay,
          applied_lines: batchMeta.applied_lines,
          skus: batchState.skus,
          sales: batchState.sales,
        });
      }

      if (pathname === '/api/business/license/refresh' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) return json({ error: 'Vendor account required' }, 403);
        const curState = await loadVendorState(env.DB, user.uid);
        const entitlements = await computeVendorEntitlementsEdge(env.DB, user, curState);
        const evalEnt = entitlements as Partial<EvaluatedBusinessEntitlements>;
        if (evalEnt.is_suspended) {
          return json({ error: 'Subscription suspended. Reactivate your plan to refresh offline license.' }, 402);
        }
        const tier: SubscriptionTierId = entitlements.effective_tier;
        const billing: 'monthly' | 'annual' =
          body.billing === 'annual' ? 'annual' : entitlements.billing || curState.subscription_billing || 'monthly';
        const license =
          evalEnt.evaluated_by === 'cloudflare_worker'
            ? await issueSignedOfflineLicenseFromEntitlements(
                env,
                user.uid,
                evalEnt as EvaluatedBusinessEntitlements,
                { recordHistory: true, actorUid: user.uid }
              )
            : await issueWorkerSignedLicense(
                env,
                user.uid,
                tier,
                billing,
                normalizePlatformPricing((await getPolicies(env.DB)).pricing)
              );
        await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          s.license = license;
          s.subscription_billing = billing;
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);
        return json({ ok: true, license, tier, billing, entitlements, server_now_ms: Date.now() });
      }

      if (pathname === '/api/business/subscription/payments' && request.method === 'GET') {
        await requireLegacyPermission(request, env, 'settings.subscription');
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        if (user.role !== 'vendor' && !user.admin) return json({ error: 'Vendor account required' }, 403);
        const [rows, entitlements] = await Promise.all([
          env.DB
            .prepare('SELECT * FROM subscription_payments WHERE uid = ? ORDER BY created_at DESC LIMIT 50')
            .bind(user.uid)
            .all<SubscriptionPaymentRow>(),
          computeVendorEntitlementsEdge(env.DB, user),
        ]);
        return json({
          ok: true,
          payments: (rows.results || []).map(mapSubscriptionPaymentRow),
          entitlements,
        });
      }

      if (pathname.startsWith('/api/business/subscription/payment-status/') && request.method === 'GET') {
        await requireLegacyPermission(request, env, 'settings.subscription');
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        const payId = decodeURIComponent(pathname.slice('/api/business/subscription/payment-status/'.length));
        const row = await env.DB
          .prepare('SELECT * FROM subscription_payments WHERE id = ?')
          .bind(payId)
          .first<SubscriptionPaymentRow>();
        if (!row) return json({ error: 'Subscription payment record not found' }, 404);
        if (row.uid !== user.uid && !user.admin) return json({ error: 'Not allowed' }, 403);

        let payment = mapSubscriptionPaymentRow(row);
        if (
          row.status === 'pending' &&
          payment.method === 'mpesa_stk' &&
          payment.checkout_request_id
        ) {
          try {
            const [stkMap, darajaKek] = await Promise.all([
              loadPlatformStkMapEdge(env.DB),
              resolveWorkerDarajaKekSecret(env),
            ]);
            const qRes = await queryPlatformStkStatus({
              purpose: payment.payment_purpose === 'ETIMS_ADDON' ? 'etims_addon' : 'subscriptions',
              storedMap: stkMap,
              kekSecret: darajaKek,
              requireExplicitKek: strictSecrets,
              envFallback: platformStkEnvFallbackEdge(env),
              baseUrl: resolveWorkerBaseUrl(request),
              checkoutRequestId: payment.checkout_request_id,
            });
            if (!qRes.pending && qRes.resultCode !== undefined) {
              await settleSubscriptionPaymentFromQueryEdge(env, row, qRes, null, 'mpesa_stk_query');
              const refreshedRow = await env.DB
                .prepare('SELECT * FROM subscription_payments WHERE id = ?')
                .bind(payId)
                .first<SubscriptionPaymentRow>();
              if (refreshedRow) payment = mapSubscriptionPaymentRow(refreshedRow);
            }
          } catch (err) {
            if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
            // Keep polling cleanly
          }
        }

        const ownerUser =
          (await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(payment.uid).first<DbUserRow>()) ||
          user;
        const ownerState = await loadVendorState(env.DB, payment.uid);
        const entitlements = await computeVendorEntitlementsEdge(env.DB, ownerUser, ownerState);
        return json({
          ok: true,
          payment,
          license: ownerState.license || null,
          entitlements,
        });
      }

      if (pathname === '/api/business/subscription/checkout' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'settings.subscription');
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) return json({ error: 'Vendor account required' }, 403);
        const sourcePlatform = String(body.source_platform || 'web').trim().toLowerCase();
        if (sourcePlatform === 'android_twa' || sourcePlatform === 'windows') {
          return json(
            {
              error:
                'Play Store and Microsoft Store policy requires completing Maze® subscriptions and billing on the Maze® Web Dashboard.',
              code: 'web_billing_required',
            },
            403
          );
        }

        const tierId = normalizeSubscriptionTierId(body.tier);
        const billing: 'monthly' | 'annual' = body.billing === 'annual' ? 'annual' : 'monthly';
        const rawMethod = String(body.method || 'mpesa_stk').trim().toLowerCase();
        const method: SubscriptionPaymentMethod =
          rawMethod === 'cash' ||
          rawMethod === 'mpesa_manual' ||
          rawMethod === 'bank_transfer' ||
          rawMethod === 'card'
            ? rawMethod
            : 'mpesa_stk';

        const policies = await getPolicies(env.DB);
        const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
        const spec = resolveSubscriptionTierSpec(tierId, pricing);
        const curState = await loadVendorState(env.DB, user.uid);
        const curEntitlements = await computeVendorEntitlementsEdge(env.DB, user, curState, pricing);
        const baseAmountKes = billing === 'annual' ? spec.annual_kes : spec.monthly_kes;
        const disc = applySubscriptionDiscount(baseAmountKes, curEntitlements.discount_pct);
        const compCoversTarget =
          curEntitlements.comped && tierRank(curEntitlements.effective_tier) >= tierRank(tierId);

        if (
          tierId === 'free' ||
          curEntitlements.exempt ||
          compCoversTarget ||
          disc.final_amount_kes === 0
        ) {
          const targetTier = curEntitlements.exempt ? 'enterprise' : tierId;
          const { license, entitlements } = await activatePaidSubscriptionEdge(
            env,
            user.uid,
            targetTier,
            billing
          );
          return json({
            ok: true,
            pending: false,
            tier: entitlements.effective_tier,
            billing,
            amount_kes: 0,
            base_amount_kes: baseAmountKes,
            discount_pct: disc.discount_pct,
            license,
            entitlements,
            server_now_ms: Date.now(),
          });
        }

        const stamp = nowUtcIso();
        const payId = `sub_${Date.now().toString(36)}_${randomHex(4)}`;
        const reference = String(body.reference || '').trim().slice(0, 80) || undefined;
        const notes = String(body.notes || '').trim().slice(0, 240) || undefined;
        let phone: string | undefined;
        let checkoutRequestId: string | undefined;
        let merchantRequestId: string | undefined;
        let customerMessage: string | undefined;
        let cbHash: string | undefined;

        if (method === 'mpesa_stk') {
          phone = normalizeKenyaMsisdn(body.phone);
          const [stkMap, darajaKek] = await Promise.all([
            loadPlatformStkMapEdge(env.DB),
            resolveWorkerDarajaKekSecret(env),
          ]);
          const cbToken = generateCallbackToken();
          cbHash = hashCallbackToken(cbToken);
          try {
            const stkRes = await triggerPlatformStkPush({
              purpose: 'subscriptions',
              storedMap: stkMap,
              kekSecret: darajaKek,
              requireExplicitKek: strictSecrets,
              envFallback: platformStkEnvFallbackEdge(env),
              baseUrl: resolveWorkerBaseUrl(request),
              callbackToken: cbToken,
              phone,
              amount: disc.final_amount_kes,
              transactionDesc: `Maze ${spec.label}`.slice(0, 20),
            });
            checkoutRequestId = stkRes.checkoutRequestId;
            merchantRequestId = stkRes.merchantRequestId;
            customerMessage =
              stkRes.customerMessage || 'Check your phone to enter your M-Pesa PIN.';
          } catch (err) {
            if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
            const code = (err as { code?: string })?.code;
            const status = (err as { status?: number })?.status;
            const msg = err instanceof Error ? err.message : 'Safaricom M-Pesa STK push failed';
            const errProf = parseVendorProfile(user.vendor_profile);
            await appendFailedStkLogEdge(env.DB, {
              id: `fstk_${Date.now().toString(36)}_${randomHex(3)}`,
              owner_uid: user.uid,
              username: user.username,
              shop_name: errProf?.shop_name || user.username,
              payment_purpose: 'SUBSCRIPTION',
              phone,
              amount_kes: disc.final_amount_kes,
              error_message: msg,
              created_at: stamp,
            });
            if (code === 'mpesa_not_configured' || status === 503) {
              return json(
                {
                  error:
                    'Platform M-Pesa STK gateway for Subscriptions is not configured yet. Choose Cash, Manual M-Pesa, or Bank Transfer, or ask Admin to configure Platform M-Pesa STK Profiles.',
                  code: 'mpesa_not_configured',
                },
                503
              );
            }
            return json({ error: msg }, 502);
          }
        } else if (body.phone) {
          phone = String(body.phone).trim().slice(0, 24);
        }

        const prof = parseVendorProfile(user.vendor_profile);
        const payment: BusinessSubscriptionPayment = {
          id: payId,
          uid: user.uid,
          username: user.username,
          shop_name: prof?.shop_name || user.username,
          business_type: normalizeBusinessVerticalId(prof?.business_type),
          tier: tierId,
          billing,
          method,
          payment_purpose: 'SUBSCRIPTION',
          amount_kes: disc.final_amount_kes,
          base_amount_kes: disc.base_amount_kes,
          discount_pct: disc.discount_pct,
          discount_kes: disc.discount_kes,
          status: 'pending',
          ...(phone ? { phone } : {}),
          ...(checkoutRequestId ? { checkout_request_id: checkoutRequestId } : {}),
          ...(merchantRequestId ? { merchant_request_id: merchantRequestId } : {}),
          ...(reference ? { reference } : {}),
          ...(notes ? { notes } : {}),
          ...(cbHash ? { callback_token_hash: cbHash } : {}),
          source_platform: 'web',
          created_at: stamp,
          updated_at: stamp,
        };
        await insertSubscriptionPaymentEdge(env.DB, payment);

        return json({
          ok: true,
          pending: true,
          tier: tierId,
          billing,
          amount_kes: disc.final_amount_kes,
          base_amount_kes: disc.base_amount_kes,
          discount_pct: disc.discount_pct,
          payment: omitCallbackTokenHash(payment),
          customer_message:
            customerMessage ||
            'Payment submitted and awaiting Admin verification. Your plan upgrades immediately once marked as Paid.',
          entitlements: curEntitlements,
          server_now_ms: Date.now(),
        });
      }

      if (pathname === '/api/business/billing/etims-addon' && request.method === 'POST') {
        await requireLegacyPermission(request, env, 'settings.subscription');
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        if (user.role !== 'vendor' && !user.admin) return json({ error: 'Vendor account required' }, 403);
        const sourcePlatform = String(body.source_platform || 'web').trim().toLowerCase();
        if (sourcePlatform === 'android_twa' || sourcePlatform === 'windows') {
          return json(
            {
              error:
                'Play Store and Microsoft Store policy requires activating the KRA eTIMS add-on on the Maze® Web Dashboard.',
              code: 'web_billing_required',
            },
            403
          );
        }

        const billing: 'monthly' | 'annual' = body.billing === 'annual' ? 'annual' : 'monthly';
        const rawMethod = String(body.method || 'mpesa_stk').trim().toLowerCase();
        const method: SubscriptionPaymentMethod =
          rawMethod === 'cash' ||
          rawMethod === 'mpesa_manual' ||
          rawMethod === 'bank_transfer' ||
          rawMethod === 'card'
            ? rawMethod
            : 'mpesa_stk';

        const policies = await getPolicies(env.DB);
        const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
        const curEntitlements = await computeVendorEntitlementsEdge(env.DB, user, undefined, pricing);

        if (curEntitlements.exempt || tierRank(curEntitlements.effective_tier) >= tierRank('growth')) {
          return json({
            ok: true,
            pending: false,
            already_included: true,
            billing,
            amount_kes: 0,
            entitlements: curEntitlements,
            server_now_ms: Date.now(),
          });
        }

        const baseAmountKes =
          billing === 'annual'
            ? Math.max(0, Math.round(Number(pricing.etims_addon_annual_kes ?? 10000)))
            : Math.max(0, Math.round(Number(pricing.etims_addon_monthly_kes ?? 1000)));
        const disc = applySubscriptionDiscount(baseAmountKes, curEntitlements.discount_pct);

        if (disc.final_amount_kes === 0) {
          const { entitlements } = await activateEtimsAddonEdge(env, user.uid, billing);
          return json({
            ok: true,
            pending: false,
            billing,
            amount_kes: 0,
            entitlements,
            server_now_ms: Date.now(),
          });
        }

        const stamp = nowUtcIso();
        const payId = `etims_${Date.now().toString(36)}_${randomHex(4)}`;
        const reference = String(body.reference || '').trim().slice(0, 80) || undefined;
        const notes = String(body.notes || '').trim().slice(0, 240) || undefined;
        let phone: string | undefined;
        let checkoutRequestId: string | undefined;
        let merchantRequestId: string | undefined;
        let customerMessage: string | undefined;
        let cbHash: string | undefined;

        if (method === 'mpesa_stk') {
          phone = normalizeKenyaMsisdn(body.phone);
          const [stkMap, darajaKek] = await Promise.all([
            loadPlatformStkMapEdge(env.DB),
            resolveWorkerDarajaKekSecret(env),
          ]);
          const cbToken = generateCallbackToken();
          cbHash = hashCallbackToken(cbToken);
          try {
            const stkRes = await triggerPlatformStkPush({
              purpose: 'etims_addon',
              storedMap: stkMap,
              kekSecret: darajaKek,
              requireExplicitKek: strictSecrets,
              envFallback: platformStkEnvFallbackEdge(env),
              baseUrl: resolveWorkerBaseUrl(request),
              callbackToken: cbToken,
              phone,
              amount: disc.final_amount_kes,
              transactionDesc: 'Maze KRA eTIMS'.slice(0, 20),
            });
            checkoutRequestId = stkRes.checkoutRequestId;
            merchantRequestId = stkRes.merchantRequestId;
            customerMessage = stkRes.customerMessage || 'Check your phone to enter your M-Pesa PIN.';
          } catch (err) {
            if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
            const code = (err as { code?: string })?.code;
            const status = (err as { status?: number })?.status;
            const msg = err instanceof Error ? err.message : 'Safaricom M-Pesa STK push failed';
            const errProf = parseVendorProfile(user.vendor_profile);
            await appendFailedStkLogEdge(env.DB, {
              id: `fstk_${Date.now().toString(36)}_${randomHex(3)}`,
              owner_uid: user.uid,
              username: user.username,
              shop_name: errProf?.shop_name || user.username,
              payment_purpose: 'ETIMS_ADDON',
              phone,
              amount_kes: disc.final_amount_kes,
              error_message: msg,
              created_at: stamp,
            });
            if (code === 'mpesa_not_configured' || status === 503) {
              return json(
                {
                  error:
                    'Platform M-Pesa STK gateway is not configured yet. Choose Cash, Manual M-Pesa, or Bank Transfer, or ask Admin to configure Platform M-Pesa STK Profiles.',
                  code: 'mpesa_not_configured',
                },
                503
              );
            }
            return json({ error: msg }, 502);
          }
        } else if (body.phone) {
          phone = String(body.phone).trim().slice(0, 24);
        }

        const prof = parseVendorProfile(user.vendor_profile);
        const payment: BusinessSubscriptionPayment = {
          id: payId,
          uid: user.uid,
          username: user.username,
          shop_name: prof?.shop_name || user.username,
          business_type: normalizeBusinessVerticalId(prof?.business_type),
          tier: curEntitlements.effective_tier,
          billing,
          method,
          payment_purpose: 'ETIMS_ADDON',
          amount_kes: disc.final_amount_kes,
          base_amount_kes: disc.base_amount_kes,
          discount_pct: disc.discount_pct,
          discount_kes: disc.discount_kes,
          status: 'pending',
          ...(phone ? { phone } : {}),
          ...(checkoutRequestId ? { checkout_request_id: checkoutRequestId } : {}),
          ...(merchantRequestId ? { merchant_request_id: merchantRequestId } : {}),
          ...(reference ? { reference } : {}),
          ...(notes ? { notes } : {}),
          ...(cbHash ? { callback_token_hash: cbHash } : {}),
          source_platform: 'web',
          created_at: stamp,
          updated_at: stamp,
        };
        await insertSubscriptionPaymentEdge(env.DB, payment);

        return json({
          ok: true,
          pending: true,
          billing,
          amount_kes: disc.final_amount_kes,
          base_amount_kes: disc.base_amount_kes,
          discount_pct: disc.discount_pct,
          payment: omitCallbackTokenHash(payment),
          customer_message:
            customerMessage ||
            'KRA eTIMS add-on invoice submitted and awaiting Admin verification. eTIMS activates immediately once marked Paid.',
          entitlements: curEntitlements,
          server_now_ms: Date.now(),
        });
      }

      if (pathname === '/api/business/etims/fiscalize' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const entForEtims = await computeVendorEntitlementsEdge(env.DB, user);
        if (!entForEtims.feature_gates.kra_etims) {
          return json(
            {
              error:
                'KRA eTIMS receipt fiscalization requires the Growth+ plan or active +KES 1,000/mo eTIMS Add-on.',
              code: 'quota_exceeded',
            },
            402
          );
        }
        const receiptIdInput = String(body.receipt_id || '').trim();
        const saleIdInput = String(body.sale_id || '').trim();
        if (!receiptIdInput && !saleIdInput) {
          return json({ error: 'Specify receipt_id or sale_id to fiscalize' }, 400);
        }
        const fiscalRows: SaleRows = {
          lookup: {
            productIds: [],
            // Older lines have no receipt id, so the receipt asked for may be a line id.
            saleIds: [saleIdInput || receiptIdInput],
            receiptIds: saleIdInput ? [] : [receiptIdInput],
            productsOfSales: true,
          },
        };
        const state = await loadVendorStateForRows(env.DB, user.uid, fiscalRows);
        const cfg = sanitizePublicEtimsConfig(
          state.etims_config,
          Boolean(state.etims_cmc_enc),
          state.etims_cmc_masked || undefined
        );
        if (cfg.mode === 'disabled') {
          return json({ error: 'Enable KRA eTIMS (OSCU or VSCU) in Tax Settings first' }, 400);
        }
        if (!isValidKraPin(cfg.tin)) {
          return json({ error: 'Configure a valid KRA PIN in eTIMS Settings first' }, 400);
        }
        const targetSale = saleIdInput
          ? state.sales.find((s) => s.id === saleIdInput)
          : state.sales.find((s) => (s.receipt_id || s.id) === receiptIdInput);
        if (!targetSale) return json({ error: 'Receipt / sale not found' }, 404);
        const targetReceiptId = targetSale.receipt_id || targetSale.id;
        const lines = state.sales.filter((s) => (s.receipt_id || s.id) === targetReceiptId);
        const already = lines.find(
          (s) =>
            s.etims?.status === 'fiscalized' ||
            s.etims?.status === 'vscu_signed' ||
            s.etims?.status === 'credit_note'
        );
        if (already) {
          return json({
            ...(state.rows_store ? { delta: true } : {}),
            sales: state.sales,
            etims_config: cfg,
            etims_queue: state.etims_queue || [],
            metadata: already.etims,
          });
        }
        const targetReceiptNo = targetSale.receipt_no || targetReceiptId;
        const stamp = nowUtcIso();
        let queueItem = (state.etims_queue || []).find((q) => q.receipt_id === targetReceiptId) || null;
        const reservedInvcNo = !queueItem
          ? await nextEtimsInvcNoEdge(env.DB, user.uid, cfg.last_invc_no)
          : null;
        interface FiscalizeStep1Meta {
          already: EtimsReceiptMetadata | null;
          qItem: EtimsQueueItem | null;
          tRcptId: string;
          tRcptNo: string;
          curCfg: EtimsVendorConfig;
          pendingMeta?: EtimsReceiptMetadata;
        }
        const { state: step1State, result: step1Meta } = await mutateVendorStateEdge<FiscalizeStep1Meta>(
          env.DB,
          user.uid,
          (s) => {
            const curCfg = sanitizePublicEtimsConfig(
              s.etims_config,
              Boolean(s.etims_cmc_enc),
              s.etims_cmc_masked || undefined
            );
            const tSale = saleIdInput
              ? s.sales.find((r) => r.id === saleIdInput)
              : s.sales.find((r) => (r.receipt_id || r.id) === receiptIdInput);
            if (!tSale) throw new EdgeApiError(404, 'Receipt / sale not found');
            const tRcptId = tSale.receipt_id || tSale.id;
            const tLines = s.sales.filter((r) => (r.receipt_id || r.id) === tRcptId);
            const alreadyDone = tLines.find(
              (r) =>
                r.etims?.status === 'fiscalized' ||
                r.etims?.status === 'vscu_signed' ||
                r.etims?.status === 'credit_note'
            );
            if (alreadyDone) {
              return {
                changed: false,
                result: {
                  already: alreadyDone.etims || null,
                  qItem: null,
                  tRcptId,
                  tRcptNo: tSale.receipt_no || tRcptId,
                  curCfg,
                },
              };
            }
          const tRcptNo = tSale.receipt_no || tRcptId;
          let qItem = (s.etims_queue || []).find((q) => q.receipt_id === tRcptId) || null;
          if (!qItem) {
            const nextInvcNo = reservedInvcNo || Math.max(1, Number(curCfg.last_invc_no || 0) + 1);
            curCfg.last_invc_no = Math.max(Number(curCfg.last_invc_no || 0), nextInvcNo);
            s.etims_config = curCfg;
            const payloadLines = tLines.map((l) => {
              const sku = s.skus.find((k) => k.id === l.sku_id) || {
                sku_code: l.sku_id,
                name: l.sku_name,
                category: 'General',
                unit: 'unit(s)',
              };
              const taxTyCd =
                l.tax_ty_cd || effectiveTaxTypeForSku(sku as VendorSku, curCfg.tax_regime, curCfg.default_tax_ty_cd);
              return {
                sku: sku as VendorSku,
                qty: Math.abs(l.qty),
                unitPrice: Math.abs(l.unit_price),
                taxTyCd,
              };
            });
            const rcptTyCd = tSale.rcpt_ty_cd === 'R' ? 'R' : 'S';
            const { payload: kraPayload, totals: kraTotals } = buildSaveTrnsSalesOsdcPayload({
              tin: curCfg.tin,
              bhfId: curCfg.bhf_id,
              invcNo: nextInvcNo,
              orgInvcNo: tSale.etims?.org_invc_no,
              rcptTyCd,
              paymentMethod: tSale.payment_method || 'cash',
              salesDateIso: tSale.date,
              customerName: tSale.customer_name,
              customerKraPin: tSale.customer_kra_pin,
              cashierName: tSale.cashier_name,
              taxInclusive: curCfg.prices_tax_inclusive,
              lines: payloadLines,
            });
            qItem = {
              id: `eq_${randomHex(5)}`,
              receipt_id: tRcptId,
              receipt_no: tRcptNo,
              invc_no: nextInvcNo,
              ...(tSale.etims?.org_invc_no ? { org_invc_no: tSale.etims.org_invc_no } : {}),
              rcpt_ty_cd: rcptTyCd,
              mode: curCfg.mode,
              date: tSale.date,
              total_amt: kraTotals.totAmt,
              tax_amt: kraTotals.totTaxAmt,
              payload: kraPayload,
              status: 'pending',
              attempts: 0,
              created: stamp,
              updated: stamp,
            };
            s.etims_queue = [qItem, ...(s.etims_queue || [])].slice(0, 400);
          }
          const pendingMeta: EtimsReceiptMetadata = {
            receipt_id: tRcptId,
            receipt_no: tRcptNo,
            mode: curCfg.mode,
            status: curCfg.mode === 'vscu' ? 'vscu_queued' : 'pending_oscu',
            queued_offline: true,
            tin: curCfg.tin,
            bhf_id: curCfg.bhf_id,
            invc_no: qItem.invc_no,
            ...(qItem.org_invc_no ? { org_invc_no: qItem.org_invc_no } : {}),
            rcpt_ty_cd: qItem.rcpt_ty_cd,
            pmt_ty_cd: mapPaymentMethodToKraCode(tSale.payment_method || 'cash'),
            tot_amt: qItem.total_amt,
            tot_tax_amt: qItem.tax_amt,
          };
          for (const row of tLines) {
            row.receipt_id = tRcptId;
            if (!row.etims) row.etims = pendingMeta;
          }
          return {
            changed: true,
            result: {
              already: null,
              qItem,
              tRcptId,
              tRcptNo,
              curCfg,
              pendingMeta,
            },
          };
        }, undefined, fiscalRows);

        if (step1Meta.already) {
          return json({
            ...(step1State.rows_store ? { delta: true } : {}),
            sales: step1State.sales,
            etims_config: step1Meta.curCfg,
            etims_queue: step1State.etims_queue || [],
            metadata: step1Meta.already,
          });
        }

        let finalState = step1State;
        let finalMeta = step1Meta.pendingMeta!;
        if (step1Meta.curCfg.mode === 'oscu' && step1Meta.qItem) {
          const etimsKek = await resolveWorkerEtimsKekSecret(env);
          const cmcKey = decryptEtimsCmcKey(step1State.etims_cmc_enc, etimsKek, {
            requireExplicitKek: strictSecrets,
          });
          const txResult = await transmitOscuSalesReceipt({
            baseUrlOverride: env.KRA_ETIMS_OSCU_BASE_URL,
            env: step1Meta.curCfg.env,
            tin: step1Meta.curCfg.tin,
            bhfId: step1Meta.curCfg.bhf_id,
            cmcKey,
            receiptId: step1Meta.tRcptId,
            receiptNo: step1Meta.tRcptNo,
            invcNo: step1Meta.qItem.invc_no,
            orgInvcNo: step1Meta.qItem.org_invc_no,
            rcptTyCd: step1Meta.qItem.rcpt_ty_cd,
            payload: step1Meta.qItem.payload,
            nowIso: stamp,
          });
          finalMeta = txResult.metadata;
          const nowStamp = nowUtcIso();
          const oscuCommitted = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
            const qRef = (s.etims_queue || []).find((q) => q.id === step1Meta.qItem!.id);
            if (qRef) {
              qRef.status = txResult.fiscalized ? 'synced' : 'pending';
              qRef.attempts += 1;
              qRef.last_error = txResult.errorMessage;
              qRef.updated = nowStamp;
            }
            if (txResult.fiscalized && s.etims_config) {
              s.etims_config.last_synced_at = nowStamp;
            }
            for (const row of s.sales) {
              if ((row.receipt_id || row.id) === step1Meta.tRcptId) {
                row.receipt_id = step1Meta.tRcptId;
                row.etims = finalMeta;
              }
            }
            return { changed: true, result: undefined };
          }, undefined, fiscalRows);
          finalState = oscuCommitted.state;
        }
        return json({
          ...(finalState.rows_store ? { delta: true } : {}),
          sales: finalState.sales,
          etims_config: sanitizePublicEtimsConfig(
            finalState.etims_config,
            Boolean(finalState.etims_cmc_enc),
            finalState.etims_cmc_masked || undefined
          ),
          etims_queue: finalState.etims_queue || [],
          metadata: finalMeta,
        });
      }

      if (pathname === '/api/business/etims/credit-note' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const refundStaffActor = await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const receiptIdInput = String(body.receipt_id || '').trim();
        const saleIdInput = String(body.sale_id || '').trim();
        if (!receiptIdInput && !saleIdInput) {
          return json({ error: 'Specify receipt_id or sale_id for the credit note' }, 400);
        }
        const rfdRsnCd: KraRefundReasonCode = normalizeKraRefundReasonCode(body.rfd_rsn_cd ?? body.refund_reason_code);
        const reasonSpec = getKraRefundReasonSpec(rfdRsnCd);
        const reasonNote = String(body.reason || reasonSpec.label).trim().slice(0, 140);
        const requestedItemsRaw = Array.isArray(body.items) ? body.items : null;
        const stamp = nowUtcIso();
        const today = todayIso(env);
        const creditRows: SaleRows = {
          lookup: {
            productIds: [],
            saleIds: [saleIdInput || receiptIdInput],
            receiptIds: saleIdInput ? [] : [receiptIdInput],
            creditNotesOf: [saleIdInput || receiptIdInput],
            productsOfSales: true,
          },
        };
        const state = await loadVendorStateForRows(env.DB, user.uid, creditRows);
        const cfg = sanitizePublicEtimsConfig(
          state.etims_config,
          Boolean(state.etims_cmc_enc),
          state.etims_cmc_masked || undefined
        );
        const targetSale = saleIdInput
          ? state.sales.find((s) => s.id === saleIdInput)
          : state.sales.find((s) => (s.receipt_id || s.id) === receiptIdInput);
        if (!targetSale) return json({ error: 'Original sale receipt not found' }, 404);
        if (targetSale.rcpt_ty_cd === 'R') {
          return json({ error: 'Cannot issue a credit note against another credit note' }, 400);
        }
        const origReceiptId = targetSale.receipt_id || targetSale.id;
        const etimsRequired = cfg.mode !== 'disabled' && isValidKraPin(cfg.tin);
        if (etimsRequired) {
          const hasSignedOriginal = Boolean(
            targetSale.etims?.cu_invc_no &&
              (targetSale.etims.status === 'fiscalized' || targetSale.etims.status === 'vscu_signed')
          );
          if (!hasSignedOriginal) {
            return json(
              {
                error:
                  'Original receipt must be fiscalized with a KRA CU Invoice Number before issuing an eTIMS Credit Note. Sync your eTIMS queue first.',
              },
              409
            );
          }
        }

        const origLinesPreview = state.sales.filter((r) => (r.receipt_id || r.id) === origReceiptId);
        let refundPreviewKes = 0;
        if (requestedItemsRaw && requestedItemsRaw.length > 0) {
          for (const reqRaw of requestedItemsRaw) {
            if (!reqRaw || typeof reqRaw !== 'object') continue;
            const reqObj = reqRaw as Record<string, unknown>;
            const orig = origLinesPreview.find(
              (l) =>
                (reqObj.sale_id && l.id === String(reqObj.sale_id).trim()) ||
                (reqObj.sku_id && l.sku_id === String(reqObj.sku_id).trim())
            );
            if (!orig) continue;
            const reqQty = Math.max(0, Number(reqObj.qty ?? 0));
            refundPreviewKes += roundHalfUp2(reqQty * Math.abs(orig.unit_price));
          }
        } else {
          refundPreviewKes = origLinesPreview.reduce(
            (acc, l) => acc + roundHalfUp2(Math.abs(l.qty) * Math.abs(l.unit_price)),
            0
          );
        }
        const refundAmountMinor = kesToMinor(refundPreviewKes);
        const refundBranchId =
          typeof body.branch_id === 'string' && body.branch_id.trim()
            ? body.branch_id.trim().slice(0, 48)
            : 'main';
        const refundActorUid = refundStaffActor.actorUid;
        const refundActorRole = refundStaffActor.actorRole;
        const refundRuleRes = await enforceRules({
          db: env.DB,
          businessId: user.uid,
          branchId: refundBranchId,
          flow: 'pos_refund',
          asOfDate: today,
          actorUid: refundActorUid,
          actorName: user.username,
          actorRole: refundActorRole,
          metrics: { refund_amount_minor: refundAmountMinor },
          entityType: 'pos_refund',
          entityId: origReceiptId,
          summary: `Credit Note / Refund on ${targetSale.receipt_no || origReceiptId}: ${reasonNote}`,
          amountMinor: refundAmountMinor,
          payload: {
            receipt_id: origReceiptId,
            rfd_rsn_cd: rfdRsnCd,
            reason: reasonNote,
          },
          approvalId: typeof body.approval_id === 'string' ? body.approval_id : undefined,
        });
        if (!refundRuleRes.allowed) {
          return json(
            {
              error: refundRuleRes.message || 'POS refund requires governance approval.',
              code: refundRuleRes.code || 'APPROVAL_REQUIRED',
              approval: refundRuleRes.approval || null,
              outcome: refundRuleRes.outcome,
            },
            refundRuleRes.status || 409
          );
        }

        const creditRefusal = await checkTillApproval(env.DB, {
          businessId: user.uid,
          action: 'credit_note',
          staffId: refundStaffActor.staffId,
          role: refundStaffActor.actorRole,
          amountMinor: refundAmountMinor,
          terminalId: body.terminal_id,
          grantId: body.approval_grant_id,
        });
        if (creditRefusal) return json(creditRefusal, 403);

        let nextInvcNo: number | undefined;
        if (etimsRequired) {
          nextInvcNo = await nextEtimsInvcNoEdge(env.DB, user.uid, cfg.last_invc_no);
        }

        await assertAccountingPeriodOpenEdge(env.DB, user.uid, periodYmFromDate(today));
        const cnReceiptId = `cn_${randomHex(5)}`;
        const cnReceiptNo = `CN-${today.replace(/-/g, '')}-${randomHex(2).toUpperCase()}`;
        const touchedSkuIds = new Set<string>();
        const shouldRestock = reasonSpec.restocksInventory;

        const { state: cnState, result: cnCommit } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          touchedSkuIds.clear();
          const curCfg = sanitizePublicEtimsConfig(
            s.etims_config,
            Boolean(s.etims_cmc_enc),
            s.etims_cmc_masked || undefined
          );
          const tSale = saleIdInput
            ? s.sales.find((r) => r.id === saleIdInput)
            : s.sales.find((r) => (r.receipt_id || r.id) === receiptIdInput);
          if (!tSale) throw new EdgeApiError(404, 'Original sale receipt not found');
          if (tSale.rcpt_ty_cd === 'R') {
            throw new EdgeApiError(400, 'Cannot issue a credit note against another credit note');
          }
          const origRcptId = tSale.receipt_id || tSale.id;
          const origLines = s.sales.filter((r) => (r.receipt_id || r.id) === origRcptId);
          const existingCreditLines = s.sales.filter(
            (r) => r.rcpt_ty_cd === 'R' && r.credit_note_of_receipt_id === origRcptId
          );
          const refundedBySaleId = new Map<string, number>();
          for (const cr of existingCreditLines) {
            const key = cr.credit_note_of_sale_id || cr.sku_id;
            refundedBySaleId.set(key, (refundedBySaleId.get(key) || 0) + Math.abs(cr.qty));
          }

          const linesToRefund: Array<{ orig: VendorSale; qty: number }> = [];
          if (requestedItemsRaw && requestedItemsRaw.length > 0) {
            for (const reqRaw of requestedItemsRaw) {
              if (!reqRaw || typeof reqRaw !== 'object') continue;
              const reqObj = reqRaw as Record<string, unknown>;
              const reqSaleId = String(reqObj.sale_id || '').trim();
              const reqSkuId = String(reqObj.sku_id || '').trim();
              const orig = origLines.find(
                (l) => (reqSaleId && l.id === reqSaleId) || (reqSkuId && l.sku_id === reqSkuId)
              );
              if (!orig) throw new EdgeApiError(400, 'Selected credit note item was not on the original receipt');
              const reqQty = Number(reqObj.qty ?? 0);
              if (!Number.isFinite(reqQty) || reqQty <= 0) continue;
              const alreadyQty = refundedBySaleId.get(orig.id) ?? refundedBySaleId.get(orig.sku_id) ?? 0;
              const remainingQty = Math.max(0, Math.round((Math.abs(orig.qty) - alreadyQty) * 1000) / 1000);
              if (reqQty > remainingQty + 0.0001) {
                throw new EdgeApiError(
                  400,
                  `Cannot refund ${reqQty} of "${orig.sku_name}" — only ${remainingQty} unrefunded unit(s) remain on receipt.`
                );
              }
              linesToRefund.push({ orig, qty: Math.round(reqQty * 1000) / 1000 });
            }
          } else {
            for (const orig of origLines) {
              const alreadyQty = refundedBySaleId.get(orig.id) ?? refundedBySaleId.get(orig.sku_id) ?? 0;
              const remainingQty = Math.max(0, Math.round((Math.abs(orig.qty) - alreadyQty) * 1000) / 1000);
              if (remainingQty > 0) {
                linesToRefund.push({ orig, qty: remainingQty });
              }
            }
          }

          if (linesToRefund.length === 0) {
            throw new EdgeApiError(409, 'All quantities on this receipt have already been refunded via Credit Notes.');
          }

          const orgInvcNo = tSale.etims?.invc_no || Math.max(1, Number(curCfg.last_invc_no || 1));
          let cnMeta: EtimsReceiptMetadata | undefined;
          if (nextInvcNo && etimsRequired) {
            curCfg.last_invc_no = Math.max(Number(curCfg.last_invc_no || 0), nextInvcNo);
            s.etims_config = curCfg;
            cnMeta = {
              receipt_id: cnReceiptId,
              receipt_no: cnReceiptNo,
              mode: curCfg.mode,
              env: curCfg.env,
              status: curCfg.mode === 'vscu' ? 'vscu_queued' : 'pending_oscu',
              queued_offline: true,
              tin: curCfg.tin,
              bhf_id: curCfg.bhf_id,
              invc_no: nextInvcNo,
              org_invc_no: orgInvcNo,
              rcpt_ty_cd: 'R',
              rfd_rsn_cd: rfdRsnCd,
              rfd_rsn_label: reasonSpec.label,
            };
          }

          const refundMethod = sanitizeSalePaymentMethod(
            body.refund_payment_method,
            tSale.payment_method || 'cash'
          );
          const etimsLines: Array<{ sku: VendorSku; qty: number; unitPrice: number; taxTyCd: KraTaxTypeCode }> = [];
          const cnSales: VendorSale[] = [];
          for (const { orig, qty: absQty } of linesToRefund) {
            const sku = s.skus.find((k) => k.id === orig.sku_id);
            if (sku && shouldRestock) {
              sku.units_remaining = Math.round((sku.units_remaining + absQty) * 1000) / 1000;
              sku.updated = stamp;
              touchedSkuIds.add(sku.id);
            }
            const absPrice = Math.abs(orig.unit_price);
            const absTotal = roundHalfUp2(absQty * absPrice);
            const absCogs = roundHalfUp2(absQty * orig.cost_price);
            const taxTyCd = orig.tax_ty_cd || effectiveTaxTypeForSku(sku, curCfg.tax_regime, curCfg.default_tax_ty_cd);
            const taxCalc = calculateEtimsLineTax({
              qty: absQty,
              unitPrice: absPrice,
              taxTyCd,
              taxInclusive: curCfg.prices_tax_inclusive,
            });
            etimsLines.push({
              sku: sku || ({
                id: orig.sku_id,
                sku_code: orig.sku_id,
                name: orig.sku_name,
                category: 'General',
                unit: 'unit(s)',
                cost_price: orig.cost_price,
                sell_price: absPrice,
                units_remaining: 0,
                reorder_level: 0,
                published: true,
                updated: stamp,
              } as VendorSku),
              qty: absQty,
              unitPrice: absPrice,
              taxTyCd,
            });
            cnSales.push({
              id: randomHex(5),
              receipt_id: cnReceiptId,
              receipt_no: cnReceiptNo,
              sku_id: orig.sku_id,
              sku_name: orig.sku_name,
              ...(orig.image_url || sku?.image_url ? { image_url: orig.image_url || sku?.image_url } : {}),
              qty: absQty,
              unit_price: absPrice,
              cost_price: orig.cost_price,
              total: absTotal,
              profit: roundHalfUp2(absTotal - absCogs),
              channel: orig.channel || 'manual',
              date: today,
              created_at: stamp,
              note: `Credit Note (${reasonNote}${shouldRestock ? '' : ' · Damaged/No Restock'}) · Ref ${orig.receipt_no || origRcptId}`,
              payment_method: refundMethod,
              customer_name: orig.customer_name,
              customer_phone: orig.customer_phone,
              customer_kra_pin: orig.customer_kra_pin,
              paid: true,
              cashier_id: orig.cashier_id,
              cashier_name: orig.cashier_name,
              tax_ty_cd: taxTyCd,
              taxable_amount: taxCalc.taxblAmt,
              tax_amount: taxCalc.taxAmt,
              rcpt_ty_cd: 'R',
              rfd_rsn_cd: rfdRsnCd,
              refund_restocked: shouldRestock,
              credit_note_of_sale_id: orig.id,
              credit_note_of_receipt_id: origRcptId,
              ...(cnMeta ? { etims: { ...cnMeta } } : {}),
            });
          }

          let qItem: EtimsQueueItem | null = null;
          if (nextInvcNo && etimsRequired) {
            const { payload: kraPayload, totals: kraTotals } = buildSaveTrnsSalesOsdcPayload({
              tin: curCfg.tin,
              bhfId: curCfg.bhf_id,
              invcNo: nextInvcNo,
              orgInvcNo,
              rcptTyCd: 'R',
              rfdRsnCd,
              paymentMethod: refundMethod,
              salesDateIso: today,
              customerName: tSale.customer_name,
              customerKraPin: tSale.customer_kra_pin,
              cashierName: tSale.cashier_name,
              taxInclusive: curCfg.prices_tax_inclusive,
              lines: etimsLines,
            });
            qItem = {
              id: `eq_${randomHex(5)}`,
              receipt_id: cnReceiptId,
              receipt_no: cnReceiptNo,
              invc_no: nextInvcNo,
              org_invc_no: orgInvcNo,
              rcpt_ty_cd: 'R',
              mode: curCfg.mode,
              date: today,
              total_amt: kraTotals.totAmt,
              tax_amt: kraTotals.totTaxAmt,
              payload: kraPayload,
              status: 'pending',
              attempts: 0,
              created: stamp,
              updated: stamp,
            };
            s.etims_queue = [qItem, ...(s.etims_queue || [])].slice(0, 400);
          }

          s.sales = [...cnSales, ...s.sales];
          return { changed: true, result: { curCfg, qItem, orgInvcNo, cnSales } };
        }, undefined, creditRows);

        let finalCnState = cnState;
        if (cnCommit.qItem && cnCommit.curCfg.mode === 'oscu') {
          const etimsKek = await resolveWorkerEtimsKekSecret(env);
          const cmcKey = decryptEtimsCmcKey(cnState.etims_cmc_enc, etimsKek, {
            requireExplicitKek: strictSecrets,
          });
          const txResult = await transmitOscuSalesReceipt({
            baseUrlOverride: env.KRA_ETIMS_OSCU_BASE_URL,
            env: cnCommit.curCfg.env,
            tin: cnCommit.curCfg.tin,
            bhfId: cnCommit.curCfg.bhf_id,
            cmcKey,
            receiptId: cnReceiptId,
            receiptNo: cnReceiptNo,
            invcNo: cnCommit.qItem.invc_no,
            orgInvcNo: cnCommit.orgInvcNo,
            rcptTyCd: 'R',
            payload: cnCommit.qItem.payload,
            nowIso: stamp,
          });
          const nowStamp = nowUtcIso();
          const updated = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
            const qRef = (s.etims_queue || []).find((q) => q.id === cnCommit.qItem!.id);
            if (qRef) {
              qRef.status = txResult.fiscalized ? 'synced' : 'pending';
              qRef.attempts = 1;
              qRef.last_error = txResult.errorMessage;
              qRef.updated = nowStamp;
            }
            for (const row of s.sales) {
              if (row.receipt_id === cnReceiptId) {
                row.etims = {
                  ...txResult.metadata,
                  rfd_rsn_cd: rfdRsnCd,
                  rfd_rsn_label: reasonSpec.label,
                };
              }
            }
            if (txResult.fiscalized && s.etims_config) s.etims_config.last_synced_at = nowStamp;
            return { changed: true, result: undefined };
          }, undefined, { lookup: { productIds: [], receiptIds: [cnReceiptId] } });
          // In row mode the second save holds only the credit note lines.
          finalCnState = cnState.rows_store
            ? { ...updated.state, skus: cnState.skus, sales: latestSales(cnState.sales, updated.state.sales) }
            : updated.state;
        }

        await syncTouchedVendorListingsEdge(env.DB, user, finalCnState.skus, touchedSkuIds, false);
        if (Array.isArray(cnCommit.cnSales) && cnCommit.cnSales.length > 0) {
          const prof = parseVendorProfile(user.vendor_profile);
          const coa = await ensureBusinessCoaSeededEdge(env.DB, user.uid, prof?.business_type);
          const cnJournal = buildJournalForCreditNote({
            journalId: `j_cn_${cnReceiptId}`,
            businessId: user.uid,
            entryDate: today,
            cnReceiptId,
            cnReceiptNo,
            cnSales: cnCommit.cnSales,
            restockInventory: shouldRestock,
            createdBy: user.username,
            coa,
          });
          await postBalancedJournalEdge(env.DB, cnJournal, coa);
        }
        await appendAuditEventD1(env.DB, {
          businessId: user.uid,
          branchId: refundBranchId,
          eventType: 'POS_REFUND_ISSUED',
          entityType: 'pos_refund',
          entityId: cnReceiptId,
          actorUid: refundActorUid,
          actorRole: refundActorRole,
          payload: {
            credit_note_receipt_id: cnReceiptId,
            credit_note_receipt_no: cnReceiptNo,
            original_receipt_id: origReceiptId,
            refund_amount_minor: refundAmountMinor,
            rfd_rsn_cd: rfdRsnCd,
          },
          createdAt: stamp,
        });
        return json({
          ...(finalCnState.rows_store ? { delta: true } : {}),
          skus: finalCnState.skus,
          sales: finalCnState.sales,
          etims_config: sanitizePublicEtimsConfig(
            finalCnState.etims_config,
            Boolean(finalCnState.etims_cmc_enc),
            finalCnState.etims_cmc_masked || undefined
          ),
          etims_queue: finalCnState.etims_queue || [],
          credit_note_receipt_id: cnReceiptId,
          credit_note_receipt_no: cnReceiptNo,
          rfd_rsn_cd: rfdRsnCd,
          refund_restocked: shouldRestock,
        });
      }

      if (pathname === '/api/business/etims/queue/sync' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const nowStamp = nowUtcIso();
        const vscuAcks = Array.isArray(body.vscu_acks) ? body.vscu_acks : [];

        // Step 1: Apply VSCU acks atomically via CAS and snapshot pending OSCU items
        const { state: afterVscuState, result: vscuSummary } = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
          const cfg = sanitizePublicEtimsConfig(
            s.etims_config,
            Boolean(s.etims_cmc_enc),
            s.etims_cmc_masked || undefined
          );
          let synced = 0;
          let failed = 0;
          let dirty = false;

          for (const rawAck of vscuAcks) {
            if (!rawAck || typeof rawAck !== 'object') continue;
            const a = rawAck as Record<string, unknown>;
            const qId = String(a.queue_id || '').trim();
            const rcptId = String(a.receipt_id || '').trim();
            const qItem = (s.etims_queue || []).find(
              (q) => (qId && q.id === qId) || (rcptId && q.receipt_id === rcptId)
            );
            if (!qItem) continue;
            dirty = true;
            if (typeof a.last_error === 'string' && a.last_error.trim() && !a.rcpt_sign) {
              qItem.status = 'failed';
              qItem.attempts += 1;
              qItem.last_error = a.last_error.trim().slice(0, 200);
              qItem.updated = nowStamp;
              failed += 1;
              for (const row of s.sales) {
                if ((row.receipt_id || row.id) === qItem.receipt_id && row.etims) {
                  row.etims.status = 'failed';
                  row.etims.error_message = qItem.last_error;
                }
              }
            } else {
              const rcptSign = String(a.rcpt_sign || '').trim();
              const curRcptNo = a.cur_rcpt_no !== undefined ? Number(a.cur_rcpt_no) : undefined;
              const sdcId = String(a.sdc_id || '').trim();
              const cuInvcNo =
                sdcId && curRcptNo !== undefined
                  ? `${sdcId}/${curRcptNo}`
                  : curRcptNo !== undefined
                    ? String(curRcptNo)
                    : String(qItem.invc_no);
              const qrUrl = rcptSign
                ? buildKraQrVerificationUrl(cfg.tin, cfg.bhf_id, rcptSign, cfg.env)
                : undefined;
              qItem.status = 'synced';
              qItem.attempts += 1;
              qItem.last_error = undefined;
              qItem.updated = nowStamp;
              synced += 1;
              for (const row of s.sales) {
                if ((row.receipt_id || row.id) === qItem.receipt_id) {
                  row.etims = {
                    receipt_id: qItem.receipt_id,
                    receipt_no: qItem.receipt_no,
                    mode: 'vscu',
                    status: qItem.rcpt_ty_cd === 'R' ? 'credit_note' : 'vscu_signed',
                    queued_offline: false,
                    tin: cfg.tin,
                    bhf_id: cfg.bhf_id,
                    invc_no: qItem.invc_no,
                    ...(qItem.org_invc_no ? { org_invc_no: qItem.org_invc_no } : {}),
                    rcpt_ty_cd: qItem.rcpt_ty_cd,
                    ...(curRcptNo !== undefined ? { cur_rcpt_no: curRcptNo } : {}),
                    ...(a.tot_rcpt_no !== undefined ? { tot_rcpt_no: Number(a.tot_rcpt_no) } : {}),
                    cu_invc_no: cuInvcNo,
                    ...(sdcId ? { sdc_id: sdcId } : {}),
                    ...(a.intrl_data ? { intrl_data: String(a.intrl_data) } : {}),
                    ...(rcptSign ? { rcpt_sign: rcptSign } : {}),
                    ...(a.sdc_date_time ? { sdc_date_time: String(a.sdc_date_time) } : {}),
                    ...(qrUrl ? { qr_url: qrUrl } : {}),
                    fiscalized_at: nowStamp,
                  };
                }
              }
              if (s.etims_config) s.etims_config.last_synced_at = nowStamp;
            }
          }

          const pendingOscu = (s.etims_queue || [])
            .filter((q) => q.mode === 'oscu' && (q.status === 'pending' || q.status === 'failed'))
            .slice(0, 25);

          return { changed: dirty, result: { cfg, synced, failed, pendingOscu } };
        }, undefined, {
          lookup: (s) => {
            const queue = s.etims_queue || [];
            const acked = vscuAcks.map((raw) => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}));
            const ids = queue
              .filter((q) => acked.some((a) => String(a.queue_id || '') === q.id || String(a.receipt_id || '') === q.receipt_id))
              .map((q) => q.receipt_id);
            return { productIds: [], receiptIds: ids, saleIds: ids };
          },
        });

        let synced = vscuSummary.synced;
        let failed = vscuSummary.failed;
        let finalState = afterVscuState;

        if (
          vscuSummary.pendingOscu.length > 0 &&
          vscuSummary.cfg.mode === 'oscu' &&
          isValidKraPin(vscuSummary.cfg.tin)
        ) {
          const etimsKek = await resolveWorkerEtimsKekSecret(env);
          const cmcKey = decryptEtimsCmcKey(afterVscuState.etims_cmc_enc, etimsKek, {
            requireExplicitKek: strictSecrets,
          });
          const oscuResults: Array<{
            id: string;
            receipt_id: string;
            tx: Awaited<ReturnType<typeof transmitOscuSalesReceipt>>;
          }> = [];
          for (const q of vscuSummary.pendingOscu) {
            const tx = await transmitOscuSalesReceipt({
              baseUrlOverride: env.KRA_ETIMS_OSCU_BASE_URL,
              env: vscuSummary.cfg.env,
              tin: vscuSummary.cfg.tin,
              bhfId: vscuSummary.cfg.bhf_id,
              cmcKey,
              receiptId: q.receipt_id,
              receiptNo: q.receipt_no,
              invcNo: q.invc_no,
              orgInvcNo: q.org_invc_no,
              rcptTyCd: q.rcpt_ty_cd,
              payload: q.payload,
              nowIso: nowStamp,
            });
            if (tx.fiscalized) synced += 1;
            else failed += 1;
            oscuResults.push({ id: q.id, receipt_id: q.receipt_id, tx });
          }
          const oscuCommitted = await mutateVendorStateEdge(env.DB, user.uid, (s) => {
            for (const item of oscuResults) {
              const qRef = (s.etims_queue || []).find((q) => q.id === item.id);
              if (qRef) {
                qRef.status = item.tx.fiscalized ? 'synced' : 'pending';
                qRef.attempts += 1;
                qRef.last_error = item.tx.errorMessage;
                qRef.updated = nowStamp;
              }
              for (const row of s.sales) {
                if ((row.receipt_id || row.id) === item.receipt_id) {
                  row.etims = item.tx.metadata;
                }
              }
              if (item.tx.fiscalized && s.etims_config) {
                s.etims_config.last_synced_at = nowStamp;
              }
            }
            return { changed: oscuResults.length > 0, result: undefined };
          }, undefined, {
            lookup: {
              productIds: [],
              receiptIds: oscuResults.map((item) => item.receipt_id),
              saleIds: oscuResults.map((item) => item.receipt_id),
            },
          });
          finalState = oscuCommitted.state;
        }

        return json({
          synced,
          failed,
          ...(finalState.rows_store ? { delta: true } : {}),
          sales: finalState.rows_store ? latestSales(afterVscuState.sales, finalState.sales) : finalState.sales,
          etims_config: sanitizePublicEtimsConfig(
            finalState.etims_config,
            Boolean(finalState.etims_cmc_enc),
            finalState.etims_cmc_masked || undefined
          ),
          etims_queue: finalState.etims_queue || [],
        });
      }

      // ---------- Messaging (Support + Peer Search & Direct Messages) ----------
      if (pathname === '/api/messages/search' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
        const rows = q
          ? await env.DB.prepare(
              "SELECT uid, username, role, admin, vendor_profile FROM users WHERE pending = 0 AND approved = 1 AND msg_visible = 1 AND uid != ? AND (LOWER(username) LIKE ? OR LOWER(COALESCE(vendor_profile, '')) LIKE ?) ORDER BY username ASC LIMIT 60"
            )
              .bind(user.uid, `%${q}%`, `%${q}%`)
              .all<{ uid: string; username: string; role: string; admin: number; vendor_profile: string | null }>()
          : await env.DB.prepare(
              'SELECT uid, username, role, admin, vendor_profile FROM users WHERE pending = 0 AND approved = 1 AND msg_visible = 1 AND uid != ? ORDER BY username ASC LIMIT 30'
            )
              .bind(user.uid)
              .all<{ uid: string; username: string; role: string; admin: number; vendor_profile: string | null }>();

        const users: SearchableUser[] = rows.results
          .filter((r) => {
            if (!q) return true;
            const prof = parseVendorProfile(r.vendor_profile);
            return (
              r.username.toLowerCase().includes(q) ||
              (prof?.shop_name || '').toLowerCase().includes(q) ||
              (prof?.town || '').toLowerCase().includes(q)
            );
          })
          .slice(0, 30)
          .map((r) => {
            const prof = parseVendorProfile(r.vendor_profile);
            return {
              uid: r.uid,
              username: r.username,
              role: (r.role || (r.admin ? 'admin' : 'consumer')) as 'consumer' | 'vendor' | 'admin',
              shop_name: prof?.shop_name || undefined,
              county: prof?.county || undefined,
              town: prof?.town || undefined,
              icon: prof?.icon || undefined,
            };
          });
        return json({ users });
      }

      if (pathname === '/api/messages/send' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const target = await resolveTargetThread(env.DB, user, typeof body.thread === 'string' ? body.thread : null);
        if (target.kind === 'announcement' && !user.admin) {
          return json({ error: 'Only Maze Admin can post announcements' }, 403);
        }
        const items = body.messages;
        if (!Array.isArray(items) || items.length === 0 || items.length > MAX_MSG_BATCH) {
          return json({ error: `Send between 1 and ${MAX_MSG_BATCH} messages at a time` }, 400);
        }
        const senderProf = parseVendorProfile(user.vendor_profile);
        const senderRole = (user.role || (user.admin ? 'admin' : 'consumer')) as 'consumer' | 'vendor' | 'admin';
        const clean: Array<Omit<ChatMessage, 'received' | 'delivered' | 'read'>> = [];
        for (const item of items) {
          if (!item || typeof item !== 'object') return json({ error: 'Invalid message' }, 400);
          const rec = item as Record<string, unknown>;
          if (typeof rec.id !== 'string' || !MSG_ID_RE.test(rec.id)) {
            return json({ error: 'Invalid message' }, 400);
          }
          if (typeof rec.body !== 'string' || rec.body.trim().length < 1 || rec.body.trim().length > MAX_MSG_BODY) {
            return json({ error: `A message must be 1 to ${MAX_MSG_BODY} characters` }, 400);
          }
          clean.push({
            id: rec.id,
            thread_id: target.threadId,
            from: target.kind === 'announcement' ? 'admin' : target.side,
            sender_name: user.username,
            ...(senderProf?.icon ? { sender_icon: senderProf.icon } : {}),
            sender_role: senderRole,
            ...(senderProf?.shop_name ? { sender_shop_name: senderProf.shop_name } : {}),
            body: rec.body.trim(),
            created: typeof rec.created === 'string' ? rec.created.slice(0, 40) : '',
          });
        }

        const existing = await env.DB.prepare('SELECT messages FROM chat_threads WHERE thread_id = ?')
          .bind(target.threadId)
          .first<{ messages: string }>();
        const messages: ChatMessage[] = existing ? JSON.parse(existing.messages) : [];
        const have = new Set(messages.map((m) => m.id));
        const stamp = nowUtcIso();
        let addedAny = false;
        for (const m of clean) {
          if (have.has(m.id)) continue;
          messages.push({ ...m, received: stamp, delivered: null, read: null });
          addedAny = true;
        }
        if (addedAny) {
          const participants =
            target.kind === 'peer' && target.otherUid
              ? [user.uid, target.otherUid].sort()
              : target.kind === 'announcement'
                ? ['*']
                : [target.threadId];
          await env.DB.prepare(
            'INSERT OR REPLACE INTO chat_threads (thread_id, kind, participants, messages, updated) VALUES (?, ?, ?, ?, ?)'
          )
            .bind(
              target.threadId,
              target.kind,
              JSON.stringify(participants),
              JSON.stringify(messages.slice(-MAX_MSG_THREAD)),
              stamp
            )
            .run();
          if (target.kind === 'peer' && target.otherUid) {
            await kvBump(env.DB, `msgmark:${user.uid}`);
            await kvBump(env.DB, `msgmark:${target.otherUid}`);
          } else if (target.kind === 'announcement') {
            await kvBump(env.DB, `msgmark:${user.uid}`);
            await kvBump(env.DB, 'msgmark:announcements');
            await kvBump(env.DB, 'msgmark:global');
          } else {
            await kvBump(env.DB, `msgmark:${target.threadId}`);
            await kvBump(env.DB, 'msgmark:global');
          }
        }
        return json({ stored: clean.map((m) => m.id), thread_id: target.threadId });
      }

      if (pathname === '/api/messages/thread' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const target = await resolveTargetThread(env.DB, user, typeof body.thread === 'string' ? body.thread : null);
        const row = await env.DB.prepare('SELECT messages, participants FROM chat_threads WHERE thread_id = ?')
          .bind(target.threadId)
          .first<{ messages: string; participants: string }>();
        const messages: ChatMessage[] = row ? JSON.parse(row.messages) : [];
        const stamp = nowUtcIso();
        let changed = false;
        for (const m of messages) {
          if (isIncomingMsg(target.kind, target.side, m) && !m.delivered) {
            m.delivered = stamp;
            changed = true;
          }
        }
        if (changed) {
          const participants =
            row?.participants ||
            JSON.stringify(
              target.kind === 'peer' && target.otherUid
                ? [user.uid, target.otherUid].sort()
                : target.kind === 'announcement'
                  ? ['*']
                  : [target.threadId]
            );
          await env.DB.prepare(
            'INSERT OR REPLACE INTO chat_threads (thread_id, kind, participants, messages, updated) VALUES (?, ?, ?, ?, ?)'
          )
            .bind(target.threadId, target.kind, participants, JSON.stringify(messages), stamp)
            .run();
          await kvBump(env.DB, `msgmark:${user.uid}`);
        }
        let otherMeta: { role?: 'consumer' | 'vendor' | 'admin'; shop_name?: string; icon?: string } = {};
        if (target.otherUid) {
          const otherRow = await env.DB.prepare('SELECT role, admin, vendor_profile FROM users WHERE uid = ?')
            .bind(target.otherUid)
            .first<{ role: string; admin: number; vendor_profile: string | null }>();
          if (otherRow) {
            const prof = parseVendorProfile(otherRow.vendor_profile);
            otherMeta = {
              role: (otherRow.role || (otherRow.admin ? 'admin' : 'consumer')) as 'consumer' | 'vendor' | 'admin',
              shop_name: prof?.shop_name || undefined,
              icon: prof?.icon || undefined,
            };
          }
        } else if (target.kind === 'announcement') {
          otherMeta = {
            role: 'admin',
            icon: 'icon:maze-announcements',
          };
        }
        const myProf = parseVendorProfile(user.vendor_profile);
        const enrichedMessages = messages.map((m) => {
          if (m.from === user.uid || (target.kind === 'support' && m.from === target.side)) {
            return {
              ...m,
              sender_icon: m.sender_icon || myProf?.icon,
              sender_role: m.sender_role || ((user.role || (user.admin ? 'admin' : 'consumer')) as 'consumer' | 'vendor' | 'admin'),
              sender_shop_name: m.sender_shop_name || myProf?.shop_name,
            };
          }
          if (target.kind === 'peer' && target.otherUid && m.from === target.otherUid) {
            return {
              ...m,
              sender_icon: otherMeta.icon || m.sender_icon,
              sender_role: otherMeta.role || m.sender_role,
              sender_shop_name: otherMeta.shop_name || m.sender_shop_name,
            };
          }
          if (target.kind === 'announcement') {
            return {
              ...m,
              sender_icon: m.sender_icon || 'icon:maze-announcements',
              sender_role: 'admin' as const,
              sender_name: m.sender_name || 'Maze Admin',
            };
          }
          return m;
        });
        return json({
          uid: target.threadId,
          thread_id: target.threadId,
          username: target.peerName,
          kind: target.kind,
          readonly: target.kind === 'announcement' ? !user.admin : false,
          ...otherMeta,
          messages: enrichedMessages,
        });
      }

      if (pathname === '/api/messages/read' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const target = await resolveTargetThread(env.DB, user, typeof body.thread === 'string' ? body.thread : null);
        const row = await env.DB.prepare('SELECT messages, participants FROM chat_threads WHERE thread_id = ?')
          .bind(target.threadId)
          .first<{ messages: string; participants: string }>();
        const messages: ChatMessage[] = row ? JSON.parse(row.messages) : [];
        const stamp = nowUtcIso();
        if (target.kind === 'announcement') {
          const prevCursor = (await kvGet(env.DB, `announce_read:${user.uid}`)) || '';
          let count = 0;
          let changed = false;
          for (const m of messages) {
            const msgStamp = m.received || m.created;
            if (!user.admin && (!prevCursor || msgStamp > prevCursor)) {
              count += 1;
            }
            if (!user.admin && !m.read) {
              m.delivered = m.delivered || stamp;
              m.read = stamp;
              changed = true;
            }
          }
          if (changed && row) {
            await env.DB.prepare(
              'INSERT OR REPLACE INTO chat_threads (thread_id, kind, participants, messages, updated) VALUES (?, ?, ?, ?, ?)'
            )
              .bind(target.threadId, target.kind, row.participants, JSON.stringify(messages), stamp)
              .run();
          }
          await kvSet(env.DB, `announce_read:${user.uid}`, stamp, 86_400 * 365);
          await kvBump(env.DB, `msgmark:${user.uid}`);
          return json({ read: count });
        }

        let count = 0;
        for (const m of messages) {
          if (isIncomingMsg(target.kind, target.side, m) && !m.read) {
            m.delivered = m.delivered || stamp;
            m.read = stamp;
            count += 1;
          }
        }
        if (count > 0 && row) {
          await env.DB.prepare(
            'INSERT OR REPLACE INTO chat_threads (thread_id, kind, participants, messages, updated) VALUES (?, ?, ?, ?, ?)'
          )
            .bind(target.threadId, target.kind, row.participants, JSON.stringify(messages), stamp)
            .run();
          await kvBump(env.DB, `msgmark:${user.uid}`);
          if (target.kind === 'support') await kvBump(env.DB, 'msgmark:global');
        }
        return json({ read: count });
      }

      if (pathname === '/api/messages/threads' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        type ThreadRow = {
          thread_id: string;
          kind: 'support' | 'peer' | 'announcement';
          participants: string;
          messages: string;
          updated: string;
        };
        type ThreadUserMeta = {
          uid: string;
          username: string;
          admin: number;
          role: string;
          vendor_profile: string | null;
        };

        const [annRow, supportRows, peerRows] = await Promise.all([
          env.DB.prepare('SELECT thread_id, kind, participants, messages, updated FROM chat_threads WHERE thread_id = ?')
            .bind(ANNOUNCEMENTS_THREAD_ID)
            .first<ThreadRow>(),
          user.admin
            ? env.DB.prepare(
                "SELECT thread_id, kind, participants, messages, updated FROM chat_threads WHERE kind = 'support' ORDER BY updated DESC LIMIT 150"
              ).all<ThreadRow>()
            : env.DB.prepare(
                'SELECT thread_id, kind, participants, messages, updated FROM chat_threads WHERE thread_id = ?'
              )
                .bind(user.uid)
                .all<ThreadRow>(),
          env.DB.prepare(
            "SELECT thread_id, kind, participants, messages, updated FROM chat_threads WHERE kind = 'peer' AND (thread_id LIKE ? OR thread_id LIKE ?) ORDER BY updated DESC LIMIT 100"
          )
            .bind(`peer:${user.uid}:%`, `%:${user.uid}`)
            .all<ThreadRow>(),
        ]);

        const peerUids = new Set<string>();
        if (user.admin) {
          for (const tRow of supportRows.results) {
            if (tRow.thread_id && tRow.thread_id !== user.uid) peerUids.add(tRow.thread_id);
          }
        }
        for (const tRow of peerRows.results) {
          const parts = tRow.thread_id.split(':');
          if (parts.length !== 3 || (parts[1] !== user.uid && parts[2] !== user.uid)) continue;
          const otherUid = parts[1] === user.uid ? parts[2] : parts[1];
          if (otherUid) peerUids.add(otherUid);
        }

        const usersByUid = new Map<string, ThreadUserMeta>();
        const lookupUids = Array.from(peerUids);
        for (let i = 0; i < lookupUids.length; i += 80) {
          const chunk = lookupUids.slice(i, i + 80);
          const placeholders = chunk.map(() => '?').join(',');
          const rows = await env.DB.prepare(
            `SELECT uid, username, admin, role, vendor_profile FROM users WHERE pending = 0 AND uid IN (${placeholders})`
          )
            .bind(...chunk)
            .all<ThreadUserMeta>();
          for (const u of rows.results) {
            usersByUid.set(u.uid, u);
          }
        }

        const threads: ChatThreadSummary[] = [];

        const toLastSummary = (last: ChatMessage | null): ChatThreadSummary['last'] =>
          last
            ? {
                id: last.id,
                from: last.from,
                sender_name: last.sender_name,
                body: last.body,
                created: last.created,
                received: last.received,
                delivered: last.delivered,
                read: last.read,
              }
            : null;

        // Global Maze Announcements group chat (visible to all, admin-only write)
        const annMsgs: ChatMessage[] = annRow ? JSON.parse(annRow.messages) : [];
        const annLast = annMsgs.length ? annMsgs[annMsgs.length - 1] : null;
        const annCursor = (await kvGet(env.DB, `announce_read:${user.uid}`)) || '';
        const annUnread = user.admin
          ? 0
          : annMsgs.filter((m) => !annCursor || (m.received || m.created) > annCursor).length;
        threads.push({
          uid: ANNOUNCEMENTS_THREAD_ID,
          thread_id: ANNOUNCEMENTS_THREAD_ID,
          username: 'Maze Announcements',
          kind: 'announcement',
          role: 'admin',
          subtitle: 'Official alerts & platform updates · Admin only',
          readonly: !user.admin,
          icon: 'icon:maze-announcements',
          unread: annUnread,
          last: toLastSummary(annLast),
        });

        if (user.admin) {
          for (const tRow of supportRows.results) {
            const targetUser = usersByUid.get(tRow.thread_id);
            if (!targetUser || targetUser.admin) continue;
            const msgs: ChatMessage[] = JSON.parse(tRow.messages);
            const last = msgs.length ? msgs[msgs.length - 1] : null;
            const unread = msgs.filter((m) => isIncomingMsg('support', 'admin', m) && !m.read).length;
            const uProf = parseVendorProfile(targetUser.vendor_profile);
            threads.push({
              uid: targetUser.uid,
              thread_id: targetUser.uid,
              username: targetUser.username,
              kind: 'support',
              role: (targetUser.role || 'consumer') as 'consumer' | 'vendor' | 'admin',
              shop_name: uProf?.shop_name || undefined,
              icon: uProf?.icon || undefined,
              unread,
              last: toLastSummary(last),
            });
          }
        } else {
          const supRow = supportRows.results.find((r) => r.thread_id === user.uid);
          const supMsgs: ChatMessage[] = supRow ? JSON.parse(supRow.messages) : [];
          const supLast = supMsgs.length ? supMsgs[supMsgs.length - 1] : null;
          threads.push({
            uid: user.uid,
            thread_id: user.uid,
            username: 'Maze Support',
            kind: 'support',
            role: 'admin',
            subtitle: 'Direct help & account support',
            icon: 'icon:maze-support',
            unread: supMsgs.filter((m) => isIncomingMsg('support', 'user', m) && !m.read).length,
            last: toLastSummary(supLast),
          });
        }

        for (const tRow of peerRows.results) {
          const parts = tRow.thread_id.split(':');
          if (parts.length !== 3 || (parts[1] !== user.uid && parts[2] !== user.uid)) continue;
          const otherUid = parts[1] === user.uid ? parts[2] : parts[1];
          const other = usersByUid.get(otherUid);
          const otherProf = other ? parseVendorProfile(other.vendor_profile) : null;
          const msgs: ChatMessage[] = JSON.parse(tRow.messages);
          const last = msgs.length ? msgs[msgs.length - 1] : null;
          const unread = msgs.filter((m) => isIncomingMsg('peer', user.uid, m) && !m.read).length;
          threads.push({
            uid: tRow.thread_id,
            thread_id: tRow.thread_id,
            username: other?.username || 'Deleted Member',
            kind: 'peer',
            role: other ? ((other.role || (other.admin ? 'admin' : 'consumer')) as 'consumer' | 'vendor' | 'admin') : undefined,
            shop_name: otherProf?.shop_name || undefined,
            icon: otherProf?.icon || undefined,
            unread,
            last: toLastSummary(last),
          });
        }

        threads.sort((a, b) => {
          if (a.kind === 'announcement' && b.kind !== 'announcement') return -1;
          if (b.kind === 'announcement' && a.kind !== 'announcement') return 1;
          if (a.last && b.last) return (b.last.received || '').localeCompare(a.last.received || '');
          if (a.last && !b.last) return -1;
          if (!a.last && b.last) return 1;
          return a.username.toLowerCase().localeCompare(b.username.toLowerCase());
        });
        return json({ threads });
      }

      if (pathname === '/api/messages/mark' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        const keys = user.admin
          ? [`msgmark:${user.uid}`, 'msgmark:announcements', 'msgmark:global']
          : [`msgmark:${user.uid}`, 'msgmark:announcements'];
        const marks = await kvGetMany(env.DB, keys);
        const uMark = marks.get(`msgmark:${user.uid}`) || '0';
        const aMark = marks.get('msgmark:announcements') || '0';
        if (user.admin) {
          const gMark = marks.get('msgmark:global') || '0';
          return json({ mark: `${gMark}:${uMark}:${aMark}` });
        }
        return json({ mark: `${uMark}:${aMark}` });
      }

      // ---------- Strict Admin Directory, Governance & Moderation ----------
      if (pathname === '/api/admin/overview' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        await ensureExtendedTables(env.DB);

        const [userCounts, mktCnt, lstCnt, evtCnt, allAds, mktRows, lstRows, evtRows] = await Promise.all([
          env.DB.prepare(
            "SELECT COUNT(*) AS total, SUM(CASE WHEN admin = 1 THEN 1 ELSE 0 END) AS admins, SUM(CASE WHEN admin = 0 AND role = 'vendor' THEN 1 ELSE 0 END) AS vendors, SUM(CASE WHEN admin = 0 AND role != 'vendor' THEN 1 ELSE 0 END) AS consumers, SUM(CASE WHEN approved = 0 THEN 1 ELSE 0 END) AS suspended, SUM(CASE WHEN email_verified = 0 THEN 1 ELSE 0 END) AS unverified, SUM(CASE WHEN uid LIKE 'test_dev_%' THEN 1 ELSE 0 END) AS test_active FROM users WHERE pending = 0"
          ).first<{
            total: number;
            admins: number;
            vendors: number;
            consumers: number;
            suspended: number;
            unverified: number;
            test_active: number;
          }>(),
          env.DB.prepare('SELECT COUNT(*) AS cnt FROM market_prices').first<{ cnt: number }>(),
          env.DB.prepare('SELECT COUNT(*) AS cnt FROM vendor_listings').first<{ cnt: number }>(),
          env.DB.prepare('SELECT COUNT(*) AS cnt FROM events').first<{ cnt: number }>(),
          listAllAdsEdge(env.DB),
          env.DB.prepare('SELECT * FROM market_prices ORDER BY date DESC, rowid DESC LIMIT 40').all<MarketPriceRow>(),
          env.DB.prepare('SELECT * FROM vendor_listings ORDER BY updated DESC LIMIT 40').all<VendorListingRow>(),
          env.DB.prepare('SELECT * FROM events ORDER BY is_featured DESC, event_date DESC, created DESC LIMIT 40').all<EventRow>(),
        ]);

        const recentMarketPrices: MarketPriceEntry[] = mktRows.results.map((r) => ({
          id: r.id,
          product: r.product,
          brand: r.brand || '',
          qty: r.qty,
          unit: r.unit,
          store: r.store,
          price: r.price,
          display_name: r.display_name,
          date: r.date,
          anonymous: Boolean(r.anonymous || r.display_name === 'Anonymous'),
          owner_uid: r.owner_uid || undefined,
          entry_type: r.entry_type === 'subscription' ? 'subscription' : 'purchase',
          ...(r.image_url ? { image_url: r.image_url } : {}),
        }));

        const recentVendorListings: VendorListing[] = lstRows.results.map((r) => {
          const bizType = r.business_type
            ? normalizeBusinessVerticalId(r.business_type)
            : normalizeBusinessVerticalId(r.category);
          return {
            id: r.id,
            vendor_uid: r.vendor_uid,
            vendor_username: r.vendor_username,
            business_type: bizType,
            shop_name: r.shop_name,
            county: r.county,
            town: r.town,
            exact_location: r.exact_location,
            contact_info: r.contact_info || undefined,
            allow_message: Boolean(r.allow_message),
            product: r.product,
            brand: r.brand || undefined,
            canonical_key:
              (r.canonical_key || '').trim() || buildCanonicalProductKey(r.product, r.brand || undefined, r.unit),
            specs: r.specs || undefined,
            ...(r.image_url ? { image_url: r.image_url } : {}),
            category: r.category,
            unit: r.unit,
            price: r.price,
            units_remaining: r.units_remaining,
            stock_display_mode: r.stock_display_mode === 'relative' ? 'relative' : 'exact',
            updated: r.updated,
          };
        });

        const recentEvents: LocalEvent[] = evtRows.results.map((r) => ({
          id: r.id,
          owner_uid: r.owner_uid,
          owner_username: r.owner_username,
          title: r.title,
          category: r.category,
          ...(r.event_type ? { event_type: r.event_type } : {}),
          ...(r.dress_code ? { dress_code: r.dress_code } : {}),
          county: r.county,
          venue: r.venue,
          event_date: r.event_date,
          event_time: r.event_time,
          entry_fee_kes: Number(r.entry_fee_kes) || 0,
          total_seats: Number(r.total_seats ?? 0) || 0,
          tickets_sold: Number(r.tickets_sold ?? 0) || 0,
          setup_cost_kes: Number(r.setup_cost_kes ?? 0) || 0,
          description: r.description,
          organizer_name: r.organizer_name,
          is_featured: Boolean(r.is_featured),
          mpesa_receipt: r.mpesa_receipt || undefined,
          created: r.created,
          updated: r.updated,
          expires_at: r.expires_at || undefined,
        }));

        const overviewPayload: AdminOverviewResponse = {
          ok: true,
          stats: {
            users_total: Number(userCounts?.total || 0),
            consumers_count: Number(userCounts?.consumers || 0),
            vendors_count: Number(userCounts?.vendors || 0),
            admins_count: Number(userCounts?.admins || 0),
            suspended_count: Number(userCounts?.suspended || 0),
            unverified_count: Number(userCounts?.unverified || 0),
            market_prices_count: Number(mktCnt?.cnt || 0),
            vendor_listings_count: Number(lstCnt?.cnt || 0),
            events_count: Number(evtCnt?.cnt || 0),
            ads_total_count: allAds.length,
            ads_published_count: allAds.filter((a) => isAdLive(a)).length,
            test_accounts_active: Number(userCounts?.test_active || 0),
          },
          recent_market_prices: recentMarketPrices,
          recent_vendor_listings: recentVendorListings,
          recent_events: recentEvents,
        };
        return json(overviewPayload);
      }

      if (pathname === '/api/admin/accounts' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const q = String(body.q ?? url.searchParams.get('q') ?? '').trim().toLowerCase();
        const filter = String(body.filter ?? url.searchParams.get('filter') ?? 'all').trim().toLowerCase();
        const limitRaw = body.limit ?? url.searchParams.get('limit');
        const offsetRaw = body.offset ?? url.searchParams.get('offset');
        const limit = Math.min(250, Math.max(1, Number(limitRaw) || 100));
        const offset = Math.max(0, Number(offsetRaw) || 0);

        const whereParts: string[] = ['pending = 0'];
        const whereBinds: unknown[] = [];
        if (filter === 'vendor') {
          whereParts.push("role = 'vendor'");
        } else if (filter === 'consumer') {
          whereParts.push("admin = 0 AND role != 'vendor'");
        } else if (filter === 'admin') {
          whereParts.push('admin = 1');
        } else if (filter === 'suspended') {
          whereParts.push('approved = 0');
        } else if (filter === 'unverified') {
          whereParts.push('email_verified = 0');
        }
        if (q) {
          whereParts.push(
            "(LOWER(username) LIKE ? OR LOWER(COALESCE(email, '')) LIKE ? OR LOWER(COALESCE(vendor_profile, '')) LIKE ?)"
          );
          const like = `%${q}%`;
          whereBinds.push(like, like, like);
        }
        const whereClause = whereParts.join(' AND ');

        const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE ${whereClause}`)
          .bind(...whereBinds)
          .first<{ cnt: number }>();
        const total = Number(totalRow?.cnt || 0);

        const rows = await env.DB.prepare(
          `SELECT uid, username, email, email_verified, admin, role, approved, vendor_profile, auth_provider, created FROM users WHERE ${whereClause} ORDER BY admin DESC, username ASC LIMIT ? OFFSET ?`
        )
          .bind(...whereBinds, limit, offset)
          .all<{
            uid: string;
            username: string;
            email: string | null;
            email_verified: number;
            admin: number;
            role: 'consumer' | 'vendor' | 'admin';
            approved: number | null;
            vendor_profile: string | null;
            auth_provider?: string | null;
            created: string;
          }>();

        const accounts: AdminAccountSummary[] = rows.results.map((r) => {
          const prof = parseVendorProfile(r.vendor_profile);
          return {
            uid: r.uid,
            username: r.username,
            email: r.email,
            email_verified: Boolean(r.email_verified),
            admin: Boolean(r.admin),
            role: r.role || (r.admin ? 'admin' : 'consumer'),
            approved: r.approved !== 0,
            business_type: prof?.business_type || null,
            shop_name: prof?.shop_name || null,
            auth_provider: r.auth_provider || undefined,
            created: r.created,
          };
        });

        return json({
          accounts,
          total,
          has_more: offset + accounts.length < total,
          limit,
          offset,
        });
      }

      if (pathname === '/api/admin/accounts/manage' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const targetUid = String(body.uid || '').trim();
        const action = String(body.action || '').trim();
        if (!targetUid) return json({ error: 'Missing target account uid' }, 400);

        const target = await env.DB.prepare('SELECT * FROM users WHERE uid = ?')
          .bind(targetUid)
          .first<DbUserRow>();
        if (!target) return json({ error: 'Account not found' }, 404);

        const toSummary = (u: DbUserRow): AdminAccountSummary => {
          const prof = parseVendorProfile(u.vendor_profile);
          return {
            uid: u.uid,
            username: u.username,
            email: u.email,
            email_verified: Boolean(u.email_verified),
            admin: Boolean(u.admin),
            role: u.role || (u.admin ? 'admin' : 'consumer'),
            approved: u.approved !== 0,
            business_type: prof?.business_type || null,
            shop_name: prof?.shop_name || null,
            auth_provider: u.auth_provider || undefined,
            created: u.created,
          };
        };

        if (action === 'set_approved') {
          if (targetUid === user.uid && body.approved === false) {
            return json({ error: 'You cannot suspend your own admin account.' }, 400);
          }
          const nextApproved = Boolean(body.approved);
          await env.DB.prepare('UPDATE users SET approved = ? WHERE uid = ?')
            .bind(nextApproved ? 1 : 0, targetUid)
            .run();
          if (!nextApproved) {
            await env.DB.prepare('DELETE FROM sessions WHERE uid = ?').bind(targetUid).run();
            await env.DB.prepare('DELETE FROM vendor_listings WHERE vendor_uid = ?').bind(targetUid).run();
            await kvBump(env.DB, 'vendor:rev');
          }
          const updated = { ...target, approved: nextApproved ? 1 : 0 };
          return json({ ok: true, account: toSummary(updated) });
        }

        if (action === 'set_role') {
          const wantAdmin = body.admin !== undefined ? Boolean(body.admin) : Boolean(target.admin);
          if (targetUid === user.uid && !wantAdmin) {
            return json({ error: 'You cannot remove admin privileges from your own account.' }, 400);
          }
          const nextRole: 'consumer' | 'vendor' | 'admin' = wantAdmin
            ? 'admin'
            : body.role === 'vendor'
              ? 'vendor'
              : body.role === 'consumer'
                ? 'consumer'
                : target.role === 'vendor'
                  ? 'vendor'
                  : 'consumer';
          await env.DB.prepare('UPDATE users SET admin = ?, role = ? WHERE uid = ?')
            .bind(wantAdmin ? 1 : 0, nextRole, targetUid)
            .run();
          const updated: DbUserRow = { ...target, admin: wantAdmin ? 1 : 0, role: nextRole };
          return json({ ok: true, account: toSummary(updated) });
        }

        if (action === 'verify_email') {
          if (!target.email) {
            return json({ error: 'Account has no email address to verify.' }, 400);
          }
          await env.DB.prepare('UPDATE users SET email_verified = 1, pending = 0 WHERE uid = ?')
            .bind(targetUid)
            .run();
          const updated: DbUserRow = { ...target, email_verified: 1, pending: 0 };
          return json({ ok: true, account: toSummary(updated) });
        }

        if (action === 'delete_account') {
          if (targetUid === user.uid) {
            return json({ error: 'Use Account Settings to delete your own account.' }, 400);
          }
          if (target.admin) {
            return json({ error: 'Remove admin privileges before deleting another admin account.' }, 400);
          }
          await ensureExtendedTables(env.DB);
          if (env.VAULT_R2) {
            const fRows = await env.DB.prepare('SELECT r2_key FROM encrypted_files WHERE user_id = ?')
              .bind(targetUid)
              .all<{ r2_key: string }>();
            for (const fr of fRows.results) {
              await env.VAULT_R2.delete(fr.r2_key).catch(() => undefined);
            }
          }
          for (const [sql, param] of [
            ['DELETE FROM sessions WHERE uid = ?', targetUid],
            ['DELETE FROM household_ledgers WHERE uid = ?', targetUid],
            ['DELETE FROM iota_messages WHERE uid = ?', targetUid],
            ['DELETE FROM iota_events WHERE uid = ?', targetUid],
            ['DELETE FROM iota_usage WHERE uid = ?', targetUid],
            ['DELETE FROM iota_limits WHERE uid = ?', targetUid],
            ['DELETE FROM iota_actions WHERE uid = ?', targetUid],
            ['DELETE FROM iota_conversations WHERE uid = ?', targetUid],
            ['DELETE FROM encrypted_files WHERE user_id = ?', targetUid],
            ['DELETE FROM encrypted_vaults WHERE user_id = ?', targetUid],
            ['DELETE FROM vendor_states WHERE uid = ?', targetUid],
            ['DELETE FROM vendor_listings WHERE vendor_uid = ?', targetUid],
            ['DELETE FROM shop_staff WHERE shop_uid = ?', targetUid],
            ['DELETE FROM ads WHERE owner_uid = ?', targetUid],
            ['DELETE FROM sponsored_ads WHERE owner_uid = ?', targetUid],
            ['DELETE FROM mpesa_payments WHERE owner_uid = ?', targetUid],
            ['DELETE FROM events WHERE owner_uid = ?', targetUid],
            ['DELETE FROM pos_keys WHERE uid = ?', targetUid],
            ['DELETE FROM pos_sync_events WHERE uid = ?', targetUid],
            ['DELETE FROM chat_threads WHERE thread_id = ?', targetUid],
            ['DELETE FROM kv_store WHERE k = ?', `msgmark:${targetUid}`],
            ['DELETE FROM kv_store WHERE k = ?', `announce_read:${targetUid}`],
            ['DELETE FROM users WHERE uid = ?', targetUid],
          ] as Array<[string, string]>) {
            await env.DB.prepare(sql).bind(param).run();
          }
          await kvBump(env.DB, 'vendor:rev');
          await kvBump(env.DB, 'market:rev');
          return json({ ok: true, account: null, deleted: targetUid });
        }

        return json({ error: 'Unknown account management action' }, 400);
      }

      if (pathname === '/api/admin/moderation' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        await ensureExtendedTables(env.DB);
        const action = String(body.action || '').trim();
        const targetId = String(body.id || '').trim();
        const reason = String(body.reason || '').trim().slice(0, 300) || 'Removed by Admin moderation';
        if (!targetId) return json({ error: 'Missing target id' }, 400);

        if (action === 'delete_market_price') {
          return handleDeleteMarketPrice(user, targetId, reason);
        }

        if (action === 'delete_vendor_listing') {
          const existing = await env.DB.prepare('SELECT * FROM vendor_listings WHERE id = ?')
            .bind(targetId)
            .first<VendorListingRow>();
          if (!existing) return json({ error: 'Vendor listing not found' }, 404);
          await env.DB.prepare('DELETE FROM vendor_listings WHERE id = ?').bind(targetId).run();
          const rev = await kvBump(env.DB, 'vendor:rev');
          const parts = existing.id.split(':');
          const skuId = parts.length > 1 ? parts.slice(1).join(':') : '';
          if (skuId && existing.vendor_uid) {
            await mutateVendorStateEdge(env.DB, existing.vendor_uid, (vState) => {
              const sku = vState.skus.find((s) => s.id === skuId);
              if (!sku) return { changed: false, result: undefined };
              sku.published = false;
              sku.updated = nowUtcIso();
              return { changed: true, result: undefined };
            }, undefined, { lookup: { productIds: [skuId] } }).catch(() => undefined);
          }
          if (existing.vendor_uid && existing.vendor_uid !== user.uid) {
            await addSystemMessageEdge(
              env.DB,
              existing.vendor_uid,
              `Moderation notice: Your public listing "${existing.product}" (${existing.shop_name}) was unpublished by Admin. Reason: ${reason}.`
            ).catch(() => undefined);
          }
          return json({ ok: true, rev });
        }

        if (action === 'feature_event') {
          const r = await env.DB.prepare('SELECT * FROM events WHERE id = ?')
            .bind(targetId)
            .first<EventRow>();
          if (!r) return json({ error: 'Event not found' }, 404);
          const nextFeatured = Boolean(body.is_featured);
          const stamp = nowUtcIso();
          await env.DB.prepare('UPDATE events SET is_featured = ?, updated = ? WHERE id = ?')
            .bind(nextFeatured ? 1 : 0, stamp, targetId)
            .run();
          const event: LocalEvent = {
            id: r.id,
            owner_uid: r.owner_uid,
            owner_username: r.owner_username,
            title: r.title,
            category: r.category,
            ...(r.event_type ? { event_type: r.event_type } : {}),
            ...(r.dress_code ? { dress_code: r.dress_code } : {}),
            county: r.county,
            venue: r.venue,
            event_date: r.event_date,
            event_time: r.event_time,
            entry_fee_kes: Number(r.entry_fee_kes) || 0,
            total_seats: Number(r.total_seats ?? 0) || 0,
            tickets_sold: Number(r.tickets_sold ?? 0) || 0,
            setup_cost_kes: Number(r.setup_cost_kes ?? 0) || 0,
            description: r.description,
            organizer_name: r.organizer_name,
            is_featured: nextFeatured,
            mpesa_receipt: r.mpesa_receipt || undefined,
            created: r.created,
            updated: stamp,
            expires_at: r.expires_at || undefined,
          };
          return json({ ok: true, event });
        }

        if (action === 'delete_event') {
          const row = await env.DB.prepare('SELECT owner_uid FROM events WHERE id = ?')
            .bind(targetId)
            .first<{ owner_uid: string }>();
          if (!row) return json({ error: 'Event not found' }, 404);
          await env.DB.prepare('DELETE FROM events WHERE id = ?').bind(targetId).run();
          return json({ ok: true, deleted: targetId });
        }

        return json({ error: 'Unknown moderation action' }, 400);
      }

      if (pathname === '/api/admin/ads' && (request.method === 'GET' || request.method === 'POST')) {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const action = request.method === 'GET' ? 'list' : body.action || ('title' in body || 'ad' in body ? 'save' : 'list');

        if (action === 'list') {
          return json({ ads: await listAllAdsEdge(env.DB) });
        }
        if (action === 'save') {
          const payload =
            body.ad && typeof body.ad === 'object' && !Array.isArray(body.ad)
              ? (body.ad as Record<string, unknown>)
              : body;
          const adId = String(payload.id || '').trim() || randomHex(5);
          const allExisting = await listAllAdsEdge(env.DB);
          const existing = allExisting.find((a) => a.id === adId);
          const ad = normalizeAd(
            {
              ...payload,
              owner_uid: existing?.owner_uid || payload.owner_uid || user.uid,
              owner_username: existing?.owner_username || user.username,
            },
            adId,
            nowUtcIso().slice(0, 19)
          );
          await upsertExtendedAdEdge(env.DB, ad);
          const rev = await kvBump(env.DB, 'market:rev');
          return json({ ads: await listAllAdsEdge(env.DB), rev });
        }
        if (action === 'toggle') {
          const id = String(body.id || '').trim();
          const existing = (await listAllAdsEdge(env.DB)).find((a) => a.id === id);
          if (!existing) return json({ error: 'Ad not found' }, 404);
          const nextActive = !Boolean(existing.active);
          await upsertExtendedAdEdge(env.DB, {
            ...existing,
            active: nextActive,
            status: nextActive ? 'published' : 'suspended',
            updated: nowUtcIso().slice(0, 19),
          });
          await env.DB.prepare('UPDATE sponsored_ads SET active = ?, status = ?, updated = ? WHERE id = ?')
            .bind(nextActive ? 1 : 0, nextActive ? 'published' : 'suspended', nowUtcIso().slice(0, 19), id)
            .run();
          const rev = await kvBump(env.DB, 'market:rev');
          return json({ ads: await listAllAdsEdge(env.DB), rev });
        }
        if (action === 'delete') {
          const id = String(body.id || '').trim();
          await env.DB.prepare('DELETE FROM ads WHERE id = ?').bind(id).run();
          await env.DB.prepare('DELETE FROM sponsored_ads WHERE id = ?').bind(id).run();
          const rev = await kvBump(env.DB, 'market:rev');
          return json({ ads: await listAllAdsEdge(env.DB), rev });
        }
        return json({ error: 'Unknown ads action' }, 400);
      }

      if (
        pathname.startsWith('/api/admin/ads/') &&
        pathname.endsWith('/moderate') &&
        request.method === 'POST'
      ) {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const adId = decodeURIComponent(pathname.slice('/api/admin/ads/'.length, -'/moderate'.length));
        const existing = (await listAllAdsEdge(env.DB)).find((a) => a.id === adId);
        if (!existing) return json({ error: 'Ad not found' }, 404);
        const targetStatus: SponsoredAdStatus = body.status === 'suspended' ? 'suspended' : 'published';
        const nextAd: SponsoredAd = {
          ...existing,
          status: targetStatus,
          active: targetStatus === 'published',
          updated: nowUtcIso().slice(0, 19),
        };
        await upsertExtendedAdEdge(env.DB, nextAd);
        await env.DB.prepare('UPDATE sponsored_ads SET active = ?, status = ?, updated = ? WHERE id = ?')
          .bind(nextAd.active ? 1 : 0, targetStatus, nextAd.updated, adId)
          .run();
        const rev = await kvBump(env.DB, 'market:rev');
        return json({ ad: nextAd, ads: await listAllAdsEdge(env.DB), rev });
      }

      if (pathname === '/api/admin/test-accounts' && (request.method === 'GET' || request.method === 'POST')) {
        assertTestAccountsAllowed(env);
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        if (request.method === 'GET') {
          return json(await getTestAccountsStatusEdge(env.DB, env));
        }

        const action =
          body.action === 'delete' || body.action === 'purge_legacy' ? body.action : 'launch';

        if (action === 'purge_legacy') {
          if (classifyRuntimeEnvironment(env).isProduction) {
            return json({ error: 'Legacy demo-data purge is disabled in production.' }, 403);
          }
          await purgeLegacyPitchDataEdge(env.DB, true);
          await kvSet(env.DB, 'migration:purge_legacy_pitch_v1', '1', null);
          return json(await getTestAccountsStatusEdge(env.DB, env));
        }

        if (action === 'delete') {
          if (env.VAULT_R2) {
            const fRows = await env.DB.prepare("SELECT r2_key FROM encrypted_files WHERE user_id LIKE 'test_dev_%'")
              .all<{ r2_key: string }>();
            for (const fr of fRows.results) {
              await env.VAULT_R2.delete(fr.r2_key).catch(() => undefined);
            }
          }
          for (const sql of [
            "DELETE FROM sessions WHERE uid LIKE 'test_dev_%'",
            "DELETE FROM household_ledgers WHERE uid LIKE 'test_dev_%'",
            "DELETE FROM encrypted_files WHERE user_id LIKE 'test_dev_%'",
            "DELETE FROM encrypted_vaults WHERE user_id LIKE 'test_dev_%'",
            "DELETE FROM vendor_states WHERE uid LIKE 'test_dev_%'",
            "DELETE FROM vendor_listings WHERE vendor_uid LIKE 'test_dev_%'",
            "DELETE FROM shop_staff WHERE shop_uid LIKE 'test_dev_%'",
            "DELETE FROM market_prices WHERE owner_uid LIKE 'test_dev_%'",
            "DELETE FROM ads WHERE owner_uid LIKE 'test_dev_%'",
            "DELETE FROM sponsored_ads WHERE owner_uid LIKE 'test_dev_%'",
            "DELETE FROM mpesa_payments WHERE owner_uid LIKE 'test_dev_%'",
            "DELETE FROM events WHERE owner_uid LIKE 'test_dev_%'",
            "DELETE FROM pos_keys WHERE uid LIKE 'test_dev_%'",
            "DELETE FROM pos_sync_events WHERE uid LIKE 'test_dev_%'",
            "DELETE FROM chat_threads WHERE thread_id LIKE 'test_dev_%' OR thread_id LIKE 'peer:test_dev_%' OR thread_id LIKE '%:test_dev_%'",
            "DELETE FROM kv_store WHERE k LIKE 'msgmark:test_dev_%' OR k LIKE 'announce_read:test_dev_%' OR k LIKE 'otp:test_dev_%' OR k LIKE 'reset:test_dev_%'",
            "DELETE FROM users WHERE uid LIKE 'test_dev_%'",
          ]) {
            await env.DB.prepare(sql).run();
          }
          await kvBump(env.DB, 'market:rev');
          await kvBump(env.DB, 'vendor:rev');
          await kvBump(env.DB, 'msgmark:global');
          return json(await getTestAccountsStatusEdge(env.DB, env));
        }

        // action === 'launch' (authorize or relaunch dev1–dev21).
        // Production activation requires a Cloudflare Worker secret; no credential is stored in source.
        const runtime = classifyRuntimeEnvironment(env);
        const accountPassword = String(env.DEV_ACCOUNTS_PASSWORD || '');
        if (accountPassword.length < 16 || accountPassword.length > 200) {
          throw new EdgeApiError(503, 'Configure DEV_ACCOUNTS_PASSWORD (16–200 characters) in Cloudflare Worker secrets before activating Dev accounts.', 'MISSING_SECURITY_SECRET');
        }
        assertTestAccountProvisioningAllowed(accountPassword, env);
        if (!runtime.isProduction) {
          await purgeLegacyPitchDataEdge(env.DB, false);
          await kvSet(env.DB, 'migration:purge_legacy_pitch_v1', '1', null);
        }

        const specs = buildTestAccountSpecs();
        const placeholders = specs.map(() => '?').join(',');
        const conflict = await env.DB.prepare(
          `SELECT uid, username FROM users WHERE uid NOT LIKE 'test_dev_%' AND LOWER(username) IN (${placeholders}) LIMIT 1`
        )
          .bind(...specs.map((s) => s.username.toLowerCase()))
          .first<{ uid: string; username: string }>();
        if (conflict) {
          return json(
            {
              error: `Username "${conflict.username}" is already in use by a non-test account.`,
            },
            409
          );
        }

        const nowSec = Math.floor(Date.now() / 1000);
        const createdIso = todayIso(env);

        const hashedCreds: Array<{ spec: (typeof specs)[number]; hash: string }> = [];
        for (let i = 0; i < specs.length; i += 4) {
          const chunk = specs.slice(i, i + 4);
          const batch = await Promise.all(
            chunk.map(async (spec) => ({
              spec,
              hash: await hashPasswordArgon2id(accountPassword),
            }))
          );
          hashedCreds.push(...batch);
        }

        const [existingStateRows, existingListingRows] = await Promise.all([
          env.DB.prepare("SELECT uid, payload FROM vendor_states WHERE uid LIKE 'test_dev_%'").all<{
            uid: string;
            payload: string;
          }>(),
          env.DB.prepare("SELECT DISTINCT vendor_uid FROM vendor_listings WHERE vendor_uid LIKE 'test_dev_%'").all<{
            vendor_uid: string;
          }>(),
        ]);

        const activeTestUids = new Set<string>(existingListingRows.results.map((r) => r.vendor_uid));
        for (const r of existingStateRows.results) {
          try {
            const doc = decodeZ<Partial<VendorStateDoc>>(r.payload) || {};
            if (
              Boolean(doc.skus?.length) ||
              Boolean(doc.restocks?.length) ||
              Boolean(doc.sales?.length) ||
              Boolean(doc.dispatches?.length)
            ) {
              activeTestUids.add(r.uid);
            }
          } catch {
            // Treat unreadable vendor state as touched to avoid overwriting data
            activeTestUids.add(r.uid);
          }
        }

        const stmts: D1PreparedStatement[] = hashedCreds.map(({ spec, hash }) => {
          const hasActivity = activeTestUids.has(spec.uid);
          const profileUpdateExpr = hasActivity
            ? 'COALESCE(users.vendor_profile, excluded.vendor_profile)'
            : 'excluded.vendor_profile';
          return env.DB.prepare(
            `INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, pending_email, created, created_ts, previous_usernames, auth_provider, has_local_password) VALUES (?, ?, '', 0, ?, 0, 'vendor', 1, ?, 1, ?, 1, 0, NULL, ?, ?, '[]', 'password', 1) ON CONFLICT(uid) DO UPDATE SET username = excluded.username, salt = '', iterations = 0, hash = excluded.hash, admin = 0, role = 'vendor', msg_visible = 1, vendor_profile = ${profileUpdateExpr}, approved = 1, email = excluded.email, email_verified = 1, pending = 0, pending_email = NULL, has_local_password = 1`
          ).bind(
            spec.uid,
            spec.username,
            hash,
            JSON.stringify(spec.vendor_profile),
            spec.email,
            createdIso,
            nowSec
          );
        });

        // Revoke every pre-activation Dev session before enabling production access.
        const revokeDevSessions = specs.map((spec) =>
          env.DB.prepare('DELETE FROM sessions WHERE uid = ?').bind(spec.uid)
        );
        const revokeDevApiKeys = [
          env.DB.prepare("DELETE FROM pos_keys WHERE substr(uid, 1, 9) = 'test_dev_'"),
          env.DB.prepare("DELETE FROM analytics_api_keys WHERE substr(business_id, 1, 9) = 'test_dev_' OR substr(created_by, 1, 9) = 'test_dev_'"),
        ];
        const revokeDevRecoveryTokens = env.DB.prepare(
          "DELETE FROM kv_store WHERE substr(k, 1, 13) = 'otp:test_dev_' OR substr(k, 1, 15) = 'reset:test_dev_' OR substr(k, 1, 15) = 'owner:test_dev_' OR substr(k, 1, 20) = 'resetproof:test_dev_'"
        );
        const activationStatements = [...stmts, ...revokeDevSessions, ...revokeDevApiKeys, revokeDevRecoveryTokens];
        if (typeof env.DB.batch === 'function') {
          await env.DB.batch(activationStatements);
        } else {
          for (const st of activationStatements) await st.run();
        }
        if (runtime.isProduction) {
          await kvSet(env.DB, 'dev_accounts:production_password_fingerprint', await sha256Hex(accountPassword), null);
        }
        await kvBump(env.DB, 'vendor:rev');
        return json(await getTestAccountsStatusEdge(env.DB, env));
      }

      if (pathname === '/api/admin/demo-seed' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const action = body.action === 'inject' || body.action === 'clear' ? body.action : 'status';

        const countCurrent = async () => {
          const hRow = await env.DB.prepare('SELECT payload FROM household_ledgers WHERE uid = ?')
            .bind(user.uid)
            .first<{ payload: string }>();
          const hData: HouseholdData = hRow
            ? withStaticProducts(decodeZ<Partial<HouseholdData>>(hRow.payload))
            : emptyHouseholdData();
          const v = await loadVendorState(env.DB, user.uid);
          const mPitch = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM market_prices WHERE id LIKE 'pitch_%'").first<{ cnt: number }>();
          const ads = await listAllAdsEdge(env.DB);
          const staff = await listShopStaffEdge(env.DB, user.uid);
          return {
            personal_purchases: hData.purchases.filter((x) => isPitchRecordId(x.id)).length,
            personal_subscriptions: (hData.subscriptions || []).filter((x) => isPitchRecordId(x.id)).length,
            personal_plans: (hData.plans || []).filter((x) => isPitchRecordId(x.id)).length,
            business_skus: v.skus.filter((x) => isPitchRecordId(x.id)).length,
            business_restocks: v.restocks.filter((x) => isPitchRecordId(x.id)).length,
            business_sales: v.sales.filter((x) => isPitchRecordId(x.id)).length,
            business_staff: staff.filter((x) => isPitchRecordId(x.id)).length,
            market_prices: Number(mPitch?.cnt || 0),
            ads: ads.filter((x) => isPitchRecordId(x.id)).length,
          };
        };

        if (action === 'status') {
          return json({ ok: true, action, counts: await countCurrent() });
        }

        if (action === 'inject') {
          return json(
            { error: 'Legacy pitch demo seeding has been retired. Use Admin > Development Test Accounts (dev1–dev21) instead.' },
            410
          );
        }

        await purgeLegacyPitchDataEdge(env.DB, true);
        await kvSet(env.DB, 'migration:purge_legacy_pitch_v1', '1', null);
        return json({ ok: true, action, counts: await countCurrent() });
      }

      if (pathname === '/api/admin/import-legacy' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const cleanUrl = String(body.upstash_url || '').trim().replace(/\/+$/, '');
        const cleanToken = String(body.upstash_token || '').trim();
        let parsedImportUrl: URL;
        try {
          parsedImportUrl = new URL(cleanUrl);
        } catch {
          return json({ error: 'Enter a valid https:// Upstash REST URL and REST Token' }, 400);
        }
        if (
          parsedImportUrl.protocol !== 'https:' ||
          parsedImportUrl.username ||
          parsedImportUrl.password ||
          isPrivateOrDisallowedHost(parsedImportUrl.hostname) ||
          !cleanToken
        ) {
          return json({ error: 'Enter a valid public https:// Upstash REST URL and REST Token' }, 400);
        }

        const legacyGet = async (key: string): Promise<string | null> => {
          const resp = await fetch(cleanUrl, {
            method: 'POST',
            headers: { Authorization: `Bearer ${cleanToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(['GET', key]),
          });
          if (!resp.ok) throw new EdgeApiError(502, `Legacy Upstash connection failed (HTTP ${resp.status})`);
          const payload = (await resp.json().catch(() => ({}))) as { result?: unknown };
          return typeof payload.result === 'string' ? payload.result : null;
        };

        let importedUsers = 0;
        let importedLedgers = 0;
        let importedMarket = 0;
        let importedAds = 0;

        const usersRaw = await legacyGet('hh:users');
        if (usersRaw) {
          const usersDoc = decodeZ<{ users?: Array<Record<string, unknown>> }>(usersRaw);
          const legacyUsers = (usersDoc.users || []).filter(
            (lu): lu is Record<string, unknown> & { uid: string; username: string } =>
              Boolean(lu) && !lu.pending && typeof lu.uid === 'string' && typeof lu.username === 'string'
          );
          const existingUserUids = new Set<string>();
          const existingUsernames = new Set<string>();
          // SQLite's users.username column is UNIQUE COLLATE NOCASE (ASCII case-folding).
          const usernameKey = (value: string) => value.replace(/[A-Z]/g, (char) => char.toLowerCase());

          // Prefetch both uniqueness dimensions in bounded reads. Keep insertion order
          // and in-memory sets so duplicate legacy rows retain the old first-wins behavior.
          for (let offset = 0; offset < legacyUsers.length; offset += 40) {
            const chunk = legacyUsers.slice(offset, offset + 40);
            const uids = [...new Set(chunk.map((lu) => lu.uid))];
            const usernames = [...new Set(chunk.map((lu) => lu.username))];
            const rows = await env.DB.prepare(
              `SELECT uid, username FROM users
               WHERE uid IN (${uids.map(() => '?').join(', ')})
                  OR username IN (${usernames.map(() => '?').join(', ')})`
            ).bind(...uids, ...usernames).all<{ uid: string; username: string }>();
            for (const row of rows.results || []) {
              existingUserUids.add(row.uid);
              existingUsernames.add(usernameKey(row.username));
            }
          }

          const legacyUserUids = [...new Set(legacyUsers.map((lu) => lu.uid))];
          const existingLedgerUids = new Set<string>();
          for (let offset = 0; offset < legacyUserUids.length; offset += 80) {
            const chunk = legacyUserUids.slice(offset, offset + 80);
            const rows = await env.DB.prepare(
              `SELECT uid FROM household_ledgers WHERE uid IN (${chunk.map(() => '?').join(', ')})`
            ).bind(...chunk).all<{ uid: string }>();
            for (const row of rows.results || []) existingLedgerUids.add(row.uid);
          }

          for (const lu of legacyUsers) {
            if (!existingUserUids.has(lu.uid) && !existingUsernames.has(usernameKey(lu.username))) {
              await env.DB.prepare(
                'INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, pending_email, created, created_ts, previous_usernames) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?, ?, 0, NULL, ?, ?, ?)'
              )
                .bind(
                  lu.uid,
                  lu.username,
                  String(lu.salt || ''),
                  Number(lu.iterations || PBKDF2_ITERATIONS),
                  String(lu.hash || ''),
                  lu.role === 'vendor' ? 'vendor' : 'consumer',
                  lu.msg_visible ? 1 : 0,
                  lu.vendor_profile ? JSON.stringify(lu.vendor_profile) : null,
                  lu.email ? String(lu.email) : null,
                  lu.email_verified ? 1 : 0,
                  String(lu.created || todayIso(env)),
                  Number(lu.created_ts || Math.floor(Date.now() / 1000)),
                  JSON.stringify(Array.isArray(lu.previous_usernames) ? lu.previous_usernames : [])
                )
                .run();
              importedUsers += 1;
              existingUserUids.add(lu.uid);
              existingUsernames.add(usernameKey(lu.username));
            }
            // Keep legacy Upstash requests and writes in their original order; only
            // the local existence checks are batched above.
            const dRaw = await legacyGet(`hh:data:${lu.uid}`);
            if (dRaw && !existingLedgerUids.has(lu.uid)) {
              await env.DB.prepare('INSERT INTO household_ledgers (uid, payload, rev, updated) VALUES (?, ?, 1, ?)')
                .bind(lu.uid, dRaw, nowUtcIso())
                .run();
              importedLedgers += 1;
              existingLedgerUids.add(lu.uid);
            }
          }
        }

        const mktRaw = await legacyGet('market:prices');
        if (mktRaw) {
          const mktDoc = decodeZ<{ entries?: MarketPriceEntry[] }>(mktRaw);
          const marketEntries = (mktDoc.entries || []).filter((entry) => Boolean(entry?.id));
          const existingMarketIds = new Set<string>();
          const marketIds = [...new Set(marketEntries.map((entry) => entry.id))];
          for (let offset = 0; offset < marketIds.length; offset += 80) {
            const chunk = marketIds.slice(offset, offset + 80);
            const rows = await env.DB.prepare(
              `SELECT id FROM market_prices WHERE id IN (${chunk.map(() => '?').join(', ')})`
            ).bind(...chunk).all<{ id: string }>();
            for (const row of rows.results || []) existingMarketIds.add(row.id);
          }

          for (const e of marketEntries) {
            if (existingMarketIds.has(e.id)) continue;
            await env.DB.prepare(
              'INSERT INTO market_prices (id, owner_uid, product, brand, qty, unit, store, price, display_name, date, anonymous, entry_type, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
              .bind(
                e.id,
                e.owner_uid || null,
                e.product,
                e.brand || '',
                e.qty,
                e.unit,
                e.store,
                e.price,
                e.display_name,
                e.date,
                e.anonymous ? 1 : 0,
                e.entry_type || 'purchase',
                sanitizeProductPhotoDataUrl(e.image_url) || null
              )
              .run();
            importedMarket += 1;
            existingMarketIds.add(e.id);
          }
          if (importedMarket > 0) await kvBump(env.DB, 'market:rev');
        }

        const adsRaw = await legacyGet('market:ads');
        if (adsRaw) {
          const adsDoc = decodeZ<{ ads?: SponsoredAd[] }>(adsRaw);
          const existingAds = new Set((await listAllAdsEdge(env.DB)).map((a) => a.id));
          for (const a of adsDoc.ads || []) {
            if (!a?.id || existingAds.has(a.id)) continue;
            await upsertExtendedAdEdge(env.DB, a);
            importedAds += 1;
          }
          if (importedAds > 0) await kvBump(env.DB, 'market:rev');
        }

        return json({
          ok: true,
          imported_users: importedUsers,
          imported_ledgers: importedLedgers,
          imported_market_prices: importedMarket,
          imported_ads: importedAds,
        });
      }

      if (pathname === '/api/admin/policies' && (request.method === 'GET' || request.method === 'POST')) {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        if (request.method === 'GET' || body.action === 'get' || (!body.action && Object.keys(body).length === 0)) {
          return json({ policies: await getPolicies(env.DB) });
        }
        const existingPolicies = await getPolicies(env.DB);
        const payload =
          body.policies && typeof body.policies === 'object' && !Array.isArray(body.policies)
            ? (body.policies as Record<string, unknown>)
            : body;
        let nextPolicies: Policies;
        try {
          nextPolicies = normalizePolicies(
            {
              ...payload,
              pricing: payload.pricing ?? existingPolicies.pricing,
            },
            nowUtcIso().slice(0, 19)
          );
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Invalid policies' }, 400);
        }
        await kvSet(env.DB, 'policies', encodeZ(nextPolicies), null);
        await edgeCacheDeleteByPath(request.url, '/api/policies');
        await edgeCacheDeleteByPath(request.url, '/api/pricing');
        await edgeCacheDeleteByPath(request.url, '/api/releases');
        return json({ policies: nextPolicies });
      }

      if (pathname === '/api/admin/pricing' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const existingPolicies = await getPolicies(env.DB);
        const stamp = nowUtcIso().slice(0, 19);
        const prevPricing = normalizePlatformPricing(existingPolicies.pricing, stamp);
        const rawInput =
          body.pricing && typeof body.pricing === 'object' && !Array.isArray(body.pricing)
            ? (body.pricing as Partial<PlatformPricingConfig>)
            : (body as Partial<PlatformPricingConfig>);
        const reconciledInput: Partial<PlatformPricingConfig> = { ...rawInput };
        if (
          rawInput.free_sku_limits_by_vertical &&
          typeof rawInput.free_sku_limits_by_vertical === 'object' &&
          rawInput.business_type_configs &&
          typeof rawInput.business_type_configs === 'object'
        ) {
          const nextMatrix = { ...rawInput.business_type_configs };
          for (const [vertical, rawCap] of Object.entries(rawInput.free_sku_limits_by_vertical)) {
            const capNum = Number(rawCap);
            const prevCap = prevPricing.free_sku_limits_by_vertical?.[vertical];
            const prevMatFree = prevPricing.business_type_configs?.[vertical]?.free;
            const incMatFree = nextMatrix[vertical]?.free;
            if (
              Number.isFinite(capNum) &&
              capNum !== prevCap &&
              (incMatFree === undefined || incMatFree === prevMatFree)
            ) {
              nextMatrix[vertical] = {
                ...(nextMatrix[vertical] || prevPricing.business_type_configs?.[vertical] || {
                  free: capNum,
                  starter: 400,
                  growth: 3500,
                  business: null,
                  enterprise: null,
                }),
                free: capNum,
              };
            }
          }
          reconciledInput.business_type_configs = nextMatrix;
        }
        const nextPricing = normalizePlatformPricing(reconciledInput, stamp);
        const nextPolicies = normalizePolicies(
          {
            ...existingPolicies,
            pricing: nextPricing,
          },
          stamp
        );
        await kvSet(env.DB, 'policies', encodeZ(nextPolicies), null);
        try {
          await env.DB
            .prepare('INSERT OR REPLACE INTO platform_config (config_key, payload_json, updated_at) VALUES (?, ?, ?)')
            .bind('pricing', JSON.stringify(nextPricing), stamp)
            .run();
        } catch {
          await env.DB
            .prepare('INSERT OR REPLACE INTO platform_config (key, value_json, updated) VALUES (?, ?, ?)')
            .bind('pricing', JSON.stringify(nextPricing), stamp)
            .run()
            .catch(() => undefined);
        }
        await syncBusinessTypeConfigsEdge(env.DB, nextPricing);
        await edgeCacheDeleteByPath(request.url, '/api/policies');
        await edgeCacheDeleteByPath(request.url, '/api/pricing');
        await appendAdminAuditLogEdge(env.DB, {
          id: `aud_${Date.now().toString(36)}_${randomHex(3)}`,
          actor_uid: user.uid,
          actor_username: user.username,
          action: 'pricing_update',
          reason: String(body.reason || 'Updated platform pricing and limits').slice(0, 200),
          details: `retailFreeSkus=${nextPricing.free_sku_limits_by_vertical?.Shopping ?? 120}`,
          created_at: nowUtcIso(),
        });
        return json({ policies: nextPolicies, pricing: nextPolicies.pricing });
      }

      if (pathname === '/api/admin/platform-stk' && request.method === 'GET') {
        const { user } = await requireSession(request, env);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const [storedMap, darajaKek] = await Promise.all([
          loadPlatformStkMapEdge(env.DB),
          resolveWorkerDarajaKekSecret(env),
        ]);
        const profiles = listPublicPlatformStkProfiles({
          storedMap,
          kekSecret: darajaKek,
          requireExplicitKek: strictSecrets,
          envFallback: platformStkEnvFallbackEdge(env),
          baseUrl: resolveWorkerBaseUrl(request),
        });
        return json({ ok: true, profiles });
      }

      if (pathname === '/api/admin/platform-stk' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const [curMap, darajaKek] = await Promise.all([
          loadPlatformStkMapEdge(env.DB),
          resolveWorkerDarajaKekSecret(env),
        ]);
        let nextMap: Record<string, StoredPlatformStkProfile>;
        try {
          nextMap = upsertStoredPlatformStkProfile({
            storedMap: curMap,
            payload: body,
            kekSecret: darajaKek,
            requireExplicitKek: strictSecrets,
            nowIso: nowUtcIso(),
          });
        } catch (err) {
          if (isPlatformStkConflictError(err)) {
            throw new EdgeApiError(err.status, err.message, err.code);
          }
          throw err;
        }
        await savePlatformStkMapEdge(env.DB, nextMap);
        await appendAdminAuditLogEdge(env.DB, {
          id: `aud_${Date.now().toString(36)}_${randomHex(3)}`,
          actor_uid: user.uid,
          actor_username: user.username,
          action: 'platform_stk_update',
          reference: normalizeStkPurposeKey(String(body.purpose || 'general')),
          reason: 'Updated platform Daraja STK gateway profile',
          created_at: nowUtcIso(),
        });
        const profiles = listPublicPlatformStkProfiles({
          storedMap: nextMap,
          kekSecret: darajaKek,
          requireExplicitKek: strictSecrets,
          envFallback: platformStkEnvFallbackEdge(env),
          baseUrl: resolveWorkerBaseUrl(request),
        });
        return json({ ok: true, profiles });
      }

      if (pathname.startsWith('/api/admin/platform-stk/') && request.method === 'DELETE') {
        const { user } = await requireSession(request, env);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const purpose = normalizeStkPurposeKey(
          decodeURIComponent(pathname.slice('/api/admin/platform-stk/'.length))
        );
        const [curMap, darajaKek] = await Promise.all([
          loadPlatformStkMapEdge(env.DB),
          resolveWorkerDarajaKekSecret(env),
        ]);
        delete curMap[purpose];
        await savePlatformStkMapEdge(env.DB, curMap);
        await appendAdminAuditLogEdge(env.DB, {
          id: `aud_${Date.now().toString(36)}_${randomHex(3)}`,
          actor_uid: user.uid,
          actor_username: user.username,
          action: 'platform_stk_update',
          reference: purpose,
          reason: 'Removed platform Daraja STK gateway profile',
          created_at: nowUtcIso(),
        });
        const profiles = listPublicPlatformStkProfiles({
          storedMap: curMap,
          kekSecret: darajaKek,
          requireExplicitKek: strictSecrets,
          envFallback: platformStkEnvFallbackEdge(env),
          baseUrl: resolveWorkerBaseUrl(request),
        });
        return json({ ok: true, profiles });
      }

      if (pathname === '/api/admin/subscription-payments' && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const statusF = String(url.searchParams.get('status') || '').trim().toLowerCase();
        const methodF = String(url.searchParams.get('method') || '').trim().toLowerCase();
        const q = String(url.searchParams.get('q') || '').trim().toLowerCase();

        const rows = await env.DB
          .prepare('SELECT * FROM subscription_payments ORDER BY created_at DESC LIMIT 500')
          .all<SubscriptionPaymentRow>();
        const payments = (rows.results || [])
          .map(mapSubscriptionPaymentRow)
          .filter((p) => {
            if (statusF && statusF !== 'all' && p.status !== statusF) return false;
            if (methodF && methodF !== 'all' && p.method !== methodF) return false;
            if (q) {
              const hay = `${p.username} ${p.shop_name || ''} ${p.reference || ''} ${p.mpesa_receipt || ''} ${p.phone || ''}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          });
        return json({ ok: true, payments });
      }

      if (pathname === '/api/admin/subscription-payments/resolve' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const action = String(body.action || 'mark_paid').trim();
        const stamp = nowUtcIso();

        if (action === 'record_direct') {
          const targetUid = String(body.uid || '').trim();
          if (!targetUid) return json({ error: 'Target business UID is required' }, 400);
          const targetUser = await env.DB
            .prepare('SELECT * FROM users WHERE uid = ?')
            .bind(targetUid)
            .first<DbUserRow>();
          if (!targetUser) return json({ error: 'Business account not found' }, 404);
          const tierId = normalizeSubscriptionTierId(body.tier);
          const billing: 'monthly' | 'annual' = body.billing === 'annual' ? 'annual' : 'monthly';
          const rawMethod = String(body.method || 'cash').trim().toLowerCase();
          const method: SubscriptionPaymentMethod =
            rawMethod === 'mpesa_manual' ||
            rawMethod === 'bank_transfer' ||
            rawMethod === 'card' ||
            rawMethod === 'mpesa_stk'
              ? rawMethod
              : 'cash';
          const refClean = String(body.reference || '').trim().slice(0, 80);
          const notesClean = String(body.notes || body.reason || '').trim().slice(0, 240);
          if (refClean.length < 2) {
            return json({ error: 'Enter a receipt number or M-Pesa/bank reference before logging a payment.' }, 400);
          }
          if (notesClean.length < 3) {
            return json({ error: 'Enter a brief reason or collector note for the audit log.' }, 400);
          }
          const policies = await getPolicies(env.DB);
          const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
          const spec = resolveSubscriptionTierSpec(tierId, pricing);
          const curEnt = await computeVendorEntitlementsEdge(env.DB, targetUser, undefined, pricing);
          const baseAmount = billing === 'annual' ? spec.annual_kes : spec.monthly_kes;
          const customAmtRaw =
            body.amount_kes !== undefined && body.amount_kes !== '' ? Number(body.amount_kes) : undefined;
          const disc = applySubscriptionDiscount(baseAmount, curEnt.discount_pct);
          const finalAmt =
            customAmtRaw !== undefined && Number.isFinite(customAmtRaw) && customAmtRaw >= 0
              ? Math.round(customAmtRaw)
              : disc.final_amount_kes;

          const prof = parseVendorProfile(targetUser.vendor_profile);
          const payment: BusinessSubscriptionPayment = {
            id: `sub_${Date.now().toString(36)}_${randomHex(4)}`,
            uid: targetUser.uid,
            username: targetUser.username,
            shop_name: prof?.shop_name || targetUser.username,
            business_type: normalizeBusinessVerticalId(prof?.business_type),
            tier: tierId,
            billing,
            method,
            payment_purpose: 'SUBSCRIPTION',
            amount_kes: finalAmt,
            base_amount_kes: disc.base_amount_kes,
            discount_pct: disc.discount_pct,
            discount_kes: Math.max(0, disc.base_amount_kes - finalAmt),
            status: 'paid',
            reference: refClean,
            notes: notesClean,
            mpesa_receipt:
              method === 'mpesa_manual' || method === 'mpesa_stk'
                ? refClean.slice(0, 60)
                : undefined,
            source_platform: 'admin_console',
            created_at: stamp,
            updated_at: stamp,
            paid_at: stamp,
            marked_paid_by: user.username,
          };
          await insertSubscriptionPaymentEdge(env.DB, payment);
          const { license, entitlements } = await activatePaidSubscriptionEdge(
            env,
            targetUser.uid,
            tierId,
            billing
          );
          await appendAdminAuditLogEdge(env.DB, {
            id: `aud_${Date.now().toString(36)}_${randomHex(3)}`,
            actor_uid: user.uid,
            actor_username: user.username,
            action: 'subscription_record_direct',
            target_uid: targetUser.uid,
            target_username: targetUser.username,
            reference: refClean,
            reason: notesClean,
            amount_kes: finalAmt,
            details: `${tierId}/${billing} via ${method}`,
            created_at: stamp,
          });
          return json({ ok: true, payment, license, entitlements });
        }

        const paymentId = String(body.payment_id || '').trim();
        if (!paymentId) return json({ error: 'payment_id is required' }, 400);
        const curRow = await env.DB
          .prepare('SELECT * FROM subscription_payments WHERE id = ?')
          .bind(paymentId)
          .first<SubscriptionPaymentRow>();
        if (!curRow) return json({ error: 'Subscription payment invoice not found' }, 404);
        const cur = mapSubscriptionPaymentRow(curRow);
        const nextStatus = action === 'reject' ? 'cancelled' : 'paid';
        const ref = String(body.reference || cur.reference || '').trim().slice(0, 80) || undefined;
        const notes = String(body.notes || body.reason || cur.notes || '').trim().slice(0, 240) || undefined;
        if (nextStatus === 'paid') {
          if (!ref || ref.length < 2) {
            return json({ error: 'Enter a receipt or reference number before approving this payment.' }, 400);
          }
          if (!notes || notes.length < 3) {
            return json({ error: 'Enter an approval reason or collector note for the audit log.' }, 400);
          }
        }
        const nextPayment: BusinessSubscriptionPayment = {
          ...cur,
          status: nextStatus,
          ...(ref ? { reference: ref } : {}),
          ...(notes ? { notes } : {}),
          ...(nextStatus === 'paid' && cur.method === 'mpesa_manual' && ref ? { mpesa_receipt: ref } : {}),
          ...(nextStatus === 'paid' ? { paid_at: cur.paid_at || stamp, marked_paid_by: user.username } : {}),
          updated_at: stamp,
        };
        await insertSubscriptionPaymentEdge(env.DB, nextPayment);
        if (nextStatus === 'paid') {
          if (nextPayment.payment_purpose === 'ETIMS_ADDON') {
            const { entitlements } = await activateEtimsAddonEdge(
              env,
              nextPayment.uid,
              nextPayment.billing
            );
            await appendAdminAuditLogEdge(env.DB, {
              id: `aud_${Date.now().toString(36)}_${randomHex(3)}`,
              actor_uid: user.uid,
              actor_username: user.username,
              action: 'subscription_mark_paid',
              target_uid: nextPayment.uid,
              target_username: nextPayment.username,
              reference: nextPayment.reference,
              reason: nextPayment.notes || 'eTIMS Add-on payment approved',
              amount_kes: nextPayment.amount_kes,
              details: `ETIMS_ADDON/${nextPayment.billing} (${nextPayment.id})`,
              created_at: stamp,
            });
            return json({ ok: true, payment: nextPayment, entitlements });
          }

          const { license, entitlements } = await activatePaidSubscriptionEdge(
            env,
            nextPayment.uid,
            nextPayment.tier,
            nextPayment.billing
          );
          await appendAdminAuditLogEdge(env.DB, {
            id: `aud_${Date.now().toString(36)}_${randomHex(3)}`,
            actor_uid: user.uid,
            actor_username: user.username,
            action: 'subscription_mark_paid',
            target_uid: nextPayment.uid,
            target_username: nextPayment.username,
            reference: nextPayment.reference,
            reason: nextPayment.notes || 'Manual payment approved',
            amount_kes: nextPayment.amount_kes,
            details: `${nextPayment.tier}/${nextPayment.billing} (${nextPayment.id})`,
            created_at: stamp,
          });
          return json({ ok: true, payment: nextPayment, license, entitlements });
        }
        return json({ ok: true, payment: nextPayment });
      }

      if (pathname === '/api/admin/etims-override' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const uid = String(body.uid || '').trim();
        if (!uid) return json({ error: 'Business uid is required' }, 400);
        const targetUser = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first<DbUserRow>();
        if (!targetUser) return json({ error: 'Business account not found' }, 404);

        const enable = body.etims_enabled !== false;
        const reason =
          String(body.reason || '').trim().slice(0, 200) ||
          (enable ? 'Admin eTIMS access granted' : 'Admin eTIMS override revoked');
        const rawExpires =
          typeof body.expires_at === 'string' && body.expires_at.trim()
            ? body.expires_at.trim().slice(0, 40)
            : null;
        if (enable && rawExpires) {
          const ms = Date.parse(rawExpires);
          if (!Number.isFinite(ms) || ms <= Date.now()) {
            return json({ error: 'eTIMS expiry date must be in the future.' }, 400);
          }
        }

        const stamp = nowUtcIso();
        await mutateVendorStateEdge(env.DB, uid, (doc) => {
          doc.etims_enabled = enable;
          doc.etims_expires_at = enable ? rawExpires : null;
          doc.etims_source = enable ? 'admin_override' : 'disabled';
          doc.etims_override_reason = enable ? reason : null;
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);

        await env.DB
          .prepare(
            'INSERT OR REPLACE INTO vendor_etims_billing (uid, etims_enabled, etims_expires_at, etims_source, etims_override_reason, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .bind(
            uid,
            enable ? 1 : 0,
            enable ? rawExpires : null,
            enable ? 'admin_override' : 'disabled',
            enable ? reason : null,
            stamp
          )
          .run()
          .catch(() => undefined);

        const entitlements = await computeVendorEntitlementsEdge(env.DB, targetUser);
        await appendAdminAuditLogEdge(env.DB, {
          id: `aud_${Date.now().toString(36)}_${randomHex(3)}`,
          actor_uid: user.uid,
          actor_username: user.username,
          action: enable ? 'etims_override_set' : 'etims_override_remove',
          target_uid: uid,
          target_username: targetUser.username,
          reason,
          details: enable ? `etims=ON exp=${rawExpires || 'INDEFINITE'}` : 'etims=REVOKED',
          created_at: stamp,
        });

        return json({ ok: true, entitlements });
      }

      if (pathname === '/api/admin/row-store' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const uid = String(body.uid || '').trim();
        const action = String(body.action || 'check');
        if (!uid || !['check', 'move', 'undo'].includes(action)) {
          return json({ error: 'Give a business uid and an action: check, move or undo.' }, 400);
        }
        const row = await env.DB
          .prepare(
            `SELECT v.payload, v.updated, v.state_mode, u.vendor_profile
               FROM vendor_states v JOIN users u ON u.uid = v.uid WHERE v.uid = ?`
          )
          .bind(uid)
          .first<{ payload: string; updated: string; state_mode: string | null; vendor_profile: string | null }>();
        if (!row) return json({ error: 'Business record not found' }, 404);
        const state = parseVendorStateDoc(row.payload);
        const moved = Boolean(state.rows_store);
        if (action === 'check') {
          return json({
            moved,
            products: moved ? state.product_count || 0 : state.skus.length,
            record_chars: row.payload.length,
          });
        }
        if (row.state_mode === 'tables') return json({ error: 'This business already uses the newer tables.' }, 409);
        if (moved !== (action === 'undo')) {
          return json({ error: moved ? 'Already moved.' : 'This business has not been moved.' }, 409);
        }
        if (action === 'move' && env.ROW_STORE_MOVES !== 'on') {
          return json({ error: 'Moving is switched off until the screens read the row store.' }, 409);
        }
        const move = {
          db: env.DB,
          businessId: uid,
          state,
          version: row.updated,
          nextVersion: nextVendorStateStamp(row.updated),
          encode: (next: VendorStateDoc) => encodeZ(next),
        };
        const outcome =
          action === 'move'
            ? await moveToRows(move, parseVendorProfile(row.vendor_profile)?.business_type)
            : await moveToRecord(move);
        if (outcome === 'stale') return json({ error: 'The business saved something just now. Try again.' }, 409);
        if (outcome === 'too_big') return json({ error: 'Too large to put back into a single record.' }, 409);
        await appendAuditEventD1(env.DB, {
          businessId: uid,
          actorUid: user.uid,
          eventType: `row_store.${action}`,
          entityType: 'vendor_state',
          entityId: uid,
          payload: {},
        }).catch(() => undefined);
        return json({ ok: true, moved: action === 'move' });
      }

      // Lifts the daily product upload limit for one Enterprise business (say, one with its own database).
      if (pathname === '/api/admin/import-waiver' && request.method === 'POST') {
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const uid = String(body.uid || '').trim();
        const target = uid ? await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first<DbUserRow>() : null;
        if (!target) return json({ error: 'Business account not found' }, 404);
        if (body.waived === true) {
          if ((await effectiveTierEdge(env, target)) !== 'enterprise') {
            return json({ error: 'Only an Enterprise business can have the upload limit lifted.' }, 400);
          }
          await kvSet(env.DB, importWaiverKey(uid), user.username);
        } else {
          await env.DB.prepare('DELETE FROM kv_store WHERE k = ?').bind(importWaiverKey(uid)).run();
        }
        return json({ ok: true, import_limit_waived: body.waived === true });
      }

      if (pathname === '/api/admin/vendor-override' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const uid = String(body.uid || '').trim();
        if (!uid) return json({ error: 'Business uid is required' }, 400);
        const targetUser = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first<DbUserRow>();
        if (!targetUser) return json({ error: 'Business account not found' }, 404);

        const clear = body.clear === true;
        const compTierRaw = body.comp_free_tier;
        const compTier =
          !clear && compTierRaw && String(compTierRaw) !== 'none'
            ? normalizeSubscriptionTierId(compTierRaw)
            : null;
        const rawDiscount = clear ? 0 : Number(body.discount_pct ?? 0);
        const discountPct = Number.isFinite(rawDiscount)
          ? Math.max(0, Math.min(100, Math.round(rawDiscount)))
          : 0;
        const expiresAt =
          !clear && typeof body.expires_at === 'string' && body.expires_at.trim()
            ? body.expires_at.trim().slice(0, 40)
            : null;
        const lifetimeFounding = !clear && body.lifetime_founding === true;
        const reason =
          !clear && typeof body.reason === 'string' && body.reason.trim()
            ? body.reason.trim().slice(0, 200)
            : undefined;
        const stamp = nowUtcIso();
        const isEmpty = clear || ((!compTier || compTier === 'free') && discountPct === 0);
        if (!isEmpty && !expiresAt && !lifetimeFounding) {
          return json(
            {
              error:
                'Specify an expiry date or explicitly check "Lifetime Founding Member" for indefinite overrides.',
            },
            400
          );
        }
        if (!isEmpty && expiresAt) {
          const expMs = Date.parse(expiresAt);
          if (!Number.isFinite(expMs) || expMs <= Date.now()) {
            return json({ error: 'Override expiry date must be in the future.' }, 400);
          }
        }
        const prof = parseVendorProfile(targetUser.vendor_profile);
        const overrideObj: VendorSubscriptionOverride | null = isEmpty
          ? null
          : {
              uid,
              username: targetUser.username,
              shop_name: prof?.shop_name || targetUser.username,
              business_type: normalizeBusinessVerticalId(prof?.business_type),
              comp_free_tier: compTier && compTier !== 'free' ? compTier : null,
              expires_at: lifetimeFounding ? null : expiresAt,
              lifetime_founding: lifetimeFounding,
              discount_pct: discountPct,
              reason,
              granted_by: user.username,
              granted_at: stamp,
            };

        if (overrideObj) {
          await env.DB
            .prepare(
              'INSERT OR REPLACE INTO vendor_subscription_overrides (uid, username, shop_name, business_type, comp_free_tier, expires_at, lifetime_founding, discount_pct, reason, granted_by, granted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(
              overrideObj.uid,
              overrideObj.username || null,
              overrideObj.shop_name || null,
              overrideObj.business_type || null,
              overrideObj.comp_free_tier || null,
              overrideObj.expires_at || null,
              overrideObj.lifetime_founding ? 1 : 0,
              overrideObj.discount_pct,
              overrideObj.reason || null,
              overrideObj.granted_by || null,
              overrideObj.granted_at
            )
            .run();
        } else {
          await env.DB.prepare('DELETE FROM vendor_subscription_overrides WHERE uid = ?').bind(uid).run();
        }

        const [policies, curState, initialStaff] = await Promise.all([
          getPolicies(env.DB),
          loadVendorState(env.DB, uid),
          listShopStaffEdge(env.DB, uid),
        ]);
        const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
        let updatedEnt = resolveEffectiveBusinessEntitlements({
          uid: targetUser.uid,
          username: targetUser.username,
          admin: Boolean(targetUser.admin),
          businessType: prof?.business_type,
          storedTier: curState.subscription_tier,
          billing: curState.subscription_billing,
          paidUntil: resolveVendorPaidUntilEdge(targetUser, curState),
          growthTrialStartedAt: prof?.growth_trial_started_at || null,
          growthTrialEndsAt: prof?.growth_trial_ends_at || null,
          etimsEnabled: curState.etims_enabled,
          etimsExpiresAt: curState.etims_expires_at || null,
          etimsSource: curState.etims_source || null,
          etimsOverrideReason: curState.etims_override_reason || null,
          pricing,
          override: overrideObj,
          skuCount: curState.rows_store ? curState.product_count || 0 : curState.skus.length,
          staff: initialStaff,
        });
        const reconciledStaff = await reconcileStaffForEntitlementsEdge(env.DB, uid, updatedEnt, initialStaff);
        if (reconciledStaff !== initialStaff) {
          updatedEnt = await computeVendorEntitlementsEdge(env.DB, targetUser, curState, pricing, reconciledStaff);
        }
        const freshLicense = await issueWorkerSignedLicense(
          env,
          uid,
          updatedEnt.effective_tier,
          curState.subscription_billing || 'monthly',
          pricing
        );
        await mutateVendorStateEdge(env.DB, uid, (doc) => {
          doc.subscription_override = overrideObj;
          doc.license = freshLicense;
          return { changed: true, result: undefined };
        }, undefined, NO_ROWS);

        await appendAdminAuditLogEdge(env.DB, {
          id: `aud_${Date.now().toString(36)}_${randomHex(3)}`,
          actor_uid: user.uid,
          actor_username: user.username,
          action: overrideObj ? 'subscription_override_set' : 'subscription_override_remove',
          target_uid: uid,
          target_username: targetUser.username,
          reason: reason || (overrideObj ? 'Admin override granted' : 'Admin override cleared'),
          details: overrideObj
            ? `tier=${overrideObj.comp_free_tier || 'none'}, discount=${discountPct}%, exp=${overrideObj.lifetime_founding ? 'LIFETIME_FOUNDING' : overrideObj.expires_at}`
            : 'Cleared override',
          created_at: stamp,
        });

        return json({ ok: true, override: overrideObj, entitlements: updatedEnt, license: freshLicense });
      }

      if (pathname === '/api/admin/deep-summary' && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);

        const [
          vendorRowsRes,
          subPayRes,
          ovRes,
          snapRes,
          licRes,
          mpesaRes,
          evtRes,
          pausedStaffRes,
          failedStkRes,
          auditRes,
          ads,
          policies,
          etimsBillingRes,
        ] = await Promise.all([
          env.DB
            .prepare(
              "SELECT uid, username, admin, approved, created, vendor_profile FROM users WHERE pending = 0 AND (role = 'vendor' OR admin = 1)"
            )
            .all<Pick<DbUserRow, 'uid' | 'username' | 'admin' | 'approved' | 'created' | 'vendor_profile'>>(),
          env.DB
            .prepare('SELECT * FROM subscription_payments ORDER BY created_at DESC LIMIT 1000')
            .all<SubscriptionPaymentRow>(),
          env.DB.prepare('SELECT * FROM vendor_subscription_overrides').all<OverrideDbRow>(),
          env.DB
            .prepare('SELECT uid, sku_count, staff_count, manager_count, paid_until FROM vendor_quota_snapshot')
            .all<{ uid: string; sku_count: number; staff_count: number; manager_count: number; paid_until: string | null }>(),
          env.DB
            .prepare('SELECT uid, tier_id, billing, expires_at_ms FROM business_licenses')
            .all<{ uid: string; tier_id: string; billing: string; expires_at_ms: number }>(),
          env.DB
            .prepare('SELECT * FROM mpesa_payments ORDER BY created DESC LIMIT 1000')
            .all<MpesaPaymentRow>(),
          env.DB
            .prepare('SELECT * FROM events ORDER BY created DESC LIMIT 500')
            .all<EventRow>(),
          env.DB
            .prepare("SELECT shop_uid, COUNT(*) as cnt FROM shop_staff WHERE active = 0 AND status = 'paused_by_downgrade' GROUP BY shop_uid")
            .all<{ shop_uid: string; cnt: number }>(),
          env.DB
            .prepare('SELECT * FROM failed_stk_logs ORDER BY created_at DESC LIMIT 200')
            .all<FailedStkLogEntry>(),
          env.DB
            .prepare('SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT 250')
            .all<AdminAuditLogEntry>(),
          listAllAdsEdge(env.DB),
          getPolicies(env.DB),
          env.DB
            .prepare('SELECT uid, etims_enabled, etims_expires_at, etims_source, etims_override_reason FROM vendor_etims_billing')
            .all<{
              uid: string;
              etims_enabled: number;
              etims_expires_at: string | null;
              etims_source: string | null;
              etims_override_reason: string | null;
            }>()
            .catch(() => ({ results: [] })),
        ]);

        const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
        const ovByUid = new Map<string, VendorSubscriptionOverride>();
        for (const r of ovRes.results || []) {
          ovByUid.set(r.uid, mapOverrideRow(r));
        }
        const snapByUid = new Map<
          string,
          { sku_count: number; staff_count: number; manager_count: number; paid_until: string | null }
        >();
        for (const r of snapRes.results || []) {
          snapByUid.set(r.uid, r);
        }
        const licByUid = new Map<string, { tier_id: string; billing: string; expires_at_ms: number }>();
        for (const r of licRes.results || []) {
          licByUid.set(r.uid, r);
        }
        const pausedCountByUid = new Map<string, number>();
        for (const r of pausedStaffRes.results || []) {
          pausedCountByUid.set(r.shop_uid, Number(r.cnt || 0));
        }
        const etimsByUid = new Map<
          string,
          { etimsEnabled: boolean; etimsExpiresAt: string | null; etimsSource: EtimsBillingSource; etimsOverrideReason: string | null }
        >();
        for (const r of etimsBillingRes.results || []) {
          etimsByUid.set(r.uid, {
            etimsEnabled: Boolean(r.etims_enabled),
            etimsExpiresAt: r.etims_expires_at || null,
            etimsSource: (r.etims_source as EtimsBillingSource) || 'disabled',
            etimsOverrideReason: r.etims_override_reason || null,
          });
        }

        const missingSnapshotUids = (vendorRowsRes.results || [])
          .filter((u) => !snapByUid.has(u.uid))
          .slice(0, 60)
          .map((u) => u.uid);

        const hydratedStatesByUid = new Map<
          string,
          { state: VendorStateDoc; pausedStaffCount: number }
        >();
        if (missingSnapshotUids.length > 0) {
          const placeholders = missingSnapshotUids.map(() => '?').join(', ');
          const [stateRead, staffRead] = await Promise.all([
            env.DB.prepare(
              `SELECT uid, payload FROM vendor_states WHERE uid IN (${placeholders})`
            )
              .bind(...missingSnapshotUids)
              .all<{ uid: string; payload: string }>()
              .then((result) => ({ ok: true as const, rows: result.results || [] }))
              .catch(() => ({ ok: false as const, rows: [] as Array<{ uid: string; payload: string }> })),
            env.DB.prepare(
              `SELECT shop_uid,
                      SUM(CASE WHEN COALESCE(active, 1) != 0 THEN 1 ELSE 0 END) AS staff_count,
                      SUM(CASE WHEN COALESCE(active, 1) != 0 AND role = 'manager' THEN 1 ELSE 0 END) AS manager_count,
                      SUM(CASE WHEN COALESCE(active, 1) = 0 AND status = 'paused_by_downgrade' THEN 1 ELSE 0 END) AS paused_staff_count
               FROM shop_staff
               WHERE shop_uid IN (${placeholders})
               GROUP BY shop_uid`
            )
              .bind(...missingSnapshotUids)
              .all<{
                shop_uid: string;
                staff_count: number | null;
                manager_count: number | null;
                paused_staff_count: number | null;
              }>()
              .then((result) => ({ ok: true as const, rows: result.results || [] }))
              .catch(() => ({
                ok: false as const,
                rows: [] as Array<{
                  shop_uid: string;
                  staff_count: number | null;
                  manager_count: number | null;
                  paused_staff_count: number | null;
                }>,
              })),
          ]);
          const stateByUid = new Map<string, VendorStateDoc>();
          for (const row of stateRead.rows) stateByUid.set(row.uid, parseVendorStateDoc(row.payload));
          const staffCountsByUid = new Map<
            string,
            { staffCount: number; managerCount: number; pausedStaffCount: number }
          >();
          for (const row of staffRead.rows) {
            staffCountsByUid.set(row.shop_uid, {
              staffCount: Number(row.staff_count || 0),
              managerCount: Number(row.manager_count || 0),
              pausedStaffCount: Number(row.paused_staff_count || 0),
            });
          }

          const snapshotStatements: D1PreparedStatement[] = [];
          for (const uid of missingSnapshotUids) {
            const state = stateRead.ok
              ? stateByUid.get(uid) || emptyVendorStateDoc()
              : await loadVendorState(env.DB, uid).catch(() => emptyVendorStateDoc());
            let staffCounts = staffCountsByUid.get(uid) || {
              staffCount: 0,
              managerCount: 0,
              pausedStaffCount: 0,
            };
            if (!staffRead.ok) {
              const staff = await listShopStaffEdge(env.DB, uid).catch(() => []);
              staffCounts = {
                staffCount: staff.filter((member) => member.active !== false).length,
                managerCount: staff.filter((member) => member.active !== false && member.role === 'manager').length,
                pausedStaffCount: staff.filter(
                  (member) => member.status === 'paused_by_downgrade' && member.active === false
                ).length,
              };
            }
            const paidUntil = state.subscription_paid_until || null;
            hydratedStatesByUid.set(uid, { state, pausedStaffCount: staffCounts.pausedStaffCount });
            snapByUid.set(uid, {
              sku_count: state.rows_store ? state.product_count || 0 : state.skus.length,
              staff_count: staffCounts.staffCount,
              manager_count: staffCounts.managerCount,
              paid_until: paidUntil,
            });
            snapshotStatements.push(
              env.DB.prepare(
                'INSERT OR REPLACE INTO vendor_quota_snapshot (uid, sku_count, staff_count, manager_count, paid_until, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
              ).bind(
                uid,
                state.rows_store ? state.product_count || 0 : state.skus.length,
                staffCounts.staffCount,
                staffCounts.managerCount,
                paidUntil,
                nowUtcIso()
              )
            );
          }

          for (let offset = 0; offset < snapshotStatements.length; offset += 80) {
            const chunk = snapshotStatements.slice(offset, offset + 80);
            try {
              if (typeof env.DB.batch === 'function') {
                await env.DB.batch(chunk);
              } else {
                for (const statement of chunk) await statement.run();
              }
            } catch {
              // Preserve per-vendor failure isolation if a grouped snapshot write fails.
              for (const statement of chunk) await statement.run().catch(() => undefined);
            }
          }
        }

        const vendorsInput: VendorUsageSummaryInput[] = (vendorRowsRes.results || []).map((u) => {
          const prof = parseVendorProfile(u.vendor_profile);
          const snap = snapByUid.get(u.uid);
          const lic = licByUid.get(u.uid);
          const hydrated = hydratedStatesByUid.get(u.uid);
          const eb = etimsByUid.get(u.uid);
          const storedTier =
            hydrated?.state.subscription_tier ||
            (lic?.tier_id ? normalizeSubscriptionTierId(lic.tier_id) : 'free');
          const billing = hydrated?.state.subscription_billing || lic?.billing || 'monthly';
          const paidUntil =
            hydrated?.state.subscription_paid_until ||
            snap?.paid_until ||
            prof?.trial_plan?.subscription_paid_until ||
            null;
          const pausedFromHydrated = hydrated?.pausedStaffCount;
          return {
            uid: u.uid,
            username: u.username,
            admin: Boolean(u.admin),
            approved: u.approved !== 0,
            created: u.created,
            vendorProfile: prof,
            storedTier,
            billing,
            paidUntil,
            growthTrialStartedAt: prof?.growth_trial_started_at || null,
            growthTrialEndsAt: prof?.growth_trial_ends_at || null,
            skuCount: snap?.sku_count ?? 0,
            staffCount: snap?.staff_count ?? 0,
            managerCount: snap?.manager_count ?? 0,
            pausedStaffCount: pausedFromHydrated ?? pausedCountByUid.get(u.uid) ?? 0,
            etimsEnabled: eb ? eb.etimsEnabled : hydrated?.state.etims_enabled,
            etimsExpiresAt: eb ? eb.etimsExpiresAt : hydrated?.state.etims_expires_at || null,
            etimsSource: eb ? eb.etimsSource : hydrated?.state.etims_source || null,
            etimsOverrideReason: eb ? eb.etimsOverrideReason : hydrated?.state.etims_override_reason || null,
            override: ovByUid.get(u.uid) || hydrated?.state.subscription_override || null,
          };
        });

        const mpesaPayments: MpesaPaymentRecord[] = (mpesaRes.results || []).map((p) => ({
          checkout_request_id: p.checkout_request_id,
          merchant_request_id: p.merchant_request_id || undefined,
          ad_id: p.ad_id,
          owner_uid: p.owner_uid,
          phone: p.phone,
          amount: Number(p.amount || 0),
          payment_purpose:
            (p.payment_purpose as StkPaymentPurpose) ||
            (p.ad_id?.startsWith('event:') ? 'EVENT_BOOST' : 'AD_PROMOTION'),
          status: p.status === 'completed' || p.status === 'failed' ? p.status : 'pending',
          mpesa_receipt: p.mpesa_receipt || undefined,
          result_code: p.result_code ?? undefined,
          result_desc: p.result_desc || undefined,
          created: p.created,
          updated: p.updated,
        }));

        const events: LocalEvent[] = (evtRes.results || []).map((r) => ({
          id: r.id,
          owner_uid: r.owner_uid,
          owner_username: r.owner_username,
          title: r.title,
          category: r.category,
          ...(r.event_type ? { event_type: r.event_type } : {}),
          ...(r.dress_code ? { dress_code: r.dress_code } : {}),
          county: r.county,
          venue: r.venue,
          event_date: r.event_date,
          event_time: r.event_time,
          entry_fee_kes: Number(r.entry_fee_kes || 0),
          total_seats: Number(r.total_seats ?? 0) || 0,
          tickets_sold: Number(r.tickets_sold ?? 0) || 0,
          setup_cost_kes: Number(r.setup_cost_kes ?? 0) || 0,
          description: r.description,
          organizer_name: r.organizer_name,
          is_featured: Boolean(r.is_featured),
          mpesa_receipt: r.mpesa_receipt || undefined,
          created: r.created,
          updated: r.updated,
          expires_at: r.expires_at || undefined,
        }));

        const summary = buildAdminDeepSummary({
          vendorsInput,
          subscriptionPayments: (subPayRes.results || []).map(mapSubscriptionPaymentRow),
          overrides: Array.from(ovByUid.values()),
          mpesaPayments,
          failedStkLogs: failedStkRes.results || [],
          adminAuditLogs: auditRes.results || [],
          ads,
          events,
          pricing,
          nowIso: nowUtcIso(),
        });
        const waivers = await env.DB.prepare("SELECT k FROM kv_store WHERE k LIKE 'import_waiver:%'").all<{ k: string }>();
        const waived = new Set(waivers.results.map((row) => row.k));
        for (const vendor of summary.vendors) vendor.import_limit_waived = waived.has(importWaiverKey(vendor.uid));
        return json(summary);
      }

      // ---------- Canonical WebP Media Upload & R2 Serving ----------
      if (pathname === '/api/media/upload' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        const dataUrl = String(body.data_url || '').trim();
        const m = dataUrl.match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/i);
        if (!m) {
          return json({ error: 'Upload a compressed WebP or JPEG data URL (under 80KB).' }, 400);
        }
        const mimeType = m[1].toLowerCase();
        const binStr = atob(m[2]);
        if (binStr.length > 105 * 1024) {
          return json({ error: 'Media exceeds 80KB WebP target. Please compress before upload.' }, 413);
        }
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i += 1) bytes[i] = binStr.charCodeAt(i);
        const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
        const contentHash = Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
        const requestedCanon = String(body.canonical_id || '').trim().slice(0, 120);
        const canonicalId = requestedCanon || `hash_${contentHash.slice(0, 24)}`;

        const existingByHash = await env.DB
          .prepare('SELECT media_id, canonical_id, content_hash, r2_key, mime_type, size_bytes FROM canonical_media WHERE content_hash = ? LIMIT 1')
          .bind(contentHash)
          .first<{ media_id: string; canonical_id: string; content_hash: string; r2_key: string; mime_type: string; size_bytes: number }>();
        const activePolicies = await getPolicies(env.DB);
        const preferredMode = activePolicies.storage_mode === 'cloudflare_r2' ? 'cloudflare_r2' : 'd1_inline_webp';
        if (existingByHash) {
          return json({
            ok: true,
            deduplicated: true,
            storage_adapter: preferredMode,
            media_id: existingByHash.media_id,
            canonical_id: existingByHash.canonical_id,
            url: `/api/media/${encodeURIComponent(existingByHash.canonical_id)}`,
            size_bytes: existingByHash.size_bytes,
          });
        }

        const mediaId = `med_${randomHex(6)}`;
        const r2Key = `media/${canonicalId}.webp`;
        let inlineFallback: string | null = null;
        let usedAdapter: 'd1_inline_webp' | 'cloudflare_r2' = 'd1_inline_webp';
        if (preferredMode === 'cloudflare_r2' && env.VAULT_R2 && typeof env.VAULT_R2.put === 'function') {
          await env.VAULT_R2.put(r2Key, bytes, { httpMetadata: { contentType: mimeType } });
          usedAdapter = 'cloudflare_r2';
        } else {
          inlineFallback = m[2];
          usedAdapter = 'd1_inline_webp';
        }
        await env.DB
          .prepare(
            'INSERT OR REPLACE INTO canonical_media (media_id, canonical_id, content_hash, r2_key, mime_type, width, height, size_bytes, inline_fallback, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(
            mediaId,
            canonicalId,
            contentHash,
            r2Key,
            mimeType,
            Math.max(0, Math.round(Number(body.width || 0))),
            Math.max(0, Math.round(Number(body.height || 0))),
            bytes.length,
            inlineFallback,
            user.uid,
            nowUtcIso()
          )
          .run();

        return json({
          ok: true,
          deduplicated: false,
          storage_adapter: usedAdapter,
          media_id: mediaId,
          canonical_id: canonicalId,
          url: `/api/media/${encodeURIComponent(canonicalId)}`,
          size_bytes: bytes.length,
        });
      }

      if (pathname.startsWith('/api/media/') && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const rawParam = decodeURIComponent(pathname.slice('/api/media/'.length)).trim();
        if (!rawParam) return json({ error: 'Not found' }, 404);
        const row = await env.DB
          .prepare('SELECT r2_key, mime_type, inline_fallback FROM canonical_media WHERE canonical_id = ? OR media_id = ? LIMIT 1')
          .bind(rawParam, rawParam)
          .first<{ r2_key: string; mime_type: string; inline_fallback: string | null }>();
        if (!row) return json({ error: 'Media not found' }, 404);

        const headers = {
          'Content-Type': row.mime_type || 'image/webp',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'Access-Control-Allow-Origin': '*',
        };
        if (env.VAULT_R2 && typeof env.VAULT_R2.get === 'function') {
          const obj = await env.VAULT_R2.get(row.r2_key);
          if (obj && obj.body) {
            return new Response(obj.body as unknown as BodyInit, { status: 200, headers });
          }
        }
        if (row.inline_fallback) {
          const bin = atob(row.inline_fallback);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
          return new Response(bytes, { status: 200, headers });
        }
        return json({ error: 'Media binary unavailable' }, 404);
      }

      // ---------- Business Double-Entry ERP, Fixed Assets & Affiliate ROI ----------
      if (pathname === '/api/business/erp/summary' && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        const periodYm = /^\d{4}-\d{2}$/.test(String(url.searchParams.get('period_ym') || ''))
          ? String(url.searchParams.get('period_ym'))
          : todayIso(env).slice(0, 7);

        const [state, entitlements] = await Promise.all([
          // Nothing in this summary is computed from the product list.
          loadVendorStateForReport(env.DB, user.uid, { products: false }),
          computeVendorEntitlementsEdge(env.DB, user),
        ]);
        const prof = parseVendorProfile(user.vendor_profile);
        await backfillBusinessErpIfEmptyEdge(env.DB, user, state);
        const { coa: loadedCoa, system_roles: systemRoles } = await loadBusinessCoaWithRoles(
          env.DB,
          user.uid,
          prof?.business_type
        );
        const coa = loadedCoa as CoaAccount[];

        const [balRes, assetRes, jRes] = await Promise.all([
          env.DB
            .prepare(
              `SELECT
                 business_id,
                 account_code,
                 period_ym,
                 CASE
                   WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                   THEN ROUND(COALESCE(debit_total_minor, 0) / 100.0, 2)
                   ELSE COALESCE(debit_total, 0)
                 END AS debit_total,
                 CASE
                   WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                   THEN ROUND(COALESCE(credit_total_minor, 0) / 100.0, 2)
                   ELSE COALESCE(credit_total, 0)
                 END AS credit_total,
                 CASE
                   WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                   THEN ROUND(COALESCE(net_balance_minor, 0) / 100.0, 2)
                   ELSE COALESCE(net_balance, 0)
                 END AS net_balance,
                 CASE
                   WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                   THEN COALESCE(debit_total_minor, 0)
                   ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER)
                 END AS debit_total_minor,
                 CASE
                   WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                   THEN COALESCE(credit_total_minor, 0)
                   ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER)
                 END AS credit_total_minor,
                 CASE
                   WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
                   THEN COALESCE(net_balance_minor, 0)
                   ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER)
                 END AS net_balance_minor,
                 updated_at
               FROM account_balances
               WHERE business_id = ?`
            )
            .bind(user.uid)
            .all<AccountBalanceRollup>(),
          env.DB
            .prepare('SELECT * FROM fixed_assets WHERE business_id = ? ORDER BY created_at DESC')
            .bind(user.uid)
            .all<FixedAssetRecord>(),
          env.DB
            .prepare('SELECT * FROM journal_entries WHERE business_id = ? ORDER BY entry_date DESC, created_at DESC LIMIT 40')
            .bind(user.uid)
            .all<JournalEntryRecord>(),
        ]);

        const balances = balRes.results || [];
        const taxRegime = state.etims_config?.tax_regime || prof?.tax_regime || 'vat_registered';
        const statements = buildStatementsFromBalances({
          coa,
          balances,
          periodYm,
          taxRegime,
          systemRoles,
        });
        const starterTaste = computeStarterTasteSummary({
          sales: state.sales || [],
          restocks: state.restocks || [],
          statements,
          nowIso: nowUtcIso(),
        });
        const verticalKpis = computeVerticalSpecificKpis({
          businessType: prof?.business_type,
          skus: state.skus || [],
          sales: state.sales || [],
          restocks: state.restocks || [],
          dispatches: state.dispatches || [],
          statements,
        });
        const eclAging = computeDeniEclAging(state.sales || [], nowUtcIso());
        const avgDailyRev = starterTaste.rolling_7d_revenue_kes / 7;
        const avgDailyOut = Math.max(starterTaste.rolling_7d_cash_out_kes / 7, starterTaste.monthly_fixed_overhead_kes / 30);
        const runway90d = computeCashRunwayForecast({
          startingCashKes: statements.cash_flow.closing_cash_and_mpesa_kes,
          avgDailyRevenueKes: avgDailyRev,
          avgDailyOutflowKes: avgDailyOut,
          monthlyBreakEvenTargetKes: starterTaste.monthly_break_even_revenue_kes,
        });

        return json({
          ok: true,
          period_ym: periodYm,
          business_type: normalizeBusinessVerticalId(prof?.business_type),
          access_level: entitlements.feature_gates.erp_tier_access || 'preview',
          coa,
          system_roles: systemRoles,
          balances,
          starter_taste: starterTaste,
          statements,
          vertical_kpis: verticalKpis,
          ecl_aging: eclAging,
          fixed_assets: assetRes.results || [],
          runway_90d: runway90d,
          recent_journals: jRes.results || [],
        });
      }

      if (pathname === '/api/business/erp/manual-journal' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        await requireLegacyPermission(request, env, 'ledger.post');
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const entitlements = await computeVendorEntitlementsEdge(env.DB, user);
        const level = entitlements.feature_gates.erp_tier_access || 'preview';
        if (level === 'preview' || level === 'starter_taste') {
          return json({ error: 'Upgrade to Growth or Business to post double-entry journals.', code: 'quota_exceeded' }, 402);
        }
        const prof = parseVendorProfile(user.vendor_profile);
        const coa = await ensureBusinessCoaSeededEdge(env.DB, user.uid, prof?.business_type);
        const entryDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.entry_date || ''))
          ? String(body.entry_date)
          : todayIso(env);
        const sourceType =
          body.source_type === 'PAYROLL' ||
          body.source_type === 'EXPENSE' ||
          body.source_type === 'FX_REVAL'
            ? body.source_type
            : 'MANUAL';
        const memo = String(body.memo || 'Manual accounting journal').trim().slice(0, 200);
        const currency = (['KES', 'USD', 'EUR', 'UGX', 'TZS'].includes(String(body.currency || 'KES'))
          ? String(body.currency)
          : 'KES') as ErpCurrencyCode;
        const fxRate = Number(body.fx_rate || DEFAULT_FX_RATES_TO_KES[currency] || 1);
        const linesRaw = Array.isArray(body.lines) ? (body.lines as JournalLineInput[]) : [];

        let entry: JournalEntryRecord;
        try {
          entry = buildBalancedJournalEntry({
            id: `j_man_${Date.now().toString(36)}_${randomHex(4)}`,
            business_id: user.uid,
            entry_date: entryDate,
            source_type: sourceType,
            memo,
            currency,
            fx_rate: fxRate,
            created_by: user.username,
            lines: linesRaw,
          });
        } catch (err) {
          return json({ error: err instanceof Error ? err.message : 'Journal entry is not balanced.' }, 400);
        }
        await postBalancedJournalEdge(env.DB, entry, coa);
        return json({ ok: true, entry });
      }

      if (pathname === '/api/business/erp/assets' && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        await requireLegacyPermission(request, env, 'reports.view');
        const { user } = await requireSession(request, env);
        const rows = await env.DB
          .prepare('SELECT * FROM fixed_assets WHERE business_id = ? ORDER BY created_at DESC')
          .bind(user.uid)
          .all<FixedAssetRecord>();
        return json({ ok: true, assets: rows.results || [] });
      }

      if (pathname === '/api/business/erp/assets' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        await requireLegacyPermission(request, env, 'ledger.post');
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const entitlements = await computeVendorEntitlementsEdge(env.DB, user);
        if (entitlements.feature_gates.erp_tier_access !== 'enterprise_actuarial') {
          return json({ error: 'Fixed Asset Register requires Business or Enterprise tier.', code: 'quota_exceeded' }, 402);
        }
        const name = String(body.name || '').trim().slice(0, 80);
        const assetCat = String(body.asset_category || 'Equipment').trim().slice(0, 48);
        const purchaseDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.purchase_date || ''))
          ? String(body.purchase_date)
          : todayIso(env);
        const costKes = Math.max(0, Number(body.cost_kes || 0));
        const salvageKes = Math.max(0, Math.min(costKes, Number(body.salvage_value_kes || 0)));
        const lifeMonths = Math.max(1, Math.min(360, Math.round(Number(body.useful_life_months || 36))));
        if (!name || costKes <= 0) return json({ error: 'Asset name and positive cost are required' }, 400);

        await assertAccountingPeriodOpenEdge(env.DB, user.uid, periodYmFromDate(purchaseDate));
        const stamp = nowUtcIso();
        const asset: FixedAssetRecord = {
          id: `ast_${Date.now().toString(36)}_${randomHex(4)}`,
          business_id: user.uid,
          name,
          asset_category: assetCat,
          purchase_date: purchaseDate,
          cost_kes: costKes,
          salvage_value_kes: salvageKes,
          useful_life_months: lifeMonths,
          accumulated_dep_kes: 0,
          status: 'ACTIVE',
          created_at: stamp,
          updated_at: stamp,
        };
        await env.DB
          .prepare(
            'INSERT INTO fixed_assets (id, business_id, name, asset_category, purchase_date, cost_kes, salvage_value_kes, useful_life_months, accumulated_dep_kes, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)'
          )
          .bind(asset.id, asset.business_id, asset.name, asset.asset_category, asset.purchase_date, asset.cost_kes, asset.salvage_value_kes, asset.useful_life_months, asset.status, stamp, stamp)
          .run();

        const prof = parseVendorProfile(user.vendor_profile);
        const { coa: loadedCoa, system_roles: assetRoles } = await loadBusinessCoaWithRoles(
          env.DB,
          user.uid,
          prof?.business_type
        );
        const coa = loadedCoa as CoaAccount[];
        const fixedAssetsAcct = resolveAccountCodeByRole(assetRoles, 'fixed_assets', coa);
        const fundingAcct =
          body.funding_account === '1010'
            ? resolveAccountCodeByRole(assetRoles, 'cash', coa)
            : body.funding_account === '3010'
              ? resolveAccountCodeByRole(assetRoles, 'capital', coa)
              : resolveAccountCodeByRole(assetRoles, 'bank', coa);
        const capJournal = buildBalancedJournalEntry({
          id: `j_cap_${asset.id}`,
          business_id: user.uid,
          entry_date: purchaseDate,
          source_type: 'MANUAL',
          source_id: asset.id,
          memo: `Fixed Asset Acquired · ${name}`,
          created_by: user.username,
          lines: [
            { account_code: fixedAssetsAcct, debit_kes: costKes, credit_kes: 0, line_memo: assetCat },
            { account_code: fundingAcct, debit_kes: 0, credit_kes: costKes, line_memo: 'Asset purchase funding' },
          ],
        });
        await postBalancedJournalEdge(env.DB, capJournal, coa);
        return json({ ok: true, asset });
      }

      if (pathname === '/api/business/erp/depreciate' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        await requireLegacyPermission(request, env, 'ledger.post');
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const entitlements = await computeVendorEntitlementsEdge(env.DB, user);
        if (entitlements.feature_gates.erp_tier_access !== 'enterprise_actuarial') {
          return json({ error: 'Fixed Asset Depreciation runs require Business or Enterprise tier.', code: 'quota_exceeded' }, 402);
        }
        const periodYm = /^\d{4}-\d{2}$/.test(String(body.period_ym || ''))
          ? String(body.period_ym)
          : todayIso(env).slice(0, 7);
        const periodGuard = await createAccountingPeriodGuard(
          env.DB as unknown as Env['DB'],
          user.uid,
          [periodYm]
        );
        // Preserve the legacy route's early closed-period rejection and error
        // mapping while reusing this request-scoped snapshot for every asset below.
        try {
          await periodGuard.assertOpen(periodYm);
        } catch (err) {
          if (err instanceof GuardError || err instanceof JournalPostingError) {
            throw new EdgeApiError(err.status, err.message, err.code);
          }
          throw err;
        }
        const prof = parseVendorProfile(user.vendor_profile);
        const coa = await ensureBusinessCoaSeededEdge(env.DB, user.uid, prof?.business_type);
        const assetsRes = await env.DB
          .prepare("SELECT * FROM fixed_assets WHERE business_id = ? AND status = 'ACTIVE'")
          .bind(user.uid)
          .all<FixedAssetRecord>();
        const stamp = nowUtcIso();
        const depreciationCandidates: Array<{
          asset: FixedAssetRecord;
          entry: JournalEntryRecord;
          monthlyDepKes: number;
          nextAccumulatedDepKes: number;
          nextStatus: 'ACTIVE' | 'FULLY_DEPRECIATED';
        }> = [];
        for (const asset of assetsRes.results || []) {
          if (asset.last_depreciated_ym === periodYm) continue;
          const { entry, monthlyDepKes } = buildJournalForDepreciation({
            journalId: `j_dep_${asset.id}_${periodYm}`,
            businessId: user.uid,
            entryDate: `${periodYm}-28`,
            asset,
            createdBy: user.username,
            coa,
          });
          if (!entry || monthlyDepKes <= 0) continue;
          const nextAccumulatedDepKes =
            Math.round((asset.accumulated_dep_kes + monthlyDepKes) * 100) / 100;
          depreciationCandidates.push({
            asset,
            entry,
            monthlyDepKes,
            nextAccumulatedDepKes,
            nextStatus:
              nextAccumulatedDepKes >= asset.cost_kes - asset.salvage_value_kes - 0.05
                ? 'FULLY_DEPRECIATED'
                : 'ACTIVE',
          });
        }

        // Keep a fresh journal idempotency read immediately before each post: a
        // stale batch snapshot could miss a concurrent posting and double-increment
        // account_balances. The accounting-period snapshot is safe to reuse.
        let postedCount = 0;
        let totalDepKes = 0;
        for (const candidate of depreciationCandidates) {
          await postBalancedJournalEdge(env.DB, candidate.entry, coa, periodGuard);

          await env.DB
            .prepare('UPDATE fixed_assets SET accumulated_dep_kes = ?, last_depreciated_ym = ?, status = ?, updated_at = ? WHERE id = ? AND business_id = ?')
            .bind(
              candidate.nextAccumulatedDepKes,
              periodYm,
              candidate.nextStatus,
              stamp,
              candidate.asset.id,
              user.uid
            )
            .run();
          postedCount += 1;
          totalDepKes += candidate.monthlyDepKes;
        }
        return json({ ok: true, period_ym: periodYm, posted_count: postedCount, total_depreciation_kes: Math.round(totalDepKes * 100) / 100 });
      }

      if (pathname === '/api/business/erp/affiliate-roi' && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        const prof = parseVendorProfile(user.vendor_profile);
        const [attrRes, ordRes] = await Promise.all([
          env.DB
            .prepare('SELECT * FROM affiliate_attributions WHERE business_id = ? ORDER BY created_at DESC LIMIT 200')
            .bind(user.uid)
            .all<AffiliateAttributionRecord>(),
          env.DB
            .prepare('SELECT * FROM marketplace_orders WHERE business_id = ? ORDER BY created_at DESC LIMIT 100')
            .bind(user.uid)
            .all<MarketplaceOrder & { items_json?: string }>(),
        ]);
        const attributions = attrRes.results || [];
        const orders: MarketplaceOrder[] = (ordRes.results || []).map((o) =>
          omitCallbackTokenHash({
            ...o,
            items: o.items_json ? (JSON.parse(o.items_json) as MarketplaceOrder['items']) : [],
          })
        );
        const redeemed = attributions.filter((a) => a.status === 'REDEEMED_AND_PAID');
        const attributedGmv = Math.round(redeemed.reduce((s, a) => s + Number(a.order_total_kes || 0), 0) * 100) / 100;
        const totalComm = Math.round(redeemed.reduce((s, a) => s + Number(a.commission_amount_kes || 0), 0) * 100) / 100;
        const unbilled = Math.round(redeemed.filter((a) => !a.billed_invoice_id).reduce((s, a) => s + Number(a.commission_amount_kes || 0), 0) * 100) / 100;
        return json({
          ok: true,
          affiliate_opt_in: Boolean(prof?.affiliate_opt_in),
          affiliate_commission_rate: Math.max(0, Number(prof?.affiliate_commission_rate ?? (prof?.affiliate_opt_in ? 5 : 0))),
          store_slug: prof?.store_slug || normalizeStoreSlug(undefined, prof?.shop_name || user.username, user.uid),
          summary: {
            total_claims_and_orders: attributions.length,
            redeemed_and_paid_count: redeemed.length,
            attributed_gmv_kes: attributedGmv,
            total_commission_owed_kes: totalComm,
            unbilled_commission_kes: unbilled,
            estimated_roi_multiple: totalComm > 0 ? Math.round((attributedGmv / totalComm) * 10) / 10 : 0,
          },
          attributions,
          orders,
        });
      }

      // ---------- Multi-Vendor E-Commerce Mall, Store Mini-Pages & Affiliate Claims ----------
      if (pathname === '/api/marketplace/storefront' && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const param = (name: string) => (url.searchParams.get(name) || '').trim().slice(0, 80);
        const [vendorRowsRes, listingRows, ads, facets] = await Promise.all([
          env.DB
            .prepare("SELECT uid, username, vendor_profile FROM users WHERE pending = 0 AND approved != 0 AND role = 'vendor'")
            .all<{ uid: string; username: string; vendor_profile: string | null }>(),
          shelfListingRows<VendorListingRow>(
            env,
            { department: param('department'), category: param('shelf'), brand: param('brand') },
            400
          ),
          listAllAdsEdge(env.DB),
          mallFacets(env),
        ]);
        const vendors = (vendorRowsRes.results || []).map((v) => ({
          uid: v.uid,
          username: v.username,
          profile: parseVendorProfile(v.vendor_profile),
          hasDarajaStk: false,
        }));
        const listings: VendorListing[] = listingRows.map((r) => {
          let customFields: Record<string, string> | undefined;
          try {
            customFields = r.custom_fields ? (JSON.parse(r.custom_fields) as Record<string, string>) : undefined;
          } catch {
            customFields = undefined;
          }
          return {
            id: r.id,
            vendor_uid: r.vendor_uid,
            vendor_username: r.vendor_username,
            vendor_icon: r.vendor_icon || undefined,
            business_type: r.business_type || undefined,
            verified_b2b_supplier: Boolean(r.verified_b2b_supplier),
            shop_name: r.shop_name,
            county: r.county,
            town: r.town,
            exact_location: r.exact_location,
            contact_info: r.contact_info || undefined,
            allow_message: Boolean(r.allow_message),
            product: r.product,
            brand: r.brand || undefined,
            barcode: r.barcode || undefined,
            canonical_key: r.canonical_key || undefined,
            specs: r.specs || undefined,
            item_mode: r.item_mode || undefined,
            custom_fields: customFields,
            image_url: r.image_url || undefined,
            category: r.category,
            unit: r.unit,
            price: Number(r.price || 0),
            ...(typeof r.promo_price === 'number' && r.promo_price > 0 && r.promo_price < Number(r.price || 0)
              ? { promo_price: Number(r.promo_price) }
              : {}),
            ...(r.promo_label ? { promo_label: r.promo_label } : {}),
            ...(typeof r.promo_discount_pct === 'number' && r.promo_discount_pct > 0
              ? { promo_discount_pct: Number(r.promo_discount_pct) }
              : {}),
            ...(r.promo_ends_at ? { promo_ends_at: r.promo_ends_at } : {}),
            units_remaining: Number(r.units_remaining || 0),
            ...(r.has_safety_buffer ? { has_safety_buffer: true } : {}),
            initial_stock: r.initial_stock ?? undefined,
            stock_display_mode: r.stock_display_mode === 'relative' ? 'relative' : 'exact',
            updated: r.updated,
          };
        });
        const liveAds = sortLiveAds(ads.filter((a) => isAdLive(a)));
        const publishedListings = await attachShelfCategories(env, await applyCommercePublishFilterToListings(env.DB, listings));
        const directory = buildStorefrontDirectoryAndDeals({
          vendors,
          listings: publishedListings,
          ads: liveAds,
          q: url.searchParams.get('q') || undefined,
          category: url.searchParams.get('category') || undefined,
          county: url.searchParams.get('county') || undefined,
          town: url.searchParams.get('town') || undefined,
          dealsOnly: url.searchParams.get('deals_only') === '1',
        });
        return json({ ok: true, ...directory, facets });
      }

      if (pathname.startsWith('/api/marketplace/store/') && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const slug = decodeURIComponent(pathname.slice('/api/marketplace/store/'.length)).trim().toLowerCase();
        const [vendorRowsRes, listingsRes, ads] = await Promise.all([
          env.DB
            .prepare("SELECT uid, username, vendor_profile FROM users WHERE pending = 0 AND approved != 0 AND role = 'vendor'")
            .all<{ uid: string; username: string; vendor_profile: string | null }>(),
          env.DB.prepare('SELECT * FROM vendor_listings ORDER BY updated DESC LIMIT 500').all<VendorListingRow>(),
          listAllAdsEdge(env.DB),
        ]);
        const vendors = (vendorRowsRes.results || []).map((v) => ({
          uid: v.uid,
          username: v.username,
          profile: parseVendorProfile(v.vendor_profile),
        }));
        const listings: VendorListing[] = (listingsRes.results || []).map((r) => {
          let customFields: Record<string, string> | undefined;
          try {
            customFields = r.custom_fields ? (JSON.parse(r.custom_fields) as Record<string, string>) : undefined;
          } catch {
            customFields = undefined;
          }
          return {
            id: r.id,
            vendor_uid: r.vendor_uid,
            vendor_username: r.vendor_username,
            vendor_icon: r.vendor_icon || undefined,
            business_type: r.business_type || undefined,
            verified_b2b_supplier: Boolean(r.verified_b2b_supplier),
            shop_name: r.shop_name,
            county: r.county,
            town: r.town,
            exact_location: r.exact_location,
            contact_info: r.contact_info || undefined,
            allow_message: Boolean(r.allow_message),
            product: r.product,
            brand: r.brand || undefined,
            barcode: r.barcode || undefined,
            canonical_key: r.canonical_key || undefined,
            specs: r.specs || undefined,
            item_mode: r.item_mode || undefined,
            custom_fields: customFields,
            image_url: r.image_url || undefined,
            category: r.category,
            unit: r.unit,
            price: Number(r.price || 0),
            ...(typeof r.promo_price === 'number' && r.promo_price > 0 && r.promo_price < Number(r.price || 0)
              ? { promo_price: Number(r.promo_price) }
              : {}),
            ...(r.promo_label ? { promo_label: r.promo_label } : {}),
            ...(typeof r.promo_discount_pct === 'number' && r.promo_discount_pct > 0
              ? { promo_discount_pct: Number(r.promo_discount_pct) }
              : {}),
            ...(r.promo_ends_at ? { promo_ends_at: r.promo_ends_at } : {}),
            units_remaining: Number(r.units_remaining || 0),
            ...(r.has_safety_buffer ? { has_safety_buffer: true } : {}),
            initial_stock: r.initial_stock ?? undefined,
            stock_display_mode: r.stock_display_mode === 'relative' ? 'relative' : 'exact',
            updated: r.updated,
          };
        });
        const publishedListings = await attachShelfCategories(env, await applyCommercePublishFilterToListings(env.DB, listings));
        const dir = buildStorefrontDirectoryAndDeals({
          vendors,
          listings: publishedListings,
          ads: sortLiveAds(ads.filter((a) => isAdLive(a))),
        });
        const store =
          dir.stores.find((s) => s.store_slug.toLowerCase() === slug) ||
          dir.stores.find((s) => s.business_id.toLowerCase() === slug) ||
          null;
        if (!store) return json({ error: 'Store mini-page not found' }, 404);
        const storeListings = dir.listings.filter((l) => l.vendor_uid === store.business_id);
        const storeAds = dir.ads.filter((a) => a.owner_uid === store.business_id);
        return json({ ok: true, store, listings: storeListings, ads: storeAds });
      }

      if (pathname === '/api/marketplace/orders' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const identity = validateShopperIdentity(body.shopper_name, body.shopper_phone);
        if (!identity.ok) return json({ error: identity.error }, 400);
        const shopperName = identity.name;
        const shopperPhone = identity.phone;
        const fulfillmentMode: MarketplaceFulfillmentMode =
          body.fulfillment_mode === 'LOCAL_DELIVERY' ? 'LOCAL_DELIVERY' : 'CLICK_COLLECT';
        const paymentMethod: MarketplaceOrderPaymentMethod =
          body.payment_method === 'VENDOR_MPESA_STK' ? 'VENDOR_MPESA_STK' : 'CASH_ON_PICKUP_DELIVERY';
        const deliveryAddress = String(body.delivery_address || '').trim().slice(0, 160) || undefined;
        const sourceSurface = String(body.source_surface || 'shop_subdomain').trim().slice(0, 40);
        const referralTag = String(body.referral_tag || '').trim().slice(0, 60) || undefined;
        const groups = Array.isArray(body.groups)
          ? (body.groups as Array<{ business_id: string; items: Array<{ sku_id: string; qty: number }> }>)
          : [];
        if (!groups.length) return json({ error: 'Cart is empty.' }, 400);

        const parentCheckoutId = `chk_${Date.now().toString(36)}_${randomHex(4)}`;
        const stamp = nowUtcIso();
        const createdOrders: MarketplaceOrder[] = [];
        const darajaKek = await resolveWorkerDarajaKekSecret(env);

        // A multi-vendor checkout needs one user and one vendor-state snapshot per
        // distinct vendor, not two sequential reads for every checkout group.
        const checkoutBusinessIds = [...new Set(
          groups
            .map((grp) => String(grp.business_id || '').trim())
            .filter((bizUid) => Boolean(bizUid))
        )];
        const checkoutUsers = new Map<string, DbUserRow>();
        const checkoutStates = new Map<string, VendorStateDoc>();
        for (let offset = 0; offset < checkoutBusinessIds.length; offset += 80) {
          const chunk = checkoutBusinessIds.slice(offset, offset + 80);
          const placeholders = chunk.map(() => '?').join(', ');
          const [usersRes, statesRes] = await Promise.all([
            env.DB.prepare(
              `SELECT uid, username, vendor_profile FROM users
               WHERE pending = 0 AND uid IN (${placeholders})`
            )
              .bind(...chunk)
              .all<DbUserRow>(),
            env.DB.prepare(
              `SELECT uid, payload FROM vendor_states WHERE uid IN (${placeholders})`
            )
              .bind(...chunk)
              .all<{ uid: string; payload: string }>(),
          ]);
          for (const row of usersRes.results || []) checkoutUsers.set(row.uid, row);
          for (const row of statesRes.results || []) {
            checkoutStates.set(row.uid, parseVendorStateDoc(row.payload));
          }
        }

        // Row-store vendors: one read each, for just the products in the cart.
        for (const [bizUid, vState] of checkoutStates) {
          if (!vState.rows_store) continue;
          const productIds = groups
            .filter((grp) => String(grp.business_id || '').trim() === bizUid && Array.isArray(grp.items))
            .flatMap((grp) => grp.items.map((item) => String(item?.sku_id || '').trim()))
            .filter(Boolean);
          hydrateSaleRows(vState, await readSaleContext(env.DB, bizUid, { productIds }));
        }

        for (const grp of groups) {
          const bizUid = String(grp.business_id || '').trim();
          if (!bizUid || !Array.isArray(grp.items) || !grp.items.length) continue;
          const vUser = checkoutUsers.get(bizUid);
          if (!vUser) continue;
          const vState = checkoutStates.get(bizUid) || emptyVendorStateDoc();
          const vProf = parseVendorProfile(vUser.vendor_profile);
          const slug = vProf?.store_slug || normalizeStoreSlug(undefined, vProf?.shop_name || vUser.username, vUser.uid);

          const { order, attribution } = buildVendorOrderFromCatalog({
            businessId: vUser.uid,
            shopName: vProf?.shop_name || vUser.username,
            storeSlug: slug,
            vendorProfile: vProf,
            skus: vState.skus || [],
            requestedItems: grp.items,
            shopperName,
            shopperPhone,
            fulfillmentMode,
            deliveryAddress,
            paymentMethod,
            sourceSurface,
            referralTag,
            parentCheckoutId,
            nowIso: stamp,
          });
          const buyerBizId =
            typeof body.buyer_business_id === 'string' && body.buyer_business_id.trim()
              ? body.buyer_business_id.trim().slice(0, 80)
              : undefined;
          if (buyerBizId && !order.referral_tag) {
            order.referral_tag = `b2b:${buyerBizId}`;
          }

          // Zero-Custody Direct Vendor STK Push if vendor Daraja is enabled & buyer picked VENDOR_MPESA_STK
          if (paymentMethod === 'VENDOR_MPESA_STK' && vState.daraja_config?.enabled && vState.daraja_secrets_enc) {
            const secrets = decryptDarajaSecrets(vState.daraja_secrets_enc, darajaKek, {
              requireExplicitKek: strictSecrets,
            });
            const stkPhone = normalizeDarajaPhone(shopperPhone);
            const baseUrl = resolveWorkerBaseUrl(request);
            // F-07: Safaricom cannot sign callbacks, so direct STK only works in
            // token callback mode; otherwise the order stays on the pending path.
            const stkJnHmacMode = sanitizeWebhookAuthMode(vState.daraja_config.auth_mode) === 'hmac';
            if (!stkJnHmacMode && stkPhone && secrets?.consumer_key && secrets?.consumer_secret && secrets?.passkey && baseUrl) {
              let webhookToken = vState.daraja_config.webhook_token || '';
              if (!webhookToken) {
                webhookToken = randomHex(16);
                await mutateVendorStateEdge(env.DB, vUser.uid, (s) => {
                  if (!s.daraja_config || s.daraja_config.webhook_token) {
                    return { changed: false, result: undefined };
                  }
                  s.daraja_config.webhook_token = webhookToken;
                  return { changed: true, result: undefined };
                }, undefined, NO_ROWS);
              }
              await kvSet(env.DB, `daraja_wh:${webhookToken}`, vUser.uid, WEBHOOK_TOKEN_TTL_SECONDS);

              const cbToken = generateCallbackToken();
              const cbHash = hashCallbackToken(cbToken);
              const baseCbUrl =
                vState.daraja_config.callback_url && /^https?:\/\//i.test(vState.daraja_config.callback_url)
                  ? vState.daraja_config.callback_url
                  : `${baseUrl.replace(/\/+$/, '')}/api/mpesa/shop-callback/${encodeURIComponent(webhookToken)}`;
              const stk = await initiateTenantStkPush({
                uid: vUser.uid,
                env: vState.daraja_config.env,
                shortcode: vState.daraja_config.shortcode,
                storeShortcode: vState.daraja_config.store_shortcode,
                shortcodeType: vState.daraja_config.shortcode_type,
                consumerKey: secrets.consumer_key,
                consumerSecret: secrets.consumer_secret,
                passkey: secrets.passkey,
                phone: stkPhone,
                amount: Math.max(1, Math.round(order.total_kes)),
                callbackUrl: appendCallbackTokenToUrl(baseCbUrl, cbToken),
                accountReference: order.order_code,
                transactionDesc: `Order ${order.order_code}`,
              }).catch(() => null);
              if (stk?.checkoutRequestId) {
                order.vendor_mpesa_ref = stk.checkoutRequestId;
                order.callback_token_hash = cbHash;
              }
            }
          }

          await env.DB
            .prepare(
              'INSERT INTO marketplace_orders (id, order_code, parent_checkout_id, business_id, shop_name, store_slug, shopper_hash, shopper_name, shopper_phone, fulfillment_mode, delivery_address, payment_method, payment_status, vendor_mpesa_ref, subtotal_kes, discount_kes, total_kes, items_json, status, source_surface, referral_tag, created_at, updated_at, callback_token_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            )
            .bind(
              order.id,
              order.order_code,
              order.parent_checkout_id || null,
              order.business_id,
              order.shop_name,
              order.store_slug,
              order.shopper_hash,
              order.shopper_name,
              order.shopper_phone,
              order.fulfillment_mode,
              order.delivery_address || null,
              order.payment_method,
              order.payment_status,
              order.vendor_mpesa_ref || null,
              order.subtotal_kes,
              order.discount_kes,
              order.total_kes,
              JSON.stringify(order.items),
              order.status,
              order.source_surface,
              order.referral_tag || null,
              stamp,
              stamp,
              order.callback_token_hash || null
            )
            .run();

          await env.DB
            .prepare(
              'INSERT INTO affiliate_attributions (id, code, code_type, shopper_hash, business_id, shop_name, sku_id, sku_name, discovery_timestamp, source_surface, referral_tag, discount_pct, discount_kes, order_total_kes, status, commission_rate_pct, commission_amount_kes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)'
            )
            .bind(
              attribution.id,
              attribution.code,
              attribution.code_type,
              attribution.shopper_hash,
              attribution.business_id,
              attribution.shop_name || null,
              attribution.sku_id || null,
              attribution.sku_name || null,
              attribution.discovery_timestamp,
              attribution.source_surface,
              attribution.referral_tag || null,
              attribution.discount_pct,
              attribution.discount_kes,
              attribution.order_total_kes,
              attribution.status,
              attribution.commission_rate_pct,
              stamp
            )
            .run();

          createdOrders.push(omitCallbackTokenHash(order));
        }

        if (!createdOrders.length) {
          return json({ error: 'Could not place order for selected store items.' }, 400);
        }
        return json({ ok: true, parent_checkout_id: parentCheckoutId, orders: createdOrders });
      }

      if (pathname === '/api/marketplace/claims' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const businessId = String(body.business_id || '').trim();
        if (!businessId) return json({ error: 'business_id is required' }, 400);
        const vUser = await env.DB
          .prepare('SELECT uid, username, vendor_profile FROM users WHERE uid = ?')
          .bind(businessId)
          .first<DbUserRow>();
        if (!vUser) return json({ error: 'Vendor store not found' }, 404);
        const vProf = parseVendorProfile(vUser.vendor_profile);
        const code = generateShortCode('CLM');
        const stamp = nowUtcIso();
        const shopperHash = hashShopperIdentifier(String(body.shopper_phone || body.shopper_name || randomHex(4)));
        const discPct = Math.max(0, Math.min(80, Number(body.discount_pct || 10)));
        const rate = vProf?.affiliate_opt_in
          ? Math.max(0, Math.min(35, Number(vProf.affiliate_commission_rate ?? 5)))
          : 0;
        const attr: AffiliateAttributionRecord = {
          id: `attr_${Date.now().toString(36)}_${randomHex(4)}`,
          code,
          code_type: 'VOUCHER_CLAIM',
          shopper_hash: shopperHash,
          business_id: vUser.uid,
          shop_name: vProf?.shop_name || vUser.username,
          sku_id: String(body.sku_id || '').trim() || undefined,
          sku_name: String(body.sku_name || '').trim() || undefined,
          promo_id: String(body.promo_id || '').trim() || undefined,
          promo_title: String(body.promo_title || 'In-Store Promo Voucher').trim().slice(0, 80),
          discovery_timestamp: stamp,
          source_surface: String(body.source_surface || 'shop_subdomain').slice(0, 40),
          referral_tag: String(body.referral_tag || '').trim().slice(0, 60) || undefined,
          discount_pct: discPct,
          discount_kes: Math.max(0, Number(body.discount_kes || 0)),
          order_total_kes: Math.max(0, Number(body.est_total_kes || 0)),
          status: 'CLAIMED',
          commission_rate_pct: rate,
          commission_amount_kes: 0,
          created_at: stamp,
        };
        await env.DB
          .prepare(
            'INSERT INTO affiliate_attributions (id, code, code_type, shopper_hash, business_id, shop_name, sku_id, sku_name, promo_id, promo_title, discovery_timestamp, source_surface, referral_tag, discount_pct, discount_kes, order_total_kes, status, commission_rate_pct, commission_amount_kes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)'
          )
          .bind(
            attr.id,
            attr.code,
            attr.code_type,
            attr.shopper_hash,
            attr.business_id,
            attr.shop_name || null,
            attr.sku_id || null,
            attr.sku_name || null,
            attr.promo_id || null,
            attr.promo_title || null,
            attr.discovery_timestamp,
            attr.source_surface,
            attr.referral_tag || null,
            attr.discount_pct,
            attr.discount_kes,
            attr.order_total_kes,
            attr.status,
            attr.commission_rate_pct,
            stamp
          )
          .run();
        return json({ ok: true, claim: attr });
      }

      if (pathname === '/api/business/orders' && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        const [ordRes, attrRes] = await Promise.all([
          env.DB
            .prepare('SELECT * FROM marketplace_orders WHERE business_id = ? ORDER BY created_at DESC LIMIT 120')
            .bind(user.uid)
            .all<MarketplaceOrder & { items_json?: string }>(),
          env.DB
            .prepare('SELECT * FROM affiliate_attributions WHERE business_id = ? ORDER BY created_at DESC LIMIT 120')
            .bind(user.uid)
            .all<AffiliateAttributionRecord>(),
        ]);
        const orders: MarketplaceOrder[] = (ordRes.results || []).map((o) =>
          omitCallbackTokenHash({
            ...o,
            items: o.items_json ? (JSON.parse(o.items_json) as MarketplaceOrder['items']) : [],
          })
        );
        const unreadNewCount = orders.filter((o) => o.status === 'NEW').length;
        return json({
          ok: true,
          orders,
          unread_new_count: unreadNewCount,
          attributions: attrRes.results || [],
        });
      }

      if (pathname === '/api/business/orders/status' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        await assertNotReadOnlyStaffEdge(env.DB, request, user, env);
        const orderCode = String(body.order_code || body.code || '').trim().toUpperCase();
        const status = [
          'NEW',
          'CONFIRMED',
          'READY',
          'DELIVERED',
          'REDEEMED_AND_PAID',
          'CANCELLED',
        ].includes(String(body.status || ''))
          ? String(body.status)
          : 'CONFIRMED';
        const stamp = nowUtcIso();
        await env.DB
          .prepare('UPDATE marketplace_orders SET status = ?, updated_at = ? WHERE order_code = ? AND business_id = ?')
          .bind(status, stamp, orderCode, user.uid)
          .run();
        // B2B safety guard: marking DELIVERED only enqueues buyer verification in Purchases -> Receive Stock;
        // it NEVER auto-increments stock, NEVER modifies WAC, and NEVER posts ERP journals.
        if (status === 'DELIVERED') {
          const ordRow = await env.DB
            .prepare('SELECT * FROM marketplace_orders WHERE order_code = ? AND business_id = ? LIMIT 1')
            .bind(orderCode, user.uid)
            .first<MarketplaceOrder & { items_json?: string }>();
          const buyerUid =
            ordRow?.referral_tag && ordRow.referral_tag.startsWith('b2b:')
              ? ordRow.referral_tag.slice(4).trim()
              : '';
          if (ordRow && buyerUid) {
            const ordItems = ordRow.items_json
              ? (JSON.parse(ordRow.items_json) as MarketplaceOrder['items'])
              : [];
            await mutateVendorStateEdge(env.DB, buyerUid, (bDoc) => {
              const orders = bDoc.b2b_restock_orders || [];
              const exIdx = orders.findIndex(
                (po) => po.linked_marketplace_order_code === orderCode || po.po_number === orderCode
              );
              if (exIdx >= 0) {
                if (orders[exIdx].status === 'ORDERED' || orders[exIdx].status === 'DISPATCHED') {
                  orders[exIdx] = {
                    ...orders[exIdx],
                    status: 'DELIVERED',
                    delivered_by_wholesaler_at: stamp,
                    updated_at: stamp,
                  };
                  bDoc.b2b_restock_orders = orders;
                  return { changed: true, result: null };
                }
                return { changed: false, result: null };
              }
              orders.unshift({
                id: `b2b_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 6)}`,
                po_number: orderCode,
                buyer_business_id: buyerUid,
                supplier_business_id: ordRow.business_id,
                supplier_name: ordRow.shop_name || user.username,
                linked_marketplace_order_code: orderCode,
                status: 'DELIVERED',
                payment_status: 'credit',
                delivered_by_wholesaler_at: stamp,
                total_ordered_kes: Number(ordRow.total_kes || 0),
                short_delivery_flagged: false,
                items: ordItems.map((it, idx) => ({
                  line_id: `ln_${idx + 1}_${crypto.randomUUID().slice(0, 4)}`,
                  sku_id: it.sku_id,
                  item_name: it.product_name,
                  category: 'Shopping',
                  unit: it.unit || 'unit(s)',
                  ordered_qty: Number(it.qty || 1),
                  unit_cost: Number(it.unit_price_kes || 0),
                })),
                created_at: ordRow.created_at || stamp,
                updated_at: stamp,
              });
              bDoc.b2b_restock_orders = orders.slice(0, 200);
              return { changed: true, result: null };
            }, undefined, NO_ROWS);
          }
        }
        return json({ ok: true, order_code: orderCode, status });
      }

      if (pathname === '/api/business/pos/redeem-code' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        const code = String(body.code || '').trim().toUpperCase();
        if (!code) return json({ error: 'Enter ORD-XXXX or CLM-XXXX code' }, 400);
        const [ord, attr] = await Promise.all([
          env.DB
            .prepare('SELECT * FROM marketplace_orders WHERE order_code = ? AND business_id = ? LIMIT 1')
            .bind(code, user.uid)
            .first<MarketplaceOrder & { items_json?: string }>(),
          env.DB
            .prepare('SELECT * FROM affiliate_attributions WHERE code = ? AND business_id = ? LIMIT 1')
            .bind(code, user.uid)
            .first<AffiliateAttributionRecord>(),
        ]);
        if (!ord && !attr) return json({ error: `Code "${code}" not found for this shop.` }, 404);
        if ((ord && ord.status === 'REDEEMED_AND_PAID') || (attr && attr.status === 'REDEEMED_AND_PAID')) {
          return json({ error: `Code "${code}" has already been redeemed and fiscalized.` }, 409);
        }
        const parsedOrd = ord
          ? omitCallbackTokenHash({
              ...ord,
              items: ord.items_json ? (JSON.parse(ord.items_json) as MarketplaceOrder['items']) : [],
            })
          : null;
        return json({
          ok: true,
          code,
          type: parsedOrd ? 'ORDER' : 'VOUCHER_CLAIM',
          order: parsedOrd,
          claim: attr || null,
          items_for_cart: parsedOrd ? parsedOrd.items : [],
          discount_pct: attr?.discount_pct || 0,
          discount_kes: attr?.discount_kes || 0,
        });
      }

      // ---------- Super-Admin Double-Entry SaaS Platform ERP ----------
      if (pathname === '/api/admin/erp/summary' && request.method === 'GET') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const periodYm = /^\d{4}-\d{2}$/.test(String(url.searchParams.get('period_ym') || ''))
          ? String(url.searchParams.get('period_ym'))
          : todayIso(env).slice(0, 7);

        const [subPayRes, mpesaRes, attrRes, expRes, vendorRowsRes, ovRes, snapRes, licRes, policies] = await Promise.all([
          env.DB.prepare('SELECT * FROM subscription_payments ORDER BY created_at DESC LIMIT 1000').all<SubscriptionPaymentRow>(),
          env.DB.prepare('SELECT * FROM mpesa_payments ORDER BY created DESC LIMIT 1000').all<MpesaPaymentRow>(),
          env.DB.prepare('SELECT * FROM affiliate_attributions ORDER BY created_at DESC LIMIT 1000').all<AffiliateAttributionRecord>(),
          env.DB.prepare('SELECT * FROM admin_saas_expenses ORDER BY expense_date DESC LIMIT 500').all<AdminSaasExpense>(),
          env.DB.prepare("SELECT uid, username, admin, approved, created, vendor_profile FROM users WHERE pending = 0 AND role = 'vendor'").all<Pick<DbUserRow, 'uid' | 'username' | 'admin' | 'approved' | 'created' | 'vendor_profile'>>(),
          env.DB.prepare('SELECT * FROM vendor_subscription_overrides').all<OverrideDbRow>(),
          env.DB.prepare('SELECT uid, sku_count, staff_count, manager_count, paid_until FROM vendor_quota_snapshot').all<{ uid: string; sku_count: number; staff_count: number; manager_count: number; paid_until: string | null }>(),
          env.DB.prepare('SELECT uid, tier_id, billing, expires_at_ms FROM business_licenses').all<{ uid: string; tier_id: string; billing: string; expires_at_ms: number }>(),
          getPolicies(env.DB),
        ]);

        const pricing = normalizePlatformPricing(policies.pricing, policies.updated);
        const ovByUid = new Map<string, VendorSubscriptionOverride>();
        for (const r of ovRes.results || []) ovByUid.set(r.uid, mapOverrideRow(r));
        const snapByUid = new Map<string, { sku_count: number; staff_count: number; manager_count: number; paid_until: string | null }>();
        for (const r of snapRes.results || []) snapByUid.set(r.uid, r);
        const licByUid = new Map<string, { tier_id: string; billing: string; expires_at_ms: number }>();
        for (const r of licRes.results || []) licByUid.set(r.uid, r);

        const vendorsInput: VendorUsageSummaryInput[] = (vendorRowsRes.results || []).map((u) => {
          const prof = parseVendorProfile(u.vendor_profile);
          const lic = licByUid.get(u.uid);
          const snap = snapByUid.get(u.uid);
          return {
            uid: u.uid,
            username: u.username,
            admin: Boolean(u.admin),
            approved: u.approved !== 0,
            created: u.created,
            vendorProfile: prof,
            storedTier: lic ? normalizeSubscriptionTierId(lic.tier_id) : 'free',
            billing: lic?.billing === 'annual' ? 'annual' : 'monthly',
            paidUntil: snap?.paid_until || (lic && lic.tier_id !== 'free' ? new Date(lic.expires_at_ms).toISOString() : null),
            skuCount: snap?.sku_count || 0,
            staffCount: snap?.staff_count || 0,
            managerCount: snap?.manager_count || 0,
            override: ovByUid.get(u.uid) || null,
          };
        });

        const mpesaPayments: MpesaPaymentRecord[] = (mpesaRes.results || []).map((p) => ({
          checkout_request_id: p.checkout_request_id,
          merchant_request_id: p.merchant_request_id || undefined,
          ad_id: p.ad_id,
          owner_uid: p.owner_uid,
          phone: p.phone,
          amount: Number(p.amount || 0),
          payment_purpose: (p.payment_purpose as StkPaymentPurpose) || 'AD_PROMOTION',
          status: p.status === 'completed' || p.status === 'failed' ? p.status : 'pending',
          mpesa_receipt: p.mpesa_receipt || undefined,
          created: p.created,
          updated: p.updated,
        }));

        const saasErp = buildAdminSaasErpSummary({
          periodYm,
          subscriptionPayments: (subPayRes.results || []).map(mapSubscriptionPaymentRow),
          mpesaPayments,
          attributions: attrRes.results || [],
          expenses: expRes.results || [],
          vendorsInput,
          pricing,
          nowIso: nowUtcIso(),
        });
        return json(saasErp);
      }

      if (pathname === '/api/admin/erp/expenses' && request.method === 'POST') {
        await ensureExtendedTables(env.DB);
        const { user } = await requireSession(request, env, body);
        if (!user.admin) return json({ error: 'Not allowed' }, 403);
        const categoryCode = body.category_code === '5210' || body.category_code === '5220' ? body.category_code : '5230';
        const title = String(body.title || '').trim().slice(0, 120);
        const amountKes = Math.max(0, Number(body.amount_kes || 0));
        if (!title || amountKes <= 0) return json({ error: 'Title and positive amount are required.' }, 400);
        const stamp = nowUtcIso();
        const expense: AdminSaasExpense = {
          id: `admexp_${Date.now().toString(36)}_${randomHex(4)}`,
          category_code: categoryCode,
          title,
          vendor_name: String(body.vendor_name || '').trim().slice(0, 80) || undefined,
          amount_kes: amountKes,
          expense_date: /^\d{4}-\d{2}-\d{2}$/.test(String(body.expense_date || ''))
            ? String(body.expense_date)
            : todayIso(env),
          payment_method: String(body.payment_method || 'mpesa').trim().slice(0, 24),
          reference: String(body.reference || '').trim().slice(0, 60) || undefined,
          notes: String(body.notes || '').trim().slice(0, 200) || undefined,
          created_by: user.username,
          created_at: stamp,
        };
        await env.DB
          .prepare(
            'INSERT INTO admin_saas_expenses (id, category_code, title, vendor_name, amount_kes, expense_date, payment_method, reference, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .bind(
            expense.id,
            expense.category_code,
            expense.title,
            expense.vendor_name || null,
            expense.amount_kes,
            expense.expense_date,
            expense.payment_method,
            expense.reference || null,
            expense.notes || null,
            expense.created_by,
            expense.created_at
          )
          .run();
        return json({ ok: true, expense });
      }

      return json({ error: 'Not found' }, 404);
    } catch (err) {
      if (isSchemaNotReadyError(err)) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      if (isSecuritySecretError(err)) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      if (isTestAccountsDisabledError(err)) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      if (isEnvironmentConfigError(err)) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      if (err instanceof Argon2BusyError) {
        return json(
          { error: err.message, retry_after: err.retryAfter },
          err.status,
          { 'Retry-After': String(err.retryAfter) }
        );
      }
      if (err instanceof GuardError) {
        return json({ error: err.message, code: err.code }, err.status);
      }
      if (err instanceof EdgeApiError) {
        const headers: Record<string, string> = {};
        if (err.retry_after) headers['Retry-After'] = String(err.retry_after);
        const payload: Record<string, unknown> = { error: err.message };
        if (err.code) payload.code = err.code;
        if (err.retry_after) payload.retry_after = err.retry_after;
        return json(payload, err.status, headers);
      }
      console.error('[worker]', err);
      return json({ error: 'Something went wrong. Please try again.' }, 500);
    }
}
