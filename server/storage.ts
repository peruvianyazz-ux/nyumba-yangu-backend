import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildCanonicalProductKey, normalizeBarcode } from '../src/shared/canonicalProduct.ts';
import {
  buildSpecsFromCustomFields,
  isWholesaleB2bBusiness,
  isWholesaleB2bListing,
  normalizeBusinessVerticalId,
} from '../src/shared/businessVerticals.ts';
import { verifyFirebaseIdToken } from '../src/shared/firebaseVerify.ts';
import { sanitizeCustomFields, sanitizeProductPhotoDataUrl } from '../src/lib/imageCompression.ts';
import { searchKenyaCatalog500k } from '../src/shared/kenyaCatalog500k.ts';
import { isValidKenyanCounty, resolveKenyaCoords } from '../src/shared/kenyaLocations.ts';
import { isPitchRecordId } from '../src/shared/pitchSeedData.ts';
import {
  assertTestAccountEnabledForAuth,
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
  isEnvironmentConfigError,
  isSecuritySecretError,
  isStrictSecretsEnvironment,
  resolveSecretWithKvFallback,
} from '../src/shared/runtimeEnv.ts';
import {
  dummyPasswordCheck,
  hashPasswordArgon2id,
  verifyPasswordHash,
  constantTimeEqualText,
} from '../src/shared/passwordHash.ts';
import {
  computeBufferedPublicUnits,
  computeCashDenominationsTotal,
  isAdLive,
  mergeVerifiedCatalogItem,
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
  cloneValue,
  deepEqual,
  defaultPolicies,
  emptyHouseholdData,
  getAdTierSpec,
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
  resolveSubscriptionTierSpec,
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
import {
  buildAdminDeepSummary,
  type VendorUsageSummaryInput,
} from '../src/shared/adminBilling.ts';
import { signOfflineLicense } from '../src/shared/offlineLicense.ts';
import { isAssignableRole } from '../src/shared/orgRbac/assignableRoles.ts';
import { gzipDecompressJsonBase64 } from '../src/lib/compress.ts';
import {
  appendCallbackTokenToUrl,
  decryptDarajaSecrets,
  doesStkCallbackAmountMatch,
  encryptDarajaSecrets,
  generateCallbackToken,
  generateTenantDynamicQr,
  hashCallbackToken,
  initiateTenantStkPush,
  normalizeKenyaPhone,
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
  hasWebhookSignatureHeaders,
  sanitizeWebhookAuthMode,
  verifyWebhookSignature,
  WEBHOOK_GRACE_SECONDS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
  WEBHOOK_TOKEN_TTL_SECONDS,
} from '../src/shared/webhookAuth.ts';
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
  makeSafeFallbackUsername,
  validateUsernamePolicy,
} from '../src/shared/usernamePolicy.ts';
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
  mapUnitToKraPkgUnitCd,
  mapUnitToKraQtyUnitCd,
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
  applyNodeCommercePromotionsToListings,
  handleNodeCommerceRoute,
} from './commerceStore.ts';
import {
  ANNOUNCEMENTS_THREAD_ID,
  type ActiveSessionInfo,
  type AdminAccountSummary,
  type AdminAuditLogEntry,
  type AdminDeepSummaryResponse,
  type AdminOverviewResponse,
  type BasketTripDemandItem,
  type BusinessDemandAnalytics,
  type BusinessEntitlementSummary,
  type BusinessSubscriptionPayment,
  type C2bPoolTransaction,
  type ChatMessage,
  type ChatThreadSummary,
  type CompactBatchPayload,
  type CompactBatchSaleLine,
  type ConsumerLocationPreference,
  type DarajaEnv,
  type DarajaShortcodeType,
  type ErpConnectorType,
  type EtimsBillingSource,
  type EtimsQueueItem,
  type EtimsReceiptMetadata,
  type EtimsVendorConfig,
  type ExtraCatalogItem,
  type FailedStkLogEntry,
  type HouseholdData,
  type KraRefundReasonCode,
  type KraTaxTypeCode,
  type LocalEvent,
  type MarketPriceEntry,
  type MerchantCardEcrConfig,
  type MerchantDarajaConfig,
  type MerchantQrResult,
  type MpesaPaymentRecord,
  type PlatformPricingConfig,
  type PlatformStkProfile,
  type Policies,
  type PosAuditEvent,
  type PosConnectorStatus,
  type PosStkPaymentAttempt,
  type PosSyncEvent,
  type RegisterShift,
  type ShiftCashMovement,
  type ShiftCashMovementType,
  type SignedOfflineLicense,
  type StkPaymentPurpose,
  type SubscriptionPaymentMethod,
  type SubscriptionTierId,
  type UnifiedCardPaymentResult,
  type PriceVisibilityMode,
  type SaleCaptureMode,
  type SalePaymentMethod,
  type SearchableUser,
  type SponsoredAd,
  type SyncChange,
  type TransportDispatchRecord,
  type VendorBankAccount,
  type BankTransferRail,
  type BankSettlementStatus,
  type CreditRepaymentRecord,
  type VendorExpenseMode,
  type VendorListing,
  type VendorProfile,
  type VendorRestockPurchase,
  type VendorSale,
  type VendorSku,
  type VendorStaffMember,
  type VendorStaffRole,
  type VendorSubscriptionOverride,
  type VendorTrialPlan,
  type VendorTrialTier,
  type VerifiedCatalogRecord,
  type VaultEnvelope,
  type EncryptedVaultRecord,
  type EncryptedFileMeta,
  type AccountBalanceRollup,
  type AdminSaasErpResponse,
  type AdminSaasExpense,
  type AffiliateAttributionRecord,
  type B2bRestockOrder,
  type B2bRestockOrderItem,
  type B2bRestockOrderStatus,
  type BusinessAffiliateRoiResponse,
  type BusinessErpSummaryResponse,
  type CoaAccount,
  type ErpCurrencyCode,
  type FixedAssetRecord,
  type JournalEntryRecord,
  type JournalLineInput,
  type MarketplaceFulfillmentMode,
  type MarketplaceOrder,
  type MarketplaceOrderPaymentMethod,
} from '../src/shared/types.ts';
import { mailerMode, sendPasswordResetCode, sendVerificationCode } from './mailer.ts';

const KEY_PREFIX = process.env.HOUSEHOLD_KEY_PREFIX || '';
export const USERS_KEY = `${KEY_PREFIX}hh:users`;
export const USERS_MIGRATED_KEY = `${KEY_PREFIX}hh:users:migrated_v2`;
export const USER_RECORD_PREFIX = `${KEY_PREFIX}hh:user:`;
export const IDX_UNAME_PREFIX = `${KEY_PREFIX}hh:idx:uname:`;
export const IDX_EMAIL_PREFIX = `${KEY_PREFIX}hh:idx:email:`;
export const IDX_FB_PREFIX = `${KEY_PREFIX}hh:idx:fb:`;
export const IDX_PHONE_PREFIX = `${KEY_PREFIX}hh:idx:phone:`;
export const TOKEN_KEY_PREFIX = `${KEY_PREFIX}hh:tok:`;
export const USER_TOKENS_PREFIX = `${KEY_PREFIX}hh:utoks:`;
export const DIR_ADMINS_KEY = `${KEY_PREFIX}hh:dir:admins`;
export const DIR_PENDING_KEY = `${KEY_PREFIX}hh:dir:pending`;
export const DIR_ACCOUNTS_SHARD_PREFIX = `${KEY_PREFIX}hh:dir:accts:`;
export const DIR_VISIBLE_SHARD_PREFIX = `${KEY_PREFIX}hh:dir:vis:`;
export const SUPPORT_ACTIVE_KEY = `${KEY_PREFIX}hh:support:active`;
export const DATA_KEY_PREFIX = `${KEY_PREFIX}hh:data:`;
export const REV_KEY_PREFIX = `${KEY_PREFIX}hh:rev:`;
export const RATE_KEY_PREFIX = `${KEY_PREFIX}hh:rl:`;
export const CODE_KEY_PREFIX = `${KEY_PREFIX}hh:code:`;
export const RESET_KEY_PREFIX = `${KEY_PREFIX}hh:reset:`;
export const RESET_PROOF_PREFIX = `${KEY_PREFIX}hh:resetproof:`;
export const VAULT_KEY_PREFIX = `${KEY_PREFIX}hh:vault:`;
export const VAULT_FILE_META_PREFIX = `${KEY_PREFIX}hh:vaultfiles:`;
export const VAULT_BLOB_PREFIX = `${KEY_PREFIX}hh:vaultblob:`;
export const MSG_KEY_PREFIX = `${KEY_PREFIX}hh:msg:`;
export const PEER_THREADS_PREFIX = `${KEY_PREFIX}hh:peerlist:`;
export const ANNOUNCE_READ_PREFIX = `${KEY_PREFIX}hh:annread:`;
export const ANNOUNCE_MARK_KEY = `${KEY_PREFIX}hh:annmark`;
export const MARK_KEY = `${KEY_PREFIX}hh:msgmark`;
export const MARK_PREFIX = `${KEY_PREFIX}hh:msgmark:`;
export const MARKET_PRICES_KEY = `${KEY_PREFIX}market:prices`;
export const MARKET_REV_KEY = `${KEY_PREFIX}market:rev`;
export const MARKET_ADS_KEY = `${KEY_PREFIX}market:ads`;
export const VERIFIED_CATALOG_KEY = `${KEY_PREFIX}catalog:verified`;
export const MARKET_DEMAND_KEY = `${KEY_PREFIX}market:demand`;
export const MPESA_PAYMENTS_KEY = `${KEY_PREFIX}mpesa:payments`;
export const EVENTS_KEY = `${KEY_PREFIX}maze:events`;
export const VENDOR_STATE_PREFIX = `${KEY_PREFIX}vendor:state:`;
export const VENDOR_LISTINGS_KEY = `${KEY_PREFIX}vendor:listings`;
export const VENDOR_REV_KEY = `${KEY_PREFIX}vendor:rev`;
export const POS_KEY_HASH_PREFIX = `${KEY_PREFIX}vendor:poskey:`;
export const DARAJA_WH_PREFIX = `${KEY_PREFIX}vendor:daraja_wh:`;
export const CARD_ECR_WH_PREFIX = `${KEY_PREFIX}vendor:card_ecr_wh:`;
// F-07: HMAC-mode webhook handles (non-secret URL identifiers)
export const DARAJA_WH_HANDLE_PREFIX = `${KEY_PREFIX}vendor:daraja_wh_handle:`;
export const CARD_ECR_WH_HANDLE_PREFIX = `${KEY_PREFIX}vendor:card_ecr_wh_handle:`;
export const POLICIES_KEY = `${KEY_PREFIX}app:policies`;
export const SUBSCRIPTION_PAYMENTS_KEY = `${KEY_PREFIX}sys:sub_payments`;
export const VENDOR_OVERRIDES_KEY = `${KEY_PREFIX}sys:vendor_overrides`;
export const PLATFORM_STK_PROFILES_KEY = `${KEY_PREFIX}sys:platform_stk_profiles`;
export const ADMIN_AUDIT_LOGS_KEY = `${KEY_PREFIX}sys:admin_audit_logs`;
export const FAILED_STK_LOGS_KEY = `${KEY_PREFIX}sys:failed_stk_logs`;
export const LEGACY_PITCH_PURGE_KEY = `${KEY_PREFIX}migration:purge_legacy_pitch_v1`;
export const ERP_STATE_PREFIX = `${KEY_PREFIX}vendor:erp:`;
export const CANONICAL_MEDIA_KEY = `${KEY_PREFIX}sys:canonical_media`;
export const MARKETPLACE_ORDERS_KEY = `${KEY_PREFIX}market:orders`;
export const AFFILIATE_ATTRS_KEY = `${KEY_PREFIX}market:attributions`;
export const ADMIN_SAAS_EXPENSES_KEY = `${KEY_PREFIX}sys:admin_saas_expenses`;
export const MAX_ENCRYPTED_BLOB_WIRE_BYTES = 2 * 1024 * 1024 + 4096;
const FILE_ID_RE = /^[A-Za-z0-9_-]{12,64}$/;
const ACCOUNT_SHARD_COUNT = 32;
const VISIBLE_SHARD_COUNT = 16;
const SUPPORT_THREAD_LIMIT = 150;
const USER_SESSION_CAP = 25;

export const PBKDF2_ITERATIONS = 100_000;
export const MIN_PASSWORD_LEN = 8;
export const TOKEN_DAYS = 30;
export const PENDING_SECONDS = 86_400;
export const CODE_TTL = 900;
export const MAX_OTP_ATTEMPTS = 5;
export const RESEND_COOLDOWN = 30;
export const SENDS_PER_HOUR = 8;
export const WINDOW_SECONDS = 300;
export const USER_LOGIN_LIMIT = 5;
export const IP_LOGIN_LIMIT = 30;
export const SIGNUP_IP_LIMIT = 10;
export const MAX_MSG_BODY = 2000;
export const MAX_MSG_BATCH = 50;
export const MAX_MSG_THREAD = 500;
export const MAX_VENDOR_SKUS = 100_000;
export const MAX_VENDOR_LOGS = 2000;
export const MAX_POS_EVENTS = 200;
export const WRONG_LOGIN = 'Wrong username or password.';
export const UNVERIFIED_MSG = 'Verify your email to finish creating your account.';

const USERNAME_RE = /^[A-Za-z0-9 _.\-]{2,30}$/;
const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s.]{2,}$/;
const MSG_ID_RE = /^[A-Za-z0-9_-]{8,40}$/;

const SAVE_IF_UNCHANGED_LUA =
  "local c = redis.call('GET', KEYS[1]) " +
  "local h = '' if c then h = redis.sha1hex(c) end " +
  'if h ~= ARGV[1] then return 0 end ' +
  "redis.call('SET', KEYS[1], ARGV[2]) return 1";

const COUNT_FAILURE_LUA =
  "local c = redis.call('INCR', KEYS[1]) " +
  "if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end " +
  'return c';

export class ApiError extends Error {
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

export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageError';
  }
}

export class ConflictError extends StorageError {
  constructor(message = 'This was changed on another device') {
    super(message);
    this.name = 'ConflictError';
  }
}

export function fingerprint(text: string | null | undefined): string {
  if (text === null || text === undefined) return '';
  return crypto.createHash('sha1').update(text, 'utf8').digest('hex');
}

export function compressText(text: string): string {
  const compressed = zlib.deflateSync(Buffer.from(text, 'utf8'), { level: 6 });
  return `Z:${compressed.toString('base64')}`;
}

export function decompressText(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null;
  if (!text.startsWith('Z:')) return text;
  try {
    const buf = Buffer.from(text.slice(2), 'base64');
    return zlib.inflateSync(buf).toString('utf8');
  } catch {
    throw new StorageError('Saved data is damaged and could not be read');
  }
}

export function encodePayload(value: unknown, compress = true): string {
  const text = JSON.stringify(value);
  return compress ? compressText(text) : text;
}

export function decodePayload<T = Record<string, unknown>>(text: string | null | undefined): T | null {
  if (text === null || text === undefined) return null;
  const raw = decompressText(text);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new StorageError('Saved data is damaged and could not be read');
  }
}

export interface KvClient {
  isRemote: boolean;
  get(key: string): Promise<string | null>;
  getMany(keys: string[]): Promise<Array<string | null>>;
  set(key: string, value: string): Promise<void>;
  saveIfUnchanged(key: string, expectedFingerprint: string, value: string): Promise<void>;
  countFailure(key: string, windowSeconds: number): Promise<number>;
  secondsLeft(key: string): Promise<number>;
  delete(key: string): Promise<void>;
  setEx(key: string, value: string, ttlSeconds: number): Promise<void>;
  bump(key: string): Promise<number>;
}

class RedisKvClient implements KvClient {
  isRemote = true;
  private url: string;
  private token: string;

  constructor(url: string, token: string) {
    this.url = url.replace(/\/+$/, '');
    this.token = token;
  }

  static fromEnv(): RedisKvClient | null {
    for (const prefix of ['KV_REST_API', 'UPSTASH_REDIS_REST']) {
      const url = process.env[`${prefix}_URL`];
      const token = process.env[`${prefix}_TOKEN`];
      if (url && token) {
        return new RedisKvClient(url, token);
      }
    }
    return null;
  }

  private async command(...parts: Array<string | number>): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(parts),
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new StorageError(
        `Could not reach online storage (${err instanceof Error ? err.message : 'network'})`
      );
    }

    let reply: { result?: unknown; error?: string };
    try {
      reply = (await response.json()) as { result?: unknown; error?: string };
    } catch {
      throw new StorageError('Online storage returned an invalid response');
    }
    if (reply.error) {
      throw new StorageError(`Online storage refused the request: ${reply.error}`);
    }
    return reply.result ?? null;
  }

  async get(key: string): Promise<string | null> {
    const res = await this.command('GET', key);
    return res === null || res === undefined ? null : String(res);
  }

  async getMany(keys: string[]): Promise<Array<string | null>> {
    if (!keys.length) return [];
    const CHUNK = 500;
    const out: Array<string | null> = [];
    for (let i = 0; i < keys.length; i += CHUNK) {
      const slice = keys.slice(i, i + CHUNK);
      const res = await this.command('MGET', ...slice);
      if (!Array.isArray(res)) {
        for (let j = 0; j < slice.length; j += 1) out.push(null);
      } else {
        for (const v of res) {
          out.push(v === null || v === undefined ? null : String(v));
        }
      }
    }
    return out;
  }

  async set(key: string, value: string): Promise<void> {
    await this.command('SET', key, value);
  }

  async saveIfUnchanged(key: string, expectedFingerprint: string, value: string): Promise<void> {
    const res = await this.command('EVAL', SAVE_IF_UNCHANGED_LUA, 1, key, expectedFingerprint, value);
    if (Number(res) !== 1) {
      throw new ConflictError();
    }
  }

  async countFailure(key: string, windowSeconds: number): Promise<number> {
    const res = await this.command('EVAL', COUNT_FAILURE_LUA, 1, key, windowSeconds);
    return Number(res || 0);
  }

  async secondsLeft(key: string): Promise<number> {
    const ttl = await this.command('TTL', key);
    return typeof ttl === 'number' && ttl > 0 ? ttl : 0;
  }

  async delete(key: string): Promise<void> {
    await this.command('DEL', key);
  }

  async setEx(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.command('SET', key, value, 'EX', Math.max(1, Math.floor(ttlSeconds)));
  }

  async bump(key: string): Promise<number> {
    const res = await this.command('INCR', key);
    return Number(res || 1);
  }
}

const DISK_TTL_PREFIX = '__MAZE_EXP__:';

class LocalKvClient implements KvClient {
  isRemote = false;
  private folder: string;
  private temp = new Map<string, { value: string; expiresAt: number | null }>();

  constructor(folder: string) {
    this.folder = folder;
  }

  private keyHash(key: string): string {
    return crypto.createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 40);
  }

  private shardedFilePath(key: string): string {
    const hash = this.keyHash(key);
    return path.join(this.folder, hash.slice(0, 2), `${hash}.json`);
  }

  private legacyFilePath(key: string): string {
    return path.join(this.folder, `${this.keyHash(key)}.json`);
  }

  private pruneTempIfLarge(): void {
    if (this.temp.size < 2000) return;
    const now = Date.now();
    for (const [k, v] of this.temp.entries()) {
      if (v.expiresAt !== null && v.expiresAt <= now) {
        this.temp.delete(k);
      }
    }
    if (this.temp.size > 5000) {
      let drop = this.temp.size - 4000;
      for (const k of this.temp.keys()) {
        this.temp.delete(k);
        drop -= 1;
        if (drop <= 0) break;
      }
    }
  }

  private liveTemp(key: string): { value: string; expiresAt: number | null } | null {
    const item = this.temp.get(key);
    if (!item) return null;
    if (item.expiresAt === null || item.expiresAt > Date.now()) {
      return item;
    }
    this.temp.delete(key);
    return null;
  }

  private writeAtomic(target: string, raw: string): void {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, raw, 'utf8');
    fs.renameSync(tmp, target);
  }

  private readDiskRaw(key: string): string | null {
    const sharded = this.shardedFilePath(key);
    let raw: string | null = null;
    let foundPath: string | null = null;
    try {
      raw = fs.readFileSync(sharded, 'utf8');
      foundPath = sharded;
    } catch {
      const legacy = this.legacyFilePath(key);
      try {
        raw = fs.readFileSync(legacy, 'utf8');
        foundPath = legacy;
      } catch {
        return null;
      }
    }
    if (raw !== null && raw.startsWith(DISK_TTL_PREFIX)) {
      const sep = raw.indexOf(':', DISK_TTL_PREFIX.length);
      if (sep > 0) {
        const expMs = Number(raw.slice(DISK_TTL_PREFIX.length, sep));
        if (Number.isFinite(expMs) && expMs <= Date.now()) {
          if (foundPath) {
            try {
              fs.unlinkSync(foundPath);
            } catch {
              // ignore
            }
          }
          return null;
        }
        return raw.slice(sep + 1);
      }
    }
    return raw;
  }

  async get(key: string): Promise<string | null> {
    const tempItem = this.liveTemp(key);
    if (tempItem) return tempItem.value;
    return this.readDiskRaw(key);
  }

  async getMany(keys: string[]): Promise<Array<string | null>> {
    return Promise.all(keys.map((k) => this.get(k)));
  }

  async set(key: string, value: string): Promise<void> {
    this.temp.delete(key);
    this.writeAtomic(this.shardedFilePath(key), value);
  }

  async saveIfUnchanged(key: string, expectedFingerprint: string, value: string): Promise<void> {
    const cur = await this.get(key);
    if (fingerprint(cur) !== expectedFingerprint) {
      throw new ConflictError();
    }
    this.temp.delete(key);
    this.writeAtomic(this.shardedFilePath(key), value);
  }

  async countFailure(key: string, windowSeconds: number): Promise<number> {
    this.pruneTempIfLarge();
    const item = this.liveTemp(key);
    const count = item ? Number.parseInt(item.value, 10) + 1 : 1;
    const expiresAt = item ? item.expiresAt : Date.now() + windowSeconds * 1000;
    this.temp.set(key, { value: String(count), expiresAt });
    return count;
  }

  async secondsLeft(key: string): Promise<number> {
    const item = this.liveTemp(key);
    if (!item || !item.expiresAt) return 0;
    return Math.max(0, Math.ceil((item.expiresAt - Date.now()) / 1000));
  }

  async delete(key: string): Promise<void> {
    this.temp.delete(key);
    for (const p of [this.shardedFilePath(key), this.legacyFilePath(key)]) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore missing file
      }
    }
  }

  async setEx(key: string, value: string, ttlSeconds: number): Promise<void> {
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    const expiresAt = Date.now() + safeTtl * 1000;
    if (safeTtl > 15) {
      // Persist long-lived TTL keys (sessions, reset proofs, migration markers) cleanly across restarts
      this.temp.delete(key);
      this.writeAtomic(this.shardedFilePath(key), `${DISK_TTL_PREFIX}${expiresAt}:${value}`);
      return;
    }
    this.pruneTempIfLarge();
    this.temp.set(key, { value, expiresAt });
  }

  async bump(key: string): Promise<number> {
    const cur = await this.get(key);
    const next = (cur ? Number.parseInt(cur, 10) || 0 : 0) + 1;
    this.temp.delete(key);
    this.writeAtomic(this.shardedFilePath(key), String(next));
    return next;
  }
}

export interface StoredTokenRecord {
  id: string;
  scope?: 'full' | 'signin';
  uid?: string;
  user: string;
  expires: number;
  device_label: string;
  device_id?: string;
  device_type?: string;
  device_name?: string;
  os?: string;
  os_version?: string;
  browser?: string;
  browser_version?: string;
  firmware?: string;
  created: string;
  last_seen: string;
}

export interface StoredUserRecord {
  uid: string;
  username: string;
  salt: string;
  iterations: number;
  hash: string;
  admin: boolean;
  role: 'consumer' | 'vendor' | 'admin';
  msg_visible: boolean;
  vendor_profile?: VendorProfile | null;
  approved: boolean;
  email: string | null;
  email_verified: boolean;
  pending: boolean;
  pending_email: string | null;
  created: string;
  created_ts: number;
  previous_usernames?: string[];
  firebase_uid?: string | null;
  phone_number?: string | null;
  auth_provider?: 'password' | 'google' | 'phone';
  has_local_password?: boolean;
}

interface AuthDocument {
  users: StoredUserRecord[];
  tokens: Record<string, StoredTokenRecord>;
  requests: unknown[];
  messages: unknown[];
}

interface StoredStaffRecord extends VendorStaffMember {
  pin_salt: string;
  pin_hash: string;
}

interface VendorStateDocument {
  skus: VendorSku[];
  restocks: VendorRestockPurchase[];
  b2b_restock_orders?: B2bRestockOrder[];
  incoming_b2b_orders?: B2bRestockOrder[];
  sales: VendorSale[];
  dispatches?: TransportDispatchRecord[];
  staff?: StoredStaffRecord[];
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
}

function hashStaffPin(pin: string, salt: string): string {
  return crypto.createHash('sha256').update(`${salt}:${pin}`).digest('hex');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex || '', 'hex');
  const b = Buffer.from(bHex || '', 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function normalizeKenyaMsisdn(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D+/g, '');
  if (digits.startsWith('254') && digits.length === 12 && (digits[3] === '7' || digits[3] === '1')) {
    return digits;
  }
  if (digits.startsWith('0') && digits.length === 10 && (digits[1] === '7' || digits[1] === '1')) {
    return `254${digits.slice(1)}`;
  }
  if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
    return `254${digits}`;
  }
  throw new ApiError(400, 'Enter a valid Safaricom M-Pesa phone number (e.g. 0712345678 or 254712345678)');
}

function darajaTimestamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

function nowUtcIso(): string {
  return new Date().toISOString();
}

function todayIso(): string {
  const tz = process.env.APP_TIMEZONE || 'Africa/Nairobi';
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function hashPassword(password: string, saltHex: string, iterations = PBKDF2_ITERATIONS): string {
  return crypto
    .pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256')
    .toString('hex');
}

export function hashPasswordAsync(
  password: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS
): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(
      Buffer.from(password, 'utf8'),
      Buffer.from(saltHex, 'hex'),
      iterations,
      32,
      'sha256',
      (err, derived) => {
        if (err) reject(err);
        else resolve(derived.toString('hex'));
      }
    );
  });
}

export function tokenDigest(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function rateDigest(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 32);
}

export function normalizeEmail(raw: unknown): string {
  const email = String(raw ?? '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    throw new ApiError(400, 'Enter a valid email address');
  }
  return email;
}

export function maskEmail(email: string): string {
  const [name, domain = ''] = email.split('@');
  return `${name.slice(0, 1)}${'*'.repeat(Math.max(1, name.length - 1))}@${domain}`;
}

function otpHash(uid: string, email: string, code: string, purpose = 'verify'): string {
  const base = purpose === 'verify' ? `${uid}:${email}:${code}` : `${purpose}:${uid}:${email}:${code}`;
  return crypto.createHash('sha256').update(base, 'utf8').digest('hex');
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
    throw new ApiError(400, 'Store logo must be compressed to WebP under 8 KB.');
  }
  return undefined;
}

function normalizeVendorProfile(raw: unknown, requireFields = false): VendorProfile | null {
  if (!raw || typeof raw !== 'object') {
    if (requireFields) throw new ApiError(400, 'County, town, and exact location are required');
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
  const stock_safety_buffer =
    rec.stock_safety_buffer !== undefined && Number.isFinite(Number(rec.stock_safety_buffer))
      ? Math.max(0, Math.min(500, Math.round(Number(rec.stock_safety_buffer))))
      : undefined;
  const price_visibility: PriceVisibilityMode | undefined =
    rec.price_visibility === 'promo_only' ||
    rec.price_visibility === 'geo_radius' ||
    rec.price_visibility === 'public'
      ? rec.price_visibility
      : undefined;
  const price_radius_km =
    rec.price_radius_km !== undefined && Number.isFinite(Number(rec.price_radius_km))
      ? Math.max(1, Math.min(500, Math.round(Number(rec.price_radius_km))))
      : undefined;
  const erp_connector_type: ErpConnectorType | undefined =
    rec.erp_connector_type === 'odoo' ||
    rec.erp_connector_type === 'erpnext' ||
    rec.erp_connector_type === 'ms_dynamics' ||
    rec.erp_connector_type === 'ipay_pesapal' ||
    rec.erp_connector_type === 'custom_rest'
      ? rec.erp_connector_type
      : undefined;
  const batch_sync_interval_min =
    rec.batch_sync_interval_min !== undefined && Number.isFinite(Number(rec.batch_sync_interval_min))
      ? Math.max(0, Math.min(1440, Math.round(Number(rec.batch_sync_interval_min))))
      : undefined;
  const rawLat = Number(rec.lat);
  const rawLng = Number(rec.lng);
  const resolvedGeo = resolveKenyaCoords(
    county,
    town,
    Number.isFinite(rawLat) && rawLat !== 0 ? rawLat : undefined,
    Number.isFinite(rawLng) && rawLng !== 0 ? rawLng : undefined
  );
  let trial_plan: VendorTrialPlan | undefined;
  if (rec.trial_plan && typeof rec.trial_plan === 'object') {
    const tp = rec.trial_plan as Record<string, unknown>;
    const tier: VendorTrialTier =
      tp.tier === 'sme' || tp.tier === 'chain' ? tp.tier : 'micro';
    const status =
      tp.status === 'milestone_reached' || tp.status === 'subscribed' || tp.status === 'paused'
        ? tp.status
        : 'trial_active';
    const viewLimit = Number.isFinite(Number(tp.view_limit)) ? Math.max(50, Math.round(Number(tp.view_limit))) : 500;
    const currentViews = Number.isFinite(Number(tp.current_views)) ? Math.max(0, Math.round(Number(tp.current_views))) : 0;
    trial_plan = {
      status,
      tier,
      started_at: String(tp.started_at || nowUtcIso()).slice(0, 32),
      expires_at: String(tp.expires_at || new Date(Date.now() + TRIAL_DURATION_DAYS * 86_400_000).toISOString()).slice(0, 32),
      view_limit: viewLimit,
      current_views: currentViews,
      locked_discount_pct: 0,
      ...(typeof tp.agreement_accepted_at === 'string' && tp.agreement_accepted_at.trim()
        ? { agreement_accepted_at: tp.agreement_accepted_at.trim().slice(0, 32) }
        : {}),
      ...(typeof tp.last_stock_update_at === 'string' && tp.last_stock_update_at.trim()
        ? { last_stock_update_at: tp.last_stock_update_at.trim().slice(0, 32) }
        : {}),
      ...(typeof tp.last_promo_posted_at === 'string' && tp.last_promo_posted_at.trim()
        ? { last_promo_posted_at: tp.last_promo_posted_at.trim().slice(0, 32) }
        : {}),
    };
  }

  const growth_trial_started_at =
    typeof rec.growth_trial_started_at === 'string' && rec.growth_trial_started_at.trim()
      ? rec.growth_trial_started_at.trim().slice(0, 40)
      : undefined;
  const growth_trial_ends_at =
    typeof rec.growth_trial_ends_at === 'string' && rec.growth_trial_ends_at.trim()
      ? rec.growth_trial_ends_at.trim().slice(0, 40)
      : undefined;
  const affiliate_opt_in =
    rec.affiliate_opt_in !== undefined ? Boolean(rec.affiliate_opt_in) : undefined;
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

  if (requireFields) {
    if (!county || !isValidKenyanCounty(county)) {
      throw new ApiError(400, 'Select a valid Kenyan county (1-47)');
    }
    if (!town) {
      throw new ApiError(400, 'Select or enter your town');
    }
    if (!exact_location) {
      throw new ApiError(400, 'Enter your exact shop/stall street or building location');
    }
  }
  if (
    !county &&
    !town &&
    !exact_location &&
    !shop_name &&
    !contact_info &&
    !icon &&
    !stock_display_mode &&
    !business_type &&
    stock_safety_buffer === undefined &&
    !price_visibility &&
    !erp_connector_type &&
    !trial_plan
  ) {
    return null;
  }
  return {
    shop_name,
    county,
    town,
    exact_location,
    ...(contact_info ? { contact_info } : {}),
    ...(icon ? { icon } : {}),
    ...(stock_display_mode ? { stock_display_mode } : {}),
    ...(business_type ? { business_type } : {}),
    ...(kra_pin ? { kra_pin } : {}),
    ...(tax_regime ? { tax_regime } : {}),
    ...(etims_mode ? { etims_mode } : {}),
    ...(accepted_payment_channels?.length ? { accepted_payment_channels } : {}),
    ...(mpesa_till_or_paybill ? { mpesa_till_or_paybill } : {}),
    ...(bank_account_hint ? { bank_account_hint } : {}),
    ...(bank_accounts?.length ? { bank_accounts } : {}),
    ...(stock_safety_buffer !== undefined ? { stock_safety_buffer } : {}),
    ...(price_visibility ? { price_visibility } : {}),
    ...(price_radius_km !== undefined ? { price_radius_km } : {}),
    ...(erp_connector_type ? { erp_connector_type } : {}),
    ...(batch_sync_interval_min !== undefined ? { batch_sync_interval_min } : {}),
    ...(trial_plan ? { trial_plan } : {}),
    ...(growth_trial_started_at ? { growth_trial_started_at } : {}),
    ...(growth_trial_ends_at ? { growth_trial_ends_at } : {}),
    ...(affiliate_opt_in !== undefined ? { affiliate_opt_in } : {}),
    ...(affiliate_commission_rate !== undefined ? { affiliate_commission_rate } : {}),
    ...(store_slug ? { store_slug } : {}),
    ...(banner_image_url ? { banner_image_url } : {}),
    ...(local_delivery_enabled !== undefined ? { local_delivery_enabled } : {}),
    ...(local_delivery_fee_kes !== undefined ? { local_delivery_fee_kes } : {}),
    ...(resolvedGeo ? { lat: resolvedGeo.lat, lng: resolvedGeo.lng } : {}),
  };
}

function attachGrowthTrialDates(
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

export function makePeerThreadId(uidA: string, uidB: string): string {
  return uidA < uidB ? `peer:${uidA}:${uidB}` : `peer:${uidB}:${uidA}`;
}

interface VisibleUserDirectoryEntry {
  uid: string;
  username: string;
  role: 'consumer' | 'vendor' | 'admin';
  msg_visible: boolean;
  shop_name?: string;
  county?: string;
  town?: string;
  icon?: string;
}

interface PendingUserIndexEntry {
  uid: string;
  created_ts: number;
}

interface UserTokenRef {
  id: string;
  digest: string;
  expires: number;
}

function indexHash24(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 24);
}

function shardIndexForUid(uid: string, modulo: number): number {
  const hex = crypto.createHash('sha1').update(uid, 'utf8').digest('hex').slice(0, 4);
  return Number.parseInt(hex, 16) % modulo;
}

function accountShardKey(uid: string): string {
  return `${DIR_ACCOUNTS_SHARD_PREFIX}${shardIndexForUid(uid, ACCOUNT_SHARD_COUNT)}`;
}

function visibleShardKey(uid: string): string {
  return `${DIR_VISIBLE_SHARD_PREFIX}${shardIndexForUid(uid, VISIBLE_SHARD_COUNT)}`;
}

function unameIdxKey(username: string): string {
  return IDX_UNAME_PREFIX + indexHash24(username.trim().toLowerCase());
}

function emailIdxKey(email: string): string {
  return IDX_EMAIL_PREFIX + indexHash24(email.trim().toLowerCase());
}

function fbIdxKey(fbUid: string): string {
  return IDX_FB_PREFIX + indexHash24(fbUid.trim());
}

function phoneIdxKey(phone: string): string {
  return IDX_PHONE_PREFIX + indexHash24(phone.trim());
}

const legacyPbkdf2Verifier = (password: string, saltHex: string, iterations: number) =>
  hashPasswordAsync(password, saltHex, iterations);

export class HouseholdStore {
  kv: KvClient;
  vaultFilesDir: string;
  private legacyPitchPurged = false;
  private legacyPitchPurgePromise: Promise<void> | null = null;
  private shardedMigrated = false;
  private shardedMigratePromise: Promise<void> | null = null;

  constructor(kv: KvClient, vaultFilesDir?: string) {
    this.kv = kv;
    const baseDir = process.env.HOUSEHOLD_DATA_DIR || path.join(process.cwd(), '.maze-local-kv');
    this.vaultFilesDir = path.resolve(vaultFilesDir || path.join(baseDir, 'vault_files'));
  }

  static create(): HouseholdStore {
    const remote = RedisKvClient.fromEnv();
    if (!remote && process.env.VERCEL) {
      throw new StorageError('Storage is not connected. Add Upstash Redis to this project, then redeploy.');
    }
    const baseDir = process.env.HOUSEHOLD_DATA_DIR || path.join(process.cwd(), '.maze-local-kv');
    return new HouseholdStore(remote || new LocalKvClient(baseDir), path.join(baseDir, 'vault_files'));
  }

  private normalizeUserRecord(raw: StoredUserRecord): StoredUserRecord {
    const u: StoredUserRecord = { ...raw };
    if (!u.uid) {
      u.uid = crypto
        .createHash('sha256')
        .update(String(u.username || '').toLowerCase(), 'utf8')
        .digest('hex')
        .slice(0, 20);
    }
    if (u.email === undefined) u.email = null;
    if (u.email_verified === undefined) u.email_verified = false;
    if (u.approved === undefined) u.approved = true;
    if (u.pending === undefined) u.pending = false;
    if (!u.role) u.role = u.admin ? 'admin' : 'consumer';
    if (u.msg_visible === undefined) u.msg_visible = u.role === 'vendor';
    if (u.firebase_uid === undefined) u.firebase_uid = null;
    if (u.phone_number === undefined) u.phone_number = null;
    if (!u.auth_provider) u.auth_provider = 'password';
    if (u.has_local_password === undefined) u.has_local_password = true;
    return u;
  }

  private async ensureShardedAuth(): Promise<void> {
    if (this.shardedMigrated) return;
    if (!this.shardedMigratePromise) {
      this.shardedMigratePromise = (async () => {
        try {
          const flag = await this.kv.get(USERS_MIGRATED_KEY);
          if (flag) {
            this.shardedMigrated = true;
            return;
          }
          const legacyRaw = await this.kv.get(USERS_KEY);
          if (legacyRaw) {
            const legacyDoc = this.withAuthDefaults(decodePayload<Partial<AuthDocument>>(legacyRaw));
            const acctShards = new Map<string, AdminAccountSummary[]>();
            const visShards = new Map<string, VisibleUserDirectoryEntry[]>();
            const admins: string[] = [];
            const pending: PendingUserIndexEntry[] = [];
            const tokensByUid = new Map<string, Array<{ digest: string; rec: StoredTokenRecord }>>();
            const nowSec = Math.floor(Date.now() / 1000);

            for (const [digest, t] of Object.entries(legacyDoc.tokens)) {
              if (t.expires <= nowSec) continue;
              const unameLower = String(t.user || '').toLowerCase();
              const arr = tokensByUid.get(unameLower) || [];
              arr.push({ digest, rec: t });
              tokensByUid.set(unameLower, arr);
            }

            const CONC = 50;
            for (let i = 0; i < legacyDoc.users.length; i += CONC) {
              const batch = legacyDoc.users.slice(i, i + CONC);
              await Promise.all(
                batch.map(async (rawUser) => {
                  const u = this.normalizeUserRecord(rawUser);
                  await this.kv.set(USER_RECORD_PREFIX + u.uid, JSON.stringify(u));
                  await this.kv.set(unameIdxKey(u.username), u.uid);
                  if (u.email_verified && u.email) {
                    await this.kv.set(emailIdxKey(u.email), u.uid);
                  }
                  if (u.firebase_uid) {
                    await this.kv.set(fbIdxKey(u.firebase_uid), u.uid);
                  }
                  if (u.phone_number) {
                    await this.kv.set(phoneIdxKey(u.phone_number), u.uid);
                  }
                  if (u.pending) {
                    pending.push({ uid: u.uid, created_ts: u.created_ts || nowSec });
                  } else {
                    const sk = accountShardKey(u.uid);
                    const list = acctShards.get(sk) || [];
                    list.push(this.toAccountSummary(u));
                    acctShards.set(sk, list);

                    if (u.admin && !isTestAccountUid(u.uid)) {
                      admins.push(u.uid);
                    }
                    if (u.msg_visible && u.approved !== false) {
                      const vk = visibleShardKey(u.uid);
                      const vList = visShards.get(vk) || [];
                      vList.push(this.toVisibleEntry(u));
                      visShards.set(vk, vList);
                    }
                  }

                  const uTokens = tokensByUid.get(u.username.toLowerCase()) || [];
                  if (uTokens.length > 0) {
                    const refs: UserTokenRef[] = [];
                    for (const { digest, rec } of uTokens.slice(0, USER_SESSION_CAP)) {
                      const ttl = Math.max(1, rec.expires - nowSec);
                      const storedTok: StoredTokenRecord = { ...rec, uid: u.uid };
                      await this.kv.setEx(TOKEN_KEY_PREFIX + digest, JSON.stringify(storedTok), ttl);
                      refs.push({ id: storedTok.id, digest, expires: storedTok.expires });
                    }
                    await this.kv.set(USER_TOKENS_PREFIX + u.uid, JSON.stringify(refs));
                  }
                })
              );
            }

            for (const [sk, list] of acctShards.entries()) {
              await this.kv.set(sk, encodePayload(list, true));
            }
            for (const [vk, list] of visShards.entries()) {
              await this.kv.set(vk, encodePayload(list, true));
            }
            if (admins.length > 0) {
              await this.kv.set(DIR_ADMINS_KEY, JSON.stringify(admins));
            }
            if (pending.length > 0) {
              await this.kv.set(DIR_PENDING_KEY, encodePayload(pending, false));
            }

            if (legacyDoc.users.length <= 2000) {
              const supportMap: Record<string, string> = {};
              const nonAdmins = legacyDoc.users.filter((u) => !u.admin && !u.pending);
              for (let i = 0; i < nonAdmins.length; i += 200) {
                const slice = nonAdmins.slice(i, i + 200);
                const raws = await this.kv.getMany(slice.map((u) => MSG_KEY_PREFIX + u.uid));
                slice.forEach((u, idx) => {
                  const r = raws[idx];
                  if (!r) return;
                  try {
                    const parsed = decodePayload<{ messages?: ChatMessage[] }>(r);
                    const msgs = parsed?.messages || [];
                    if (msgs.length > 0) {
                      const last = msgs[msgs.length - 1];
                      supportMap[u.uid] = last.received || last.created || nowUtcIso();
                    }
                  } catch {
                    // ignore malformed
                  }
                });
              }
              if (Object.keys(supportMap).length > 0) {
                await this.kv.set(SUPPORT_ACTIVE_KEY, encodePayload(supportMap, true));
              }
            }
          }
          await this.kv.set(USERS_MIGRATED_KEY, nowUtcIso());
          this.shardedMigrated = true;
        } finally {
          this.shardedMigratePromise = null;
        }
      })();
    }
    await this.shardedMigratePromise;
  }

  private toAccountSummary(u: StoredUserRecord): AdminAccountSummary {
    return {
      uid: u.uid,
      username: u.username,
      email: u.email,
      email_verified: Boolean(u.email_verified),
      admin: Boolean(u.admin),
      role: u.role || (u.admin ? 'admin' : 'consumer'),
      approved: u.approved !== false,
      business_type: u.vendor_profile?.business_type || null,
      shop_name: u.vendor_profile?.shop_name || null,
      auth_provider: u.auth_provider || 'password',
      created: u.created,
    };
  }

  private toVisibleEntry(u: StoredUserRecord): VisibleUserDirectoryEntry {
    return {
      uid: u.uid,
      username: u.username,
      role: u.role || (u.admin ? 'admin' : 'consumer'),
      msg_visible: Boolean(u.msg_visible),
      ...(u.vendor_profile?.shop_name ? { shop_name: u.vendor_profile.shop_name } : {}),
      ...(u.vendor_profile?.county ? { county: u.vendor_profile.county } : {}),
      ...(u.vendor_profile?.town ? { town: u.vendor_profile.town } : {}),
      ...(u.vendor_profile?.icon ? { icon: u.vendor_profile.icon } : {}),
    };
  }

  private async userByUid(uid: string): Promise<StoredUserRecord | null> {
    if (!uid) return null;
    await this.ensureShardedAuth();
    const raw = await this.kv.get(USER_RECORD_PREFIX + uid);
    if (!raw) return null;
    try {
      return this.normalizeUserRecord(JSON.parse(raw) as StoredUserRecord);
    } catch {
      return null;
    }
  }

  private async usersByUids(uids: string[]): Promise<Map<string, StoredUserRecord>> {
    await this.ensureShardedAuth();
    const unique = Array.from(new Set(uids.filter(Boolean)));
    const map = new Map<string, StoredUserRecord>();
    if (!unique.length) return map;
    const raws = await this.kv.getMany(unique.map((uid) => USER_RECORD_PREFIX + uid));
    unique.forEach((uid, i) => {
      const r = raws[i];
      if (!r) return;
      try {
        map.set(uid, this.normalizeUserRecord(JSON.parse(r) as StoredUserRecord));
      } catch {
        // ignore corrupted single record
      }
    });
    return map;
  }

  private async findUserRecord(username: string): Promise<StoredUserRecord | null> {
    const needle = username.trim().toLowerCase();
    if (!needle) return null;
    await this.ensureShardedAuth();
    const uid = await this.kv.get(unameIdxKey(needle));
    if (!uid) return null;
    const u = await this.userByUid(uid);
    if (!u || u.username.toLowerCase() !== needle) return null;
    return u;
  }

  private async findUserByEmail(email: string): Promise<StoredUserRecord | null> {
    const clean = email.trim().toLowerCase();
    if (!clean) return null;
    await this.ensureShardedAuth();
    const uid = await this.kv.get(emailIdxKey(clean));
    if (!uid) return null;
    const u = await this.userByUid(uid);
    if (!u || !u.email_verified || (u.email || '').toLowerCase() !== clean) return null;
    return u;
  }

  private async findUserRecordByIdentifier(identifier: string): Promise<StoredUserRecord | null> {
    const byName = await this.findUserRecord(identifier);
    if (byName) return byName;
    if (identifier.includes('@')) {
      return this.findUserByEmail(identifier);
    }
    return null;
  }

  private async emailTakenSharded(email: string, excludeUid?: string): Promise<boolean> {
    const existing = await this.findUserByEmail(email);
    return Boolean(existing && existing.uid !== excludeUid);
  }

  private async hasActiveVerifiedAdminSharded(excludeUid?: string): Promise<boolean> {
    await this.ensureShardedAuth();
    const raw = await this.kv.get(DIR_ADMINS_KEY);
    if (!raw) return false;
    let uids: string[] = [];
    try {
      uids = JSON.parse(raw) as string[];
    } catch {
      return false;
    }
    if (!Array.isArray(uids) || uids.length === 0) return false;
    const candidates = uids.filter((id) => id && id !== excludeUid && !isTestAccountUid(id));
    if (candidates.length === 0) return false;
    const users = await this.usersByUids(candidates);
    for (const id of candidates) {
      const u = users.get(id);
      if (u && u.admin && !u.pending && !isTestAccountUid(u.uid)) {
        return true;
      }
    }
    return false;
  }

  private async mutateAdminDir(fn: (uids: string[]) => string[] | null): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(DIR_ADMINS_KEY);
      let list: string[] = [];
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) list = parsed.filter((x) => typeof x === 'string');
        } catch {
          list = [];
        }
      }
      const next = fn(list);
      if (!next) return;
      try {
        await this.kv.saveIfUnchanged(DIR_ADMINS_KEY, fingerprint(raw), JSON.stringify(next));
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        return;
      }
    }
  }

  private async mutatePendingDir(
    fn: (items: PendingUserIndexEntry[]) => PendingUserIndexEntry[] | null
  ): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(DIR_PENDING_KEY);
      const list = decodePayload<PendingUserIndexEntry[]>(raw) || [];
      const next = fn(list);
      if (!next) return;
      try {
        await this.kv.saveIfUnchanged(DIR_PENDING_KEY, fingerprint(raw), encodePayload(next, false));
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        return;
      }
    }
  }

  private async updateAccountShardEntry(uid: string, entry: AdminAccountSummary | null): Promise<void> {
    const key = accountShardKey(uid);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const raw = await this.kv.get(key);
      const list = decodePayload<AdminAccountSummary[]>(raw) || [];
      const idx = list.findIndex((x) => x.uid === uid);
      let next: AdminAccountSummary[];
      if (entry === null) {
        if (idx < 0) return;
        next = list.filter((x) => x.uid !== uid);
      } else if (idx >= 0) {
        next = [...list];
        next[idx] = entry;
      } else {
        next = [...list, entry];
      }
      try {
        await this.kv.saveIfUnchanged(key, fingerprint(raw), encodePayload(next, true));
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 4) continue;
        return;
      }
    }
  }

  private async updateVisibleShardEntry(uid: string, entry: VisibleUserDirectoryEntry | null): Promise<void> {
    const key = visibleShardKey(uid);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const raw = await this.kv.get(key);
      const list = decodePayload<VisibleUserDirectoryEntry[]>(raw) || [];
      const idx = list.findIndex((x) => x.uid === uid);
      let next: VisibleUserDirectoryEntry[];
      if (entry === null) {
        if (idx < 0) return;
        next = list.filter((x) => x.uid !== uid);
      } else if (idx >= 0) {
        next = [...list];
        next[idx] = entry;
      } else {
        next = [...list, entry];
      }
      try {
        await this.kv.saveIfUnchanged(key, fingerprint(raw), encodePayload(next, true));
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 4) continue;
        return;
      }
    }
  }

  private async syncUserDirectories(prev: StoredUserRecord | null, next: StoredUserRecord | null): Promise<void> {
    if (prev && (!next || prev.username.toLowerCase() !== next.username.toLowerCase())) {
      await this.kv.delete(unameIdxKey(prev.username)).catch(() => undefined);
    }
    if (
      prev &&
      prev.email_verified &&
      prev.email &&
      (!next || !next.email_verified || (next.email || '').toLowerCase() !== prev.email.toLowerCase())
    ) {
      await this.kv.delete(emailIdxKey(prev.email)).catch(() => undefined);
    }
    if (prev?.firebase_uid && (!next || next.firebase_uid !== prev.firebase_uid)) {
      await this.kv.delete(fbIdxKey(prev.firebase_uid)).catch(() => undefined);
    }
    if (prev?.phone_number && (!next || next.phone_number !== prev.phone_number)) {
      await this.kv.delete(phoneIdxKey(prev.phone_number)).catch(() => undefined);
    }

    if (next) {
      await this.kv.set(unameIdxKey(next.username), next.uid);
      if (next.email_verified && next.email) {
        await this.kv.set(emailIdxKey(next.email), next.uid);
      }
      if (next.firebase_uid) {
        await this.kv.set(fbIdxKey(next.firebase_uid), next.uid);
      }
      if (next.phone_number) {
        await this.kv.set(phoneIdxKey(next.phone_number), next.uid);
      }
    }

    const uid = (next || prev)!.uid;
    const wasAdmin = Boolean(prev?.admin && !prev.pending && !isTestAccountUid(uid));
    const isAdminNow = Boolean(next?.admin && !next.pending && !isTestAccountUid(uid));
    if (wasAdmin !== isAdminNow) {
      await this.mutateAdminDir((uids) => {
        const filtered = uids.filter((id) => id !== uid);
        if (isAdminNow) filtered.push(uid);
        return filtered;
      });
    }

    const wasPending = Boolean(prev?.pending);
    const isPendingNow = Boolean(next?.pending);
    if (wasPending !== isPendingNow || (next && isPendingNow && !prev)) {
      await this.mutatePendingDir((items) => {
        const filtered = items.filter((it) => it.uid !== uid);
        if (next && isPendingNow) {
          filtered.push({ uid, created_ts: next.created_ts || Math.floor(Date.now() / 1000) });
        }
        return filtered;
      });
    }

    const activeAccount = next && !next.pending ? this.toAccountSummary(next) : null;
    const prevWasActive = Boolean(prev && !prev.pending);
    if (prevWasActive || activeAccount) {
      await this.updateAccountShardEntry(uid, activeAccount);
    }

    const visibleNow = next && !next.pending && next.approved !== false && next.msg_visible
      ? this.toVisibleEntry(next)
      : null;
    const wasVisible = Boolean(prev && !prev.pending && prev.approved !== false && prev.msg_visible);
    if (wasVisible || visibleNow) {
      await this.updateVisibleShardEntry(uid, visibleNow);
    }
  }

  private async saveNewUser(user: StoredUserRecord): Promise<void> {
    await this.ensureShardedAuth();
    const norm = this.normalizeUserRecord(user);
    await this.kv.saveIfUnchanged(USER_RECORD_PREFIX + norm.uid, '', JSON.stringify(norm));
    await this.syncUserDirectories(null, norm);
  }

  private async mutateUserRecord<T>(
    uid: string,
    fn: (user: StoredUserRecord) => { changed: boolean; result: T }
  ): Promise<T> {
    await this.ensureShardedAuth();
    const key = USER_RECORD_PREFIX + uid;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(key);
      if (!raw) throw new ApiError(404, 'Account not found');
      let parsed: StoredUserRecord;
      try {
        parsed = this.normalizeUserRecord(JSON.parse(raw) as StoredUserRecord);
      } catch {
        throw new StorageError('Account record is damaged');
      }
      const prev = { ...parsed, vendor_profile: parsed.vendor_profile ? { ...parsed.vendor_profile } : parsed.vendor_profile };
      const { changed, result } = fn(parsed);
      if (!changed) return result;
      try {
        await this.kv.saveIfUnchanged(key, fingerprint(raw), JSON.stringify(parsed));
        await this.syncUserDirectories(prev, parsed);
        return result;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'The account store is busy. Please try again.');
        }
        throw err;
      }
    }
    throw new ApiError(409, 'The account store is busy. Please try again.');
  }

  private async pruneExpiredPendingUsers(nowSec: number): Promise<string[]> {
    await this.ensureShardedAuth();
    const raw = await this.kv.get(DIR_PENDING_KEY);
    const list = decodePayload<PendingUserIndexEntry[]>(raw) || [];
    if (list.length === 0) return [];
    const cutoff = nowSec - PENDING_SECONDS;
    const expired = list.filter((it) => (it.created_ts || 0) < cutoff);
    if (expired.length === 0) return [];
    const expiredUids: string[] = [];
    for (const item of expired) {
      const u = await this.userByUid(item.uid);
      if (u && u.pending) {
        await this.kv.delete(USER_RECORD_PREFIX + u.uid).catch(() => undefined);
        await this.syncUserDirectories(u, null).catch(() => undefined);
        await this.kv.delete(VAULT_KEY_PREFIX + u.uid).catch(() => undefined);
        expiredUids.push(u.uid);
      } else {
        await this.mutatePendingDir((cur) => cur.filter((x) => x.uid !== item.uid)).catch(() => undefined);
      }
    }
    return expiredUids;
  }

  private async dropTokensForUid(uid: string): Promise<void> {
    const key = USER_TOKENS_PREFIX + uid;
    const raw = await this.kv.get(key);
    if (raw) {
      try {
        const refs = JSON.parse(raw) as UserTokenRef[];
        if (Array.isArray(refs) && refs.length > 0) {
          await Promise.all(refs.map((r) => this.kv.delete(TOKEN_KEY_PREFIX + r.digest).catch(() => undefined)));
        }
      } catch {
        // ignore
      }
    }
    await this.kv.delete(key).catch(() => undefined);
  }

  private async countActiveAccounts(excludeUid?: string): Promise<number> {
    await this.ensureShardedAuth();
    const keys = Array.from({ length: ACCOUNT_SHARD_COUNT }, (_, i) => `${DIR_ACCOUNTS_SHARD_PREFIX}${i}`);
    const raws = await this.kv.getMany(keys);
    let count = 0;
    for (const r of raws) {
      if (!r) continue;
      const list = decodePayload<AdminAccountSummary[]>(r) || [];
      for (const acc of list) {
        if (excludeUid && acc.uid === excludeUid) continue;
        count += 1;
      }
    }
    return count;
  }

  private async hasOtherNonTestUsers(adminUid: string): Promise<boolean> {
    await this.ensureShardedAuth();
    const keys = Array.from({ length: ACCOUNT_SHARD_COUNT }, (_, i) => `${DIR_ACCOUNTS_SHARD_PREFIX}${i}`);
    const raws = await this.kv.getMany(keys);
    for (const r of raws) {
      if (!r) continue;
      const list = decodePayload<AdminAccountSummary[]>(r) || [];
      if (list.some((acc) => acc.uid !== adminUid && !isTestAccountUid(acc.uid))) {
        return true;
      }
    }
    return false;
  }

  private async ensureLegacyPitchPurged(): Promise<void> {
    if (this.legacyPitchPurged) return;
    if (!this.legacyPitchPurgePromise) {
      this.legacyPitchPurgePromise = (async () => {
        try {
          const done = await this.kv.get(LEGACY_PITCH_PURGE_KEY);
          if (!done) {
            await this.purgeLegacyPitchData(false);
            await this.kv.setEx(LEGACY_PITCH_PURGE_KEY, nowUtcIso(), 86_400 * 365 * 5);
          }
          this.legacyPitchPurged = true;
        } finally {
          this.legacyPitchPurgePromise = null;
        }
      })();
    }
    await this.legacyPitchPurgePromise;
  }

  private isLegacyPitchListingId(id: string): boolean {
    const clean = String(id || '');
    if (isPitchRecordId(clean)) return true;
    const idx = clean.indexOf(':');
    return idx >= 0 && isPitchRecordId(clean.slice(idx + 1));
  }

  async purgeLegacyPitchData(forceUserScan = true): Promise<{
    market_prices: number;
    ads: number;
    vendor_listings: number;
    events: number;
    users_cleaned: number;
  }> {
    let removedMarket = 0;
    let removedAds = 0;
    let removedListings = 0;
    let removedEvents = 0;
    let usersCleaned = 0;

    // 1. Clean Market Prices
    try {
      const mktRaw = await this.kv.get(MARKET_PRICES_KEY);
      const mktDoc = decodePayload<{ entries?: MarketPriceEntry[] }>(mktRaw) || {};
      const entries = mktDoc.entries || [];
      const kept = entries.filter((e) => !isPitchRecordId(e.id));
      removedMarket = entries.length - kept.length;
      if (removedMarket > 0) {
        await this.kv.saveIfUnchanged(MARKET_PRICES_KEY, fingerprint(mktRaw), encodePayload({ entries: kept }, true));
        await this.kv.bump(MARKET_REV_KEY);
      }
    } catch {
      // ignore concurrent write
    }

    // 2. Clean Sponsored Ads
    try {
      const adsRaw = await this.kv.get(MARKET_ADS_KEY);
      const adsDoc = decodePayload<{ ads?: SponsoredAd[] }>(adsRaw) || {};
      const ads = adsDoc.ads || [];
      const kept = ads.filter((a) => !isPitchRecordId(a.id));
      removedAds = ads.length - kept.length;
      if (removedAds > 0) {
        await this.kv.saveIfUnchanged(MARKET_ADS_KEY, fingerprint(adsRaw), encodePayload({ ads: kept }, true));
        await this.kv.bump(MARKET_REV_KEY);
      }
    } catch {
      // ignore
    }

    // 3. Clean Vendor Listings
    try {
      const listRaw = await this.kv.get(VENDOR_LISTINGS_KEY);
      const listDoc = decodePayload<{ listings?: VendorListing[] }>(listRaw) || {};
      const listings = listDoc.listings || [];
      const kept = listings.filter((l) => !this.isLegacyPitchListingId(l.id));
      removedListings = listings.length - kept.length;
      if (removedListings > 0) {
        await this.kv.saveIfUnchanged(
          VENDOR_LISTINGS_KEY,
          fingerprint(listRaw),
          encodePayload({ listings: kept }, true)
        );
        await this.kv.bump(VENDOR_REV_KEY);
        this.cachedVendorFeedRev = null;
        this.cachedVendorListings = [];
      }
    } catch {
      // ignore
    }

    // 4. Clean Events
    try {
      const evtRaw = await this.kv.get(EVENTS_KEY);
      const evtList = decodePayload<LocalEvent[]>(evtRaw) || [];
      const kept = evtList.filter((e) => !isPitchRecordId(e.id));
      removedEvents = evtList.length - kept.length;
      if (removedEvents > 0) {
        await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(evtRaw), encodePayload(kept, true));
      }
    } catch {
      // ignore
    }

    // 5. Clean per-user household & vendor state pitch_* records (skip full 50k scan on cold-start boot)
    try {
      await this.ensureShardedAuth();
      const totalUsers = await this.countActiveAccounts();
      if ((forceUserScan && totalUsers <= 2000) || totalUsers <= 250) {
        const keys = Array.from({ length: ACCOUNT_SHARD_COUNT }, (_, i) => `${DIR_ACCOUNTS_SHARD_PREFIX}${i}`);
        const raws = await this.kv.getMany(keys);
        const allUids: string[] = [];
        for (const r of raws) {
          if (!r) continue;
          const list = decodePayload<AdminAccountSummary[]>(r) || [];
          for (const acc of list) allUids.push(acc.uid);
        }
        for (const uid of allUids) {
          let touchedUser = false;
          const dataKey = DATA_KEY_PREFIX + uid;
          const dRaw = await this.kv.get(dataKey);
          if (dRaw) {
            const curH = decodePayload<Partial<HouseholdData>>(dRaw);
            if (curH) {
              const hPurchases = Array.isArray(curH.purchases) ? curH.purchases : [];
              const hSubs = Array.isArray(curH.subscriptions) ? curH.subscriptions : [];
              const hPlans = Array.isArray(curH.plans) ? curH.plans : [];
              const hShop = Array.isArray(curH.shopping_items) ? curH.shopping_items : [];
              const hTrips = Array.isArray(curH.trips) ? curH.trips : [];
              const nextPurchases = hPurchases.filter((x) => !isPitchRecordId(x.id));
              const nextSubs = hSubs.filter((x) => !isPitchRecordId(x.id));
              const nextPlans = hPlans.filter((x) => !isPitchRecordId(x.id));
              const nextShop = hShop.filter((x) => !isPitchRecordId(x.id));
              const nextTrips = hTrips.filter((x) => !isPitchRecordId(x.id));
              if (
                nextPurchases.length !== hPurchases.length ||
                nextSubs.length !== hSubs.length ||
                nextPlans.length !== hPlans.length ||
                nextShop.length !== hShop.length ||
                nextTrips.length !== hTrips.length
              ) {
                const cleanedH = stripStaticProducts({
                  ...emptyHouseholdData(),
                  ...curH,
                  purchases: nextPurchases,
                  subscriptions: nextSubs,
                  plans: nextPlans,
                  shopping_items: nextShop,
                  trips: nextTrips,
                } as HouseholdData);
                await this.kv.saveIfUnchanged(dataKey, fingerprint(dRaw), encodePayload(cleanedH, true));
                await this.kv.bump(REV_KEY_PREFIX + uid);
                touchedUser = true;
              }
            }
          }

          const vKey = VENDOR_STATE_PREFIX + uid;
          const vRaw = await this.kv.get(vKey);
          if (vRaw) {
            const vDoc = decodePayload<Partial<VendorStateDocument>>(vRaw);
            if (vDoc) {
              const skus = Array.isArray(vDoc.skus) ? vDoc.skus : [];
              const restocks = Array.isArray(vDoc.restocks) ? vDoc.restocks : [];
              const sales = Array.isArray(vDoc.sales) ? vDoc.sales : [];
              const dispatches = Array.isArray(vDoc.dispatches) ? vDoc.dispatches : [];
              const staff = Array.isArray(vDoc.staff) ? vDoc.staff : [];
              const nextSkus = skus.filter((x) => !isPitchRecordId(x.id));
              const nextRestocks = restocks.filter((x) => !isPitchRecordId(x.id));
              const nextSales = sales.filter((x) => !isPitchRecordId(x.id));
              const nextDispatches = dispatches.filter((x) => !isPitchRecordId(x.id));
              const nextStaff = staff.filter((x) => !isPitchRecordId(x.id));
              if (
                nextSkus.length !== skus.length ||
                nextRestocks.length !== restocks.length ||
                nextSales.length !== sales.length ||
                nextDispatches.length !== dispatches.length ||
                nextStaff.length !== staff.length
              ) {
                await this.kv.saveIfUnchanged(
                  vKey,
                  fingerprint(vRaw),
                  encodePayload(
                    {
                      ...vDoc,
                      skus: nextSkus,
                      restocks: nextRestocks,
                      sales: nextSales,
                      dispatches: nextDispatches,
                      staff: nextStaff,
                    },
                    true
                  )
                );
                touchedUser = true;
              }
            }
          }

          if (touchedUser) usersCleaned += 1;
        }
      }
    } catch {
      // ignore
    }

    return {
      market_prices: removedMarket,
      ads: removedAds,
      vendor_listings: removedListings,
      events: removedEvents,
      users_cleaned: usersCleaned,
    };
  }

  private withAuthDefaults(rawDoc: Partial<AuthDocument> | null): AuthDocument {
    const doc: AuthDocument = {
      users: Array.isArray(rawDoc?.users) ? rawDoc.users : [],
      tokens:
        rawDoc?.tokens && typeof rawDoc.tokens === 'object'
          ? (rawDoc.tokens as Record<string, StoredTokenRecord>)
          : {},
      requests: Array.isArray(rawDoc?.requests) ? rawDoc.requests : [],
      messages: Array.isArray(rawDoc?.messages) ? rawDoc.messages : [],
    };
    for (let i = 0; i < doc.users.length; i += 1) {
      doc.users[i] = this.normalizeUserRecord(doc.users[i]);
    }
    for (const [digest, t] of Object.entries(doc.tokens)) {
      if (!t.id) t.id = digest.slice(0, 12);
      if (!t.device_label) t.device_label = 'Maze Device';
      if (!t.created) t.created = nowUtcIso();
      if (!t.last_seen) t.last_seen = t.created;
    }
    return doc;
  }

  // ---------- Rate Limiter ----------
  async checkRateLimit(checks: Array<[string, number]>): Promise<number> {
    const keys = checks.map(([k]) => RATE_KEY_PREFIX + k);
    const counts = await this.kv.getMany(keys);
    for (let i = 0; i < checks.length; i += 1) {
      const [, limit] = checks[i];
      const count = counts[i] !== null ? Number.parseInt(counts[i]!, 10) : 0;
      if (count >= limit) {
        const left = await this.kv.secondsLeft(keys[i]);
        return left || WINDOW_SECONDS;
      }
    }
    return 0;
  }

  async recordFailures(keys: string[]): Promise<void> {
    await Promise.all(keys.map((k) => this.kv.countFailure(RATE_KEY_PREFIX + k, WINDOW_SECONDS)));
  }

  async clearFailure(key: string): Promise<void> {
    await this.kv.delete(RATE_KEY_PREFIX + key);
  }

  // ---------- Verification, Auth & Sessions ----------
  private needsEmail(user: StoredUserRecord): boolean {
    return mailerMode() === 'smtp' && !user.email_verified && !user.pending;
  }

  private async assertProductionDevAccountsActivated(uid?: string | null): Promise<void> {
    if (!isTestAccountUid(uid) || !classifyRuntimeEnvironment().isProduction) return;
    const password = String(process.env.DEV_ACCOUNTS_PASSWORD || '');
    const expected = password
      ? crypto.createHash('sha256').update(password, 'utf8').digest('hex')
      : '';
    const stored = await this.kv.get('dev_accounts:production_password_fingerprint');
    if (!expected || !stored || !constantTimeEqualText(stored, expected)) {
      throw new ApiError(
        403,
        'Development test accounts have not been activated with the current production secret.',
        'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION'
      );
    }
  }

  async verifyCredentials(
    username: string,
    password: string,
    allowPending = false
  ): Promise<{ user: StoredUserRecord | null; error: string | null }> {
    await this.ensureLegacyPitchPurged();
    const user = await this.findUserRecord(username);
    if (!user) {
      await dummyPasswordCheck();
      return { user: null, error: WRONG_LOGIN };
    }
    assertTestAccountEnabledForAuth(user.uid);
    await this.assertProductionDevAccountsActivated(user.uid);
    if (user.approved === false) {
      return { user: null, error: 'Your account is awaiting admin approval.' };
    }
    const { ok, needsUpgrade } = await verifyPasswordHash(password || '', user, legacyPbkdf2Verifier);
    if (!ok) {
      return { user: null, error: WRONG_LOGIN };
    }
    if (user.pending && !allowPending) {
      return { user: null, error: UNVERIFIED_MSG };
    }
    if (needsUpgrade) {
      try {
        const nextHash = await hashPasswordArgon2id(password || '');
        const upgraded = await this.mutateUserRecord(user.uid, (target) => {
          target.hash = nextHash;
          target.salt = '';
          target.iterations = 0;
          return { changed: true, result: { ...target } };
        });
        return { user: upgraded, error: null };
      } catch {
        // Non-fatal if concurrent write happened during login upgrade
      }
    }
    return { user, error: null };
  }

  async createToken(username: string, deviceLabel = 'Web Browser', knownUid?: string, scope: 'full' | 'signin' = 'full', device?: Partial<StoredTokenRecord>): Promise<string> {
    await this.ensureShardedAuth();
    const token = crypto.randomBytes(32).toString('base64url');
    const nowSec = Math.floor(Date.now() / 1000);
    const stamp = nowUtcIso();
    const cleanDevice = String(deviceLabel || 'Maze Device').trim().slice(0, 80) || 'Maze Device';
    const digest = tokenDigest(token);
    const ttlSeconds = TOKEN_DAYS * 86_400;
    const expires = nowSec + ttlSeconds;
    const uid = knownUid || (await this.findUserRecord(username))?.uid || '';

    // A stable device ID represents one browser profile/app installation. Replace its prior
    // session token on sign-in so returning on the same device does not create duplicate devices.
    if (uid && device?.device_id) {
      const refsKey = USER_TOKENS_PREFIX + uid;
      const refsRaw = await this.kv.get(refsKey);
      if (refsRaw) {
        let refs: UserTokenRef[] = [];
        try { refs = (JSON.parse(refsRaw) as UserTokenRef[]).filter((ref) => ref.expires > nowSec); } catch { refs = []; }
        const priorRaw = await this.kv.getMany(refs.map((ref) => TOKEN_KEY_PREFIX + ref.digest));
        const replaced = refs.filter((ref, index) => {
          try { return (JSON.parse(priorRaw[index] || 'null') as StoredTokenRecord | null)?.device_id !== device.device_id; } catch { return true; }
        });
        const removed = refs.filter((ref) => !replaced.some((keep) => keep.digest === ref.digest));
        await Promise.all(removed.map((ref) => this.kv.delete(TOKEN_KEY_PREFIX + ref.digest).catch(() => undefined)));
        if (removed.length) await this.kv.saveIfUnchanged(refsKey, fingerprint(refsRaw), JSON.stringify(replaced)).catch(() => undefined);
      }
    }

    const rec: StoredTokenRecord = {
      id: digest.slice(0, 12),
      ...(uid ? { uid } : {}),
      user: username,
      expires,
      device_label: cleanDevice,
      ...(device?.device_id ? { device_id: String(device.device_id).slice(0, 64) } : {}),
      ...(device?.device_type ? { device_type: String(device.device_type).slice(0, 24) } : {}),
      ...(device?.device_name ? { device_name: String(device.device_name).slice(0, 80) } : {}),
      ...(device?.os ? { os: String(device.os).slice(0, 40) } : {}),
      ...(device?.os_version ? { os_version: String(device.os_version).slice(0, 32) } : {}),
      ...(device?.browser ? { browser: String(device.browser).slice(0, 40) } : {}),
      ...(device?.browser_version ? { browser_version: String(device.browser_version).slice(0, 32) } : {}),
      ...(device?.firmware ? { firmware: String(device.firmware).slice(0, 64) } : {}),
      created: stamp,
      last_seen: stamp,
      scope,
    };
    await this.kv.setEx(TOKEN_KEY_PREFIX + digest, JSON.stringify(rec), ttlSeconds);

    if (uid) {
      const utoksKey = USER_TOKENS_PREFIX + uid;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const raw = await this.kv.get(utoksKey);
        let refs: UserTokenRef[] = [];
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              refs = (parsed as UserTokenRef[]).filter((r) => r.expires > nowSec);
            }
          } catch {
            refs = [];
          }
        }
        refs.unshift({ id: rec.id, digest, expires });
        if (refs.length > USER_SESSION_CAP) {
          const evicted = refs.slice(USER_SESSION_CAP);
          refs = refs.slice(0, USER_SESSION_CAP);
          await Promise.all(
            evicted.map((old) => this.kv.delete(TOKEN_KEY_PREFIX + old.digest).catch(() => undefined))
          );
        }
        try {
          await this.kv.saveIfUnchanged(utoksKey, fingerprint(raw), JSON.stringify(refs));
          break;
        } catch (err) {
          if (err instanceof ConflictError && attempt < 2) continue;
          break;
        }
      }
    }
    return token;
  }

  async tokenScope(token: string | null | undefined, role?: StoredUserRecord['role']): Promise<'full' | 'signin'> {
    if (!token) return 'signin';
    await this.ensureShardedAuth();
    const raw = await this.kv.get(TOKEN_KEY_PREFIX + tokenDigest(token));
    if (!raw) return 'signin';
    try {
      const rec = JSON.parse(raw) as StoredTokenRecord;
      if (rec.scope === 'signin' || rec.scope === 'full') return rec.scope;
    } catch {
      return 'signin';
    }
    // Legacy vendor sessions had no scope marker. Fail closed and require company sign-in.
    return role === 'vendor' ? 'signin' : 'full';
  }

  async setTokenScope(token: string, scope: 'full' | 'signin'): Promise<void> {
    await this.ensureShardedAuth();
    const digest = tokenDigest(token);
    const key = TOKEN_KEY_PREFIX + digest;
    const raw = await this.kv.get(key);
    if (!raw) throw new ApiError(401, 'Please sign in again');
    const rec = JSON.parse(raw) as StoredTokenRecord;
    const ttl = Math.max(1, Number(rec.expires || 0) - Math.floor(Date.now() / 1000));
    rec.scope = scope;
    await this.kv.setEx(key, JSON.stringify(rec), ttl);
  }

  async userForToken(token: string | null | undefined): Promise<StoredUserRecord | null> {
    if (!token) return null;
    await this.ensureShardedAuth();
    const digest = tokenDigest(token);
    const raw = await this.kv.get(TOKEN_KEY_PREFIX + digest);
    if (!raw) return null;
    let rec: StoredTokenRecord;
    try {
      rec = JSON.parse(raw) as StoredTokenRecord;
    } catch {
      return null;
    }
    assertTestAccountEnabledForAuth(rec.uid);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!rec.expires || rec.expires <= nowSec) {
      await this.kv.delete(TOKEN_KEY_PREFIX + digest).catch(() => undefined);
      return null;
    }
    let user: StoredUserRecord | null = null;
    if (rec.uid) {
      user = await this.userByUid(rec.uid);
    }
    if (!user) {
      user = await this.findUserRecord(rec.user);
    }
    assertTestAccountEnabledForAuth(user?.uid);
    await this.assertProductionDevAccountsActivated(user?.uid);
    return user;
  }

  async revokeToken(token: string | null | undefined): Promise<void> {
    if (!token) return;
    await this.ensureShardedAuth();
    const digest = tokenDigest(token);
    const raw = await this.kv.get(TOKEN_KEY_PREFIX + digest);
    await this.kv.delete(TOKEN_KEY_PREFIX + digest);
    if (raw) {
      try {
        const rec = JSON.parse(raw) as StoredTokenRecord;
        if (rec.uid) {
          const utoksKey = USER_TOKENS_PREFIX + rec.uid;
          const uRaw = await this.kv.get(utoksKey);
          if (uRaw) {
            const refs = (JSON.parse(uRaw) as UserTokenRef[]).filter((r) => r.digest !== digest);
            await this.kv.saveIfUnchanged(utoksKey, fingerprint(uRaw), JSON.stringify(refs)).catch(() => undefined);
          }
        }
      } catch {
        // ignore
      }
    }
  }

  async listActiveSessions(user: StoredUserRecord, currentToken: string): Promise<ActiveSessionInfo[]> {
    await this.ensureShardedAuth();
    const currentDigest = tokenDigest(currentToken);
    const nowSec = Math.floor(Date.now() / 1000);
    const utoksKey = USER_TOKENS_PREFIX + user.uid;
    const raw = await this.kv.get(utoksKey);
    const refs: UserTokenRef[] = raw
      ? (JSON.parse(raw) as UserTokenRef[]).filter((r) => r.expires > nowSec)
      : [];
    const digests = new Set(refs.map((r) => r.digest));
    if (!digests.has(currentDigest)) {
      refs.unshift({ id: currentDigest.slice(0, 12), digest: currentDigest, expires: nowSec + TOKEN_DAYS * 86_400 });
    }
    const raws = await this.kv.getMany(refs.map((r) => TOKEN_KEY_PREFIX + r.digest));
    const list: ActiveSessionInfo[] = [];
    refs.forEach((ref, idx) => {
      const tRaw = raws[idx];
      if (!tRaw) return;
      try {
        const rec = JSON.parse(tRaw) as StoredTokenRecord;
        if (rec.expires > nowSec) {
          list.push({
            id: rec.id || ref.digest.slice(0, 12),
            device_label: rec.device_label || 'Maze Device',
            ...(rec.device_id ? { device_id: rec.device_id } : {}),
            ...(rec.device_type ? { device_type: rec.device_type } : {}),
            ...(rec.device_name ? { device_name: rec.device_name } : {}),
            ...(rec.os ? { os: rec.os } : {}),
            ...(rec.os_version ? { os_version: rec.os_version } : {}),
            ...(rec.browser ? { browser: rec.browser } : {}),
            ...(rec.browser_version ? { browser_version: rec.browser_version } : {}),
            ...(rec.firmware ? { firmware: rec.firmware } : {}),
            created: rec.created || '',
            last_seen: rec.last_seen || rec.created || '',
            current: ref.digest === currentDigest,
          });
        }
      } catch {
        // ignore
      }
    });
    return list.sort((a, b) => (a.current === b.current ? b.created.localeCompare(a.created) : a.current ? -1 : 1));
  }

  async revokeSessionById(user: StoredUserRecord, sessionId: string, currentToken: string): Promise<void> {
    await this.ensureShardedAuth();
    const cleanId = sessionId.trim();
    const currentDigest = tokenDigest(currentToken);
    const utoksKey = USER_TOKENS_PREFIX + user.uid;
    const raw = await this.kv.get(utoksKey);
    const refs: UserTokenRef[] = raw ? (JSON.parse(raw) as UserTokenRef[]) : [];
    const target = refs.find((r) => (r.id || r.digest.slice(0, 12)) === cleanId);
    if (!target) {
      throw new ApiError(404, 'Session not found');
    }
    if (target.digest === currentDigest) {
      throw new ApiError(400, 'Use Sign Out to end your current session');
    }
    await this.kv.delete(TOKEN_KEY_PREFIX + target.digest);
    const remaining = refs.filter((r) => r.digest !== target.digest);
    await this.kv.saveIfUnchanged(utoksKey, fingerprint(raw), JSON.stringify(remaining)).catch(() => undefined);
  }

  private async readRawVault(uid: string): Promise<{ raw: string | null; doc: EncryptedVaultRecord | null }> {
    const raw = await this.kv.get(VAULT_KEY_PREFIX + uid);
    if (!raw) return { raw: null, doc: null };
    try {
      const parsed = JSON.parse(raw) as EncryptedVaultRecord;
      if (!parsed || typeof parsed.vault_salt !== 'string' || typeof parsed.wrapped_dek_pw !== 'string') {
        return { raw, doc: null };
      }
      return { raw, doc: parsed };
    } catch {
      return { raw, doc: null };
    }
  }

  async vaultEnvelopeForUid(uid: string): Promise<VaultEnvelope | null> {
    const { doc } = await this.readRawVault(uid);
    if (!doc) return null;
    return {
      vault_salt: doc.vault_salt,
      wrapped_dek_pw: doc.wrapped_dek_pw,
      has_recovery: Boolean(doc.wrapped_dek_recovery),
      version: doc.version || 1,
      updated_at: doc.updated_at || 0,
    };
  }

  async sessionReply(user: StoredUserRecord, token: string, signinOnly = false) {
    const vault_envelope = signinOnly ? null : await this.vaultEnvelopeForUid(user.uid);
    return {
      token,
      username: user.username,
      uid: user.uid,
      admin: Boolean(user.admin),
      role: user.role || (user.admin ? 'admin' : 'consumer'),
      email: user.email,
      phone_number: user.phone_number || null,
      auth_provider: user.auth_provider || 'password',
      has_local_password: user.has_local_password !== false,
      msg_visible: Boolean(user.msg_visible),
      vendor_profile: user.vendor_profile || null,
      vault_envelope,
      ...(signinOnly ? { signin_only: true } : {}),
    };
  }

  async signIn(username: string, password: string, deviceLabel = 'Web Browser', dashboardOnly = false, device?: Partial<StoredTokenRecord>) {
    const { user, error } = await this.verifyCredentials(username, password, false);
    if (!user) {
      if (error === UNVERIFIED_MSG) {
        throw new ApiError(403, error, 'unverified');
      }
      throw new ApiError(401, error || WRONG_LOGIN);
    }
    if (this.needsEmail(user)) {
      throw new ApiError(403, 'Add and verify your email to continue.', 'email_required');
    }
    const signinOnly = !user.admin && (user.role === 'vendor' || dashboardOnly);
    const token = await this.createToken(user.username, deviceLabel, user.uid, signinOnly ? 'signin' : 'full', device);
    return this.sessionReply(user, token, signinOnly);
  }

  async authenticateOrCreateFirebaseUser(
    payload: {
      id_token: string;
      role?: 'consumer' | 'vendor';
      vendor_profile?: unknown;
      dashboard_only?: boolean;
    },
    deviceLabel = 'Web Browser',
    device?: Partial<StoredTokenRecord>
  ) {
    await this.ensureLegacyPitchPurged();
    await this.ensureShardedAuth();
    const idToken = String(payload.id_token || '').trim();
    if (!idToken) {
      throw new ApiError(400, 'Missing Firebase ID token');
    }
    const expectedProjectId = (process.env.FIREBASE_PROJECT_ID || '').trim() || undefined;
    const claims = await verifyFirebaseIdToken(idToken, expectedProjectId, {
      allowDefaultProjectFallback: classifyRuntimeEnvironment().isProduction,
    }).catch((err) => {
      throw new ApiError(
        401,
        err instanceof Error ? err.message : 'Invalid Firebase authentication token'
      );
    });

    const requestedRole: 'consumer' | 'vendor' = payload.role === 'vendor' ? 'vendor' : 'consumer';
    const cleanEmail = claims.email ? claims.email.trim().toLowerCase() : null;
    const cleanPhone = claims.phone_number ? claims.phone_number.trim() : null;

    let existing: StoredUserRecord | null = null;
    const fbUid = await this.kv.get(fbIdxKey(claims.uid));
    if (fbUid) {
      const candidate = await this.userByUid(fbUid);
      if (candidate && candidate.firebase_uid === claims.uid) existing = candidate;
    }
    if (!existing && cleanEmail && claims.email_verified) {
      existing = await this.findUserByEmail(cleanEmail);
    }
    if (!existing && cleanPhone) {
      const phUid = await this.kv.get(phoneIdxKey(cleanPhone));
      if (phUid) {
        const candidate = await this.userByUid(phUid);
        if (candidate && candidate.phone_number === cleanPhone) existing = candidate;
      }
    }

    if (existing) {
      assertTestAccountEnabledForAuth(existing.uid);
      await this.assertProductionDevAccountsActivated(existing.uid);
      if (existing.approved === false) {
        throw new ApiError(403, 'Your account is awaiting admin approval.');
      }
      const needsAdmin =
        !isTestAccountUid(existing.uid) &&
        !existing.admin &&
        !(await this.hasActiveVerifiedAdminSharded(existing.uid));
      const updatedUser = await this.mutateUserRecord(existing.uid, (target) => {
        let changed = false;
        if (!target.firebase_uid || target.firebase_uid !== claims.uid) {
          target.firebase_uid = claims.uid;
          changed = true;
        }
        if (cleanPhone && target.phone_number !== cleanPhone) {
          target.phone_number = cleanPhone;
          changed = true;
        }
        if (cleanEmail && claims.email_verified && !target.email) {
          target.email = cleanEmail;
          target.email_verified = true;
          changed = true;
        }
        if (target.pending) {
          target.pending = false;
          target.pending_email = null;
          if (cleanEmail && claims.email_verified) {
            target.email = cleanEmail;
            target.email_verified = true;
          }
          changed = true;
        }
        if (!target.auth_provider) {
          target.auth_provider = claims.provider;
          changed = true;
        }
        if (needsAdmin && !target.admin) {
          target.admin = true;
          target.role = 'admin';
          changed = true;
        }
        return { changed, result: { ...target } };
      });
      const signinOnly = !updatedUser.admin && (updatedUser.role === 'vendor' || payload.dashboard_only === true);
      const token = await this.createToken(updatedUser.username, deviceLabel, updatedUser.uid, signinOnly ? 'signin' : 'full', device);
      return this.sessionReply(updatedUser, token, signinOnly);
    }

    if (requestedRole === 'vendor' && !payload.vendor_profile) {
      throw new ApiError(
        400,
        'County, town, and exact location are required for business accounts',
        'vendor_profile_required'
      );
    }
    const rawVendorProfile = payload.vendor_profile
      ? normalizeVendorProfile(payload.vendor_profile, requestedRole === 'vendor')
      : null;
    const vendorProfile =
      requestedRole === 'vendor'
        ? attachGrowthTrialDates(rawVendorProfile)
        : rawVendorProfile;
    if (requestedRole === 'vendor' && !vendorProfile) {
      throw new ApiError(
        400,
        'County, town, and exact location are required for business accounts',
        'vendor_profile_required'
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
        : makeSafeFallbackUsername(phoneSuffix || crypto.randomBytes(2).toString('hex'));

    const nowSec = Math.floor(Date.now() / 1000);
    await this.pruneExpiredPendingUsers(nowSec);

    let candidate = safeInitial;
    for (let attempts = 0; attempts < 10; attempts += 1) {
      if (
        USERNAME_RE.test(candidate) &&
        validateUsernamePolicy(candidate).ok &&
        !(await this.findUserRecord(candidate))
      ) {
        break;
      }
      candidate = makeSafeFallbackUsername(crypto.randomBytes(3).toString('hex'));
    }
    if (
      !USERNAME_RE.test(candidate) ||
      !validateUsernamePolicy(candidate).ok ||
      (await this.findUserRecord(candidate))
    ) {
      candidate = `Member_${crypto.randomBytes(4).toString('hex')}`;
    }

    const randomPass = crypto.randomBytes(32).toString('hex');
    const argonHash = await hashPasswordArgon2id(randomPass);
    const isFirst = !(await this.hasActiveVerifiedAdminSharded());
    const newUser: StoredUserRecord = {
      uid: crypto.randomBytes(10).toString('hex'),
      username: candidate,
      salt: '',
      iterations: 0,
      hash: argonHash,
      admin: isFirst,
      role: isFirst ? 'admin' : requestedRole,
      msg_visible: requestedRole === 'vendor',
      vendor_profile: vendorProfile,
      approved: true,
      email: cleanEmail,
      email_verified: Boolean(cleanEmail && claims.email_verified) || claims.provider === 'phone',
      pending: false,
      pending_email: null,
      created: todayIso(),
      created_ts: nowSec,
      firebase_uid: claims.uid,
      phone_number: cleanPhone,
      auth_provider: claims.provider,
      has_local_password: false,
    };
    await this.saveNewUser(newUser);

    const signinOnly = !newUser.admin && (newUser.role === 'vendor' || payload.dashboard_only === true);
    const token = await this.createToken(newUser.username, deviceLabel, newUser.uid, signinOnly ? 'signin' : 'full', device);
    return this.sessionReply(newUser, token, signinOnly);
  }

  private async issueCode(
    uid: string,
    username: string,
    email: string,
    purpose: 'verify' | 'reset'
  ): Promise<void> {
    const prefix = purpose === 'verify' ? CODE_KEY_PREFIX : RESET_KEY_PREFIX;
    const codeKey = `${prefix}${uid}:code`;
    const triesKey = `${prefix}${uid}:tries`;
    const coolKey = `${prefix}${uid}:cool`;
    const sendsKey = `${prefix}${uid}:sends`;

    if ((await this.kv.get(coolKey)) !== null) {
      const wait = (await this.kv.secondsLeft(coolKey)) || RESEND_COOLDOWN;
      throw new ApiError(429, `Please wait ${wait} seconds before asking for another code.`, 'cooldown', wait);
    }
    if ((await this.kv.countFailure(sendsKey, 3600)) > SENDS_PER_HOUR) {
      throw new ApiError(429, 'Too many codes requested. Try again in an hour.', 'too_many', 3600);
    }

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    await this.kv.setEx(codeKey, JSON.stringify({ h: otpHash(uid, email, code, purpose) }), CODE_TTL);
    await this.kv.setEx(coolKey, '1', RESEND_COOLDOWN);
    await this.kv.delete(triesKey);

    try {
      if (purpose === 'verify') {
        await sendVerificationCode(email, code, username, CODE_TTL / 60);
      } else {
        await sendPasswordResetCode(email, code, username, CODE_TTL / 60);
      }
    } catch (err) {
      await this.kv.delete(codeKey);
      await this.kv.delete(coolKey);
      const msg = err instanceof Error ? err.message : 'Could not send email';
      throw new ApiError(503, `${msg}. Please try again in a moment.`, 'mail_failed');
    }
  }

  private async verifyOtp(uid: string, email: string, codeRaw: string, purpose: 'verify' | 'reset'): Promise<void> {
    const code = String(codeRaw || '').replace(/\D+/g, '');
    const prefix = purpose === 'verify' ? CODE_KEY_PREFIX : RESET_KEY_PREFIX;
    const codeKey = `${prefix}${uid}:code`;
    const triesKey = `${prefix}${uid}:tries`;

    const raw = await this.kv.get(codeKey);
    if (raw === null) {
      throw new ApiError(400, 'That code has expired. Request a new one.', 'code_expired');
    }
    const triesRaw = await this.kv.get(triesKey);
    if (triesRaw !== null && Number.parseInt(triesRaw, 10) >= MAX_OTP_ATTEMPTS) {
      throw new ApiError(429, 'Too many wrong codes. Request a new one.', 'too_many');
    }

    let expectedHash = '';
    try {
      expectedHash = String((JSON.parse(raw) as { h?: string }).h || '');
    } catch {
      expectedHash = '';
    }
    const actualHash = otpHash(uid, email, code, purpose);
    const valid =
      code.length === 6 &&
      expectedHash.length === actualHash.length &&
      crypto.timingSafeEqual(Buffer.from(expectedHash, 'hex'), Buffer.from(actualHash, 'hex'));

    if (!valid) {
      const used = await this.kv.countFailure(triesKey, CODE_TTL);
      if (used >= MAX_OTP_ATTEMPTS) {
        await this.kv.delete(codeKey);
        throw new ApiError(429, 'Too many wrong codes. Request a new one.', 'too_many');
      }
      throw new ApiError(400, `Wrong code. ${MAX_OTP_ATTEMPTS - used} attempt(s) left.`, 'wrong_code');
    }

    await this.kv.delete(codeKey);
    await this.kv.delete(triesKey);
  }

  private sanitizeVaultInit(raw: unknown): {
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
      throw new ApiError(400, 'Invalid encrypted vault envelope');
    }
    return { vault_salt, wrapped_dek_pw, wrapped_dek_recovery, vault_ciphertext };
  }

  async startSignup(
    usernameRaw: string,
    emailRaw: string,
    password: string,
    role: 'consumer' | 'vendor' = 'consumer',
    vendorProfileRaw?: unknown,
    vaultEnvelopeRaw?: unknown
  ) {
    if (mailerMode() === 'off') {
      throw new ApiError(503, 'Email sending is not set up on this server yet.', 'mail_off');
    }
    await this.ensureLegacyPitchPurged();
    await this.ensureShardedAuth();

    const unameCheck = validateUsernamePolicy(usernameRaw);
    if (!unameCheck.ok) {
      throw new ApiError(400, unameCheck.error);
    }
    const username = unameCheck.username;
    if ((password || '').length < MIN_PASSWORD_LEN) {
      throw new ApiError(400, `Password must be at least ${MIN_PASSWORD_LEN} characters`);
    }
    const vaultInit = vaultEnvelopeRaw ? this.sanitizeVaultInit(vaultEnvelopeRaw) : null;
    const email = normalizeEmail(emailRaw);
    const chosenRole = role === 'vendor' ? 'vendor' : 'consumer';
    const rawVendorProfile = vendorProfileRaw
      ? normalizeVendorProfile(vendorProfileRaw, chosenRole === 'vendor')
      : null;
    const vendorProfile =
      chosenRole === 'vendor'
        ? attachGrowthTrialDates(rawVendorProfile)
        : rawVendorProfile;
    const nowSec = Math.floor(Date.now() / 1000);

    await this.pruneExpiredPendingUsers(nowSec);

    if (await this.findUserRecord(username)) {
      throw new ApiError(400, 'That username is already taken');
    }
    if (await this.emailTakenSharded(email)) {
      throw new ApiError(400, 'That email is already registered');
    }

    const argonHash = await hashPasswordArgon2id(password);
    const isFirst = !(await this.hasActiveVerifiedAdminSharded());
    const createdUser: StoredUserRecord = {
      uid: crypto.randomBytes(10).toString('hex'),
      username,
      salt: '',
      iterations: 0,
      hash: argonHash,
      admin: isFirst,
      role: isFirst ? 'admin' : chosenRole,
      msg_visible: chosenRole === 'vendor',
      vendor_profile: vendorProfile,
      approved: true,
      email: null,
      email_verified: false,
      pending: true,
      pending_email: email,
      created: todayIso(),
      created_ts: nowSec,
    };
    await this.saveNewUser(createdUser);

    if (vaultInit) {
      const record: EncryptedVaultRecord = {
        user_id: createdUser.uid,
        vault_salt: vaultInit.vault_salt,
        wrapped_dek_pw: vaultInit.wrapped_dek_pw,
        wrapped_dek_recovery: vaultInit.wrapped_dek_recovery,
        vault_ciphertext: vaultInit.vault_ciphertext,
        version: 1,
        updated_at: nowSec,
      };
      // Store opaque vault JSON directly — zero server compression/decompression
      await this.kv.saveIfUnchanged(VAULT_KEY_PREFIX + createdUser.uid, '', JSON.stringify(record));
    }

    await this.issueCode(createdUser.uid, createdUser.username, email, 'verify');
    return { pending: true, email: maskEmail(email), cooldown: RESEND_COOLDOWN };
  }

  async setEmailForExistingUser(user: StoredUserRecord, emailRaw: string) {
    assertTestAccountEnabledForAuth(user?.uid);
    await this.assertProductionDevAccountsActivated(user?.uid);
    if (mailerMode() === 'off') {
      throw new ApiError(503, 'Email sending is not set up on this server yet.', 'mail_off');
    }
    const email = normalizeEmail(emailRaw);
    if (await this.emailTakenSharded(email, user.uid)) {
      throw new ApiError(400, 'That email is already registered');
    }
    const updated = await this.mutateUserRecord(user.uid, (target) => {
      target.pending_email = email;
      return { changed: true, result: { ...target } };
    });
    await this.issueCode(updated.uid, updated.username, email, 'verify');
    return { pending: true, email: maskEmail(email), cooldown: RESEND_COOLDOWN };
  }

  async resendVerificationCode(user: StoredUserRecord) {
    assertTestAccountEnabledForAuth(user?.uid);
    await this.assertProductionDevAccountsActivated(user?.uid);
    const fresh = await this.userByUid(user.uid);
    if (!fresh || !fresh.pending_email) {
      throw new ApiError(400, 'There is no email waiting to be verified');
    }
    await this.issueCode(fresh.uid, fresh.username, fresh.pending_email, 'verify');
    return { pending: true, email: maskEmail(fresh.pending_email), cooldown: RESEND_COOLDOWN };
  }

  async confirmEmailCode(user: StoredUserRecord, code: string, deviceLabel = 'Web Browser', dashboardOnly = false, device?: Partial<StoredTokenRecord>) {
    assertTestAccountEnabledForAuth(user?.uid);
    await this.assertProductionDevAccountsActivated(user?.uid);
    const fresh = await this.userByUid(user.uid);
    const email = fresh?.pending_email;
    if (!fresh || !email) {
      throw new ApiError(400, 'There is no email waiting to be verified');
    }
    await this.verifyOtp(fresh.uid, email, code, 'verify');
    if (await this.emailTakenSharded(email, fresh.uid)) {
      throw new ApiError(400, 'That email is already registered');
    }
    const anotherAdminExists = await this.hasActiveVerifiedAdminSharded(fresh.uid);
    const confirmed = await this.mutateUserRecord(fresh.uid, (target) => {
      if (!target.pending_email) {
        throw new ApiError(400, 'There is no email waiting to be verified');
      }
      target.email = target.pending_email;
      target.email_verified = true;
      target.pending = false;
      target.pending_email = null;
      if (!isTestAccountUid(target.uid) && !anotherAdminExists) {
        target.admin = true;
        target.role = 'admin';
      } else if (target.admin && anotherAdminExists) {
        target.admin = false;
        if (target.role === 'admin') {
          target.role = target.vendor_profile ? 'vendor' : 'consumer';
        }
      }
      return { changed: true, result: { ...target } };
    });
    const signinOnly = !confirmed.admin && (confirmed.role === 'vendor' || dashboardOnly);
    const token = await this.createToken(confirmed.username, deviceLabel, confirmed.uid, signinOnly ? 'signin' : 'full', device);
    return this.sessionReply(confirmed, token, signinOnly);
  }

  // ---------- Forgot Password / Account Recovery ----------
  async startPasswordReset(identifierRaw: string) {
    const identifier = String(identifierRaw || '').trim();
    if (!identifier) {
      throw new ApiError(400, 'Enter your username or verified email address');
    }
    const user = await this.findUserRecordByIdentifier(identifier);
    assertTestAccountEnabledForAuth(user?.uid);
    await this.assertProductionDevAccountsActivated(user?.uid);
    if (mailerMode() === 'off') {
      throw new ApiError(503, 'Email sending is not set up on this server yet.', 'mail_off');
    }
    if (!user || user.pending || !user.email_verified || !user.email) {
      throw new ApiError(
        400,
        'No verified email is linked to that account. Contact support if you need help.'
      );
    }
    await this.issueCode(user.uid, user.username, user.email, 'reset');
    return { sent: true, username: user.username, email: maskEmail(user.email), cooldown: RESEND_COOLDOWN };
  }

  async issuePasswordResetEnvelope(identifierRaw: string, codeRaw: string) {
    const user = await this.findUserRecordByIdentifier(String(identifierRaw || '').trim());
    assertTestAccountEnabledForAuth(user?.uid);
    await this.assertProductionDevAccountsActivated(user?.uid);
    if (!user || user.pending || !user.email_verified || !user.email) {
      throw new ApiError(400, 'Account or verified email not found');
    }
    await this.verifyOtp(user.uid, user.email, codeRaw, 'reset');
    const resetToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(resetToken, 'utf8').digest('hex');
    await this.kv.setEx(RESET_PROOF_PREFIX + user.uid, tokenHash, 600);
    const { doc: vault } = await this.readRawVault(user.uid);
    return {
      ok: true,
      reset_token: resetToken,
      username: user.username,
      vault_salt: vault?.vault_salt || null,
      wrapped_dek_recovery: vault?.wrapped_dek_recovery || null,
    };
  }

  async confirmPasswordReset(
    identifierRaw: string,
    codeRaw: string,
    newPassword: string,
    opts?: { resetToken?: string; wrappedDekPw?: string }
  ) {
    const user = await this.findUserRecordByIdentifier(String(identifierRaw || '').trim());
    assertTestAccountEnabledForAuth(user?.uid);
    await this.assertProductionDevAccountsActivated(user?.uid);
    if ((newPassword || '').length < MIN_PASSWORD_LEN) {
      throw new ApiError(400, `Password must be at least ${MIN_PASSWORD_LEN} characters`);
    }
    if (!user || user.pending || !user.email_verified || !user.email) {
      throw new ApiError(400, 'Account or verified email not found');
    }

    const resetToken = typeof opts?.resetToken === 'string' ? opts.resetToken.trim() : '';
    if (resetToken) {
      const expectedHash = await this.kv.get(RESET_PROOF_PREFIX + user.uid);
      const actualHash = crypto.createHash('sha256').update(resetToken, 'utf8').digest('hex');
      if (!expectedHash || !timingSafeHexEqual(expectedHash, actualHash)) {
        throw new ApiError(400, 'Reset session expired. Request a new 6-digit reset code.');
      }
      await this.kv.delete(RESET_PROOF_PREFIX + user.uid);
    } else {
      await this.verifyOtp(user.uid, user.email, codeRaw, 'reset');
    }

    const nextWrappedPw =
      typeof opts?.wrappedDekPw === 'string' ? opts.wrappedDekPw.trim() : '';
    if (nextWrappedPw) {
      if (nextWrappedPw.length < 32 || nextWrappedPw.length > 512) {
        throw new ApiError(400, 'Invalid wrapped vault key');
      }
      const { raw: vaultRaw, doc: vault } = await this.readRawVault(user.uid);
      if (vault) {
        const updatedVault: EncryptedVaultRecord = {
          ...vault,
          wrapped_dek_pw: nextWrappedPw,
          updated_at: Math.floor(Date.now() / 1000),
        };
        await this.kv.saveIfUnchanged(
          VAULT_KEY_PREFIX + user.uid,
          fingerprint(vaultRaw),
          JSON.stringify(updatedVault)
        );
      }
    }

    const nextHash = await hashPasswordArgon2id(newPassword);
    await this.mutateUserRecord(user.uid, (target) => {
      target.salt = '';
      target.iterations = 0;
      target.hash = nextHash;
      target.has_local_password = true;
      return { changed: true, result: undefined };
    });
    await this.dropTokensForUid(user.uid);
    return { ok: true, username: user.username };
  }

  async changePassword(
    user: StoredUserRecord,
    currentPassword: string,
    newPassword: string,
    deviceLabel = 'Web Browser',
    nextWrappedDekPwRaw?: string
  ): Promise<string> {
    assertTestAccountEnabledForAuth(user?.uid);
    await this.assertProductionDevAccountsActivated(user?.uid);
    let verified: StoredUserRecord = user;
    if (user.has_local_password !== false) {
      const res = await this.verifyCredentials(user.username, currentPassword, true);
      if (!res.user) {
        throw new ApiError(401, 'Current password is incorrect');
      }
      verified = res.user;
    }
    if ((newPassword || '').length < MIN_PASSWORD_LEN) {
      throw new ApiError(400, `Password must be at least ${MIN_PASSWORD_LEN} characters`);
    }
    const nextWrappedPw = typeof nextWrappedDekPwRaw === 'string' ? nextWrappedDekPwRaw.trim() : '';
    if (nextWrappedPw) {
      if (nextWrappedPw.length < 32 || nextWrappedPw.length > 512) {
        throw new ApiError(400, 'Invalid wrapped vault key');
      }
      const { raw: vaultRaw, doc: vault } = await this.readRawVault(verified.uid);
      if (vault) {
        const updatedVault: EncryptedVaultRecord = {
          ...vault,
          wrapped_dek_pw: nextWrappedPw,
          updated_at: Math.floor(Date.now() / 1000),
        };
        await this.kv.saveIfUnchanged(
          VAULT_KEY_PREFIX + verified.uid,
          fingerprint(vaultRaw),
          JSON.stringify(updatedVault)
        );
      }
    }

    const nextHash = await hashPasswordArgon2id(newPassword);
    await this.mutateUserRecord(verified.uid, (target) => {
      target.salt = '';
      target.iterations = 0;
      target.hash = nextHash;
      target.has_local_password = true;
      return { changed: true, result: undefined };
    });
    await this.dropTokensForUid(verified.uid);
    return this.createToken(verified.username, deviceLabel, verified.uid);
  }

  async renameUsername(user: StoredUserRecord, newUsernameRaw: string): Promise<string> {
    const current = await this.userByUid(user.uid);
    if (!current) throw new ApiError(404, 'Account not found');
    const unameCheck = validateUsernamePolicy(newUsernameRaw, {
      allowAdminOwned: Boolean(current.admin),
    });
    if (!unameCheck.ok) {
      throw new ApiError(400, unameCheck.error);
    }
    const nextName = unameCheck.username;
    if (nextName === current.username) {
      throw new ApiError(400, 'That is already your username');
    }
    const other = await this.findUserRecord(nextName);
    if (other && other.uid !== current.uid) {
      throw new ApiError(400, 'That username is already taken');
    }
    await this.mutateUserRecord(current.uid, (target) => {
      target.previous_usernames = [...(target.previous_usernames || []), target.username].slice(-10);
      target.username = nextName;
      return { changed: true, result: undefined };
    });
    return nextName;
  }

  async updateProfileSettings(
    user: StoredUserRecord,
    payload: {
      msg_visible?: boolean;
      vendor_profile?: unknown;
      enable_vendor?: boolean;
    }
  ) {
    if ((payload.enable_vendor === true || payload.vendor_profile !== undefined) && user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Household accounts cannot be promoted to Business accounts. Sign in or register with a separate Business account.', 'BUSINESS_ACCOUNT_REQUIRED');
    }
    let nextProfile: VendorProfile | null | undefined;
    if (payload.vendor_profile !== undefined) {
      nextProfile = normalizeVendorProfile(
        payload.vendor_profile,
        Boolean(payload.enable_vendor || user.role === 'vendor')
      );
    }

    const updated = await this.mutateUserRecord(user.uid, (target) => {
      let changed = false;
      if (typeof payload.msg_visible === 'boolean' && target.msg_visible !== payload.msg_visible) {
        target.msg_visible = payload.msg_visible;
        changed = true;
      }
      if (nextProfile !== undefined) {
        target.vendor_profile =
          target.role === 'vendor' || target.admin
            ? attachGrowthTrialDates(nextProfile, target.vendor_profile)
            : nextProfile;
        if (payload.msg_visible === undefined && target.msg_visible !== false) {
          target.msg_visible = true;
        }
        changed = true;
      } else if (payload.enable_vendor && target.vendor_profile) {
        target.vendor_profile = attachGrowthTrialDates(target.vendor_profile, target.vendor_profile);
        changed = true;
      }
      return { changed, result: { ...target } };
    });

    if (updated.vendor_profile) {
      const vState = await this.loadVendorState(updated.uid);
      await this.rebuildPublicVendorListings(updated, vState.skus);
    }

    return {
      msg_visible: Boolean(updated.msg_visible),
      role: updated.role,
      vendor_profile: updated.vendor_profile || null,
    };
  }

  async deleteOwnAccount(
    username: string,
    password: string,
    opts?: { confirm?: string; firebaseIdToken?: string }
  ): Promise<void> {
    const existing = await this.findUserRecord(username);
    if (!existing) {
      throw new ApiError(404, 'Account not found');
    }
    assertTestAccountEnabledForAuth(existing.uid);
    await this.assertProductionDevAccountsActivated(existing.uid);
    let user: StoredUserRecord = existing;
    if (existing.has_local_password === false) {
      const hasConfirm = opts?.confirm === 'DELETE';
      let hasValidToken = false;
      if (!hasConfirm && opts?.firebaseIdToken) {
        const claims = await verifyFirebaseIdToken(
          opts.firebaseIdToken,
          (process.env.FIREBASE_PROJECT_ID || '').trim() || undefined,
          { allowDefaultProjectFallback: classifyRuntimeEnvironment().isProduction }
        ).catch(() => null);
        if (claims && existing.firebase_uid && claims.uid === existing.firebase_uid) {
          hasValidToken = true;
        }
      }
      if (!hasConfirm && !hasValidToken) {
        throw new ApiError(400, 'Type DELETE to confirm account deletion');
      }
    } else {
      const res = await this.verifyCredentials(username, password, true);
      if (!res.user) {
        throw new ApiError(401, res.error || WRONG_LOGIN);
      }
      user = res.user;
    }

    if (user.admin && (await this.hasOtherNonTestUsers(user.uid))) {
      throw new ApiError(400, 'Remove other accounts before deleting the admin account');
    }

    const uid = user.uid;
    await this.dropTokensForUid(uid);
    await this.kv.delete(USER_RECORD_PREFIX + uid).catch(() => undefined);
    await this.syncUserDirectories(user, null).catch(() => undefined);
    await this.removeSupportThreadIndex(uid).catch(() => undefined);
    await this.removeVendorListingsForUid(uid).catch(() => undefined);
    // Remove ads & M-Pesa payments owned by the deleted account
    try {
      const adsRaw = await this.kv.get(MARKET_ADS_KEY);
      const adsDoc = decodePayload<{ ads?: SponsoredAd[] }>(adsRaw) || {};
      const nextAds = (adsDoc.ads || []).filter((a) => a.owner_uid !== uid);
      if (nextAds.length !== (adsDoc.ads || []).length) {
        await this.kv.saveIfUnchanged(MARKET_ADS_KEY, fingerprint(adsRaw), encodePayload({ ads: nextAds }, true));
        await this.kv.bump(MARKET_REV_KEY);
      }
      const payRaw = await this.kv.get(MPESA_PAYMENTS_KEY);
      const payList = decodePayload<MpesaPaymentRecord[]>(payRaw) || [];
      const nextPays = payList.filter((p) => p.owner_uid !== uid);
      if (nextPays.length !== payList.length) {
        await this.kv.saveIfUnchanged(MPESA_PAYMENTS_KEY, fingerprint(payRaw), encodePayload(nextPays, true));
      }
    } catch {
      // ignore non-critical cleanup failure
    }
    const files = await this.listEncryptedFiles(uid).catch(() => []);
    for (const f of files) {
      await this.deleteEncryptedFile(uid, f.file_id).catch(() => undefined);
    }
    const keys = [
      DATA_KEY_PREFIX + uid,
      REV_KEY_PREFIX + uid,
      VAULT_KEY_PREFIX + uid,
      VAULT_FILE_META_PREFIX + uid,
      RESET_PROOF_PREFIX + uid,
      MSG_KEY_PREFIX + uid,
      PEER_THREADS_PREFIX + uid,
      MARK_PREFIX + uid,
      VENDOR_STATE_PREFIX + uid,
      `${CODE_KEY_PREFIX}${uid}:code`,
      `${CODE_KEY_PREFIX}${uid}:tries`,
      `${CODE_KEY_PREFIX}${uid}:cool`,
      `${CODE_KEY_PREFIX}${uid}:sends`,
      `${RESET_KEY_PREFIX}${uid}:code`,
      `${RESET_KEY_PREFIX}${uid}:tries`,
      `${RESET_KEY_PREFIX}${uid}:cool`,
      `${RESET_KEY_PREFIX}${uid}:sends`,
    ];
    await Promise.all(keys.map((k) => this.kv.delete(k).catch(() => undefined)));
  }

  // ---------- Zero-Knowledge E2EE Vaults & Encrypted Binary Blobs (Zero Server Crypto) ----------
  async initializeVaultEnvelope(uid: string, rawPayload: unknown) {
    const init = this.sanitizeVaultInit(rawPayload);
    if (!init) throw new ApiError(400, 'Missing encrypted vault envelope');
    const { raw, doc } = await this.readRawVault(uid);
    if (doc && doc.wrapped_dek_pw) {
      throw new ApiError(409, 'Encrypted vault already initialized');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const record: EncryptedVaultRecord = {
      user_id: uid,
      vault_salt: init.vault_salt,
      wrapped_dek_pw: init.wrapped_dek_pw,
      wrapped_dek_recovery: init.wrapped_dek_recovery,
      vault_ciphertext: init.vault_ciphertext,
      version: 1,
      updated_at: nowSec,
    };
    await this.kv.saveIfUnchanged(VAULT_KEY_PREFIX + uid, fingerprint(raw), JSON.stringify(record));
    return {
      ok: true,
      vault_envelope: {
        vault_salt: record.vault_salt,
        wrapped_dek_pw: record.wrapped_dek_pw,
        has_recovery: true,
        version: record.version,
        updated_at: record.updated_at,
      } satisfies VaultEnvelope,
    };
  }

  async disableVaultEnvelope(
    user: StoredUserRecord,
    opts: { password?: string; confirm?: string; firebaseIdToken?: string }
  ): Promise<{ ok: true }> {
    if (user.has_local_password !== false) {
      const res = await this.verifyCredentials(user.username, opts.password || '', true);
      if (!res.user) {
        throw new ApiError(401, 'Current password is required to disable encryption');
      }
    } else {
      const hasConfirm = opts.confirm === 'DISABLE';
      let hasValidToken = false;
      if (!hasConfirm && opts.firebaseIdToken) {
        const claims = await verifyFirebaseIdToken(
          opts.firebaseIdToken,
          (process.env.FIREBASE_PROJECT_ID || '').trim() || undefined,
          { allowDefaultProjectFallback: classifyRuntimeEnvironment().isProduction }
        ).catch(() => null);
        if (claims && user.firebase_uid && claims.uid === user.firebase_uid) {
          hasValidToken = true;
        }
      }
      if (!hasConfirm && !hasValidToken) {
        throw new ApiError(400, 'Confirm disabling end-to-end encryption');
      }
    }
    await this.kv.delete(VAULT_KEY_PREFIX + user.uid).catch(() => undefined);
    return { ok: true };
  }

  async pullEncryptedVault(uid: string) {
    const { doc } = await this.readRawVault(uid);
    if (!doc) {
      return {
        exists: false,
        vault_salt: null,
        wrapped_dek_pw: null,
        vault_ciphertext: '',
        version: 0,
        updated_at: 0,
      };
    }
    return {
      exists: true,
      vault_salt: doc.vault_salt,
      wrapped_dek_pw: doc.wrapped_dek_pw,
      vault_ciphertext: doc.vault_ciphertext,
      version: doc.version,
      updated_at: doc.updated_at,
    };
  }

  async pushEncryptedVault(uid: string, vaultCiphertextRaw: string, expectedVersion: number) {
    const vaultCiphertext = String(vaultCiphertextRaw || '').trim();
    if (!vaultCiphertext || vaultCiphertext.length > 8_000_000) {
      throw new ApiError(400, 'Invalid encrypted vault ciphertext');
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { raw, doc } = await this.readRawVault(uid);
      if (!doc) {
        throw new ApiError(404, 'Encrypted vault envelope not initialized');
      }
      const isInitialEmptyPush = !doc.vault_ciphertext && (expectedVersion === 0 || expectedVersion === 1);
      if (!isInitialEmptyPush && doc.version !== expectedVersion) {
        return {
          conflict: true as const,
          vault_ciphertext: doc.vault_ciphertext,
          version: doc.version,
          updated_at: doc.updated_at,
        };
      }
      const nextVersion = isInitialEmptyPush ? 1 : doc.version + 1;
      const nowSec = Math.floor(Date.now() / 1000);
      const nextDoc: EncryptedVaultRecord = {
        ...doc,
        vault_ciphertext: vaultCiphertext,
        version: nextVersion,
        updated_at: nowSec,
      };
      try {
        await this.kv.saveIfUnchanged(
          VAULT_KEY_PREFIX + uid,
          fingerprint(raw),
          JSON.stringify(nextDoc)
        );
        return {
          conflict: false as const,
          version: nextVersion,
          updated_at: nowSec,
        };
      } catch (err) {
        if (err instanceof ConflictError && attempt < 2) continue;
        throw err;
      }
    }
    throw new ApiError(409, 'Vault updated on another device');
  }

  private resolveSafeVaultFilePath(uid: string, fileId: string): string {
    if (!FILE_ID_RE.test(uid) && !/^[a-f0-9]{10,32}$/i.test(uid)) {
      throw new ApiError(400, 'Invalid account identifier');
    }
    if (!FILE_ID_RE.test(fileId)) {
      throw new ApiError(400, 'Invalid file identifier');
    }
    const baseDir = path.resolve(this.vaultFilesDir, uid);
    const targetPath = path.resolve(baseDir, `${fileId}.enc`);
    if (!targetPath.startsWith(baseDir + path.sep)) {
      throw new ApiError(400, 'Invalid file path');
    }
    return targetPath;
  }

  async listEncryptedFiles(uid: string): Promise<EncryptedFileMeta[]> {
    const raw = await this.kv.get(VAULT_FILE_META_PREFIX + uid);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as EncryptedFileMeta[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async putEncryptedFile(uid: string, fileId: string, mimeType: string, bytes: Buffer): Promise<EncryptedFileMeta> {
    if (!FILE_ID_RE.test(fileId)) {
      throw new ApiError(400, 'Invalid encrypted file ID');
    }
    if (!Buffer.isBuffer(bytes) || bytes.byteLength < 40 || bytes.byteLength > MAX_ENCRYPTED_BLOB_WIRE_BYTES) {
      throw new ApiError(413, 'Encrypted file must be between 40 bytes and 2 MB');
    }
    const cleanMime = String(mimeType || 'application/octet-stream').trim().slice(0, 80);
    const meta: EncryptedFileMeta = {
      file_id: fileId,
      size_bytes: bytes.byteLength,
      mime_type: cleanMime,
      created_at: Math.floor(Date.now() / 1000),
    };

    if (this.kv.isRemote) {
      await this.kv.saveIfUnchanged(
        `${VAULT_BLOB_PREFIX}${uid}:${fileId}`,
        fingerprint(await this.kv.get(`${VAULT_BLOB_PREFIX}${uid}:${fileId}`)),
        bytes.toString('base64')
      );
    } else {
      const target = this.resolveSafeVaultFilePath(uid, fileId);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, target);
    }

    const rawList = await this.kv.get(VAULT_FILE_META_PREFIX + uid);
    const list = await this.listEncryptedFiles(uid);
    const nextList = [meta, ...list.filter((f) => f.file_id !== fileId)].slice(0, 200);
    await this.kv.saveIfUnchanged(
      VAULT_FILE_META_PREFIX + uid,
      fingerprint(rawList),
      JSON.stringify(nextList)
    );
    return meta;
  }

  async getEncryptedFile(uid: string, fileId: string): Promise<Buffer> {
    if (!FILE_ID_RE.test(fileId)) {
      throw new ApiError(400, 'Invalid encrypted file ID');
    }
    if (this.kv.isRemote) {
      const b64 = await this.kv.get(`${VAULT_BLOB_PREFIX}${uid}:${fileId}`);
      if (!b64) throw new ApiError(404, 'Encrypted attachment not found');
      return Buffer.from(b64, 'base64');
    }
    const target = this.resolveSafeVaultFilePath(uid, fileId);
    if (!fs.existsSync(target)) {
      throw new ApiError(404, 'Encrypted attachment not found');
    }
    return fs.readFileSync(target);
  }

  async deleteEncryptedFile(uid: string, fileId: string): Promise<void> {
    if (!FILE_ID_RE.test(fileId)) {
      throw new ApiError(400, 'Invalid encrypted file ID');
    }
    if (this.kv.isRemote) {
      await this.kv.delete(`${VAULT_BLOB_PREFIX}${uid}:${fileId}`).catch(() => undefined);
    } else {
      const target = this.resolveSafeVaultFilePath(uid, fileId);
      try {
        fs.unlinkSync(target);
      } catch {
        // ignore missing blob
      }
    }
    const rawList = await this.kv.get(VAULT_FILE_META_PREFIX + uid);
    if (rawList) {
      const list = await this.listEncryptedFiles(uid);
      const nextList = list.filter((f) => f.file_id !== fileId);
      await this.kv
        .saveIfUnchanged(VAULT_FILE_META_PREFIX + uid, fingerprint(rawList), JSON.stringify(nextList))
        .catch(() => undefined);
    }
  }

  // ---------- Household Data & Sync ----------
  async dataForUid(uid: string): Promise<HouseholdData> {
    const raw = await this.kv.get(DATA_KEY_PREFIX + uid);
    const decoded = decodePayload<Partial<HouseholdData>>(raw);
    return decoded ? withStaticProducts(decoded) : emptyHouseholdData();
  }

  async getPolicies(): Promise<Policies> {
    const raw = await this.kv.get(POLICIES_KEY);
    const doc = decodePayload<Partial<Policies>>(raw);
    return mergeStoredPolicies(doc);
  }

  async syncMeta(uid: string): Promise<{ rev: number; policies: Policies }> {
    const [revRaw, polRaw] = await this.kv.getMany([REV_KEY_PREFIX + uid, POLICIES_KEY]);
    const rev = revRaw !== null ? Number.parseInt(revRaw, 10) || 0 : 0;
    const doc = decodePayload<Partial<Policies>>(polRaw);
    const policies = mergeStoredPolicies(doc);
    return { rev, policies };
  }

  async syncChanges(uid: string, changes: SyncChange[]) {
    const dataKey = DATA_KEY_PREFIX + uid;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const raw = await this.kv.get(dataKey);
      const current = decodePayload<Partial<HouseholdData>>(raw);
      const hydrated = current ? withStaticProducts(current) : emptyHouseholdData();
      const { data: merged, conflicts } = applyChanges(hydrated, changes);
      if (!deepEqual(merged, hydrated)) {
        const compact = stripStaticProducts(merged);
        try {
          await this.kv.saveIfUnchanged(dataKey, fingerprint(raw), encodePayload(compact, true));
          const rev = await this.kv.bump(REV_KEY_PREFIX + uid);
          return { data: merged, rev, conflicts };
        } catch (err) {
          if (err instanceof ConflictError && attempt < 2) continue;
          if (err instanceof ConflictError) {
            throw new ApiError(409, 'The account is busy. Try again');
          }
          throw err;
        }
      }
      const revRaw = await this.kv.get(REV_KEY_PREFIX + uid);
      return {
        data: hydrated,
        rev: revRaw !== null ? Number.parseInt(revRaw, 10) || 0 : 0,
        conflicts,
      };
    }
    throw new ApiError(409, 'The account is busy. Try again');
  }

  // ---------- Market Prices, Vendor Listings & Sponsored Ads ----------
  private canUserDeletePrice(entry: MarketPriceEntry, user: StoredUserRecord): boolean {
    if (user.admin) return true;
    if (entry.owner_uid) return entry.owner_uid === user.uid;
    return !entry.anonymous && entry.display_name.toLowerCase() === user.username.toLowerCase();
  }

  private sanitizePriceForViewer(
    entry: MarketPriceEntry,
    user: StoredUserRecord,
    visibleByUid: Map<string, boolean>
  ): MarketPriceEntry {
    const isMine = entry.owner_uid
      ? entry.owner_uid === user.uid
      : !entry.anonymous && entry.display_name.toLowerCase() === user.username.toLowerCase();
    const isAnon = Boolean(entry.anonymous || entry.display_name === 'Anonymous');
    const allowMsg =
      !isAnon && !isMine && entry.owner_uid ? Boolean(visibleByUid.get(entry.owner_uid)) : false;
    return {
      id: entry.id,
      product: entry.product,
      brand: entry.brand || '',
      ...(entry.barcode ? { barcode: entry.barcode } : {}),
      qty: entry.qty,
      unit: entry.unit,
      store: entry.store,
      price: entry.price,
      display_name: entry.display_name,
      date: entry.date,
      anonymous: isAnon,
      is_mine: isMine,
      owner_uid: !isAnon ? entry.owner_uid : undefined,
      allow_message: allowMsg,
      entry_type: entry.entry_type || 'purchase',
      verified: entry.verified !== false,
      ...(entry.source_kind ? { source_kind: entry.source_kind } : {}),
      ...(entry.image_url ? { image_url: entry.image_url } : {}),
    };
  }

  async marketFeed(user: StoredUserRecord, clientRev: number | null = null, includeAllAds = false) {
    await this.ensureLegacyPitchPurged();
    const [revRaw, pricesRaw, adsRaw] = await this.kv.getMany([
      MARKET_REV_KEY,
      MARKET_PRICES_KEY,
      MARKET_ADS_KEY,
    ]);
    const rev = revRaw !== null ? Number.parseInt(revRaw, 10) || 0 : 0;
    if (clientRev !== null && clientRev === rev && rev > 0) {
      return { changed: false as const, rev };
    }

    const pricesDoc = decodePayload<{ entries?: MarketPriceEntry[] }>(pricesRaw) || {};
    const rawEntries = pricesDoc.entries || [];
    const ownerUids = Array.from(
      new Set(
        rawEntries
          .filter((e) => e.owner_uid && !e.anonymous && e.display_name !== 'Anonymous')
          .map((e) => e.owner_uid!)
      )
    );
    const ownerMap = await this.usersByUids(ownerUids);
    const visibleByUid = new Map<string, boolean>();
    for (const [uid, u] of ownerMap.entries()) {
      if (!u.pending) visibleByUid.set(uid, Boolean(u.msg_visible));
    }

    const adsDoc = decodePayload<{ ads?: SponsoredAd[] }>(adsRaw) || {};
    const prices = rawEntries.map((e) => this.sanitizePriceForViewer(e, user, visibleByUid));
    let ads = [...(adsDoc.ads || [])];
    const adOwnerUids = Array.from(
      new Set(ads.map((a) => a.owner_uid).filter((u): u is string => Boolean(u)))
    );
    if (adOwnerUids.length > 0) {
      const adOwnerMap = await this.usersByUids(adOwnerUids);
      ads = ads.map((a) => {
        const owner = a.owner_uid ? adOwnerMap.get(a.owner_uid) : undefined;
        if (!owner?.vendor_profile) return a;
        return {
          ...a,
          owner_business_type:
            a.owner_business_type ||
            (owner.vendor_profile.business_type
              ? normalizeBusinessVerticalId(owner.vendor_profile.business_type)
              : undefined),
          verified_b2b_supplier:
            a.verified_b2b_supplier || Boolean(owner.vendor_profile.verified_b2b_supplier) || undefined,
        };
      });
    }
    if (!includeAllAds) {
      ads = sortLiveAds(ads.filter((a) => isAdLive(a)));
    }
    return { changed: true as const, rev, prices, ads };
  }

  async reportMarketPrice(user: StoredUserRecord, priceId: string, reason: string) {
    const cleanId = String(priceId || '').trim();
    const cleanReason = String(reason || '').trim().slice(0, 300);
    if (!cleanId) throw new ApiError(400, 'Missing listing id');
    if (!cleanReason) throw new ApiError(400, 'Please explain why you are reporting this listing');

    const raw = await this.kv.get(MARKET_PRICES_KEY);
    const doc = decodePayload<{ entries?: MarketPriceEntry[] }>(raw) || {};
    const entry = (doc.entries || []).find((e) => e.id === cleanId);
    if (!entry) throw new ApiError(404, 'Market price listing not found');

    await this.addSystemMessage(
      user.uid,
      `[Listing Report] User @${user.username} reported listing #${entry.id} ("${entry.product}" at ${entry.store}, Ksh ${entry.price}, shared by ${entry.display_name}). Reason: ${cleanReason}`
    );
    return { ok: true };
  }

  async shareMarketPrice(user: StoredUserRecord, payload: Record<string, unknown>) {
    const entryId = crypto.randomBytes(5).toString('hex');
    let entry: MarketPriceEntry;
    try {
      entry = normalizeMarketEntry(payload, user.username, entryId, todayIso(), user.uid);
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : 'Invalid price entry');
    }

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(MARKET_PRICES_KEY);
      const doc = decodePayload<{ entries?: MarketPriceEntry[] }>(raw) || {};
      const entries = [entry, ...(doc.entries || []).filter((e) => e.id !== entry.id)].slice(
        0,
        MARKET_MAX_ENTRIES
      );
      try {
        await this.kv.saveIfUnchanged(MARKET_PRICES_KEY, fingerprint(raw), encodePayload({ entries }, true));
        const rev = await this.kv.bump(MARKET_REV_KEY);
        await this.upsertVerifiedCatalogItems([
          {
            name: entry.product,
            brand: entry.brand || undefined,
            barcode: entry.barcode,
            department: normalizeBusinessVerticalId(String(payload.category || payload.department || 'Shopping')),
            unit: entry.unit,
            verified_price: entry.price,
            verified_source: entry.barcode || entry.source_kind === 'barcode' ? 'barcode' : 'crowd',
            verified_store: entry.store,
            verified_county: typeof payload.county === 'string' ? payload.county.trim() : undefined,
            image_url: entry.image_url,
          },
        ]).catch(() => undefined);
        return {
          entry: this.sanitizePriceForViewer(entry, user, new Map([[user.uid, Boolean(user.msg_visible)]])),
          rev,
        };
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'Market feed is busy. Please try again.');
        }
        throw err;
      }
    }
    throw new ApiError(500, 'Could not share price.');
  }

  async deleteMarketPrice(user: StoredUserRecord, priceId: string, reason?: string) {
    const targetId = String(priceId || '').trim();
    if (!targetId) throw new ApiError(400, 'Missing price id');

    let removedEntry: MarketPriceEntry | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(MARKET_PRICES_KEY);
      const doc = decodePayload<{ entries?: MarketPriceEntry[] }>(raw) || {};
      const existing = doc.entries || [];
      const found = existing.find((e) => e.id === targetId);
      if (!found) {
        throw new ApiError(404, 'Market price entry not found');
      }
      if (!this.canUserDeletePrice(found, user)) {
        throw new ApiError(403, 'You can only remove market prices you shared.');
      }
      removedEntry = found;
      const kept = existing.filter((e) => e.id !== targetId);
      try {
        await this.kv.saveIfUnchanged(
          MARKET_PRICES_KEY,
          fingerprint(raw),
          encodePayload({ entries: kept }, true)
        );
        await this.kv.bump(MARKET_REV_KEY);
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'Market feed is busy. Please try again.');
        }
        throw err;
      }
    }

    if (removedEntry && user.admin) {
      let targetUid = removedEntry.owner_uid || '';
      if (!targetUid && !removedEntry.anonymous && removedEntry.display_name) {
        const owner = await this.findUserRecord(removedEntry.display_name);
        if (owner) targetUid = owner.uid;
      }
      if (targetUid && targetUid !== user.uid) {
        const cleanReason =
          String(reason || '').trim().slice(0, 300) || 'Violated community price guidelines';
        const brandTxt = removedEntry.brand ? ` (${removedEntry.brand})` : '';
        await this.addSystemMessage(
          targetUid,
          `Moderation notice: Your shared market price for "${removedEntry.product}${brandTxt}" at ${removedEntry.store} was removed by Admin. Reason: ${cleanReason}.`
        );
      }
    }

    const [revRaw] = await this.kv.getMany([MARKET_REV_KEY]);
    const rev = revRaw !== null ? Number.parseInt(revRaw, 10) || 0 : 0;
    return { deleted: targetId, rev };
  }

  async updateMarketPrice(user: StoredUserRecord, payload: Record<string, unknown>) {
    const targetId = String(payload.id || '').trim();
    if (!targetId) throw new ApiError(400, 'Missing price id');

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(MARKET_PRICES_KEY);
      const doc = decodePayload<{ entries?: MarketPriceEntry[] }>(raw) || {};
      const existing = doc.entries || [];
      const idx = existing.findIndex((e) => e.id === targetId);
      if (idx < 0) {
        throw new ApiError(404, 'Market price entry not found');
      }
      const found = existing[idx];
      if (!this.canUserDeletePrice(found, user)) {
        throw new ApiError(403, 'You can only edit market prices you shared.');
      }

      const nextAnon =
        payload.anonymous !== undefined ? Boolean(payload.anonymous) : Boolean(found.anonymous);
      const ownerDisplayName =
        found.display_name && found.display_name !== 'Anonymous'
          ? found.display_name
          : user.username;
      let updated: MarketPriceEntry;
      try {
        updated = normalizeMarketEntry(
          {
            ...found,
            ...payload,
            anonymous: nextAnon,
          },
          ownerDisplayName,
          found.id,
          found.date,
          found.owner_uid || user.uid
        );
      } catch (err) {
        throw new ApiError(400, err instanceof Error ? err.message : 'Invalid market price entry');
      }

      const entries = [...existing];
      entries[idx] = updated;
      try {
        await this.kv.saveIfUnchanged(
          MARKET_PRICES_KEY,
          fingerprint(raw),
          encodePayload({ entries }, true)
        );
        const rev = await this.kv.bump(MARKET_REV_KEY);
        await this.upsertVerifiedCatalogItems([
          {
            name: updated.product,
            brand: updated.brand || undefined,
            barcode: updated.barcode,
            department: normalizeBusinessVerticalId(String(payload.category || payload.department || 'Shopping')),
            unit: updated.unit,
            verified_price: updated.price,
            verified_source: updated.barcode || updated.source_kind === 'barcode' ? 'barcode' : 'crowd',
            verified_store: updated.store,
            verified_county: typeof payload.county === 'string' ? payload.county.trim() : undefined,
            image_url: updated.image_url,
          },
        ]).catch(() => undefined);
        const ownerRec = updated.owner_uid ? await this.userByUid(updated.owner_uid) : null;
        const visibleByUid = new Map<string, boolean>();
        if (ownerRec && !ownerRec.pending) {
          visibleByUid.set(ownerRec.uid, Boolean(ownerRec.msg_visible));
        }
        return {
          entry: this.sanitizePriceForViewer(updated, user, visibleByUid),
          rev,
        };
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'Market feed is busy. Please try again.');
        }
        throw err;
      }
    }
    throw new ApiError(500, 'Could not update market price.');
  }

  private requireAdmin(user: StoredUserRecord): void {
    if (!user.admin) {
      throw new ApiError(403, 'Not allowed');
    }
  }

  async adminListAds(user: StoredUserRecord): Promise<SponsoredAd[]> {
    this.requireAdmin(user);
    const doc = decodePayload<{ ads?: SponsoredAd[] }>(await this.kv.get(MARKET_ADS_KEY)) || {};
    return [...(doc.ads || [])];
  }

  private async mutateAds(
    user: StoredUserRecord,
    change: (ads: SponsoredAd[]) => SponsoredAd[],
    allowVendor = false
  ): Promise<{ ads: SponsoredAd[]; rev: number }> {
    if (!allowVendor) this.requireAdmin(user);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(MARKET_ADS_KEY);
      const doc = decodePayload<{ ads?: SponsoredAd[] }>(raw) || {};
      const updated = change([...(doc.ads || [])]).slice(0, MAX_ADS);
      try {
        await this.kv.saveIfUnchanged(
          MARKET_ADS_KEY,
          fingerprint(raw),
          encodePayload({ ads: updated }, true)
        );
        const rev = await this.kv.bump(MARKET_REV_KEY);
        return { ads: updated, rev };
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'Ads storage is busy. Try again.');
        }
        throw err;
      }
    }
    return { ads: [], rev: 0 };
  }

  async adminSaveAd(user: StoredUserRecord, payload: Record<string, unknown>) {
    const adId = String(payload.id || '').trim() || crypto.randomBytes(5).toString('hex');
    let ad: SponsoredAd;
    try {
      ad = normalizeAd(payload, adId, nowUtcIso().slice(0, 19));
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : 'Invalid ad');
    }
    return this.mutateAds(user, (ads) => {
      const idx = ads.findIndex((a) => a.id === adId);
      if (idx >= 0) {
        ads[idx] = { ...ads[idx], ...ad };
      } else {
        ads.unshift(ad);
      }
      return ads;
    });
  }

  async vendorSubmitAd(user: StoredUserRecord, payload: Record<string, unknown>) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const adId = crypto.randomBytes(5).toString('hex');
    const profile = user.vendor_profile;
    let ad: SponsoredAd;
    try {
      ad = normalizeAd(
        {
          ...payload,
          sponsor: payload.sponsor || profile?.shop_name || user.username,
          shop_name: payload.shop_name || profile?.shop_name || user.username,
          county: payload.county || profile?.county,
          town: payload.town || profile?.town,
          exact_location: payload.exact_location || profile?.exact_location,
          contact_info: payload.contact_info || profile?.contact_info,
          owner_uid: user.uid,
          owner_username: user.username,
          owner_business_type: profile?.business_type
            ? normalizeBusinessVerticalId(profile.business_type)
            : undefined,
          verified_b2b_supplier: Boolean(profile?.verified_b2b_supplier) || undefined,
          active: Boolean(user.admin && payload.active !== false),
          status: user.admin ? 'published' : 'unpaid',
        },
        adId,
        nowUtcIso().slice(0, 19)
      );
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : 'Invalid ad submission');
    }
    const res = await this.mutateAds(user, (ads) => [ad, ...ads], true);
    await this.stampVendorActivity(user.uid, { last_promo_posted_at: nowUtcIso() }).catch(() => undefined);
    return { ad, rev: res.rev };
  }

  async requestAdPublish(
    user: StoredUserRecord,
    payload: Record<string, unknown>,
    baseUrl = ''
  ) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const phone = normalizeKenyaMsisdn(payload.phone);
    const adId = String(payload.id || '').trim() || `ad_${crypto.randomBytes(5).toString('hex')}`;
    const policies = await this.getPolicies();
    const tierSpec = resolveAdTierSpec(payload.ad_tier, policies.pricing);
    const feeKes = tierSpec.amount_kes;
    const profile = user.vendor_profile;

    let ad: SponsoredAd;
    try {
      ad = normalizeAd(
        {
          ...payload,
          id: adId,
          sponsor: payload.sponsor || payload.shop_name || profile?.shop_name || user.username,
          shop_name: payload.shop_name || profile?.shop_name || user.username,
          county: payload.county || profile?.county,
          town: payload.town || profile?.town,
          exact_location: payload.exact_location || profile?.exact_location,
          contact_info: payload.contact_info || profile?.contact_info,
          owner_uid: user.uid,
          owner_username: user.username,
          owner_business_type: profile?.business_type
            ? normalizeBusinessVerticalId(profile.business_type)
            : undefined,
          verified_b2b_supplier: Boolean(profile?.verified_b2b_supplier) || undefined,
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
      throw new ApiError(400, err instanceof Error ? err.message : 'Invalid ad details');
    }

    await this.mutateAds(
      user,
      (ads) => {
        const idx = ads.findIndex((a) => a.id === ad.id);
        if (idx >= 0) ads[idx] = { ...ads[idx], ...ad };
        else ads.unshift(ad);
        return ads;
      },
      true
    );
    await this.stampVendorActivity(user.uid, { last_promo_posted_at: nowUtcIso() }).catch(() => undefined);

    const stkMap = await this.loadPlatformStkProfilesMap();
    const cbToken = generateCallbackToken();
    const cbHash = hashCallbackToken(cbToken);
    let stkRes: Awaited<ReturnType<typeof triggerPlatformStkPush>>;
    try {
      stkRes = await triggerPlatformStkPush({
        purpose: 'ads',
        storedMap: stkMap,
        kekSecret: await this.platformDarajaKekSecretAsync(),
        requireExplicitKek: isStrictSecretsEnvironment(),
        envFallback: this.platformStkEnvFallback(),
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
      if (code === 'mpesa_not_configured' || status === 503) {
        throw new ApiError(
          503,
          'M-Pesa Express payment gateway is not configured on this server yet. Your ad draft has been saved as Unpaid.',
          'mpesa_not_configured'
        );
      }
      const errMsg = err instanceof Error ? err.message : 'Safaricom M-Pesa Express STK push failed';
      await this.appendFailedStkLog({
        id: `stkfail_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        owner_uid: user.uid,
        username: user.username,
        shop_name: user.vendor_profile?.shop_name || user.username,
        payment_purpose: 'AD_PROMOTION',
        phone,
        amount_kes: feeKes,
        error_message: errMsg,
        created_at: nowUtcIso(),
      }).catch(() => undefined);
      throw new ApiError(502, errMsg);
    }

    const stamp = nowUtcIso();
    const payment: MpesaPaymentRecord = {
      checkout_request_id: stkRes.checkoutRequestId,
      merchant_request_id: stkRes.merchantRequestId,
      ad_id: ad.id,
      owner_uid: user.uid,
      phone,
      amount: feeKes,
      payment_purpose: 'AD_PROMOTION',
      status: 'pending',
      created: stamp,
      updated: stamp,
      callback_token_hash: cbHash,
    };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const raw = await this.kv.get(MPESA_PAYMENTS_KEY);
      const list = decodePayload<MpesaPaymentRecord[]>(raw) || [];
      list.unshift(payment);
      try {
        await this.kv.saveIfUnchanged(MPESA_PAYMENTS_KEY, fingerprint(raw), encodePayload(list.slice(0, 500), true));
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 2) continue;
        throw err;
      }
    }

    return {
      ok: true,
      ad,
      checkout_request_id: payment.checkout_request_id,
      merchant_request_id: payment.merchant_request_id,
      amount_kes: feeKes,
      customer_message: stkRes.customerMessage || 'Check your phone to enter your M-Pesa PIN.',
    };
  }

  private async settleMpesaPaymentFromQuery(
    checkoutId: string,
    qRes: { resultCode?: number; resultDesc?: string; pending: boolean },
    mpesaReceipt?: string
  ): Promise<MpesaPaymentRecord | null> {
    if (qRes.pending || qRes.resultCode === undefined) {
      return null;
    }
    const stamp = nowUtcIso();
    const nextStatus: MpesaPaymentRecord['status'] = qRes.resultCode === 0 ? 'completed' : 'failed';
    let settledRec: MpesaPaymentRecord | null = null;
    let settledNow = false;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(MPESA_PAYMENTS_KEY);
      const list = decodePayload<MpesaPaymentRecord[]>(raw) || [];
      const rec = list.find((p) => p.checkout_request_id === checkoutId);
      if (!rec) return null;
      if (rec.status !== 'pending') {
        return rec;
      }
      rec.status = nextStatus;
      rec.result_code = qRes.resultCode;
      rec.result_desc = String(qRes.resultDesc || '').slice(0, 200);
      if (qRes.resultCode === 0 && mpesaReceipt) {
        rec.mpesa_receipt = mpesaReceipt;
      }
      rec.updated = stamp;
      try {
        await this.kv.saveIfUnchanged(MPESA_PAYMENTS_KEY, fingerprint(raw), encodePayload(list, true));
        settledRec = { ...rec };
        settledNow = true;
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }

    if (!settledNow || !settledRec) {
      return settledRec;
    }

    if (settledRec.status === 'failed') {
      const ownerUser = await this.userByUid(settledRec.owner_uid).catch(() => null);
      const inferredPurpose: StkPaymentPurpose =
        settledRec.payment_purpose ||
        (String(settledRec.ad_id || '').startsWith('event:')
          ? 'EVENT_BOOST'
          : 'AD_PROMOTION');
      await this.appendFailedStkLog({
        id: `stkfail_${checkoutId}`,
        checkout_request_id: checkoutId,
        owner_uid: settledRec.owner_uid,
        username: ownerUser?.username,
        shop_name: ownerUser?.vendor_profile?.shop_name || ownerUser?.username,
        payment_purpose: inferredPurpose,
        phone: settledRec.phone,
        amount_kes: Math.max(0, Math.round(Number(settledRec.amount || 0))),
        result_code: qRes.resultCode,
        error_message: settledRec.result_desc || 'M-Pesa STK payment failed or cancelled',
        created_at: stamp,
      }).catch(() => undefined);
      return settledRec;
    }

    const matchedAdId = settledRec.ad_id;
    const effectiveReceipt = settledRec.mpesa_receipt || mpesaReceipt;
    if (matchedAdId) {
      if (matchedAdId.startsWith('event:')) {
        const evtId = matchedAdId.slice('event:'.length);
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const raw = await this.kv.get(EVENTS_KEY);
          const list = decodePayload<LocalEvent[]>(raw) || [];
          const evt = list.find((e) => e.id === evtId);
          if (!evt) break;
          evt.is_featured = true;
          if (effectiveReceipt) evt.mpesa_receipt = effectiveReceipt;
          evt.updated = stamp;
          try {
            await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(raw), encodePayload(list, true));
            break;
          } catch (err) {
            if (err instanceof ConflictError && attempt < 3) continue;
            throw err;
          }
        }
      } else {
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const raw = await this.kv.get(MARKET_ADS_KEY);
          const doc = decodePayload<{ ads?: SponsoredAd[] }>(raw) || {};
          const ads = doc.ads || [];
          const ad = ads.find((a) => a.id === matchedAdId);
          if (!ad) break;
          ad.status = 'published';
          ad.active = true;
          const tierDays = Math.max(1, Number(ad.duration_days || getAdTierSpec(ad.ad_tier).duration_days || 7));
          ad.expires_at = new Date(Date.now() + tierDays * 86_400_000).toISOString();
          if (effectiveReceipt) ad.mpesa_receipt = effectiveReceipt;
          ad.updated = stamp.slice(0, 19);
          try {
            await this.kv.saveIfUnchanged(MARKET_ADS_KEY, fingerprint(raw), encodePayload({ ads }, true));
            await this.kv.bump(MARKET_REV_KEY);
            break;
          } catch (err) {
            if (err instanceof ConflictError && attempt < 3) continue;
            throw err;
          }
        }
      }
    }

    return settledRec;
  }

  private async settleSubscriptionPaymentFromQuery(
    lookup: { checkoutRequestId?: string; paymentId?: string },
    qRes: { resultCode?: number; resultDesc?: string; pending: boolean },
    mpesaReceipt?: string,
    markedBy: 'mpesa_stk_callback' | 'mpesa_stk_query' = 'mpesa_stk_query'
  ): Promise<BusinessSubscriptionPayment | null> {
    if (qRes.pending || qRes.resultCode === undefined) {
      return null;
    }
    const stamp = nowUtcIso();
    const nextStatus: BusinessSubscriptionPayment['status'] = qRes.resultCode === 0 ? 'paid' : 'failed';
    let matchedSubPayment: BusinessSubscriptionPayment | null = null;
    let settledNow = false;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(SUBSCRIPTION_PAYMENTS_KEY);
      const list = decodePayload<BusinessSubscriptionPayment[]>(raw) || [];
      const idx = list.findIndex((p) =>
        lookup.paymentId
          ? p.id === lookup.paymentId
          : Boolean(lookup.checkoutRequestId && p.checkout_request_id === lookup.checkoutRequestId)
      );
      if (idx < 0) return null;
      const cur = list[idx];
      if (cur.status !== 'pending') {
        return cur;
      }
      const updatedRec: BusinessSubscriptionPayment = {
        ...cur,
        status: nextStatus,
        ...(qRes.resultCode === 0 && mpesaReceipt
          ? { mpesa_receipt: mpesaReceipt, reference: mpesaReceipt }
          : {}),
        ...(qRes.resultCode === 0
          ? { paid_at: stamp, marked_paid_by: markedBy }
          : { notes: qRes.resultDesc || cur.notes }),
        updated_at: stamp,
      };
      list[idx] = updatedRec;
      try {
        await this.kv.saveIfUnchanged(
          SUBSCRIPTION_PAYMENTS_KEY,
          fingerprint(raw),
          encodePayload(list.slice(0, 1000), true)
        );
        matchedSubPayment = updatedRec;
        settledNow = true;
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }

    if (!settledNow || !matchedSubPayment) {
      return matchedSubPayment;
    }

    if (matchedSubPayment.status === 'paid') {
      if (matchedSubPayment.payment_purpose === 'ETIMS_ADDON') {
        await this.activateEtimsAddonForUid(
          matchedSubPayment.uid,
          matchedSubPayment.billing
        ).catch((err) => {
          if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
          return undefined;
        });
      } else {
        await this.activatePaidSubscriptionForUid(
          matchedSubPayment.uid,
          matchedSubPayment.tier,
          matchedSubPayment.billing
        ).catch((err) => {
          if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
          return undefined;
        });
      }
    } else if (matchedSubPayment.status === 'failed') {
      await this.appendFailedStkLog({
        id: `stkfail_${matchedSubPayment.checkout_request_id || matchedSubPayment.id}`,
        checkout_request_id: matchedSubPayment.checkout_request_id,
        owner_uid: matchedSubPayment.uid,
        username: matchedSubPayment.username,
        shop_name: matchedSubPayment.shop_name,
        payment_purpose: matchedSubPayment.payment_purpose || 'SUBSCRIPTION',
        phone: matchedSubPayment.phone || '',
        amount_kes: matchedSubPayment.amount_kes,
        result_code: qRes.resultCode,
        error_message: qRes.resultDesc || 'Subscription STK Push failed or cancelled',
        created_at: stamp,
      }).catch(() => undefined);
    }

    return matchedSubPayment;
  }

  async handleMpesaCallback(
    body: Record<string, unknown>,
    opts?: { purpose?: string; callbackToken?: string | null }
  ) {
    const parsed = parseStkCallbackPayload(body);
    const checkoutId = parsed.checkoutRequestId;
    if (!checkoutId) {
      return { ResultCode: 0, ResultDesc: 'Accepted' };
    }

    const mpesaRaw = await this.kv.get(MPESA_PAYMENTS_KEY);
    const mpesaList = decodePayload<MpesaPaymentRecord[]>(mpesaRaw) || [];
    const mpesaRec = mpesaList.find((p) => p.checkout_request_id === checkoutId);

    if (mpesaRec) {
      if (mpesaRec.status !== 'pending') {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      const inferredPurpose =
        mpesaRec.payment_purpose ||
        (String(mpesaRec.ad_id || '').startsWith('event:') ? 'EVENT_BOOST' : 'AD_PROMOTION');
      if (!doesCallbackPurposeMatchRow(opts?.purpose, inferredPurpose, mpesaRec.ad_id)) {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      if (
        mpesaRec.callback_token_hash &&
        !verifyCallbackToken(opts?.callbackToken, mpesaRec.callback_token_hash)
      ) {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      if (!doesStkCallbackAmountMatch(parsed, mpesaRec.amount)) {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      const queryPurpose = inferredPurpose === 'EVENT_BOOST' ? 'events' : 'ads';
      const stkMap = await this.loadPlatformStkProfilesMap();
      const qRes = await queryPlatformStkStatus({
        purpose: queryPurpose,
        storedMap: stkMap,
        kekSecret: await this.platformDarajaKekSecretAsync(),
        requireExplicitKek: isStrictSecretsEnvironment(),
        envFallback: this.platformStkEnvFallback(),
        checkoutRequestId: checkoutId,
      }).catch((err) => {
        if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
        return null;
      });
      if (!qRes || qRes.pending || qRes.resultCode === undefined) {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      await this.settleMpesaPaymentFromQuery(checkoutId, qRes, parsed.mpesaReceipt);
      return { ResultCode: 0, ResultDesc: 'Accepted' };
    }

    const subList = await this.loadSubscriptionPaymentsList();
    const subRec = subList.find((p) => p.checkout_request_id === checkoutId);
    if (subRec) {
      if (subRec.status !== 'pending') {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      if (!doesCallbackPurposeMatchRow(opts?.purpose, subRec.payment_purpose || 'SUBSCRIPTION')) {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      if (
        subRec.callback_token_hash &&
        !verifyCallbackToken(opts?.callbackToken, subRec.callback_token_hash)
      ) {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      if (!doesStkCallbackAmountMatch(parsed, subRec.amount_kes)) {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      const queryPurpose =
        subRec.payment_purpose === 'ETIMS_ADDON' ? 'etims_addon' : 'subscriptions';
      const stkMap = await this.loadPlatformStkProfilesMap();
      const qRes = await queryPlatformStkStatus({
        purpose: queryPurpose,
        storedMap: stkMap,
        kekSecret: await this.platformDarajaKekSecretAsync(),
        requireExplicitKek: isStrictSecretsEnvironment(),
        envFallback: this.platformStkEnvFallback(),
        checkoutRequestId: checkoutId,
      }).catch((err) => {
        if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
        return null;
      });
      if (!qRes || qRes.pending || qRes.resultCode === undefined) {
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }
      await this.settleSubscriptionPaymentFromQuery(
        { checkoutRequestId: checkoutId },
        qRes,
        parsed.mpesaReceipt,
        'mpesa_stk_callback'
      );
      return { ResultCode: 0, ResultDesc: 'Accepted' };
    }

    return { ResultCode: 0, ResultDesc: 'Accepted' };
  }

  private todayNairobiIso(): string {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: process.env.APP_TIMEZONE || 'Africa/Nairobi',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }

  async listEvents(countyFilter?: string): Promise<LocalEvent[]> {
    await this.ensureLegacyPitchPurged();
    const raw = await this.kv.get(EVENTS_KEY);
    const all = decodePayload<LocalEvent[]>(raw) || [];
    const today = this.todayNairobiIso();
    const countyClean = (countyFilter || '').trim().toLowerCase();
    return all
      .filter((e) => e.event_date >= today && (!countyClean || e.county.toLowerCase() === countyClean))
      .sort((a, b) => {
        if (a.is_featured !== b.is_featured) return a.is_featured ? -1 : 1;
        if (a.event_date !== b.event_date) return a.event_date.localeCompare(b.event_date);
        return b.created.localeCompare(a.created);
      })
      .slice(0, 100);
  }

  async saveEvent(user: StoredUserRecord, payload: Record<string, unknown>): Promise<LocalEvent> {
    const title = String(payload.title ?? '').trim().slice(0, 100);
    const category =
      String(payload.category ?? 'Community & Charity').trim().slice(0, 40) || 'Community & Charity';
    const eventType = String(payload.event_type ?? '').trim().slice(0, 60) || undefined;
    const dressCode = String(payload.dress_code ?? '').trim().slice(0, 60) || undefined;
    const county = String(payload.county ?? '').trim().slice(0, 40);
    const venue = String(payload.venue ?? '').trim().slice(0, 120);
    const eventDate = String(payload.event_date ?? '').trim().slice(0, 10);
    const eventTime = String(payload.event_time ?? '10:00').trim().slice(0, 20) || '10:00';
    const organizerName = String(payload.organizer_name ?? user.username).trim().slice(0, 80);
    const description = String(payload.description ?? '').trim().slice(0, 600);
    const entryFee = Math.max(
      0,
      Math.min(1_000_000, Math.round(Number(payload.entry_fee_kes ?? 0) || 0))
    );
    const totalSeats = Math.max(
      0,
      Math.min(100_000, Math.round(Number(payload.total_seats ?? 0) || 0))
    );
    const setupCostKes = Math.max(
      0,
      Math.min(100_000_000, Math.round(Number(payload.setup_cost_kes ?? 0) || 0))
    );
    const linkedSkuId = String(payload.linked_sku_id ?? '').trim().slice(0, 64) || undefined;

    if (title.length < 2) throw new ApiError(400, 'Event title must be at least 2 characters');
    if (!isValidKenyanCounty(county)) throw new ApiError(400, 'Select a valid Kenyan county');
    if (venue.length < 2) throw new ApiError(400, 'Enter a valid venue or estate');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      throw new ApiError(400, 'Enter a valid event date (YYYY-MM-DD)');
    }
    if (eventDate < this.todayNairobiIso()) {
      throw new ApiError(400, 'Event date cannot be in the past');
    }
    if (organizerName.length < 2) throw new ApiError(400, 'Enter organizer name');

    const requestedId = String(payload.id || '').trim();
    const stamp = nowUtcIso();
    const expiresAt = `${eventDate}T23:59:59Z`;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(EVENTS_KEY);
      const list = decodePayload<LocalEvent[]>(raw) || [];
      const existing = requestedId ? list.find((e) => e.id === requestedId) : undefined;
      if (existing && existing.owner_uid !== user.uid && !user.admin) {
        throw new ApiError(403, 'You cannot edit another organizer event');
      }
      const rawSold =
        payload.tickets_sold !== undefined
          ? Math.round(Number(payload.tickets_sold) || 0)
          : existing?.tickets_sold ?? 0;
      const ticketsSold =
        totalSeats > 0 ? Math.max(0, Math.min(totalSeats, rawSold)) : Math.max(0, Math.min(100_000, rawSold));
      const event: LocalEvent = {
        id: existing ? existing.id : requestedId || `evt_${crypto.randomBytes(5).toString('hex')}`,
        owner_uid: existing ? existing.owner_uid : user.uid,
        owner_username: existing ? existing.owner_username : user.username,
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
        ...(linkedSkuId ? { linked_sku_id: linkedSkuId } : existing?.linked_sku_id ? { linked_sku_id: existing.linked_sku_id } : {}),
        description,
        organizer_name: organizerName,
        is_featured: existing ? Boolean(existing.is_featured) : false,
        mpesa_receipt: existing?.mpesa_receipt,
        created: existing ? existing.created : stamp,
        updated: stamp,
        expires_at: expiresAt,
      };
      const next = existing
        ? list.map((e) => (e.id === event.id ? event : e))
        : [event, ...list].slice(0, 200);
      try {
        await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(raw), encodePayload(next, true));
        const syncedSkuId = await this.upsertEventTicketSku(event);
        if (syncedSkuId && event.linked_sku_id !== syncedSkuId) {
          event.linked_sku_id = syncedSkuId;
          for (let pAttempt = 0; pAttempt < 3; pAttempt += 1) {
            const pRaw = await this.kv.get(EVENTS_KEY);
            const pList = decodePayload<LocalEvent[]>(pRaw) || [];
            const patched = pList.map((e) =>
              e.id === event.id ? { ...e, linked_sku_id: syncedSkuId } : e
            );
            try {
              await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(pRaw), encodePayload(patched, true));
              break;
            } catch (err) {
              if (err instanceof ConflictError && pAttempt < 2) continue;
              break;
            }
          }
        }
        return event;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    throw new ApiError(409, 'Events store busy, please try again');
  }

  async logEventTickets(
    user: StoredUserRecord,
    eventId: string,
    payload: Record<string, unknown>
  ): Promise<LocalEvent> {
    const cleanId = String(eventId || '').trim();
    if (!cleanId) throw new ApiError(400, 'Missing event id');
    const stamp = nowUtcIso();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(EVENTS_KEY);
      const list = decodePayload<LocalEvent[]>(raw) || [];
      const target = list.find((e) => e.id === cleanId);
      if (!target) throw new ApiError(404, 'Event not found');
      if (target.owner_uid !== user.uid && !user.admin) {
        throw new ApiError(403, 'Not allowed to update tickets for this event');
      }
      const totalSeats = Math.max(0, Number(target.total_seats ?? 0) || 0);
      const currentSold = Math.max(0, Number(target.tickets_sold ?? 0) || 0);
      let nextSold = currentSold;
      if (payload.tickets_sold !== undefined && Number.isFinite(Number(payload.tickets_sold))) {
        nextSold = Math.round(Number(payload.tickets_sold));
      } else if (payload.delta !== undefined && Number.isFinite(Number(payload.delta))) {
        nextSold = currentSold + Math.round(Number(payload.delta));
      } else {
        throw new ApiError(400, 'Provide tickets_sold or delta');
      }
      if (nextSold < 0) nextSold = 0;
      if (totalSeats > 0 && nextSold > totalSeats) {
        nextSold = totalSeats;
      }
      const updatedEvent: LocalEvent = {
        ...target,
        tickets_sold: nextSold,
        updated: stamp,
      };
      const next = list.map((e) => (e.id === cleanId ? updatedEvent : e));
      try {
        await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(raw), encodePayload(next, true));
        const deltaSold = nextSold - currentSold;
        const syncedSkuId = await this.syncLoggedEventTicketsToVendorState(updatedEvent, deltaSold);
        if (syncedSkuId && !updatedEvent.linked_sku_id) {
          updatedEvent.linked_sku_id = syncedSkuId;
        }
        return updatedEvent;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    throw new ApiError(409, 'Events store busy, please try again');
  }

  async deleteEvent(user: StoredUserRecord, eventId: string) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(EVENTS_KEY);
      const list = decodePayload<LocalEvent[]>(raw) || [];
      const target = list.find((e) => e.id === eventId);
      if (!target) throw new ApiError(404, 'Event not found');
      if (target.owner_uid !== user.uid && !user.admin) throw new ApiError(403, 'Not allowed');
      const next = list.filter((e) => e.id !== eventId);
      try {
        await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(raw), encodePayload(next, true));
        return { ok: true, deleted: eventId };
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    throw new ApiError(409, 'Events store busy, please try again');
  }

  async requestEventFeature(
    user: StoredUserRecord,
    payload: Record<string, unknown>,
    baseUrl = ''
  ) {
    const phone = normalizeKenyaMsisdn(payload.phone);
    const event = await this.saveEvent(user, payload);
    const policies = await this.getPolicies();
    const eventBoost = resolveEventBoostPricing(policies.pricing);
    const feeKes = eventBoost.amount_kes;

    const stkMap = await this.loadPlatformStkProfilesMap();
    const cbToken = generateCallbackToken();
    const cbHash = hashCallbackToken(cbToken);
    let stkRes: Awaited<ReturnType<typeof triggerPlatformStkPush>>;
    try {
      stkRes = await triggerPlatformStkPush({
        purpose: 'events',
        storedMap: stkMap,
        kekSecret: await this.platformDarajaKekSecretAsync(),
        requireExplicitKek: isStrictSecretsEnvironment(),
        envFallback: this.platformStkEnvFallback(),
        baseUrl,
        callbackToken: cbToken,
        phone,
        amount: feeKes,
        transactionDesc: `Maze Event ${event.id}`.slice(0, 20),
      });
    } catch (err) {
      if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
      const code = (err as { code?: string })?.code;
      const status = (err as { status?: number })?.status;
      if (code === 'mpesa_not_configured' || status === 503) {
        throw new ApiError(
          503,
          'M-Pesa Express payment gateway is not configured on this server yet. Your event was posted cleanly as a free community listing.',
          'mpesa_not_configured'
        );
      }
      const errMsg = err instanceof Error ? err.message : 'Safaricom M-Pesa Express STK push failed';
      await this.appendFailedStkLog({
        id: `stkfail_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        owner_uid: user.uid,
        username: user.username,
        shop_name: user.vendor_profile?.shop_name || user.username,
        payment_purpose: 'EVENT_BOOST',
        phone,
        amount_kes: feeKes,
        error_message: errMsg,
        created_at: nowUtcIso(),
      }).catch(() => undefined);
      throw new ApiError(502, errMsg);
    }

    const stamp = nowUtcIso();
    const payment: MpesaPaymentRecord = {
      checkout_request_id: stkRes.checkoutRequestId,
      merchant_request_id: stkRes.merchantRequestId,
      ad_id: `event:${event.id}`,
      owner_uid: user.uid,
      phone,
      amount: feeKes,
      payment_purpose: 'EVENT_BOOST',
      status: 'pending',
      created: stamp,
      updated: stamp,
      callback_token_hash: cbHash,
    };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const raw = await this.kv.get(MPESA_PAYMENTS_KEY);
      const list = decodePayload<MpesaPaymentRecord[]>(raw) || [];
      list.unshift(payment);
      try {
        await this.kv.saveIfUnchanged(MPESA_PAYMENTS_KEY, fingerprint(raw), encodePayload(list.slice(0, 500), true));
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 2) continue;
        throw err;
      }
    }

    return {
      ok: true,
      event,
      checkout_request_id: payment.checkout_request_id,
      merchant_request_id: payment.merchant_request_id,
      amount_kes: feeKes,
      customer_message: stkRes.customerMessage || 'Check your phone to enter your M-Pesa PIN.',
    };
  }

  async getEventStatus(user: StoredUserRecord, eventId: string, baseUrl = '') {
    let list = decodePayload<LocalEvent[]>(await this.kv.get(EVENTS_KEY)) || [];
    let event = list.find((e) => e.id === eventId) || null;
    if (!event) throw new ApiError(404, 'Event not found');
    if (event.owner_uid !== user.uid && !user.admin) throw new ApiError(403, 'Not allowed');
    let payments = decodePayload<MpesaPaymentRecord[]>(await this.kv.get(MPESA_PAYMENTS_KEY)) || [];
    let payment = payments.find((p) => p.ad_id === `event:${eventId}`) || null;

    if (payment && payment.status === 'pending' && payment.checkout_request_id) {
      try {
        const stkMap = await this.loadPlatformStkProfilesMap();
        const qRes = await queryPlatformStkStatus({
          purpose: 'events',
          storedMap: stkMap,
          kekSecret: await this.platformDarajaKekSecretAsync(),
          requireExplicitKek: isStrictSecretsEnvironment(),
          envFallback: this.platformStkEnvFallback(),
          baseUrl,
          checkoutRequestId: payment.checkout_request_id,
        });
        if (!qRes.pending && qRes.resultCode !== undefined) {
          await this.settleMpesaPaymentFromQuery(payment.checkout_request_id, qRes);
          list = decodePayload<LocalEvent[]>(await this.kv.get(EVENTS_KEY)) || [];
          event = list.find((e) => e.id === eventId) || event;
          payments = decodePayload<MpesaPaymentRecord[]>(await this.kv.get(MPESA_PAYMENTS_KEY)) || [];
          payment = payments.find((p) => p.ad_id === `event:${eventId}`) || payment;
        }
      } catch (err) {
        if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
      }
    }

    return { event, payment: payment ? omitCallbackTokenHash(payment) : null };
  }

  async getVendorAdStatus(user: StoredUserRecord, adId: string, baseUrl = '') {
    let doc = decodePayload<{ ads?: SponsoredAd[] }>(await this.kv.get(MARKET_ADS_KEY)) || {};
    let ad = (doc.ads || []).find((a) => a.id === adId);
    if (!ad) throw new ApiError(404, 'Ad not found');
    if (ad.owner_uid !== user.uid && !user.admin) throw new ApiError(403, 'Not allowed');
    let payments = decodePayload<MpesaPaymentRecord[]>(await this.kv.get(MPESA_PAYMENTS_KEY)) || [];
    let payment = payments.find((p) => p.ad_id === adId) || null;

    if (payment && payment.status === 'pending' && payment.checkout_request_id) {
      try {
        const stkMap = await this.loadPlatformStkProfilesMap();
        const qRes = await queryPlatformStkStatus({
          purpose: 'ads',
          storedMap: stkMap,
          kekSecret: await this.platformDarajaKekSecretAsync(),
          requireExplicitKek: isStrictSecretsEnvironment(),
          envFallback: this.platformStkEnvFallback(),
          baseUrl,
          checkoutRequestId: payment.checkout_request_id,
        });
        if (!qRes.pending && qRes.resultCode !== undefined) {
          await this.settleMpesaPaymentFromQuery(payment.checkout_request_id, qRes);
          doc = decodePayload<{ ads?: SponsoredAd[] }>(await this.kv.get(MARKET_ADS_KEY)) || {};
          ad = (doc.ads || []).find((a) => a.id === adId) || ad;
          payments = decodePayload<MpesaPaymentRecord[]>(await this.kv.get(MPESA_PAYMENTS_KEY)) || [];
          payment = payments.find((p) => p.ad_id === adId) || payment;
        }
      } catch (err) {
        if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
      }
    }

    return { ad, payment: payment ? omitCallbackTokenHash(payment) : null };
  }

  async adminModerateAd(user: StoredUserRecord, adId: string, statusRaw: string) {
    const targetStatus = statusRaw === 'suspended' ? 'suspended' : 'published';
    const res = await this.mutateAds(user, (ads) => {
      const found = ads.find((a) => a.id === adId);
      if (!found) throw new ApiError(404, 'Ad not found');
      found.status = targetStatus;
      found.active = targetStatus === 'published';
      found.updated = nowUtcIso().slice(0, 19);
      return ads;
    });
    const ad = res.ads.find((a) => a.id === adId) || null;
    return { ad, ads: res.ads, rev: res.rev };
  }

  async vendorListOwnAds(user: StoredUserRecord): Promise<SponsoredAd[]> {
    const doc = decodePayload<{ ads?: SponsoredAd[] }>(await this.kv.get(MARKET_ADS_KEY)) || {};
    return (doc.ads || []).filter((a) => a.owner_uid === user.uid);
  }

  async manageVendorAd(user: StoredUserRecord, payload: Record<string, unknown>) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const id = String(payload.id || '').trim();
    if (!id) throw new ApiError(400, 'Missing promotion id');
    const action = payload.action === 'delete' ? 'delete' : 'update';
    const profile = user.vendor_profile;

    let savedAd: SponsoredAd | null = null;
    const res = await this.mutateAds(
      user,
      (ads) => {
        const idx = ads.findIndex((a) => a.id === id);
        if (idx < 0) throw new ApiError(404, 'Promotion not found');
        const existing = ads[idx];
        if (existing.owner_uid !== user.uid && !user.admin) {
          throw new ApiError(403, 'Not allowed to modify another store promotion');
        }
        if (action === 'delete') {
          return ads.filter((a) => a.id !== id);
        }
        try {
          savedAd = normalizeAd(
            {
              ...existing,
              ...payload,
              id: existing.id,
              sponsor: payload.sponsor || existing.sponsor || profile?.shop_name || user.username,
              shop_name: payload.shop_name || existing.shop_name || profile?.shop_name || user.username,
              county: existing.county || profile?.county,
              town: existing.town || profile?.town,
              exact_location: existing.exact_location || profile?.exact_location,
              contact_info: existing.contact_info || profile?.contact_info,
              owner_uid: existing.owner_uid,
              owner_username: existing.owner_username,
              owner_business_type:
                existing.owner_business_type ||
                (profile?.business_type ? normalizeBusinessVerticalId(profile.business_type) : undefined),
              verified_b2b_supplier:
                existing.verified_b2b_supplier || Boolean(profile?.verified_b2b_supplier) || undefined,
              active: existing.active,
              status: existing.status,
              mpesa_receipt: existing.mpesa_receipt,
              amount_kes: existing.amount_kes,
            },
            existing.id,
            nowUtcIso().slice(0, 19)
          );
        } catch (err) {
          throw new ApiError(400, err instanceof Error ? err.message : 'Invalid promotion details');
        }
        const next = [...ads];
        next[idx] = savedAd;
        return next;
      },
      true
    );

    if (action === 'delete') {
      return { ok: true, deleted: id, rev: res.rev };
    }
    return { ad: savedAd as SponsoredAd | null, rev: res.rev };
  }

  async adminToggleAd(user: StoredUserRecord, adId: string) {
    return this.mutateAds(user, (ads) => {
      const found = ads.find((a) => a.id === adId);
      if (!found) throw new ApiError(404, 'Ad not found');
      found.active = !Boolean(found.active);
      found.status = found.active ? 'published' : 'suspended';
      found.updated = nowUtcIso().slice(0, 19);
      return ads;
    });
  }

  async adminDeleteAd(user: StoredUserRecord, adId: string) {
    return this.mutateAds(user, (ads) => {
      const kept = ads.filter((a) => a.id !== adId);
      if (kept.length === ads.length) throw new ApiError(404, 'Ad not found');
      return kept;
    });
  }

  async adminSavePolicies(user: StoredUserRecord, payload: Record<string, unknown>): Promise<Policies> {
    this.requireAdmin(user);
    const existing = await this.getPolicies();
    let doc: Policies;
    try {
      doc = normalizePolicies(
        {
          ...payload,
          pricing: payload.pricing ?? existing.pricing,
          storage_mode: payload.storage_mode ?? existing.storage_mode,
          download_urls: payload.download_urls !== undefined ? payload.download_urls : existing.download_urls,
        },
        nowUtcIso().slice(0, 19)
      );
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : 'Invalid policies');
    }
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(POLICIES_KEY);
      try {
        await this.kv.saveIfUnchanged(POLICIES_KEY, fingerprint(raw), encodePayload(doc, true));
        return doc;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'Policies storage is busy. Try again.');
        }
        throw err;
      }
    }
    return doc;
  }

  // ---------- Admin Accounts Directory & Governance (STRICT PRIVACY: Zero Private Ledger Inspection) ----------
  async adminAccounts(
    admin: StoredUserRecord,
    opts?: { q?: string; filter?: string; limit?: number; offset?: number }
  ): Promise<{
    accounts: AdminAccountSummary[];
    total: number;
    has_more: boolean;
    limit: number;
    offset: number;
  }> {
    this.requireAdmin(admin);
    await this.ensureShardedAuth();
    const q = String(opts?.q || '').trim().toLowerCase();
    const filter = String(opts?.filter || 'all').trim().toLowerCase();
    const limit = Math.min(250, Math.max(1, Number(opts?.limit) || 100));
    const offset = Math.max(0, Number(opts?.offset) || 0);

    const shardKeys = Array.from({ length: ACCOUNT_SHARD_COUNT }, (_, i) => `${DIR_ACCOUNTS_SHARD_PREFIX}${i}`);
    const raws = await this.kv.getMany(shardKeys);
    const matched: AdminAccountSummary[] = [];
    for (const r of raws) {
      if (!r) continue;
      const list = decodePayload<AdminAccountSummary[]>(r) || [];
      for (const acc of list) {
        if (filter === 'vendor' && acc.role !== 'vendor') continue;
        if (filter === 'consumer' && (acc.role !== 'consumer' || acc.admin)) continue;
        if (filter === 'admin' && !acc.admin) continue;
        if (filter === 'suspended' && acc.approved !== false) continue;
        if (filter === 'unverified' && acc.email_verified) continue;
        if (q) {
          const unameMatch = acc.username.toLowerCase().includes(q);
          const emailMatch = (acc.email || '').toLowerCase().includes(q);
          const shopMatch = (acc.shop_name || '').toLowerCase().includes(q);
          const typeMatch = (acc.business_type || '').toLowerCase().includes(q);
          if (!unameMatch && !emailMatch && !shopMatch && !typeMatch) continue;
        }
        matched.push({
          ...acc,
          approved: acc.approved !== false,
        });
      }
    }

    matched.sort((a, b) => {
      if (a.admin !== b.admin) return a.admin ? -1 : 1;
      return a.username.toLowerCase().localeCompare(b.username.toLowerCase());
    });

    const total = matched.length;
    const page = matched.slice(offset, offset + limit);
    return {
      accounts: page,
      total,
      has_more: offset + page.length < total,
      limit,
      offset,
    };
  }

  async adminOverview(admin: StoredUserRecord): Promise<AdminOverviewResponse> {
    this.requireAdmin(admin);
    await this.ensureShardedAuth();

    const shardKeys = Array.from({ length: ACCOUNT_SHARD_COUNT }, (_, i) => `${DIR_ACCOUNTS_SHARD_PREFIX}${i}`);
    const [shardRaws, marketRaw, listingsRaw, eventsRaw, adsRaw] = await Promise.all([
      this.kv.getMany(shardKeys),
      this.kv.get(MARKET_PRICES_KEY),
      this.kv.get(VENDOR_LISTINGS_KEY),
      this.kv.get(EVENTS_KEY),
      this.kv.get(MARKET_ADS_KEY),
    ]);

    let usersTotal = 0;
    let consumersCount = 0;
    let vendorsCount = 0;
    let adminsCount = 0;
    let suspendedCount = 0;
    let unverifiedCount = 0;
    let testAccountsActive = 0;

    for (const r of shardRaws) {
      if (!r) continue;
      const list = decodePayload<AdminAccountSummary[]>(r) || [];
      for (const acc of list) {
        usersTotal += 1;
        if (acc.admin) adminsCount += 1;
        else if (acc.role === 'vendor') vendorsCount += 1;
        else consumersCount += 1;
        if (acc.approved === false) suspendedCount += 1;
        if (!acc.email_verified) unverifiedCount += 1;
        if (isTestAccountUid(acc.uid)) testAccountsActive += 1;
      }
    }

    const marketEntries = (decodePayload<{ entries?: MarketPriceEntry[] }>(marketRaw)?.entries || []);
    const vendorListings = (decodePayload<{ listings?: VendorListing[] }>(listingsRaw)?.listings || []);
    const events = decodePayload<LocalEvent[]>(eventsRaw) || [];
    const ads = (decodePayload<{ ads?: SponsoredAd[] }>(adsRaw)?.ads || []);

    return {
      ok: true,
      stats: {
        users_total: usersTotal,
        consumers_count: consumersCount,
        vendors_count: vendorsCount,
        admins_count: adminsCount,
        suspended_count: suspendedCount,
        unverified_count: unverifiedCount,
        market_prices_count: marketEntries.length,
        vendor_listings_count: vendorListings.length,
        events_count: events.length,
        ads_total_count: ads.length,
        ads_published_count: ads.filter((a) => isAdLive(a)).length,
        test_accounts_active: testAccountsActive,
      },
      recent_market_prices: marketEntries.slice(0, 40),
      recent_vendor_listings: vendorListings.slice(0, 40),
      recent_events: events.slice(0, 40),
    };
  }

  async adminManageAccount(
    admin: StoredUserRecord,
    payload: Record<string, unknown>
  ): Promise<{ ok: true; account: AdminAccountSummary | null; deleted?: string }> {
    this.requireAdmin(admin);
    const targetUid = String(payload.uid || '').trim();
    const action = String(payload.action || '').trim();
    if (!targetUid) throw new ApiError(400, 'Missing target account uid');

    const target = await this.userByUid(targetUid);
    if (!target) throw new ApiError(404, 'Account not found');

    if (action === 'set_approved') {
      if (targetUid === admin.uid && payload.approved === false) {
        throw new ApiError(400, 'You cannot suspend your own admin account.');
      }
      const nextApproved = Boolean(payload.approved);
      const updated = await this.mutateUserRecord(targetUid, (u) => {
        if (u.approved === nextApproved) return { changed: false, result: { ...u } };
        u.approved = nextApproved;
        return { changed: true, result: { ...u } };
      });
      if (!nextApproved) {
        await this.dropTokensForUid(targetUid);
        await this.removeVendorListingsForUid(targetUid).catch(() => undefined);
      }
      return { ok: true, account: this.toAccountSummary(updated) };
    }

    if (action === 'set_role') {
      const wantAdmin = payload.admin !== undefined ? Boolean(payload.admin) : Boolean(target.admin);
      if (targetUid === admin.uid && !wantAdmin) {
        throw new ApiError(400, 'You cannot remove admin privileges from your own account.');
      }
      const nextRole =
        wantAdmin
          ? 'admin'
          : payload.role === 'vendor'
            ? 'vendor'
            : payload.role === 'consumer'
              ? 'consumer'
              : target.role === 'vendor'
                ? 'vendor'
                : 'consumer';
      const updated = await this.mutateUserRecord(targetUid, (u) => {
        if (u.admin === wantAdmin && u.role === nextRole) {
          return { changed: false, result: { ...u } };
        }
        u.admin = wantAdmin;
        u.role = nextRole;
        return { changed: true, result: { ...u } };
      });
      return { ok: true, account: this.toAccountSummary(updated) };
    }

    if (action === 'verify_email') {
      if (!target.email) {
        throw new ApiError(400, 'Account has no email address to verify.');
      }
      const updated = await this.mutateUserRecord(targetUid, (u) => {
        if (u.email_verified && !u.pending) return { changed: false, result: { ...u } };
        u.email_verified = true;
        u.pending = false;
        return { changed: true, result: { ...u } };
      });
      return { ok: true, account: this.toAccountSummary(updated) };
    }

    if (action === 'delete_account') {
      if (targetUid === admin.uid) {
        throw new ApiError(400, 'Use Account Settings to delete your own account.');
      }
      if (target.admin) {
        throw new ApiError(400, 'Remove admin privileges before deleting another admin account.');
      }
      await this.dropTokensForUid(targetUid);
      await this.kv.delete(USER_RECORD_PREFIX + targetUid).catch(() => undefined);
      await this.syncUserDirectories(target, null).catch(() => undefined);
      await this.removeSupportThreadIndex(targetUid).catch(() => undefined);
      await this.removeVendorListingsForUid(targetUid).catch(() => undefined);

      try {
        const adsRaw = await this.kv.get(MARKET_ADS_KEY);
        const adsDoc = decodePayload<{ ads?: SponsoredAd[] }>(adsRaw) || {};
        const nextAds = (adsDoc.ads || []).filter((a) => a.owner_uid !== targetUid);
        if (nextAds.length !== (adsDoc.ads || []).length) {
          await this.kv.saveIfUnchanged(MARKET_ADS_KEY, fingerprint(adsRaw), encodePayload({ ads: nextAds }, true));
          await this.kv.bump(MARKET_REV_KEY);
        }
        const evtRaw = await this.kv.get(EVENTS_KEY);
        const evtList = decodePayload<LocalEvent[]>(evtRaw) || [];
        const nextEvts = evtList.filter((e) => e.owner_uid !== targetUid);
        if (nextEvts.length !== evtList.length) {
          await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(evtRaw), encodePayload(nextEvts, true));
        }
      } catch {
        // non-critical cleanup
      }
      const files = await this.listEncryptedFiles(targetUid).catch(() => []);
      for (const f of files) {
        await this.deleteEncryptedFile(targetUid, f.file_id).catch(() => undefined);
      }
      await Promise.all(
        [
          DATA_KEY_PREFIX + targetUid,
          REV_KEY_PREFIX + targetUid,
          VAULT_KEY_PREFIX + targetUid,
          VAULT_FILE_META_PREFIX + targetUid,
          MSG_KEY_PREFIX + targetUid,
          PEER_THREADS_PREFIX + targetUid,
          ANNOUNCE_READ_PREFIX + targetUid,
          MARK_PREFIX + targetUid,
          VENDOR_STATE_PREFIX + targetUid,
        ].map((k) => this.kv.delete(k).catch(() => undefined))
      );
      return { ok: true, account: null, deleted: targetUid };
    }

    throw new ApiError(400, 'Unknown account management action');
  }

  async adminModerateContent(
    admin: StoredUserRecord,
    payload: Record<string, unknown>
  ): Promise<{ ok: true; rev?: number; event?: LocalEvent }> {
    this.requireAdmin(admin);
    const action = String(payload.action || '').trim();
    const targetId = String(payload.id || '').trim();
    const reason = String(payload.reason || '').trim().slice(0, 300) || 'Removed by Admin moderation';
    if (!targetId) throw new ApiError(400, 'Missing target id');

    if (action === 'delete_market_price') {
      const res = await this.deleteMarketPrice(admin, targetId, reason);
      return { ok: true, rev: res.rev };
    }

    if (action === 'delete_vendor_listing') {
      let removed: VendorListing | null = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const raw = await this.kv.get(VENDOR_LISTINGS_KEY);
        const doc = decodePayload<{ listings?: VendorListing[] }>(raw) || {};
        const listings = doc.listings || [];
        const match = listings.find((l) => l.id === targetId);
        if (!match) throw new ApiError(404, 'Vendor listing not found');
        removed = match;
        const next = listings.filter((l) => l.id !== targetId);
        try {
          await this.kv.saveIfUnchanged(
            VENDOR_LISTINGS_KEY,
            fingerprint(raw),
            encodePayload({ listings: next }, true)
          );
          break;
        } catch (err) {
          if (err instanceof ConflictError && attempt < 3) continue;
          throw err;
        }
      }
      const rev = await this.kv.bump(VENDOR_REV_KEY);
      if (removed) {
        const parts = removed.id.split(':');
        const skuId = parts.length > 1 ? parts.slice(1).join(':') : '';
        if (skuId) {
          await this.mutateVendorState(removed.vendor_uid, (vDoc) => {
            const sku = vDoc.skus.find((s) => s.id === skuId);
            if (!sku) return { changed: false, result: null };
            sku.published = false;
            sku.updated = nowUtcIso();
            return { changed: true, result: null };
          }).catch(() => undefined);
        }
        if (removed.vendor_uid && removed.vendor_uid !== admin.uid) {
          await this.addSystemMessage(
            removed.vendor_uid,
            `Moderation notice: Your public listing "${removed.product}" (${removed.shop_name}) was unpublished by Admin. Reason: ${reason}.`
          ).catch(() => undefined);
        }
      }
      return { ok: true, rev };
    }

    if (action === 'feature_event') {
      const nextFeatured = Boolean(payload.is_featured);
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const raw = await this.kv.get(EVENTS_KEY);
        const list = decodePayload<LocalEvent[]>(raw) || [];
        const target = list.find((e) => e.id === targetId);
        if (!target) throw new ApiError(404, 'Event not found');
        const updatedEvent: LocalEvent = {
          ...target,
          is_featured: nextFeatured,
          updated: nowUtcIso(),
        };
        const next = list.map((e) => (e.id === targetId ? updatedEvent : e));
        try {
          await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(raw), encodePayload(next, true));
          return { ok: true, event: updatedEvent };
        } catch (err) {
          if (err instanceof ConflictError && attempt < 3) continue;
          throw err;
        }
      }
      throw new ApiError(409, 'Events store busy, please try again');
    }

    if (action === 'delete_event') {
      await this.deleteEvent(admin, targetId);
      return { ok: true };
    }

    throw new ApiError(400, 'Unknown moderation action');
  }

  // ---------- Maze Business / Vendor Inventory, Sales & POS Sync ----------
  private emptyVendorState(): VendorStateDocument {
    return {
      skus: [],
      restocks: [],
      b2b_restock_orders: [],
      incoming_b2b_orders: [],
      sales: [],
      dispatches: [],
      staff: [],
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
      card_ecr_config: null,
      card_secrets_enc: null,
      pos_card_attempts: [],
      shifts: [],
      shift_seq_counter: 0,
      shift_movements: [],
      pos_audit_events: [],
      subscription_tier: 'free',
      subscription_billing: 'monthly',
      subscription_paid_until: null,
      subscription_override: null,
      etims_enabled: false,
      etims_expires_at: null,
      etims_source: 'disabled',
      etims_override_reason: null,
      license: null,
      batch_ids_seen: [],
    };
  }

  private async loadVendorState(uid: string): Promise<VendorStateDocument> {
    const raw = await this.kv.get(VENDOR_STATE_PREFIX + uid);
    const doc = decodePayload<Partial<VendorStateDocument>>(raw) || {};
    return {
      skus: Array.isArray(doc.skus) ? doc.skus : [],
      restocks: Array.isArray(doc.restocks) ? doc.restocks : [],
      b2b_restock_orders: Array.isArray(doc.b2b_restock_orders) ? doc.b2b_restock_orders : [],
      incoming_b2b_orders: Array.isArray(doc.incoming_b2b_orders) ? doc.incoming_b2b_orders : [],
      sales: Array.isArray(doc.sales) ? doc.sales : [],
      dispatches: Array.isArray(doc.dispatches) ? doc.dispatches : [],
      staff: Array.isArray(doc.staff) ? doc.staff : [],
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
      shifts: Array.isArray(doc.shifts) ? doc.shifts : [],
      shift_seq_counter: Number(doc.shift_seq_counter || 0) || 0,
      shift_movements: Array.isArray(doc.shift_movements) ? doc.shift_movements : [],
      pos_audit_events: Array.isArray(doc.pos_audit_events) ? doc.pos_audit_events : [],
      subscription_tier: doc.subscription_tier ? normalizeSubscriptionTierId(doc.subscription_tier) : 'free',
      subscription_billing: doc.subscription_billing === 'annual' ? 'annual' : 'monthly',
      subscription_paid_until: doc.subscription_paid_until || null,
      subscription_override: doc.subscription_override || null,
      etims_enabled: Boolean(doc.etims_enabled),
      etims_expires_at: doc.etims_expires_at || null,
      etims_source: doc.etims_source || 'disabled',
      etims_override_reason: doc.etims_override_reason || null,
      license: doc.license || null,
      batch_ids_seen: Array.isArray(doc.batch_ids_seen) ? doc.batch_ids_seen : [],
    };
  }

  private async mutateVendorState<T>(
    uid: string,
    fn: (doc: VendorStateDocument) => { changed: boolean; result: T }
  ): Promise<T> {
    const key = VENDOR_STATE_PREFIX + uid;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(key);
      const parsed = decodePayload<Partial<VendorStateDocument>>(raw) || {};
      const doc: VendorStateDocument = {
        skus: Array.isArray(parsed.skus) ? parsed.skus : [],
        restocks: Array.isArray(parsed.restocks) ? parsed.restocks : [],
        b2b_restock_orders: Array.isArray(parsed.b2b_restock_orders) ? parsed.b2b_restock_orders : [],
        incoming_b2b_orders: Array.isArray(parsed.incoming_b2b_orders) ? parsed.incoming_b2b_orders : [],
        sales: Array.isArray(parsed.sales) ? parsed.sales : [],
        dispatches: Array.isArray(parsed.dispatches) ? parsed.dispatches : [],
        staff: Array.isArray(parsed.staff) ? parsed.staff : [],
        pos_key_hash: parsed.pos_key_hash || null,
        pos_key_prefix: parsed.pos_key_prefix || null,
        pos_last_sync: parsed.pos_last_sync || null,
        pos_events: Array.isArray(parsed.pos_events) ? parsed.pos_events : [],
        etims_config: sanitizePublicEtimsConfig(
          parsed.etims_config,
          Boolean(parsed.etims_cmc_enc),
          parsed.etims_cmc_masked || undefined
        ),
        etims_cmc_enc: parsed.etims_cmc_enc || null,
        etims_cmc_masked: parsed.etims_cmc_masked || null,
        etims_queue: Array.isArray(parsed.etims_queue) ? parsed.etims_queue : [],
        daraja_config: parsed.daraja_config || null,
        daraja_secrets_enc: parsed.daraja_secrets_enc || null,
        pos_stk_attempts: Array.isArray(parsed.pos_stk_attempts) ? parsed.pos_stk_attempts : [],
        mpesa_c2b_pool: Array.isArray(parsed.mpesa_c2b_pool) ? parsed.mpesa_c2b_pool : [],
        card_ecr_config: parsed.card_ecr_config || null,
        card_secrets_enc: parsed.card_secrets_enc || null,
        pos_card_attempts: Array.isArray(parsed.pos_card_attempts) ? parsed.pos_card_attempts : [],
        shifts: Array.isArray(parsed.shifts) ? parsed.shifts : [],
        shift_seq_counter: Number(parsed.shift_seq_counter || 0) || 0,
        shift_movements: Array.isArray(parsed.shift_movements) ? parsed.shift_movements : [],
        pos_audit_events: Array.isArray(parsed.pos_audit_events) ? parsed.pos_audit_events : [],
        subscription_tier: parsed.subscription_tier ? normalizeSubscriptionTierId(parsed.subscription_tier) : 'free',
        subscription_billing: parsed.subscription_billing === 'annual' ? 'annual' : 'monthly',
        subscription_paid_until: parsed.subscription_paid_until || null,
        subscription_override: parsed.subscription_override || null,
        etims_enabled: Boolean(parsed.etims_enabled),
        etims_expires_at: parsed.etims_expires_at || null,
        etims_source: parsed.etims_source || 'disabled',
        etims_override_reason: parsed.etims_override_reason || null,
        license: parsed.license || null,
        batch_ids_seen: Array.isArray(parsed.batch_ids_seen) ? parsed.batch_ids_seen : [],
      };
      const { changed, result } = fn(doc);
      if (!changed) return result;
      doc.skus = doc.skus.slice(0, MAX_VENDOR_SKUS);
      doc.restocks = doc.restocks.slice(0, MAX_VENDOR_LOGS);
      doc.b2b_restock_orders = (doc.b2b_restock_orders || []).slice(0, 300);
      doc.incoming_b2b_orders = (doc.incoming_b2b_orders || []).slice(0, 300);
      doc.sales = doc.sales.slice(0, MAX_VENDOR_LOGS);
      doc.dispatches = (doc.dispatches || []).slice(0, 300);
      doc.pos_events = doc.pos_events.slice(0, MAX_POS_EVENTS);
      doc.etims_queue = (doc.etims_queue || []).slice(0, 400);
      doc.pos_stk_attempts = (doc.pos_stk_attempts || []).slice(0, 100);
      doc.pos_card_attempts = (doc.pos_card_attempts || []).slice(0, 100);
      doc.shifts = (doc.shifts || []).slice(0, 60);
      doc.shift_movements = (doc.shift_movements || []).slice(0, 300);
      doc.pos_audit_events = (doc.pos_audit_events || []).slice(0, 400);
      try {
        await this.kv.saveIfUnchanged(key, fingerprint(raw), encodePayload(doc, true));
        return result;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'Vendor inventory store is busy. Please try again.');
        }
        throw err;
      }
    }
    throw new ApiError(409, 'Vendor inventory store is busy. Please try again.');
  }

  private async removeVendorListingsForUid(uid: string): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(VENDOR_LISTINGS_KEY);
      const doc = decodePayload<{ listings?: VendorListing[] }>(raw) || {};
      const next = (doc.listings || []).filter((l) => l.vendor_uid !== uid);
      try {
        await this.kv.saveIfUnchanged(
          VENDOR_LISTINGS_KEY,
          fingerprint(raw),
          encodePayload({ listings: next }, true)
        );
        await this.kv.bump(VENDOR_REV_KEY);
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
  }

  private cachedVendorFeedRev: number | null = null;
  private cachedVendorListings: VendorListing[] = [];

  private async rebuildPublicVendorListings(user: StoredUserRecord, skus: VendorSku[]): Promise<number> {
      const profile = user.vendor_profile;
      const hasMandatoryLocation = Boolean(
        profile && profile.county && profile.town && profile.exact_location
      );
      const storeGeo = profile ? resolveKenyaCoords(profile.county, profile.town, profile.lat, profile.lng) : null;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(VENDOR_LISTINGS_KEY);
      const doc = decodePayload<{ listings?: VendorListing[] }>(raw) || {};
      const others = (doc.listings || []).filter((l) => l.vendor_uid !== user.uid);
      const mine: VendorListing[] = hasMandatoryLocation
        ? skus
            .filter((sku) => sku.published !== false)
            .map((sku) => {
              const canonicalKey =
                (sku.canonical_key || '').trim() ||
                buildCanonicalProductKey(sku.name, sku.brand, sku.unit);
              const safetyBuffer =
                sku.stock_safety_buffer !== undefined
                  ? Math.max(0, Math.round(sku.stock_safety_buffer))
                  : Math.max(0, Math.round(profile?.stock_safety_buffer ?? 0));
              const publicUnits = computeBufferedPublicUnits(sku.units_remaining, safetyBuffer);
              return {
                id: `${user.uid}:${sku.id}`,
                vendor_uid: user.uid,
                vendor_username: user.username,
                ...(profile?.icon ? { vendor_icon: profile.icon } : {}),
                business_type: normalizeBusinessVerticalId(profile?.business_type || sku.category),
                ...(profile?.verified_b2b_supplier ? { verified_b2b_supplier: true } : {}),
                shop_name: profile!.shop_name || user.username,
                county: profile!.county,
                town: profile!.town,
                exact_location: profile!.exact_location,
                contact_info: sku.contact_info || profile!.contact_info || undefined,
                allow_message: user.msg_visible !== false,
                product: sku.name,
                brand: sku.brand || undefined,
                ...(sku.barcode ? { barcode: sku.barcode } : {}),
                ...(canonicalKey ? { canonical_key: canonicalKey } : {}),
                ...(sku.specs ? { specs: sku.specs } : {}),
                ...(sku.item_mode ? { item_mode: sku.item_mode } : {}),
                ...(sku.custom_fields ? { custom_fields: sku.custom_fields } : {}),
                ...(sku.image_url ? { image_url: sku.image_url } : {}),
                category: sku.category,
                unit: sku.unit,
                price: sku.sell_price,
                ...(typeof sku.promo_price === 'number' && sku.promo_price > 0 && sku.promo_price < sku.sell_price
                  ? {
                      promo_price: sku.promo_price,
                      promo_discount_pct:
                        typeof sku.promo_discount_pct === 'number' && sku.promo_discount_pct > 0
                          ? Math.max(1, Math.min(95, Math.round(sku.promo_discount_pct)))
                          : Math.max(1, Math.min(95, Math.round(((sku.sell_price - sku.promo_price) / sku.sell_price) * 100))),
                    }
                  : {}),
                ...(sku.promo_label ? { promo_label: sku.promo_label } : {}),
                ...(sku.promo_ends_at ? { promo_ends_at: sku.promo_ends_at } : {}),
                units_remaining: publicUnits,
                ...(sku.initial_stock !== undefined ? { initial_stock: sku.initial_stock } : {}),
                ...(profile?.stock_display_mode ? { stock_display_mode: profile.stock_display_mode } : {}),
                ...(profile?.price_visibility ? { price_visibility: profile.price_visibility } : {}),
                ...(profile?.price_radius_km ? { price_radius_km: profile.price_radius_km } : {}),
                ...(safetyBuffer > 0 ? { has_safety_buffer: true } : {}),
                ...(storeGeo ? { lat: storeGeo.lat, lng: storeGeo.lng } : {}),
                updated: sku.updated || nowUtcIso(),
              };
            })
        : [];

      const next = [...mine, ...others].slice(0, 100_000);
      try {
        await this.kv.saveIfUnchanged(
          VENDOR_LISTINGS_KEY,
          fingerprint(raw),
          encodePayload({ listings: next }, true)
        );
        const bumped = await this.kv.bump(VENDOR_REV_KEY);
        this.cachedVendorFeedRev = bumped;
        this.cachedVendorListings = next;
        return bumped;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'Vendor marketplace is busy. Please try again.');
        }
        throw err;
      }
    }
    return 0;
  }

  async getVendorFeed(
    clientRev: number | null = null,
    filter?: {
      q?: string;
      canonicalKey?: string;
      category?: string;
      county?: string;
      town?: string;
      b2bOnly?: boolean;
      limit?: number;
      offset?: number;
    }
  ) {
    await this.ensureLegacyPitchPurged();
    const q = (filter?.q || '').trim().toLowerCase();
    const canonicalKey = (filter?.canonicalKey || '').trim();
    const category = (filter?.category || '').trim().toLowerCase();
    const county = (filter?.county || '').trim().toLowerCase();
    const town = (filter?.town || '').trim().toLowerCase();
    const b2bOnly = Boolean(filter?.b2bOnly);
    const limit = Math.min(500, Math.max(1, Number(filter?.limit) || 300));
    const offset = Math.max(0, Number(filter?.offset) || 0);
    const hasFilter = Boolean(q || canonicalKey || category || county || town || b2bOnly || offset > 0);

    const revRaw = await this.kv.get(VENDOR_REV_KEY);
    const rev = revRaw !== null ? Number.parseInt(revRaw, 10) || 0 : 0;
    if (!hasFilter && clientRev !== null && clientRev === rev && rev > 0) {
      return { changed: false as const, rev };
    }

    let hydrated: VendorListing[];
    if (this.cachedVendorFeedRev === rev && this.cachedVendorListings.length > 0) {
      hydrated = this.cachedVendorListings;
    } else {
      const listingsRaw = await this.kv.get(VENDOR_LISTINGS_KEY);
      const doc = decodePayload<{ listings?: VendorListing[] }>(listingsRaw) || {};
      const rawListings = Array.isArray(doc.listings) ? doc.listings : [];
      const vendorUids = Array.from(new Set(rawListings.map((l) => l.vendor_uid).filter(Boolean)));
      const vendorUsers = await this.usersByUids(vendorUids);
      const iconByUid = new Map<string, string>();
      const modeByUid = new Map<string, 'exact' | 'relative'>();
      const bizTypeByUid = new Map<string, string>();
      const verifiedB2bByUid = new Map<string, boolean>();
      const visByUid = new Map<string, PriceVisibilityMode>();
      const radiusByUid = new Map<string, number>();
      const geoByUid = new Map<string, { lat: number; lng: number }>();
      for (const u of vendorUsers.values()) {
        if (u.vendor_profile?.icon) iconByUid.set(u.uid, u.vendor_profile.icon);
        if (
          u.vendor_profile?.stock_display_mode === 'relative' ||
          u.vendor_profile?.stock_display_mode === 'exact'
        ) {
          modeByUid.set(u.uid, u.vendor_profile.stock_display_mode);
        }
        if (u.vendor_profile?.business_type) {
          bizTypeByUid.set(u.uid, normalizeBusinessVerticalId(u.vendor_profile.business_type));
        }
        if (u.vendor_profile?.verified_b2b_supplier) {
          verifiedB2bByUid.set(u.uid, true);
        }
        if (u.vendor_profile?.price_visibility) {
          visByUid.set(u.uid, u.vendor_profile.price_visibility);
        }
        if (u.vendor_profile?.price_radius_km) {
          radiusByUid.set(u.uid, u.vendor_profile.price_radius_km);
        }
        const g = resolveKenyaCoords(
          u.vendor_profile?.county,
          u.vendor_profile?.town,
          u.vendor_profile?.lat,
          u.vendor_profile?.lng
        );
        if (g) geoByUid.set(u.uid, g);
      }
      hydrated = rawListings.map((l) => {
        const latestIcon = iconByUid.get(l.vendor_uid) || l.vendor_icon;
        const latestMode = modeByUid.get(l.vendor_uid) || l.stock_display_mode || 'exact';
        const latestBizType =
          bizTypeByUid.get(l.vendor_uid) ||
          (l.business_type ? normalizeBusinessVerticalId(l.business_type) : undefined) ||
          normalizeBusinessVerticalId(l.category);
        const latestVerifiedB2b =
          verifiedB2bByUid.get(l.vendor_uid) ?? Boolean(l.verified_b2b_supplier);
        const latestVis = visByUid.get(l.vendor_uid) || l.price_visibility;
        const latestRadius = radiusByUid.get(l.vendor_uid) || l.price_radius_km;
        const latestGeo = geoByUid.get(l.vendor_uid);
        const cKey = (l.canonical_key || '').trim() || buildCanonicalProductKey(l.product, l.brand, l.unit);
        return {
          ...l,
          business_type: latestBizType,
          ...(latestVerifiedB2b ? { verified_b2b_supplier: true } : {}),
          ...(cKey ? { canonical_key: cKey } : {}),
          ...(latestIcon ? { vendor_icon: latestIcon } : {}),
          stock_display_mode: latestMode,
          ...(latestVis ? { price_visibility: latestVis } : {}),
          ...(latestRadius ? { price_radius_km: latestRadius } : {}),
          ...(latestGeo ? { lat: latestGeo.lat, lng: latestGeo.lng } : {}),
        };
      });
      this.cachedVendorFeedRev = rev;
      this.cachedVendorListings = hydrated;
    }

    const commerceHydrated = await applyNodeCommercePromotionsToListings(this.kv, hydrated);

    const qCanonKey = q ? buildCanonicalProductKey(q) : '';
    const filtered = hasFilter
      ? commerceHydrated.filter((l) => {
          if (b2bOnly && !isWholesaleB2bListing(l)) return false;
          if (canonicalKey && l.canonical_key !== canonicalKey) return false;
          if (category && l.category.toLowerCase() !== category) return false;
          if (county && l.county.toLowerCase() !== county) return false;
          if (town && l.town.toLowerCase() !== town) return false;
          if (q) {
            if (qCanonKey && l.canonical_key === qCanonKey) return true;
            const customTxt = l.custom_fields ? Object.values(l.custom_fields).join(' ') : '';
            const hay = `${l.product} ${l.brand || ''} ${l.specs || ''} ${l.item_mode || ''} ${l.business_type || ''} ${customTxt} ${l.barcode || ''} ${l.shop_name} ${l.town}`.toLowerCase();
            if (!q.split(/\s+/).every((tok) => hay.includes(tok))) return false;
          }
          return true;
        })
      : commerceHydrated;

    const sorted = [...filtered].sort((a, b) => a.price - b.price || (b.updated || '').localeCompare(a.updated || ''));
    return {
      changed: true as const,
      rev,
      listings: sorted.slice(offset, offset + limit),
    };
  }

  async getBusinessState(user: StoredUserRecord, precomputedVersion?: string) {
    const state = await this.loadVendorState(user.uid);
    const ads = await this.vendorListOwnAds(user);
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
    let profile = user.vendor_profile || null;
    if (profile && !profile.trial_plan) {
      profile = {
        ...profile,
        trial_plan: this.defaultTrialPlan(
          state.skus[0]?.updated,
          ads[0]?.updated
        ),
      };
    }
    const demand_analytics = await this.getDemandAnalyticsForVendor(user).catch(
      (): BusinessDemandAnalytics => ({
        period_views: 0,
        trip_adds: 0,
        search_demand_band: 'Quiet',
        local_searches: [],
        top_viewed_skus: [],
      })
    );
    const strictSecrets = isStrictSecretsEnvironment();
    const daraja_secrets = decryptDarajaSecrets(
      state.daraja_secrets_enc,
      await this.darajaKekSecret(),
      { requireExplicitKek: strictSecrets }
    );
    const daraja_config = sanitizePublicDarajaConfig(
      state.daraja_config ||
        (user.vendor_profile?.mpesa_till_or_paybill
          ? { shortcode: user.vendor_profile.mpesa_till_or_paybill, shortcode_type: 'till' }
          : null),
      daraja_secrets
    );
    const card_secrets = decryptCardSecrets(
      state.card_secrets_enc,
      await this.cardEcrKekSecret(),
      { requireExplicitKek: strictSecrets }
    );
    const card_ecr_config = sanitizePublicCardEcrConfig(
      state.card_ecr_config || { terminals: defaultCardTerminals() },
      card_secrets
    );
    let state_version = precomputedVersion;
    if (!state_version) {
      const rawVendor = await this.kv.get(VENDOR_STATE_PREFIX + user.uid);
      state_version = `${fingerprint(rawVendor)}:${fingerprint(
        JSON.stringify({ p: user.vendor_profile || null, m: Boolean(user.msg_visible) })
      )}`;
    }
    let currentState = state;
    let entitlements = await this.computeUserEntitlements(user, currentState);
    if (!entitlements.exempt && currentState.staff && currentState.staff.length > 0) {
      const transition = computeDowngradeStaffTransition({
        staff: currentState.staff,
        entitlements,
      });
      if (transition.pausedIds.length > 0 || transition.restoredIds.length > 0) {
        const pausedSet = new Set(transition.pausedIds);
        const restoredSet = new Set(transition.restoredIds);
        const updatedStaff = await this.mutateVendorState(user.uid, (doc) => {
          doc.staff = (doc.staff || []).map((member) => {
            if (pausedSet.has(member.id)) {
              return { ...member, active: false, status: 'paused_by_downgrade' as const };
            }
            if (restoredSet.has(member.id)) {
              return { ...member, active: true, status: 'active' as const };
            }
            return member;
          });
          return { changed: true, result: doc.staff };
        });
        currentState = { ...currentState, staff: updatedStaff };
        entitlements = await this.computeUserEntitlements(user, currentState);
      }
    }
    let offlineLicense = currentState.license || null;
    const subTier: SubscriptionTierId = entitlements.effective_tier;
    const subBilling: 'monthly' | 'annual' = currentState.subscription_billing || 'monthly';
    if (!offlineLicense || offlineLicense.payload.tier !== subTier) {
      try {
        offlineLicense = await this.issueSignedLicense(user.uid, subTier, subBilling);
        await this.mutateVendorState(user.uid, (doc) => {
          doc.license = offlineLicense;
          doc.subscription_billing = subBilling;
          return { changed: true, result: null };
        });
      } catch (err) {
        if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
        offlineLicense = null;
      }
    }
    const allSubPayments = await this.loadSubscriptionPaymentsList();
    const userSubPayments = allSubPayments.filter((p) => p.uid === user.uid).slice(0, 30);
    return {
      unchanged: false as const,
      state_version,
      profile,
      msg_visible: Boolean(user.msg_visible),
      skus: currentState.skus,
      restocks: currentState.restocks,
      b2b_restock_orders: currentState.b2b_restock_orders || [],
      incoming_b2b_orders: currentState.incoming_b2b_orders || [],
      incoming_b2b_unread_count: (currentState.incoming_b2b_orders || []).filter(
        (o) => o.status === 'PENDING_SUPPLIER'
      ).length,
      sales: currentState.sales,
      dispatches: currentState.dispatches || [],
      staff: (currentState.staff || []).map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
      ads,
      pos,
      etims_config,
      etims_queue: state.etims_queue || [],
      daraja_config,
      pos_stk_attempts: (state.pos_stk_attempts || []).slice(0, 30).map((a) => omitCallbackTokenHash(a)),
      mpesa_c2b_pool: (state.mpesa_c2b_pool || []).slice(0, 40),
      card_ecr_config,
      pos_card_attempts: (state.pos_card_attempts || []).slice(0, 20).map((a) => omitCallbackTokenHash(a)),
      active_shift: (state.shifts || []).find((s) => s.status === 'OPEN') || null,
      shifts: (state.shifts || []).slice(0, 30),
      shift_movements: (state.shift_movements || []).slice(0, 120),
      pos_audit_events: (state.pos_audit_events || []).slice(0, 150),
      demand_analytics,
      offline_license: offlineLicense,
      subscription_tier: subTier,
      subscription_billing: subBilling,
      subscription_paid_until: entitlements.paid_until || null,
      subscription_override: state.subscription_override || null,
      subscription_payments: userSubPayments.map((p) => omitCallbackTokenHash(p)),
      entitlements,
      server_now_ms: Date.now(),
    };
  }

  async getBusinessStateIfChanged(user: StoredUserRecord, since?: string) {
    const cleanSince = typeof since === 'string' ? since.trim() : '';
    const rawVendor = await this.kv.get(VENDOR_STATE_PREFIX + user.uid);
    const state_version = `${fingerprint(rawVendor)}:${fingerprint(
      JSON.stringify({ p: user.vendor_profile || null, m: Boolean(user.msg_visible) })
    )}`;
    if (cleanSince && cleanSince === state_version) {
      return {
        unchanged: true as const,
        state_version,
      };
    }
    return this.getBusinessState(user, state_version);
  }

  async bulkSaveVendorSkus(
    user: StoredUserRecord,
    upserts: unknown,
    deleteIds: unknown
  ) {
    const cleanDeletes = new Set<string>(
      Array.isArray(deleteIds) ? deleteIds.map((id) => String(id || '').trim()).filter(Boolean) : []
    );
    const rows = Array.isArray(upserts) ? upserts : [];
    const stamp = nowUtcIso();
    const policies = await this.getPolicies();
    const overridesMap = await this.loadVendorOverridesMap();

    const preparedRows: Array<{ id: string; raw: Record<string, unknown>; name: string }> = [];
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const name = String(r.name ?? '').trim().slice(0, 100);
      if (!name) continue;
      const id = String(r.id || '').trim() || crypto.randomBytes(5).toString('hex');
      preparedRows.push({ id, raw: r, name });
    }

    const skus = await this.mutateVendorState(user.uid, (doc) => {
      const remainingAfterDeleteIds = new Set(
        doc.skus.filter((s) => !cleanDeletes.has(s.id)).map((s) => s.id)
      );
      const entitlements = resolveEffectiveBusinessEntitlements({
        uid: user.uid,
        username: user.username,
        admin: user.admin,
        businessType: user.vendor_profile?.business_type,
        storedTier: doc.subscription_tier,
        billing: doc.subscription_billing,
        paidUntil: this.resolveVendorPaidUntil(user, doc),
        growthTrialStartedAt: user.vendor_profile?.growth_trial_started_at || null,
        growthTrialEndsAt: user.vendor_profile?.growth_trial_ends_at || null,
        etimsEnabled: doc.etims_enabled,
        etimsExpiresAt: doc.etims_expires_at || null,
        etimsSource: doc.etims_source || null,
        etimsOverrideReason: doc.etims_override_reason || null,
        pricing: policies.pricing,
        override: overridesMap[user.uid] || doc.subscription_override || null,
        skuCount: doc.skus.length,
        staff: (doc.staff || []).map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
      });
      try {
        assertWithinSkuQuota({
          entitlements,
          existingSkuIdsAfterDelete: remainingAfterDeleteIds,
          incomingUpsertIds: preparedRows.map((p) => p.id),
        });
      } catch (err) {
        if (err instanceof QuotaExceededError) {
          throw new ApiError(402, err.message, 'quota_exceeded');
        }
        throw err;
      }

      if (cleanDeletes.size > 0) {
        doc.skus = doc.skus.filter((s) => !cleanDeletes.has(s.id));
      }
      for (const { id, raw: r, name } of preparedRows) {
        const skuCode =
          String(r.sku_code || '').trim().slice(0, 40) ||
          name.replace(/[^A-Za-z0-9]+/g, '-').toUpperCase().slice(0, 16);
        const cost = Number(r.cost_price ?? 0);
        const sell = Number(r.sell_price ?? 0);
        const units = Number(r.units_remaining ?? 0);
        const reorder = Number(r.reorder_level ?? 5);
        if (!Number.isFinite(cost) || cost < 0 || !Number.isFinite(sell) || sell < 0) {
          throw new ApiError(400, `Invalid price for "${name}"`);
        }
        if (!Number.isFinite(units) || units < 0) {
          throw new ApiError(400, `Units remaining cannot be negative for "${name}"`);
        }
        const existingIdx = doc.skus.findIndex((s) => s.id === id);
        const existingSku = existingIdx >= 0 ? doc.skus[existingIdx] : undefined;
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
        let promoPriceNum =
          r.promo_price !== undefined && r.promo_price !== '' && Number.isFinite(Number(r.promo_price))
            ? Math.max(0, Math.round(Number(r.promo_price) * 100) / 100)
            : undefined;
        let promoDiscountPct =
          r.promo_discount_pct !== undefined &&
          r.promo_discount_pct !== '' &&
          Number.isFinite(Number(r.promo_discount_pct))
            ? Math.max(1, Math.min(95, Math.round(Number(r.promo_discount_pct))))
            : undefined;
        if ((!promoPriceNum || promoPriceNum <= 0) && promoDiscountPct && sell > 0) {
          promoPriceNum = Math.max(1, Math.round(sell * (1 - promoDiscountPct / 100) * 100) / 100);
        }
        if (promoPriceNum && promoPriceNum > 0 && sell > 0 && promoPriceNum >= sell) {
          promoPriceNum = undefined;
          promoDiscountPct = undefined;
        }
        if (promoPriceNum && promoPriceNum > 0 && sell > promoPriceNum && !promoDiscountPct) {
          promoDiscountPct = Math.max(1, Math.min(95, Math.round(((sell - promoPriceNum) / sell) * 100)));
        }
        const promoLabel = String(r.promo_label || '').trim().slice(0, 40) || undefined;
        const promoEndsAt = String(r.promo_ends_at || '').trim().slice(0, 40) || undefined;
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
          ...(promoPriceNum && promoPriceNum > 0 ? { promo_price: promoPriceNum } : {}),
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
          ...(taxTyCd ? { tax_ty_cd: taxTyCd } : {}),
          ...(explicitTaxOverride !== undefined ? { tax_override: explicitTaxOverride } : {}),
          ...(itemClsCd ? { item_cls_cd: itemClsCd } : {}),
          ...(kraItemCd ? { kra_item_cd: kraItemCd } : {}),
          ...(pkgUnitCd ? { pkg_unit_cd: pkgUnitCd } : {}),
          ...(qtyUnitCd ? { qty_unit_cd: qtyUnitCd } : {}),
          updated: stamp,
        };
        if (existingIdx >= 0) {
          doc.skus[existingIdx] = sku;
        } else {
          doc.skus.unshift(sku);
        }
      }
      return { changed: true, result: doc.skus };
    });

    const rev = await this.rebuildPublicVendorListings(user, skus);
    const hasPromoSku = skus.some(
      (s) => s.published !== false && ((s.promo_price && s.promo_price > 0) || Boolean(s.promo_label?.trim()))
    );
    await this.stampVendorActivity(user.uid, {
      last_stock_update_at: stamp,
      ...(hasPromoSku ? { last_promo_posted_at: stamp } : {}),
    }).catch(() => undefined);

    // Sync published SKU prices into the Verified Kenyan Market Directory (respecting anti-scraping settings)
    const allowDirSync = (user.vendor_profile?.price_visibility || 'public') === 'public';
    const dirUpdates = skus
      .filter((s) => s.published !== false && ((allowDirSync && s.sell_price > 0) || (s.promo_price && s.promo_price > 0)))
      .slice(0, 120)
      .map((s) => ({
        name: s.name,
        brand: s.brand,
        barcode: s.barcode,
        department: normalizeBusinessVerticalId(s.category),
        unit: s.unit,
        specs: s.specs,
        verified_price: s.promo_price && s.promo_price > 0 ? s.promo_price : s.sell_price,
        verified_source: (s.barcode ? 'barcode' : 'business') as 'barcode' | 'business',
        verified_store: user.vendor_profile?.shop_name || user.username,
        verified_county: user.vendor_profile?.county,
        image_url: s.image_url,
      }));
    if (dirUpdates.length > 0) {
      await this.upsertVerifiedCatalogItems(dirUpdates).catch(() => undefined);
    }

    return { skus, vendor_rev: rev };
  }

  async recordVendorRestocks(user: StoredUserRecord, itemsRaw: unknown, dateIso?: string) {
    if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
      throw new ApiError(400, 'Add at least one restock or expense item');
    }
    const cleanDate = String(dateIso || todayIso()).slice(0, 10) || todayIso();
    const stamp = nowUtcIso();
    const validExpenseModes = new Set<VendorExpenseMode>([
      'resale_stock',
      'ingredient_supply',
      'fleet_expense',
      'service_consumable',
      'event_expense',
    ]);

    const policies = await this.getPolicies();
    const overridesMap = await this.loadVendorOverridesMap();
    const result = await this.mutateVendorState(user.uid, (doc) => {
      const entitlements = resolveEffectiveBusinessEntitlements({
        uid: user.uid,
        username: user.username,
        admin: user.admin,
        businessType: user.vendor_profile?.business_type,
        storedTier: doc.subscription_tier,
        billing: doc.subscription_billing,
        paidUntil: this.resolveVendorPaidUntil(user, doc),
        growthTrialStartedAt: user.vendor_profile?.growth_trial_started_at || null,
        growthTrialEndsAt: user.vendor_profile?.growth_trial_ends_at || null,
        etimsEnabled: doc.etims_enabled,
        etimsExpiresAt: doc.etims_expires_at || null,
        etimsSource: doc.etims_source || null,
        etimsOverrideReason: doc.etims_override_reason || null,
        pricing: policies.pricing,
        override: overridesMap[user.uid] || doc.subscription_override || null,
        skuCount: doc.skus.length,
        staff: (doc.staff || []).map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
      });
      const added: VendorRestockPurchase[] = [];
      for (const raw of itemsRaw) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const itemName = String(r.item_name ?? r.name ?? '').trim().slice(0, 100);
        if (!itemName) throw new ApiError(400, 'Item name is required for restock purchases');
        const qty = Number(r.qty ?? 0);
        const unitCost = Number(r.unit_cost ?? 0);
        if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
          throw new ApiError(400, `Enter valid quantity & unit cost for "${itemName}"`);
        }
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
          throw new ApiError(
            402,
            'Supplier credit purchases are locked in Read-Only mode on the Free plan. Pay directly or manage your plan on Maze Web.',
            'quota_exceeded'
          );
        }

        let sku: VendorSku | undefined;
        if (addToSkus) {
          sku = skuId
            ? doc.skus.find((s) => s.id === skuId)
            : doc.skus.find((s) => s.name.toLowerCase() === itemName.toLowerCase());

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
            const newId = crypto.randomBytes(5).toString('hex');
            try {
              assertWithinSkuQuota({
                entitlements,
                existingSkuIdsAfterDelete: new Set(doc.skus.map((s) => s.id)),
                incomingUpsertIds: [newId],
              });
            } catch (err) {
              if (err instanceof QuotaExceededError) {
                throw new ApiError(402, err.message, 'quota_exceeded');
              }
              throw err;
            }
            const cleanBrand = String(r.brand || '').trim().slice(0, 60) || undefined;
            const cleanUnit = String(r.unit || 'unit(s)').trim().slice(0, 20);
            const newSku: VendorSku = {
              id: newId,
              sku_code: itemName.replace(/[^A-Za-z0-9]+/g, '-').toUpperCase().slice(0, 16),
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
            doc.skus.unshift(newSku);
            sku = newSku;
          }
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
        const entry: VendorRestockPurchase = {
          id: crypto.randomBytes(5).toString('hex'),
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
        };
        added.push(entry);
      }
      doc.restocks = [...added, ...doc.restocks];
      return { changed: true, result: { skus: doc.skus, restocks: doc.restocks, added } };
    });

    await this.rebuildPublicVendorListings(user, result.skus);
    await this.stampVendorActivity(user.uid, { last_stock_update_at: stamp }).catch(() => undefined);
    if (Array.isArray(result.added) && result.added.length > 0) {
      const coa = await this.ensureBusinessCoaSeededNode(user.uid, user.vendor_profile?.business_type);
      const rj = buildJournalForRestocksAndExpenses({
        journalId: `j_rst_${result.added[0]?.id || Date.now().toString(36)}`,
        businessId: user.uid,
        entryDate: cleanDate,
        restocks: result.added,
        createdBy: user.username,
      });
      await this.postBalancedJournalNode(user.uid, rj, coa).catch(() => undefined);
    }
    const vp = user.vendor_profile;
    if (vp) {
      const pubSkus = result.skus.filter((s) => s.published && s.sell_price > 0).slice(0, 60);
      if (pubSkus.length > 0) {
        await this.upsertVerifiedCatalogItems(
          pubSkus.map((s) => ({
            name: s.name,
            brand: s.brand,
            barcode: s.barcode,
            department: s.category || vp.business_type || 'Shopping',
            unit: s.unit || 'unit(s)',
            specs: s.specs,
            verified_price: s.promo_price && s.promo_price > 0 ? s.promo_price : s.sell_price,
            verified_source: 'business',
            verified_store: vp.shop_name || user.username,
            verified_county: vp.county,
            image_url: s.image_url,
          }))
        ).catch(() => undefined);
      }
    }
    return { skus: result.skus, restocks: result.restocks };
  }

  async manageVendorRestock(user: StoredUserRecord, payload: Record<string, unknown>) {
    const id = String(payload.id || '').trim();
    const action = payload.action === 'delete' ? 'delete' : 'update';
    if (!id) throw new ApiError(400, 'Missing restock id');
    const stamp = nowUtcIso();

    const result = await this.mutateVendorState(user.uid, (doc) => {
      const idx = doc.restocks.findIndex((r) => r.id === id);
      if (idx < 0) throw new ApiError(404, 'Restock record not found');
      const existing = doc.restocks[idx];
      const sku = existing.sku_id ? doc.skus.find((s) => s.id === existing.sku_id) : undefined;

      if (action === 'delete') {
        if (sku) {
          sku.units_remaining = Math.max(
            0,
            Math.round((sku.units_remaining - existing.qty) * 1000) / 1000
          );
          sku.updated = stamp;
        }
        doc.restocks.splice(idx, 1);
        return { changed: true, result: { skus: doc.skus, restocks: doc.restocks } };
      }

      const nextQty = payload.qty !== undefined ? Number(payload.qty) : existing.qty;
      const nextCost = payload.unit_cost !== undefined ? Number(payload.unit_cost) : existing.unit_cost;
      if (!Number.isFinite(nextQty) || nextQty <= 0 || !Number.isFinite(nextCost) || nextCost < 0) {
        throw new ApiError(400, 'Enter valid quantity and unit cost');
      }
      const deltaQty = nextQty - existing.qty;
      if (sku) {
        sku.units_remaining = Math.max(0, Math.round((sku.units_remaining + deltaQty) * 1000) / 1000);
        sku.cost_price = nextCost;
        sku.updated = stamp;
      }
      const payStatus =
        payload.payment_status === 'credit' || payload.payment_status === 'paid'
          ? payload.payment_status
          : existing.payment_status || 'paid';

      doc.restocks[idx] = {
        ...existing,
        supplier:
          payload.supplier !== undefined
            ? String(payload.supplier).trim().slice(0, 80) || existing.supplier
            : existing.supplier,
        category:
          payload.category !== undefined
            ? String(payload.category).trim().slice(0, 50) || existing.category
            : existing.category,
        qty: nextQty,
        unit_cost: nextCost,
        total_cost: Math.round(nextQty * nextCost * 100) / 100,
        date:
          payload.date !== undefined ? String(payload.date).slice(0, 10) || existing.date : existing.date,
        note:
          payload.note !== undefined ? String(payload.note).trim().slice(0, 160) || undefined : existing.note,
        payment_status: payStatus,
        paid: payload.paid !== undefined ? Boolean(payload.paid) : payStatus !== 'credit',
      };
      return { changed: true, result: { skus: doc.skus, restocks: doc.restocks } };
    });

    await this.rebuildPublicVendorListings(user, result.skus);
    return result;
  }

  async recordVendorSales(
    user: StoredUserRecord,
    itemsRaw: unknown,
    dateIso?: string,
    auditEventsRaw?: unknown,
    redeemCode?: string,
    b2bOrderId?: string
  ) {
    if (!Array.isArray(itemsRaw) || itemsRaw.length === 0) {
      throw new ApiError(400, 'Select at least one SKU sale');
    }
    const cleanDate = String(dateIso || todayIso()).slice(0, 10) || todayIso();
    const stamp = nowUtcIso();
    const fallbackBatchReceiptId = `rcpt_${crypto.randomBytes(5).toString('hex')}`;
    const fallbackReceiptNo = `MZ-${cleanDate.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const [salesPolicies, salesOverridesMap] = await Promise.all([
      this.getPolicies().catch(() => null),
      this.loadVendorOverridesMap().catch(() => ({} as Record<string, VendorSubscriptionOverride>)),
    ]);

    const commit = await this.mutateVendorState(user.uid, (doc) => {
      const cfg = sanitizePublicEtimsConfig(
        doc.etims_config,
        Boolean(doc.etims_cmc_enc),
        doc.etims_cmc_masked || undefined
      );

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

      const idempotentMatch =
        (requestedSaleUuid && doc.sales.find((s) => s.sale_uuid === requestedSaleUuid)) ||
        (requestedReceiptId && doc.sales.find((s) => s.receipt_id === requestedReceiptId)) ||
        null;

      if (idempotentMatch) {
        return {
          changed: false,
          result: {
            idempotentReplay: true,
            skus: doc.skus,
            sales: doc.sales,
            receipt_id: idempotentMatch.receipt_id || requestedReceiptId || idempotentMatch.id,
            receipt_no: idempotentMatch.receipt_no || fallbackReceiptNo,
            etims_config: cfg,
            etims_queue: doc.etims_queue || [],
            mpesa_c2b_pool: (doc.mpesa_c2b_pool || []).slice(0, 40),
            pos_audit_events: (doc.pos_audit_events || []).slice(0, 150),
            pendingQueueItem: null as EtimsQueueItem | null,
            etimsCmcEnc: doc.etims_cmc_enc || null,
            eventTicketDeltas: [] as Array<{ eventId: string; soldDelta: number }>,
            needsPublicListingWrite: false,
            addedSales: [] as VendorSale[],
          },
        };
      }

      const added: VendorSale[] = [];
      const etimsLines: Array<{ sku: VendorSku; qty: number; unitPrice: number; taxTyCd: KraTaxTypeCode }> = [];
      let batchReceiptId = requestedReceiptId || fallbackBatchReceiptId;
      let batchReceiptNo = fallbackReceiptNo;
      let batchPm: SalePaymentMethod = 'cash';
      let batchCustName: string | undefined;
      let batchCustPhone: string | undefined;
      let batchCustPin: string | undefined;
      let batchCashierName: string | undefined;
      let batchC2bTransId: string | undefined;
      let batchPaymentRef: string | undefined;
      let batchCreditDueDate: string | undefined;
      let batchCreditPaid = false;
      let shouldAutoFiscalize = false;
      let sumSplitCash = 0;
      let sumSplitMpesa = 0;
      let sumSplitCard = 0;
      let sumSplitWallet = 0;
      let sumSplitBank = 0;

      const stockDisplayMode = user.vendor_profile?.stock_display_mode === 'relative' ? 'relative' : 'exact';
      let needsPublicListingWrite = false;
      for (const raw of itemsRaw) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        const skuId = String(r.sku_id || '').trim();
        const sku = doc.skus.find((s) => s.id === skuId);
        if (!sku) throw new ApiError(404, 'Selected SKU not found');
        const qty = Number(r.qty ?? 0);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new ApiError(400, `Quantity must be above 0 for "${sku.name}"`);
        }
        const unitPrice =
          r.unit_price !== undefined && Number(r.unit_price) >= 0
            ? Number(r.unit_price)
            : sku.sell_price;
        const prevUnits = sku.units_remaining;
        sku.units_remaining = Math.max(0, Math.round((sku.units_remaining - qty) * 1000) / 1000);
        sku.updated = stamp;
        const safetyBuf =
          sku.stock_safety_buffer !== undefined
            ? sku.stock_safety_buffer
            : user.vendor_profile?.stock_safety_buffer ?? 0;
        if (!shouldSkipRelativeListingWrite(prevUnits, sku.units_remaining, sku.reorder_level, safetyBuf, stockDisplayMode)) {
          needsPublicListingWrite = true;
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
          throw new ApiError(400, 'Customer KRA PIN must follow Kenyan PIN format (e.g. A001234567Z or P051234567A)');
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
        const bankRail: BankTransferRail | undefined = sanitizeBankTransferRail(r.bank_rail);
        const bankAccountId = String(r.bank_account_id || '').trim().slice(0, 48) || undefined;
        const rawSettlement = sanitizeBankSettlementStatus(r.settlement_status);
        const settlementStatus: BankSettlementStatus | undefined =
          rawSettlement ||
          (pm === 'bank_transfer'
            ? bankRail === 'EFT' || bankRail === 'RTGS'
              ? 'pending_clearance'
              : 'verified'
            : undefined);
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

        const isPaidLine = r.paid === undefined ? pm !== 'credit' : Boolean(r.paid);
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
        const activeOpenShift = (doc.shifts || []).find((sh) => sh.status === 'OPEN');
        const rowShiftId =
          typeof r.shift_id === 'string' && r.shift_id.trim()
            ? r.shift_id.trim().slice(0, 48)
            : activeOpenShift?.id;

        added.push({
          id: crypto.randomBytes(5).toString('hex'),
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

      if (batchPm === 'bank_transfer' && (!batchPaymentRef || batchPaymentRef.length < 3)) {
        throw new ApiError(400, 'Bank Transfer / PesaLink reference number is required');
      }
      if (batchPm === 'split' && sumSplitBank > 0.01 && (!batchPaymentRef || batchPaymentRef.length < 3)) {
        throw new ApiError(400, 'Bank Transfer / PesaLink reference number is required for split bank payments');
      }
      if (batchPm === 'credit') {
        if (!batchCustName) {
          throw new ApiError(400, 'Customer name is required for Credit (Accounts Receivable) sales');
        }
        if (!batchCreditPaid && !batchCreditDueDate) {
          throw new ApiError(400, 'Select a payment due date for unpaid Credit sales');
        }
        if (!batchCreditPaid) {
          const ent = resolveEffectiveBusinessEntitlements({
            uid: user.uid,
            username: user.username,
            admin: user.admin,
            businessType: user.vendor_profile?.business_type,
            storedTier: doc.subscription_tier,
            billing: doc.subscription_billing,
            paidUntil: this.resolveVendorPaidUntil(user, doc),
            growthTrialStartedAt: user.vendor_profile?.growth_trial_started_at || null,
            growthTrialEndsAt: user.vendor_profile?.growth_trial_ends_at || null,
            pricing: salesPolicies?.pricing,
            etimsEnabled: doc.etims_enabled,
            etimsExpiresAt: doc.etims_expires_at || null,
            etimsSource: doc.etims_source || null,
            etimsOverrideReason: doc.etims_override_reason || null,
            override: salesOverridesMap[user.uid] || doc.subscription_override || null,
            skuCount: doc.skus.length,
            staff: (doc.staff || []).map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
          });
          if (ent.feature_gates.credit_ledger_mode === 'read_only') {
            throw new ApiError(
              402,
              'New Deni/Credit sales are locked in Read-Only mode on the Free plan. Existing credit repayments remain enabled; manage your plan on Maze Web.',
              'quota_exceeded'
            );
          }
        }
      }

      // Enforce per-tenant duplicate transaction reference / C2B claim lock (scoped by tenant + payment_method + external_ref)
      const lockRef = batchC2bTransId || batchPaymentRef;
      if (
        lockRef &&
        (batchPm === 'mpesa' ||
          batchPm === 'wallet_qr' ||
          batchPm === 'card' ||
          batchPm === 'bank_transfer' ||
          batchPm === 'split')
      ) {
        const claimedC2b = (doc.mpesa_c2b_pool || []).find(
          (tx) => tx.trans_id === lockRef && tx.status === 'CLAIMED' && tx.claimed_receipt_id !== batchReceiptId
        );
        if (claimedC2b) {
          throw new ApiError(
            409,
            `Transaction ${lockRef} was already claimed by receipt ${claimedC2b.claimed_receipt_id || 'earlier checkout'}.`
          );
        }
        const dupSale = findDuplicatePaymentReference(doc.sales, lockRef, batchReceiptId, batchPm);
        if (dupSale) {
          throw new ApiError(
            409,
            `Payment reference ${lockRef} has already been recorded on receipt ${dupSale.receipt_no || dupSale.receipt_id || dupSale.id}.`
          );
        }
      }

      // Claim matching UNCLAIMED Daraja C2B pool transaction if present
      const c2bNeedle = batchC2bTransId || batchPaymentRef;
      if (c2bNeedle && Array.isArray(doc.mpesa_c2b_pool)) {
        const poolTx = doc.mpesa_c2b_pool.find(
          (tx) => tx.trans_id === c2bNeedle && tx.status === 'UNCLAIMED'
        );
        if (poolTx) {
          poolTx.status = 'CLAIMED';
          poolTx.claimed_receipt_id = batchReceiptId;
          poolTx.claimed_sale_id = added[0]?.id;
          for (const s of added) {
            if (!s.c2b_trans_id) s.c2b_trans_id = poolTx.trans_id;
          }
        }
      }

      let pendingQueueItem: EtimsQueueItem | null = null;
      if (shouldAutoFiscalize && cfg.mode !== 'disabled' && cfg.tin) {
        const nextInvcNo = Math.max(0, Number(cfg.last_invc_no || 0)) + 1;
        cfg.last_invc_no = nextInvcNo;
        doc.etims_config = cfg;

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

        const initStatus = cfg.mode === 'vscu' ? 'vscu_queued' : 'pending_oscu';
        const initMsg =
          cfg.mode === 'vscu'
            ? 'Queued for local VSCU signing daemon'
            : 'Pending KRA OSCU transmission';
        const initMeta: EtimsReceiptMetadata = {
          receipt_id: batchReceiptId,
          receipt_no: batchReceiptNo,
          mode: cfg.mode,
          env: cfg.env,
          status: initStatus,
          queued_offline: true,
          tin: cfg.tin,
          bhf_id: cfg.bhf_id,
          invc_no: nextInvcNo,
          rcpt_ty_cd: 'S',
          pmt_ty_cd: resolvedPmtTyCd,
          tot_taxbl_amt: etimsTotals.totTaxblAmt,
          tot_tax_amt: etimsTotals.totTaxAmt,
          tot_amt: etimsTotals.totAmt,
          error_message: initMsg,
        };
        for (const s of added) {
          s.etims = { ...initMeta };
        }
        pendingQueueItem = {
          id: `eq_${crypto.randomBytes(5).toString('hex')}`,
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
        doc.etims_queue = [pendingQueueItem, ...(doc.etims_queue || [])].slice(0, 400);
      }

      const eventTicketDeltas: Array<{ eventId: string; soldDelta: number }> = [];
      for (const s of added) {
        const soldSku = doc.skus.find((k) => k.id === s.sku_id);
        if (soldSku?.linked_event_id) {
          eventTicketDeltas.push({ eventId: soldSku.linked_event_id, soldDelta: s.qty });
        }
      }

      doc.sales = [...added, ...doc.sales];
      const activeOpenShift = (doc.shifts || []).find((sh) => sh.status === 'OPEN');
      const incomingAudit = sanitizeAuditEventsInput(auditEventsRaw, {
        shiftId: added[0]?.shift_id || activeOpenShift?.id,
        staffId: added[0]?.cashier_id,
        staffName: batchCashierName || user.username,
        nowIso: stamp,
        makeId: () => `aud_${crypto.randomBytes(5).toString('hex')}`,
      });
      // Automatically record price override events if unit_price was reduced below catalog sell_price
      for (const line of added) {
        if (
          line.catalog_unit_price &&
          line.unit_price < line.catalog_unit_price - 0.01 &&
          !incomingAudit.some(
            (ev) => ev.event_type === 'PRICE_OVERRIDE' && ev.sku_id === line.sku_id && ev.receipt_no === line.receipt_no
          )
        ) {
          incomingAudit.push({
            id: `aud_${crypto.randomBytes(5).toString('hex')}`,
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
        doc.pos_audit_events = [...incomingAudit, ...(doc.pos_audit_events || [])].slice(0, 400);
      }
      return {
        changed: true,
        result: {
          idempotentReplay: false,
          skus: doc.skus,
          sales: doc.sales,
          receipt_id: batchReceiptId,
          receipt_no: batchReceiptNo,
          etims_config: cfg,
          etims_queue: doc.etims_queue || [],
          mpesa_c2b_pool: (doc.mpesa_c2b_pool || []).slice(0, 40),
          pos_audit_events: (doc.pos_audit_events || []).slice(0, 150),
          pendingQueueItem,
          etimsCmcEnc: doc.etims_cmc_enc || null,
          eventTicketDeltas,
          needsPublicListingWrite,
          addedSales: added,
        },
      };
    });

    if (commit.idempotentReplay) {
      return {
        skus: commit.skus,
        sales: commit.sales,
        receipt_id: commit.receipt_id,
        etims_config: commit.etims_config,
        etims_queue: commit.etims_queue,
        mpesa_c2b_pool: commit.mpesa_c2b_pool,
        idempotent_replay: true,
      };
    }

    if (commit.eventTicketDeltas.length > 0) {
      const deltaMap = new Map<string, number>();
      for (const item of commit.eventTicketDeltas) {
        deltaMap.set(item.eventId, (deltaMap.get(item.eventId) || 0) + item.soldDelta);
      }
      await this.applyEventTicketDeltas(user.uid, deltaMap, Boolean(user.admin)).catch(() => undefined);
    }

    if (commit.pendingQueueItem && commit.pendingQueueItem.mode === 'oscu') {
      const cfg = commit.etims_config;
      const cmcKey = decryptEtimsCmcKey(commit.etimsCmcEnc, await this.etimsKekSecret(), {
        requireExplicitKek: isStrictSecretsEnvironment(),
      });
      const txResult = await transmitOscuSalesReceipt({
        baseUrlOverride: process.env.KRA_ETIMS_OSCU_BASE_URL,
        env: cfg.env,
        tin: cfg.tin,
        bhfId: cfg.bhf_id,
        cmcKey,
        receiptId: commit.receipt_id,
        receiptNo: commit.receipt_no,
        invcNo: commit.pendingQueueItem.invc_no,
        rcptTyCd: 'S',
        payload: commit.pendingQueueItem.payload,
        nowIso: nowUtcIso(),
      });
      const updated = await this.mutateVendorState(user.uid, (doc) => {
        const nowStamp = nowUtcIso();
        for (const s of doc.sales) {
          if (s.receipt_id === commit.receipt_id) {
            s.etims = {
              ...txResult.metadata,
              tot_taxbl_amt: s.etims?.tot_taxbl_amt,
              tot_tax_amt: s.etims?.tot_tax_amt,
              tot_amt: s.etims?.tot_amt,
            };
          }
        }
        doc.etims_queue = (doc.etims_queue || []).map((q) =>
          q.id === commit.pendingQueueItem!.id
            ? {
                ...q,
                status: txResult.fiscalized ? ('synced' as const) : ('pending' as const),
                attempts: q.attempts + 1,
                last_error: txResult.errorMessage,
                updated: nowStamp,
              }
            : q
        );
        if (txResult.fiscalized && doc.etims_config) {
          doc.etims_config.last_synced_at = nowStamp;
        }
        return {
          changed: true,
          result: {
            sales: doc.sales,
            etims_config: sanitizePublicEtimsConfig(
              doc.etims_config,
              Boolean(doc.etims_cmc_enc),
              doc.etims_cmc_masked || undefined
            ),
            etims_queue: doc.etims_queue || [],
          },
        };
      });
      commit.sales = updated.sales;
      commit.etims_config = updated.etims_config;
      commit.etims_queue = updated.etims_queue;
    }

    if (commit.needsPublicListingWrite) {
      await this.rebuildPublicVendorListings(user, commit.skus);
    }
    if (Array.isArray(commit.addedSales) && commit.addedSales.length > 0) {
      let coa: CoaAccount[] = [];
      try {
        coa = await this.ensureBusinessCoaSeededNode(user.uid, user.vendor_profile?.business_type);
        const posJournal = buildJournalForPosSalesBatch({
          journalId: `j_pos_${commit.receipt_id}`,
          businessId: user.uid,
          businessType: user.vendor_profile?.business_type,
          entryDate: cleanDate,
          receiptId: commit.receipt_id,
          receiptNo: commit.receipt_no,
          sales: commit.addedSales,
          createdBy: commit.addedSales[0]?.cashier_name || user.username,
        });
        await this.postBalancedJournalNode(user.uid, posJournal, coa).catch(() => undefined);
      } catch (err) {
        console.warn('[pos/erp_posting]', err);
      }
      const cleanRedeemCode = typeof redeemCode === 'string' ? redeemCode.trim() : '';
      if (cleanRedeemCode) {
        const totalOrderKes = commit.addedSales.reduce((acc, row) => acc + Number(row.total || 0), 0);
        const kraNo =
          commit.addedSales[0]?.etims?.receipt_no ||
          (commit.addedSales[0]?.etims?.cur_rcpt_no
            ? String(commit.addedSales[0]?.etims?.cur_rcpt_no)
            : commit.receipt_no);
        await this.redeemAffiliateCodeOnSaleNode({
          user,
          redeemCode: cleanRedeemCode,
          saleId: commit.addedSales[0]?.id || commit.receipt_id,
          kraRcptNo: kraNo,
          actualOrderTotalKes: totalOrderKes,
          coa,
        }).catch(() => undefined);
      }
      const cleanB2bOrderId = typeof b2bOrderId === 'string' ? b2bOrderId.trim() : '';
      if (cleanB2bOrderId) {
        const cuInvcNo = commit.addedSales[0]?.etims?.cu_invc_no;
        await this.completeB2bOrderFromPosSale(user, cleanB2bOrderId, {
          receiptId: commit.receipt_id,
          receiptNo: commit.receipt_no,
          etimsCuInvcNo: cuInvcNo,
        }).catch(() => undefined);
      }
    }
    return {
      skus: commit.skus,
      sales: commit.sales,
      receipt_id: commit.receipt_id,
      etims_config: commit.etims_config,
      etims_queue: commit.etims_queue,
      mpesa_c2b_pool: commit.mpesa_c2b_pool,
      pos_audit_events: commit.pos_audit_events,
    };
  }

  async manageVendorSale(user: StoredUserRecord, payload: Record<string, unknown>) {
    const id = String(payload.id || '').trim();
    const action =
      payload.action === 'delete'
        ? 'delete'
        : payload.action === 'confirm_bank_clearance'
          ? 'confirm_bank_clearance'
          : payload.action === 'record_credit_payment'
            ? 'record_credit_payment'
            : 'update';
    if (!id) throw new ApiError(400, 'Missing sale id');
    const stamp = nowUtcIso();

    const result = await this.mutateVendorState<{
      skus: VendorSku[];
      sales: VendorSale[];
      pos_audit_events?: PosAuditEvent[];
      eventDelta: { eventId: string; soldDelta: number } | null;
      deniRepayment?: CreditRepaymentRecord;
      deniTargetReceiptId?: string;
      deniCustomerName?: string;
    }>(user.uid, (doc) => {
      const idx = doc.sales.findIndex((s) => s.id === id);
      if (idx < 0) throw new ApiError(404, 'Sale record not found');
      const existing = doc.sales[idx];
      const sku = doc.skus.find((s) => s.id === existing.sku_id);
      const isFiscalized =
        existing.etims?.status === 'fiscalized' ||
        existing.etims?.status === 'vscu_signed' ||
        existing.etims?.status === 'credit_note' ||
        existing.rcpt_ty_cd === 'R';

      if (action === 'confirm_bank_clearance') {
        const targetReceiptKey = existing.receipt_id || existing.id;
        const nextStatus: BankSettlementStatus =
          sanitizeBankSettlementStatus(payload.settlement_status) || 'verified';
        for (const s of doc.sales) {
          if ((s.receipt_id || s.id) === targetReceiptKey) {
            s.settlement_status = nextStatus;
          }
        }
        return {
          changed: true,
          result: {
            skus: doc.skus,
            sales: doc.sales,
            pos_audit_events: undefined,
            eventDelta: null,
          },
        };
      }

      if (action === 'record_credit_payment') {
        const targetReceiptKey = existing.receipt_id || existing.id;
        const receiptLines = doc.sales.filter(
          (s) => (s.receipt_id || s.id) === targetReceiptKey && s.rcpt_ty_cd !== 'R'
        );
        const receiptTotal = receiptLines.reduce((acc, s) => acc + Number(s.total || 0), 0);
        const alreadyPaid = receiptLines.reduce(
          (acc, s) => acc + Number(s.credit_paid_amount ?? (s.paid ? s.total : 0)),
          0
        );
        const remainingDue = Math.max(0, roundHalfUp2(receiptTotal - alreadyPaid));
        if (remainingDue <= 0.01) {
          throw new ApiError(400, 'Credit invoice is already fully settled');
        }
        const rawAmt = Number(payload.amount);
        const payAmount =
          Number.isFinite(rawAmt) && rawAmt > 0
            ? Math.min(remainingDue, roundHalfUp2(rawAmt))
            : remainingDue;
        const methodRaw = String(payload.method || 'cash');
        const payMethod: CreditRepaymentRecord['method'] =
          methodRaw === 'mpesa' ||
          methodRaw === 'bank_transfer' ||
          methodRaw === 'card' ||
          methodRaw === 'wallet_qr'
            ? methodRaw
            : 'cash';
        const payRef = String(payload.reference || '').trim().toUpperCase().slice(0, 64) || undefined;
        if (payMethod === 'bank_transfer' && (!payRef || payRef.length < 3)) {
          throw new ApiError(400, 'Bank Transfer / PesaLink reference is required for bank repayment');
        }
        if (payRef && payMethod !== 'cash') {
          const dup = findDuplicatePaymentReference(doc.sales, payRef, targetReceiptKey, payMethod);
          if (dup) {
            throw new ApiError(
              409,
              `Reference ${payRef} is already recorded on receipt ${dup.receipt_no || dup.receipt_id || dup.id}.`
            );
          }
        }
        const payDate = String(payload.date || stamp.slice(0, 10)).slice(0, 10);
        const payNote = String(payload.note || '').trim().slice(0, 120) || undefined;
        const repayment: CreditRepaymentRecord = {
          id: `cr_${crypto.randomBytes(4).toString('hex')}`,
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
        return {
          changed: true,
          result: {
            skus: doc.skus,
            sales: doc.sales,
            pos_audit_events: undefined,
            eventDelta: null,
            deniRepayment: repayment,
            deniTargetReceiptId: targetReceiptKey,
            deniCustomerName: receiptLines[0]?.customer_name,
          },
        };
      }

      if (action === 'delete') {
        if (isFiscalized) {
          throw new ApiError(
            409,
            'Fiscalized KRA eTIMS receipts cannot be deleted. Issue a KRA Credit Note instead.'
          );
        }
        if (sku) {
          sku.units_remaining = Math.round((sku.units_remaining + existing.qty) * 1000) / 1000;
          sku.updated = stamp;
        }
        doc.sales.splice(idx, 1);
        const voidEvent: PosAuditEvent = {
          id: `aud_${crypto.randomBytes(5).toString('hex')}`,
          ...(existing.shift_id ? { shift_id: existing.shift_id } : {}),
          event_type: 'SALE_VOIDED',
          sku_id: existing.sku_id,
          sku_name: existing.sku_name,
          qty: existing.qty,
          original_amount: existing.total,
          adjusted_amount: 0,
          delta_amount: existing.total,
          receipt_no: existing.receipt_no || existing.receipt_id,
          reason: String(payload.reason || 'Deleted non-fiscalized sale entry').trim().slice(0, 140),
          staff_id: typeof payload.staff_id === 'string' ? payload.staff_id.slice(0, 48) : existing.cashier_id,
          staff_name: String(payload.staff_name || existing.cashier_name || user.username).trim().slice(0, 60),
          created_at: stamp,
        };
        doc.pos_audit_events = [voidEvent, ...(doc.pos_audit_events || [])].slice(0, 400);
        return {
          changed: true,
          result: {
            skus: doc.skus,
            sales: doc.sales,
            pos_audit_events: (doc.pos_audit_events || []).slice(0, 150) as PosAuditEvent[] | undefined,
            eventDelta: (sku?.linked_event_id
              ? { eventId: sku.linked_event_id, soldDelta: -existing.qty }
              : null) as { eventId: string; soldDelta: number } | null,
          },
        };
      }

      const nextQty = payload.qty !== undefined ? Number(payload.qty) : existing.qty;
      const nextPrice =
        payload.unit_price !== undefined ? Number(payload.unit_price) : existing.unit_price;
      if (!Number.isFinite(nextQty) || nextQty <= 0 || !Number.isFinite(nextPrice) || nextPrice < 0) {
        throw new ApiError(400, 'Enter valid quantity and unit price');
      }
      const pm = sanitizeSalePaymentMethod(payload.payment_method, existing.payment_method || 'cash');

      if (
        isFiscalized &&
        (Math.abs(nextQty - existing.qty) > 0.0001 ||
          Math.abs(nextPrice - existing.unit_price) > 0.001 ||
          pm !== (existing.payment_method || 'cash'))
      ) {
        throw new ApiError(
          409,
          'Fiscalized KRA eTIMS receipts cannot have quantities, prices, or tender altered. Issue a KRA Credit Note instead.'
        );
      }

      let eventDelta: { eventId: string; soldDelta: number } | null = null;
      if (sku && !isFiscalized) {
        const restoreDelta = existing.qty - nextQty;
        sku.units_remaining = Math.max(0, Math.round((sku.units_remaining + restoreDelta) * 1000) / 1000);
        sku.updated = stamp;
        if (sku.linked_event_id && Math.abs(restoreDelta) > 0.0001) {
          eventDelta = { eventId: sku.linked_event_id, soldDelta: -restoreDelta };
        }
      }
      const total = roundHalfUp2(nextQty * nextPrice);
      const cogs = roundHalfUp2(nextQty * existing.cost_price);
      const nextRef =
        payload.payment_reference !== undefined
          ? String(payload.payment_reference).trim().toUpperCase().slice(0, 64) || undefined
          : existing.payment_reference;
      if (
        nextRef &&
        (pm === 'mpesa' || pm === 'wallet_qr' || pm === 'card' || pm === 'bank_transfer' || pm === 'split')
      ) {
        const dup = findDuplicatePaymentReference(doc.sales, nextRef, existing.receipt_id || existing.id, pm);
        if (dup) {
          throw new ApiError(
            409,
            `Payment reference ${nextRef} has already been recorded on receipt ${dup.receipt_no || dup.receipt_id || dup.id}.`
          );
        }
      }
      const nextPaid = payload.paid !== undefined ? Boolean(payload.paid) : pm !== 'credit';

      doc.sales[idx] = {
        ...existing,
        qty: nextQty,
        unit_price: nextPrice,
        total,
        profit: roundHalfUp2(total - cogs),
        date: payload.date !== undefined ? String(payload.date).slice(0, 10) || existing.date : existing.date,
        note: payload.note !== undefined ? String(payload.note).trim().slice(0, 160) || undefined : existing.note,
        payment_method: pm,
        cash_amount:
          payload.cash_amount !== undefined ? Number(payload.cash_amount) : pm === 'cash' ? total : existing.cash_amount,
        mpesa_amount:
          payload.mpesa_amount !== undefined ? Number(payload.mpesa_amount) : pm === 'mpesa' ? total : existing.mpesa_amount,
        card_amount:
          payload.card_amount !== undefined ? Number(payload.card_amount) : pm === 'card' ? total : existing.card_amount,
        wallet_amount:
          payload.wallet_amount !== undefined ? Number(payload.wallet_amount) : pm === 'wallet_qr' ? total : existing.wallet_amount,
        bank_amount:
          payload.bank_amount !== undefined ? Number(payload.bank_amount) : pm === 'bank_transfer' ? total : existing.bank_amount,
        payment_provider:
          payload.payment_provider !== undefined
            ? String(payload.payment_provider).trim().slice(0, 64) || undefined
            : existing.payment_provider,
        payment_reference: nextRef,
        bank_rail:
          payload.bank_rail !== undefined ? sanitizeBankTransferRail(payload.bank_rail) : existing.bank_rail,
        settlement_status:
          payload.settlement_status !== undefined
            ? sanitizeBankSettlementStatus(payload.settlement_status)
            : existing.settlement_status,
        customer_name:
          payload.customer_name !== undefined
            ? String(payload.customer_name).trim().slice(0, 60) || undefined
            : existing.customer_name,
        customer_phone:
          payload.customer_phone !== undefined
            ? String(payload.customer_phone).trim().slice(0, 24) || undefined
            : existing.customer_phone,
        customer_kra_pin:
          payload.customer_kra_pin !== undefined
            ? String(payload.customer_kra_pin).trim().toUpperCase().slice(0, 20) || undefined
            : existing.customer_kra_pin,
        credit_due_date:
          payload.credit_due_date !== undefined
            ? (/^\d{4}-\d{2}-\d{2}$/.test(String(payload.credit_due_date).trim())
                ? String(payload.credit_due_date).trim()
                : undefined)
            : existing.credit_due_date,
        paid: nextPaid,
        ...(pm === 'credit' && nextPaid && !existing.credit_settled_at
          ? { credit_paid_amount: total, credit_settled_at: stamp }
          : {}),
      };
      return {
        changed: true,
        result: {
          skus: doc.skus,
          sales: doc.sales,
          pos_audit_events: undefined as PosAuditEvent[] | undefined,
          eventDelta,
        },
      };
    });

    if (result.eventDelta) {
      await this.applyEventTicketDeltas(
        user.uid,
        new Map([[result.eventDelta.eventId, result.eventDelta.soldDelta]]),
        Boolean(user.admin)
      ).catch(() => undefined);
    }

    await this.rebuildPublicVendorListings(user, result.skus);
    if (result.deniRepayment && result.deniTargetReceiptId) {
      const coa = await this.ensureBusinessCoaSeededNode(user.uid, user.vendor_profile?.business_type);
      const dj = buildJournalForDeniPayment({
        journalId: `j_deni_${result.deniRepayment.id}`,
        businessId: user.uid,
        entryDate: result.deniRepayment.date,
        saleId: result.deniTargetReceiptId,
        amountKes: result.deniRepayment.amount,
        method: result.deniRepayment.method,
        customerName: result.deniCustomerName,
        createdBy: user.username,
      });
      await this.postBalancedJournalNode(user.uid, dj, coa).catch(() => undefined);
    }
    return {
      skus: result.skus,
      sales: result.sales,
      ...(result.pos_audit_events ? { pos_audit_events: result.pos_audit_events } : {}),
    };
  }

  async openRegisterShift(user: StoredUserRecord, payload: Record<string, unknown>) {
    const registerName = String(payload.register_name || 'Counter 1').trim().slice(0, 60) || 'Counter 1';
    const openingFloat = Math.max(0, roundHalfUp2(Number(payload.opening_float_kes ?? 0) || 0));
    const openedById =
      typeof payload.opened_by_id === 'string' && payload.opened_by_id.trim()
        ? payload.opened_by_id.trim().slice(0, 48)
        : undefined;
    const openedByName =
      String(payload.opened_by_name || user.username).trim().slice(0, 60) || user.username;
    const stamp = nowUtcIso();

    return this.mutateVendorState(user.uid, (doc) => {
      doc.shifts = doc.shifts || [];
      const alreadyOpen = doc.shifts.find((s) => s.status === 'OPEN');
      if (alreadyOpen) {
        throw new ApiError(
          409,
          `Shift ${alreadyOpen.z_report_seq} (${alreadyOpen.register_name}) is already open. Close it before opening a new shift.`
        );
      }
      const nextSeq = Math.max(Number(doc.shift_seq_counter || 0), doc.shifts.length) + 1;
      doc.shift_seq_counter = nextSeq;
      const shift: RegisterShift = {
        id: `shf_${crypto.randomBytes(5).toString('hex')}`,
        register_name: registerName,
        z_report_seq: `Z-${String(nextSeq).padStart(4, '0')}`,
        status: 'OPEN',
        ...(openedById ? { opened_by_id: openedById } : {}),
        opened_by_name: openedByName,
        opened_at: stamp,
        opening_float_kes: openingFloat,
      };
      doc.shifts = [shift, ...doc.shifts].slice(0, 60);
      return {
        changed: true,
        result: {
          active_shift: shift,
          shifts: doc.shifts.slice(0, 30),
        },
      };
    });
  }

  async recordShiftMovement(user: StoredUserRecord, payload: Record<string, unknown>) {
    const rawType = String(payload.type || '').trim();
    const type: ShiftCashMovementType =
      rawType === 'SAFE_DROP'
        ? 'SAFE_DROP'
        : rawType === 'FLOAT_TOPUP'
          ? 'FLOAT_TOPUP'
          : 'PAYOUT_EXPENSE';
    const amountKes = roundHalfUp2(Number(payload.amount_kes ?? 0) || 0);
    if (!Number.isFinite(amountKes) || amountKes <= 0) {
      throw new ApiError(400, 'Enter a cash movement amount greater than 0');
    }
    const reason = String(payload.reason || '').trim().slice(0, 140);
    if (reason.length < 2) {
      throw new ApiError(400, 'Enter a reason/description for this cash drawer movement');
    }
    const recordedById =
      typeof payload.recorded_by_id === 'string' && payload.recorded_by_id.trim()
        ? payload.recorded_by_id.trim().slice(0, 48)
        : undefined;
    const recordedByName =
      String(payload.recorded_by_name || user.username).trim().slice(0, 60) || user.username;
    const authorizedBy =
      String(payload.authorized_by || user.username).trim().slice(0, 60) || undefined;
    const stamp = nowUtcIso();

    return this.mutateVendorState(user.uid, (doc) => {
      doc.shifts = doc.shifts || [];
      const targetShift =
        (typeof payload.shift_id === 'string' &&
          doc.shifts.find((s) => s.id === payload.shift_id && s.status === 'OPEN')) ||
        doc.shifts.find((s) => s.status === 'OPEN');
      if (!targetShift) {
        throw new ApiError(400, 'Open a register shift first before recording a till payout or safe drop');
      }
      const movement: ShiftCashMovement = {
        id: `mov_${crypto.randomBytes(5).toString('hex')}`,
        shift_id: targetShift.id,
        type,
        amount_kes: amountKes,
        reason,
        ...(recordedById ? { recorded_by_id: recordedById } : {}),
        recorded_by_name: recordedByName,
        ...(authorizedBy ? { authorized_by: authorizedBy } : {}),
        created_at: stamp,
      };
      doc.shift_movements = [movement, ...(doc.shift_movements || [])].slice(0, 300);
      return {
        changed: true,
        result: {
          movement,
          shift_movements: doc.shift_movements.slice(0, 120),
        },
      };
    });
  }

  async closeRegisterShift(user: StoredUserRecord, payload: Record<string, unknown>) {
    const denominations = sanitizeDenominations(payload.denominations);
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
      payload.declared_cash_kes !== undefined && payload.declared_cash_kes !== ''
        ? roundHalfUp2(Math.max(0, Number(payload.declared_cash_kes) || 0))
        : hasDenom
          ? computeCashDenominationsTotal(denominations)
          : NaN;
    if (!Number.isFinite(rawDeclared) || rawDeclared < 0) {
      throw new ApiError(400, 'Enter the counted cash in drawer before closing the shift');
    }

    const closedById =
      typeof payload.closed_by_id === 'string' && payload.closed_by_id.trim()
        ? payload.closed_by_id.trim().slice(0, 48)
        : undefined;
    const closedByName =
      String(payload.closed_by_name || user.username).trim().slice(0, 60) || user.username;
    const verifiedByName =
      String(payload.verified_by_name || user.username).trim().slice(0, 60) || undefined;
    const closingNotes = String(payload.closing_notes || '').trim().slice(0, 200) || undefined;
    const stamp = nowUtcIso();

    return this.mutateVendorState(user.uid, (doc) => {
      doc.shifts = doc.shifts || [];
      const openIdx = doc.shifts.findIndex((s) =>
        typeof payload.shift_id === 'string' && payload.shift_id.trim()
          ? s.id === payload.shift_id && s.status === 'OPEN'
          : s.status === 'OPEN'
      );
      if (openIdx < 0) {
        throw new ApiError(404, 'No active open register shift found to close');
      }
      const targetShift = doc.shifts[openIdx];

      const extraAudit = sanitizeAuditEventsInput(payload.pending_audit_events, {
        shiftId: targetShift.id,
        staffId: closedById,
        staffName: closedByName,
        nowIso: stamp,
        makeId: () => `aud_${crypto.randomBytes(5).toString('hex')}`,
      });
      if (extraAudit.length > 0) {
        doc.pos_audit_events = [...extraAudit, ...(doc.pos_audit_events || [])].slice(0, 400);
      }

      const preReport = summarizeElaborateZReport({
        skus: doc.skus,
        restocks: doc.restocks,
        sales: doc.sales,
        allSalesForDebtCollections: doc.sales,
        shift: {
          ...targetShift,
          closed_at: stamp,
        },
        movements: doc.shift_movements || [],
        auditEvents: doc.pos_audit_events || [],
        unclaimedMpesaPool: (doc.mpesa_c2b_pool || []).filter((tx) => tx.status === 'UNCLAIMED'),
        etimsConfig: doc.etims_config,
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
      doc.shifts[openIdx] = finalizedShift;

      const finalReport = summarizeElaborateZReport({
        skus: doc.skus,
        restocks: doc.restocks,
        sales: doc.sales,
        allSalesForDebtCollections: doc.sales,
        shift: finalizedShift,
        movements: doc.shift_movements || [],
        auditEvents: doc.pos_audit_events || [],
        unclaimedMpesaPool: (doc.mpesa_c2b_pool || []).filter((tx) => tx.status === 'UNCLAIMED'),
        etimsConfig: doc.etims_config,
        reportType: 'Z',
        printedBy: closedByName,
      });

      return {
        changed: true,
        result: {
          closed_shift: finalizedShift,
          active_shift: null as RegisterShift | null,
          shifts: doc.shifts.slice(0, 30),
          pos_audit_events: (doc.pos_audit_events || []).slice(0, 150),
          z_report: finalReport,
        },
      };
    });
  }

  async logPosAuditEvents(user: StoredUserRecord, payload: Record<string, unknown>) {
    const stamp = nowUtcIso();
    const staffId =
      typeof payload.staff_id === 'string' && payload.staff_id.trim()
        ? payload.staff_id.trim().slice(0, 48)
        : undefined;
    const staffName =
      String(payload.staff_name || user.username).trim().slice(0, 60) || user.username;
    const eventsRaw = Array.isArray(payload.events) ? payload.events : [payload];

    return this.mutateVendorState(user.uid, (doc) => {
      const openShift = (doc.shifts || []).find((s) => s.status === 'OPEN');
      const incoming = sanitizeAuditEventsInput(eventsRaw, {
        shiftId: openShift?.id,
        staffId,
        staffName,
        nowIso: stamp,
        makeId: () => `aud_${crypto.randomBytes(5).toString('hex')}`,
      });
      if (incoming.length === 0) {
        return {
          changed: false,
          result: { pos_audit_events: (doc.pos_audit_events || []).slice(0, 150) },
        };
      }
      doc.pos_audit_events = [...incoming, ...(doc.pos_audit_events || [])].slice(0, 400);
      return {
        changed: true,
        result: { pos_audit_events: doc.pos_audit_events.slice(0, 150) },
      };
    });
  }

  async saveVendorDispatch(user: StoredUserRecord, payload: Record<string, unknown>) {
    const vehiclePlate = String(payload.vehicle_plate ?? '').trim().toUpperCase().slice(0, 24);
    const driverName = String(payload.driver_name ?? '').trim().slice(0, 60);
    const route = String(payload.route ?? '').trim().slice(0, 120);
    if (!vehiclePlate || !driverName || !route) {
      throw new ApiError(400, 'Vehicle plate, driver name, and route are required');
    }
    const seatsTotal = Math.max(1, Math.round(Number(payload.seats_total ?? 14) || 14));
    const seatsBooked = Math.max(0, Math.min(seatsTotal, Math.round(Number(payload.seats_booked ?? 0) || 0)));
    const fareKes = Math.max(0, Number(payload.fare_kes ?? 0) || 0);
    const fuelCostKes = Math.max(0, Number(payload.fuel_cost_kes ?? 0) || 0);
    const driverCommissionMode: 'manual' | 'percent' =
      payload.driver_commission_mode === 'percent' ? 'percent' : 'manual';
    const driverCommissionPct =
      driverCommissionMode === 'percent'
        ? Math.max(0, Math.min(100, Math.round((Number(payload.driver_commission_pct ?? 0) || 0) * 100) / 100))
        : undefined;
    const grossTripRevenueKes = seatsBooked * fareKes;
    const driverCommissionKes =
      driverCommissionMode === 'percent'
        ? Math.round(grossTripRevenueKes * (driverCommissionPct ?? 0)) / 100
        : Math.max(0, Number(payload.driver_commission_kes ?? 0) || 0);
    const maintenanceCostKes = Math.max(0, Number(payload.maintenance_cost_kes ?? 0) || 0);
    const stageFeeKes = Math.max(0, Number(payload.stage_fee_kes ?? 0) || 0);
    const rawStatus = String(payload.status || 'boarding').trim();
    const status: TransportDispatchRecord['status'] =
      rawStatus === 'en_route' || rawStatus === 'arrived' ? rawStatus : 'boarding';
    const stamp = nowUtcIso();
    const id = String(payload.id || '').trim() || `dsp_${crypto.randomBytes(5).toString('hex')}`;

    const dispatches = await this.mutateVendorState(user.uid, (doc) => {
      doc.dispatches = doc.dispatches || [];
      const rec: TransportDispatchRecord = {
        id,
        date: String(payload.date || todayIso()).slice(0, 10) || todayIso(),
        departure_time: String(payload.departure_time || '07:00').trim().slice(0, 20),
        eta: String(payload.eta || '').trim().slice(0, 20),
        vehicle_plate: vehiclePlate,
        driver_name: driverName,
        route,
        seats_total: seatsTotal,
        seats_booked: seatsBooked,
        fare_kes: fareKes,
        fuel_cost_kes: fuelCostKes,
        driver_commission_kes: driverCommissionKes,
        driver_commission_mode: driverCommissionMode,
        ...(driverCommissionMode === 'percent' ? { driver_commission_pct: driverCommissionPct } : {}),
        maintenance_cost_kes: maintenanceCostKes,
        stage_fee_kes: stageFeeKes,
        status,
        note: String(payload.note || '').trim().slice(0, 160) || undefined,
        updated: stamp,
      };
      const idx = doc.dispatches.findIndex((d) => d.id === id);
      if (idx >= 0) doc.dispatches[idx] = rec;
      else doc.dispatches.unshift(rec);
      return { changed: true, result: doc.dispatches };
    });
    return { dispatches };
  }

  async manageVendorDispatch(user: StoredUserRecord, payload: Record<string, unknown>) {
    const id = String(payload.id || '').trim();
    const action = payload.action === 'delete' ? 'delete' : 'update';
    if (!id) throw new ApiError(400, 'Missing dispatch id');

    if (action === 'delete') {
      const dispatches = await this.mutateVendorState(user.uid, (doc) => {
        doc.dispatches = doc.dispatches || [];
        const next = doc.dispatches.filter((d) => d.id !== id);
        if (next.length === doc.dispatches.length) {
          throw new ApiError(404, 'Dispatch record not found');
        }
        doc.dispatches = next;
        return { changed: true, result: doc.dispatches };
      });
      return { dispatches };
    }

    const existingList = (await this.loadVendorState(user.uid)).dispatches || [];
    const existing = existingList.find((d) => d.id === id);
    if (!existing) throw new ApiError(404, 'Dispatch record not found');
    return this.saveVendorDispatch(user, { ...existing, ...payload, id: existing.id });
  }

  async listStaff(user: StoredUserRecord): Promise<VendorStaffMember[]> {
    const state = await this.loadVendorState(user.uid);
    return (state.staff || []).map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub);
  }

  async saveStaffMember(user: StoredUserRecord, payload: Record<string, unknown>): Promise<VendorStaffMember[]> {
    const action = payload.action === 'delete' ? 'delete' : 'save';
    const stamp = nowUtcIso();
    const policies = await this.getPolicies();
    const overridesMap = await this.loadVendorOverridesMap();
    return this.mutateVendorState(user.uid, (doc) => {
      doc.staff = doc.staff || [];
      if (action === 'delete') {
        const id = String(payload.id || '').trim();
        doc.staff = doc.staff.filter((st) => st.id !== id);
        return {
          changed: true,
          result: doc.staff.map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
        };
      }
      const id = String(payload.id || '').trim() || `st_${crypto.randomBytes(5).toString('hex')}`;
      const name = String(payload.name || '').trim().slice(0, 60);
      if (!name) throw new ApiError(400, 'Staff member name is required');
      const requestedRole = String(payload.role || 'cashier').trim().toLowerCase();
      if (!isAssignableRole(requestedRole)) {
        throw new ApiError(400, 'Unknown staff role', 'INVALID_ROLE');
      }
      const role = requestedRole as VendorStaffRole;
      const active = payload.active === undefined ? true : Boolean(payload.active);

      const entitlements = resolveEffectiveBusinessEntitlements({
        uid: user.uid,
        username: user.username,
        admin: user.admin,
        businessType: user.vendor_profile?.business_type,
        storedTier: doc.subscription_tier,
        billing: doc.subscription_billing,
        paidUntil: this.resolveVendorPaidUntil(user, doc),
        growthTrialStartedAt: user.vendor_profile?.growth_trial_started_at || null,
        growthTrialEndsAt: user.vendor_profile?.growth_trial_ends_at || null,
        etimsEnabled: doc.etims_enabled,
        etimsExpiresAt: doc.etims_expires_at || null,
        etimsSource: doc.etims_source || null,
        etimsOverrideReason: doc.etims_override_reason || null,
        pricing: policies.pricing,
        override: overridesMap[user.uid] || doc.subscription_override || null,
        skuCount: doc.skus.length,
        staff: doc.staff.map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
      });
      try {
        assertWithinStaffQuota({
          entitlements,
          existingStaff: doc.staff.map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
          nextMember: { id, role, active },
        });
      } catch (err) {
        if (err instanceof QuotaExceededError) {
          throw new ApiError(402, err.message, 'quota_exceeded');
        }
        throw err;
      }

      const pinRaw = typeof payload.pin === 'string' ? payload.pin.trim() : '';
      const existing = doc.staff.find((s) => s.id === id);
      // Match the Worker contract: staff credentials are issued separately as company ID + password.
      // Keep legacy PIN hashes only for existing staff during the till migration; never create or rotate one.
      if (pinRaw) {
        throw new ApiError(
          400,
          'Till PINs are no longer set. Save the staff member, then issue their company ID and password.'
        );
      }
      const pinSalt = existing?.pin_salt || crypto.randomBytes(8).toString('hex');
      const pinHash =
        existing?.pin_hash || hashStaffPin(crypto.randomBytes(16).toString('hex'), pinSalt);
      const credentialsChanged =
        Boolean(existing) &&
        (existing!.role !== role ||
          existing!.active !== active ||
          (existing!.status || 'active') !== (active ? 'active' : 'paused_by_downgrade'));
      const existingVersion = Math.max(1, Number(existing?.credentials_version || 1));
      const nextVersion = existing
        ? credentialsChanged
          ? existingVersion + 1
          : existingVersion
        : Math.max(2, Math.floor(Date.now() / 1000));
      const rec: StoredStaffRecord = {
        id,
        shop_uid: user.uid,
        name,
        role,
        active,
        status: active ? 'active' : 'paused_by_downgrade',
        created: existing?.created || stamp,
        credentials_version: nextVersion,
        pin_salt: pinSalt,
        pin_hash: pinHash,
      };
      const idx = doc.staff.findIndex((s) => s.id === id);
      if (idx >= 0) doc.staff[idx] = rec;
      else doc.staff.push(rec);
      return {
        changed: true,
        result: doc.staff.map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
      };
    });
  }

  async verifyStaffPin(user: StoredUserRecord, payload: Record<string, unknown>) {
    assertTestAccountEnabledForAuth(user?.uid);
    await this.assertProductionDevAccountsActivated(user?.uid);
    if (typeof payload.password === 'string' && payload.password.length > 0) {
      const { ok, needsUpgrade } = await verifyPasswordHash(payload.password, user, legacyPbkdf2Verifier);
      if (ok) {
        if (needsUpgrade) {
          const nextHash = await hashPasswordArgon2id(payload.password);
          await this.mutateUserRecord(user.uid, (target) => {
            target.hash = nextHash;
            target.salt = '';
            target.iterations = 0;
            return { changed: true, result: undefined };
          }).catch(() => undefined);
        }
        return { ok: true, unlocked_owner: true, staff: null };
      }
      throw new ApiError(401, 'Incorrect owner password');
    }
    const pin = String(payload.pin || '').trim();
    if (!/^\d{4}$/.test(pin)) {
      throw new ApiError(400, 'Enter a 4-digit PIN');
    }
    const state = await this.loadVendorState(user.uid);
    const activeStaff = (state.staff || []).filter((s) => s.active !== false);
    const match = activeStaff.find((s) => timingSafeHexEqual(hashStaffPin(pin, s.pin_salt), s.pin_hash));
    if (!match) {
      throw new ApiError(401, 'Invalid 4-digit Till PIN');
    }
    const { pin_salt: _s, pin_hash: _h, ...pub } = match;
    return {
      ok: true,
      unlocked_owner: match.role === 'owner' || match.role === 'manager',
      staff: pub as VendorStaffMember,
    };
  }

  async adminDemoSeed(user: StoredUserRecord, actionRaw: string) {
    this.requireAdmin(user);
    const action = actionRaw === 'inject' || actionRaw === 'clear' ? actionRaw : 'status';

    const countCurrent = async () => {
      const h = await this.dataForUid(user.uid);
      const v = await this.loadVendorState(user.uid);
      const mktRaw = await this.kv.get(MARKET_PRICES_KEY);
      const mktDoc = decodePayload<{ entries?: MarketPriceEntry[] }>(mktRaw) || {};
      const adsRaw = await this.kv.get(MARKET_ADS_KEY);
      const adsDoc = decodePayload<{ ads?: SponsoredAd[] }>(adsRaw) || {};
      return {
        personal_purchases: h.purchases.filter((x) => isPitchRecordId(x.id)).length,
        personal_subscriptions: (h.subscriptions || []).filter((x) => isPitchRecordId(x.id)).length,
        personal_plans: (h.plans || []).filter((x) => isPitchRecordId(x.id)).length,
        business_skus: v.skus.filter((x) => isPitchRecordId(x.id)).length,
        business_restocks: v.restocks.filter((x) => isPitchRecordId(x.id)).length,
        business_sales: v.sales.filter((x) => isPitchRecordId(x.id)).length,
        business_dispatches: (v.dispatches || []).filter((x) => isPitchRecordId(x.id)).length,
        business_staff: (v.staff || []).filter((x) => isPitchRecordId(x.id)).length,
        market_prices: (mktDoc.entries || []).filter((x) => isPitchRecordId(x.id)).length,
        ads: (adsDoc.ads || []).filter((x) => isPitchRecordId(x.id)).length,
      };
    };

    if (action === 'status') {
      return { ok: true, action, counts: await countCurrent() };
    }

    if (action === 'inject') {
      throw new ApiError(
        410,
        'Legacy pitch demo seeding has been retired. Use Admin > Development Test Accounts (dev1-dev21) instead.'
      );
    }

    // action === 'clear' -> purge all legacy pitch_* records globally
    await this.purgeLegacyPitchData();
    await this.kv.setEx(LEGACY_PITCH_PURGE_KEY, nowUtcIso(), 86_400 * 365 * 5);
    this.legacyPitchPurged = true;
    return { ok: true, action, counts: await countCurrent() };
  }

  async adminGetTestAccounts(user: StoredUserRecord): Promise<TestAccountsStatusResponse> {
    assertTestAccountsAllowed();
    this.requireAdmin(user);
    const specs = buildTestAccountSpecs();
    const userMap = await this.usersByUids(specs.map((s) => s.uid));

    const [listingsRaw, mktRaw, eventsRaw, adsRaw] = await this.kv.getMany([
      VENDOR_LISTINGS_KEY,
      MARKET_PRICES_KEY,
      EVENTS_KEY,
      MARKET_ADS_KEY,
    ]);
    const listings = decodePayload<{ listings?: VendorListing[] }>(listingsRaw)?.listings || [];
    const prices = decodePayload<{ entries?: MarketPriceEntry[] }>(mktRaw)?.entries || [];
    const events = decodePayload<LocalEvent[]>(eventsRaw) || [];
    const ads = decodePayload<{ ads?: SponsoredAd[] }>(adsRaw)?.ads || [];

    const listMap = new Map<string, number>();
    let legacyListingCount = 0;
    for (const l of listings) {
      if (isTestAccountUid(l.vendor_uid)) {
        listMap.set(l.vendor_uid, (listMap.get(l.vendor_uid) || 0) + 1);
      }
      if (this.isLegacyPitchListingId(l.id)) legacyListingCount += 1;
    }

    const priceMap = new Map<string, number>();
    let legacyPriceCount = 0;
    for (const p of prices) {
      if (p.owner_uid && isTestAccountUid(p.owner_uid)) {
        priceMap.set(p.owner_uid, (priceMap.get(p.owner_uid) || 0) + 1);
      }
      if (isPitchRecordId(p.id)) legacyPriceCount += 1;
    }

    const eventMap = new Map<string, number>();
    for (const ev of events) {
      if (ev.owner_uid && isTestAccountUid(ev.owner_uid)) {
        eventMap.set(ev.owner_uid, (eventMap.get(ev.owner_uid) || 0) + 1);
      }
    }

    const adMap = new Map<string, number>();
    let legacyAdCount = 0;
    for (const ad of ads) {
      if (ad.owner_uid && isTestAccountUid(ad.owner_uid)) {
        adMap.set(ad.owner_uid, (adMap.get(ad.owner_uid) || 0) + 1);
      }
      if (isPitchRecordId(ad.id)) legacyAdCount += 1;
    }

    let activeCount = 0;
    let totalListings = 0;
    let totalPrices = 0;
    let totalEvents = 0;
    let totalAds = 0;

    const accounts = buildTestAccountSpecs().map((spec) => {
      const u = userMap.get(spec.uid);
      const prof = u?.vendor_profile || spec.vendor_profile;
      const active = Boolean(u && !u.pending && u.approved !== false);
      if (active) activeCount += 1;
      const listings_count = listMap.get(spec.uid) || 0;
      const market_prices_count = priceMap.get(spec.uid) || 0;
      const events_count = eventMap.get(spec.uid) || 0;
      const ads_count = adMap.get(spec.uid) || 0;
      totalListings += listings_count;
      totalPrices += market_prices_count;
      totalEvents += events_count;
      totalAds += ads_count;
      return {
        index: spec.index,
        uid: spec.uid,
        username: u?.username || spec.username,
        label: spec.label,
        active,
        role: (u?.role || spec.role) as 'consumer' | 'vendor' | 'admin',
        business_type: prof.business_type || spec.vendor_profile.business_type,
        shop_name: prof.shop_name || spec.vendor_profile.shop_name,
        county: prof.county || spec.vendor_profile.county,
        town: prof.town || spec.vendor_profile.town,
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
        market_prices: totalPrices,
        events: totalEvents,
        ads: totalAds,
      },
      legacy_pitch_count: legacyListingCount + legacyPriceCount + legacyAdCount,
    };
  }

  async adminManageTestAccounts(
    user: StoredUserRecord,
    actionRaw: string
  ): Promise<TestAccountsStatusResponse> {
    assertTestAccountsAllowed();
    this.requireAdmin(user);
    const action = actionRaw === 'delete' || actionRaw === 'purge_legacy' ? actionRaw : 'launch';

    if (action === 'purge_legacy') {
      if (classifyRuntimeEnvironment().isProduction) {
        throw new ApiError(403, 'Legacy demo-data purge is disabled in production.');
      }
      await this.purgeLegacyPitchData();
      await this.kv.setEx(LEGACY_PITCH_PURGE_KEY, nowUtcIso(), 86_400 * 365 * 5);
      this.legacyPitchPurged = true;
      return this.adminGetTestAccounts(user);
    }

    if (action === 'delete') {
      const specs = buildTestAccountSpecs();
      const targetUids = new Set<string>(specs.map((s) => s.uid));
      const uidList = Array.from(targetUids);
      const existingMap = await this.usersByUids(uidList);

      for (const oldUser of existingMap.values()) {
        await this.dropTokensForUid(oldUser.uid);
        await this.kv.delete(USER_RECORD_PREFIX + oldUser.uid).catch(() => undefined);
        await this.syncUserDirectories(oldUser, null).catch(() => undefined);
        await this.removeSupportThreadIndex(oldUser.uid).catch(() => undefined);
      }

      // Remove public listings from deleted test accounts
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const raw = await this.kv.get(VENDOR_LISTINGS_KEY);
        const doc = decodePayload<{ listings?: VendorListing[] }>(raw) || {};
        const list = doc.listings || [];
        const kept = list.filter((l) => !targetUids.has(l.vendor_uid) && !isTestAccountUid(l.vendor_uid));
        if (kept.length === list.length) break;
        try {
          await this.kv.saveIfUnchanged(
            VENDOR_LISTINGS_KEY,
            fingerprint(raw),
            encodePayload({ listings: kept }, true)
          );
          await this.kv.bump(VENDOR_REV_KEY);
          this.cachedVendorFeedRev = null;
          this.cachedVendorListings = [];
          break;
        } catch (err) {
          if (err instanceof ConflictError && attempt < 3) continue;
          break;
        }
      }

      // Remove market prices owned by test accounts
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const raw = await this.kv.get(MARKET_PRICES_KEY);
        const doc = decodePayload<{ entries?: MarketPriceEntry[] }>(raw) || {};
        const list = doc.entries || [];
        const kept = list.filter(
          (e) => !(e.owner_uid && (targetUids.has(e.owner_uid) || isTestAccountUid(e.owner_uid)))
        );
        if (kept.length === list.length) break;
        try {
          await this.kv.saveIfUnchanged(
            MARKET_PRICES_KEY,
            fingerprint(raw),
            encodePayload({ entries: kept }, true)
          );
          await this.kv.bump(MARKET_REV_KEY);
          break;
        } catch (err) {
          if (err instanceof ConflictError && attempt < 3) continue;
          break;
        }
      }

      // Remove sponsored ads owned by test accounts
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const raw = await this.kv.get(MARKET_ADS_KEY);
        const doc = decodePayload<{ ads?: SponsoredAd[] }>(raw) || {};
        const list = doc.ads || [];
        const kept = list.filter(
          (a) => !(a.owner_uid && (targetUids.has(a.owner_uid) || isTestAccountUid(a.owner_uid)))
        );
        if (kept.length === list.length) break;
        try {
          await this.kv.saveIfUnchanged(
            MARKET_ADS_KEY,
            fingerprint(raw),
            encodePayload({ ads: kept }, true)
          );
          await this.kv.bump(MARKET_REV_KEY);
          break;
        } catch (err) {
          if (err instanceof ConflictError && attempt < 3) continue;
          break;
        }
      }

      // Remove M-Pesa payment logs owned by test accounts
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const raw = await this.kv.get(MPESA_PAYMENTS_KEY);
        const list = decodePayload<MpesaPaymentRecord[]>(raw) || [];
        const kept = list.filter(
          (p) => !(p.owner_uid && (targetUids.has(p.owner_uid) || isTestAccountUid(p.owner_uid)))
        );
        if (kept.length === list.length) break;
        try {
          await this.kv.saveIfUnchanged(MPESA_PAYMENTS_KEY, fingerprint(raw), encodePayload(kept, true));
          break;
        } catch (err) {
          if (err instanceof ConflictError && attempt < 3) continue;
          break;
        }
      }

      // Remove events owned by test accounts
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const raw = await this.kv.get(EVENTS_KEY);
        const list = decodePayload<LocalEvent[]>(raw) || [];
        const kept = list.filter(
          (e) => !(e.owner_uid && (targetUids.has(e.owner_uid) || isTestAccountUid(e.owner_uid)))
        );
        if (kept.length === list.length) break;
        try {
          await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(raw), encodePayload(kept, true));
          break;
        } catch (err) {
          if (err instanceof ConflictError && attempt < 3) continue;
          break;
        }
      }

      // Remove per-uid state, vaults, files, POS keys, peer threads & support threads
      await Promise.all(
        uidList.map(async (uid) => {
          const peerListRaw = await this.kv.get(PEER_THREADS_PREFIX + uid).catch(() => null);
          const peerList = decodePayload<string[]>(peerListRaw) || [];
          for (const peerTid of peerList) {
            await this.kv.delete(MSG_KEY_PREFIX + peerTid).catch(() => undefined);
            const parts = peerTid.split(':');
            if (parts.length === 3) {
              const otherUid = parts[1] === uid ? parts[2] : parts[1];
              if (otherUid && !targetUids.has(otherUid)) {
                const otherRaw = await this.kv.get(PEER_THREADS_PREFIX + otherUid).catch(() => null);
                const otherList = decodePayload<string[]>(otherRaw) || [];
                const filtered = otherList.filter((id) => id !== peerTid);
                if (filtered.length !== otherList.length) {
                  await this.kv
                    .saveIfUnchanged(
                      PEER_THREADS_PREFIX + otherUid,
                      fingerprint(otherRaw),
                      encodePayload(filtered, false)
                    )
                    .catch(() => undefined);
                }
              }
            }
          }

          const vState = await this.loadVendorState(uid).catch(() => null);
          if (vState?.pos_key_hash) {
            await this.kv.delete(POS_KEY_HASH_PREFIX + vState.pos_key_hash).catch(() => undefined);
          }

          const files = await this.listEncryptedFiles(uid).catch(() => []);
          for (const f of files) {
            await this.deleteEncryptedFile(uid, f.file_id).catch(() => undefined);
          }

          await Promise.all(
            [
              DATA_KEY_PREFIX + uid,
              REV_KEY_PREFIX + uid,
              VAULT_KEY_PREFIX + uid,
              VAULT_FILE_META_PREFIX + uid,
              RESET_PROOF_PREFIX + uid,
              MSG_KEY_PREFIX + uid,
              PEER_THREADS_PREFIX + uid,
              ANNOUNCE_READ_PREFIX + uid,
              MARK_PREFIX + uid,
              VENDOR_STATE_PREFIX + uid,
              `${CODE_KEY_PREFIX}${uid}:code`,
              `${CODE_KEY_PREFIX}${uid}:tries`,
              `${CODE_KEY_PREFIX}${uid}:cool`,
              `${CODE_KEY_PREFIX}${uid}:sends`,
              `${RESET_KEY_PREFIX}${uid}:code`,
              `${RESET_KEY_PREFIX}${uid}:tries`,
              `${RESET_KEY_PREFIX}${uid}:cool`,
              `${RESET_KEY_PREFIX}${uid}:sends`,
            ].map((k) => this.kv.delete(k).catch(() => undefined))
          );
        })
      );

      await this.kv.bump(MARK_KEY);
      return this.adminGetTestAccounts(user);
    }

    // action === 'launch' -> authorize or relaunch dev1..dev21.
    // Production credentials come only from the server/Worker secret environment.
    const runtime = classifyRuntimeEnvironment();
    const accountPassword = String(process.env.DEV_ACCOUNTS_PASSWORD || '');
    if (accountPassword.length < 16 || accountPassword.length > 200) {
      throw new ApiError(503, 'Configure DEV_ACCOUNTS_PASSWORD (16–200 characters) in the production secret store before activating Dev accounts.', 'MISSING_SECURITY_SECRET');
    }
    assertTestAccountProvisioningAllowed(accountPassword);
    await this.ensureShardedAuth();
    if (!runtime.isProduction) {
      await this.purgeLegacyPitchData(true);
      await this.kv.setEx(LEGACY_PITCH_PURGE_KEY, nowUtcIso(), 86_400 * 365 * 5);
      this.legacyPitchPurged = true;
    }

    const specs = buildTestAccountSpecs();
    const conflictUidLookup = await this.kv.getMany(specs.map((s) => unameIdxKey(s.username)));
    const nonTestIds = Array.from(
      new Set(conflictUidLookup.filter((id): id is string => Boolean(id && !isTestAccountUid(id))))
    );
    if (nonTestIds.length > 0) {
      const nonTestUsers = await this.usersByUids(nonTestIds);
      for (const u of nonTestUsers.values()) {
        if (!isTestAccountUid(u.uid) && isTestAccountUsername(u.username)) {
          throw new ApiError(409, `Username "${u.username}" is already in use by a non-test account.`);
        }
      }
    }

    const existingMap = await this.usersByUids(specs.map((s) => s.uid));
    const hashedSpecs = await Promise.all(
      specs.map(async (spec) => ({
        spec,
        hash: await hashPasswordArgon2id(accountPassword),
      }))
    );

    const nowSec = Math.floor(Date.now() / 1000);
    const createdIso = todayIso();

    const [vendorStatesRaw, listingsRaw] = await Promise.all([
      this.kv.getMany(specs.map((s) => `${VENDOR_STATE_PREFIX}${s.uid}`)),
      this.kv.get(VENDOR_LISTINGS_KEY),
    ]);
    const allListings = decodePayload<{ listings?: VendorListing[] }>(listingsRaw)?.listings || [];
    const listingUids = new Set(allListings.map((l) => l.vendor_uid));

    for (let i = 0; i < hashedSpecs.length; i += 1) {
      const { spec, hash } = hashedSpecs[i];
      const prev = existingMap.get(spec.uid) || null;
      let isUntouched = true;
      if (prev) {
        const vState = decodePayload<Partial<VendorStateDocument>>(vendorStatesRaw[i]);
        const hasActivity =
          listingUids.has(prev.uid) ||
          Boolean(vState?.skus?.length) ||
          Boolean(vState?.restocks?.length) ||
          Boolean(vState?.sales?.length) ||
          Boolean(vState?.dispatches?.length);
        isUntouched = !hasActivity;
      }
      const nextUser: StoredUserRecord = prev
        ? {
            ...prev,
            username: spec.username,
            salt: '',
            iterations: 0,
            hash,
            admin: false,
            role: 'vendor',
            msg_visible: true,
            vendor_profile: isUntouched ? spec.vendor_profile : prev.vendor_profile || spec.vendor_profile,
            approved: true,
            email: spec.email,
            email_verified: true,
            pending: false,
            pending_email: null,
            auth_provider: 'password',
            has_local_password: true,
          }
        : {
            uid: spec.uid,
            username: spec.username,
            salt: '',
            iterations: 0,
            hash,
            admin: false,
            role: 'vendor',
            msg_visible: true,
            vendor_profile: spec.vendor_profile,
            approved: true,
            email: spec.email,
            email_verified: true,
            pending: false,
            pending_email: null,
            created: createdIso,
            created_ts: nowSec,
            previous_usernames: [],
            auth_provider: 'password',
            has_local_password: true,
          };
      if (runtime.isProduction) {
        await this.dropTokensForUid(spec.uid);
        await Promise.all([
          this.kv.delete(`otp:${spec.uid}`).catch(() => undefined),
          this.kv.delete(`reset:${spec.uid}`).catch(() => undefined),
          this.kv.delete(`owner:${spec.uid}`).catch(() => undefined),
          this.kv.delete(`resetproof:${spec.uid}`).catch(() => undefined),
        ]);
        const previousVendorState = await this.loadVendorState(spec.uid);
        if (previousVendorState.pos_key_hash) {
          await this.kv.delete(POS_KEY_HASH_PREFIX + previousVendorState.pos_key_hash).catch(() => undefined);
        }
        await this.mutateVendorState(spec.uid, (doc) => {
          if (!doc.pos_key_hash && !doc.pos_key_prefix) return { changed: false, result: undefined };
          doc.pos_key_hash = null;
          doc.pos_key_prefix = null;
          return { changed: true, result: undefined };
        });
      }
      await this.kv.set(USER_RECORD_PREFIX + spec.uid, JSON.stringify(nextUser));
      await this.syncUserDirectories(prev, nextUser);
    }

    if (runtime.isProduction) {
      const fingerprint = crypto.createHash('sha256').update(accountPassword, 'utf8').digest('hex');
      await this.kv.set('dev_accounts:production_password_fingerprint', fingerprint);
    }
    await this.kv.bump(VENDOR_REV_KEY);
    return this.adminGetTestAccounts(user);
  }

  async adminImportLegacy(user: StoredUserRecord, upstashUrlRaw: string, upstashTokenRaw: string) {
    this.requireAdmin(user);
    const cleanUrl = String(upstashUrlRaw || '').trim().replace(/\/+$/, '');
    const cleanToken = String(upstashTokenRaw || '').trim();
    let parsedImportUrl: URL;
    try {
      parsedImportUrl = new URL(cleanUrl);
    } catch {
      throw new ApiError(400, 'Enter a valid https:// Upstash REST URL and REST Token');
    }
    if (
      parsedImportUrl.protocol !== 'https:' ||
      parsedImportUrl.username ||
      parsedImportUrl.password ||
      isPrivateOrDisallowedHost(parsedImportUrl.hostname) ||
      !cleanToken
    ) {
      throw new ApiError(400, 'Enter a valid public https:// Upstash REST URL and REST Token');
    }

    const legacyGet = async (key: string): Promise<string | null> => {
      const resp = await fetch(cleanUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cleanToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(['GET', key]),
        signal: AbortSignal.timeout(12_000),
      });
      if (!resp.ok) throw new ApiError(502, `Legacy Upstash connection failed (HTTP ${resp.status})`);
      const payload = (await resp.json().catch(() => ({}))) as { result?: unknown };
      return typeof payload.result === 'string' ? payload.result : null;
    };

    let importedUsers = 0;
    let importedLedgers = 0;
    let importedMarket = 0;
    let importedAds = 0;

    const usersRaw = await legacyGet(USERS_KEY);
    const legacyUsersDoc = decodePayload<Partial<AuthDocument>>(usersRaw);
    if (legacyUsersDoc && Array.isArray(legacyUsersDoc.users)) {
      for (const lu of legacyUsersDoc.users || []) {
        if (!lu || lu.pending || !lu.uid || !lu.username) continue;
        if (await this.userByUid(lu.uid)) continue;
        if (await this.findUserRecord(lu.username)) continue;
        await this.saveNewUser(this.normalizeUserRecord({ ...lu, admin: false }));
        importedUsers += 1;
      }
      for (const lu of legacyUsersDoc.users) {
        if (!lu || lu.pending) continue;
        const dRaw = await legacyGet(DATA_KEY_PREFIX + lu.uid);
        if (dRaw && !(await this.kv.get(DATA_KEY_PREFIX + lu.uid))) {
          await this.kv.saveIfUnchanged(DATA_KEY_PREFIX + lu.uid, '', dRaw);
          importedLedgers += 1;
        }
      }
    }

    const mktRaw = await legacyGet(MARKET_PRICES_KEY);
    const legacyMkt = decodePayload<{ entries?: MarketPriceEntry[] }>(mktRaw);
    if (legacyMkt?.entries?.length) {
      const curRaw = await this.kv.get(MARKET_PRICES_KEY);
      const curDoc = decodePayload<{ entries?: MarketPriceEntry[] }>(curRaw) || {};
      const haveIds = new Set((curDoc.entries || []).map((e) => e.id));
      const fresh = legacyMkt.entries.filter((e) => !haveIds.has(e.id));
      if (fresh.length > 0) {
        await this.kv.saveIfUnchanged(
          MARKET_PRICES_KEY,
          fingerprint(curRaw),
          encodePayload({ entries: [...(curDoc.entries || []), ...fresh].slice(0, MARKET_MAX_ENTRIES) }, true)
        );
        await this.kv.bump(MARKET_REV_KEY);
        importedMarket = fresh.length;
      }
    }

    const adsRaw = await legacyGet(MARKET_ADS_KEY);
    const legacyAds = decodePayload<{ ads?: SponsoredAd[] }>(adsRaw);
    if (legacyAds?.ads?.length) {
      await this.mutateAds(user, (curAds) => {
        const haveIds = new Set(curAds.map((a) => a.id));
        const fresh = legacyAds.ads!.filter((a) => !haveIds.has(a.id));
        importedAds = fresh.length;
        return [...curAds, ...fresh];
      });
    }

    return {
      ok: true,
      imported_users: importedUsers,
      imported_ledgers: importedLedgers,
      imported_market_prices: importedMarket,
      imported_ads: importedAds,
    };
  }

  async generatePosKey(user: StoredUserRecord) {
    const rawKey = `maze_pos_${crypto.randomBytes(18).toString('base64url')}`;
    const hash = crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
    const prefix = rawKey.slice(0, 14);

    const prevState = await this.loadVendorState(user.uid);
    if (prevState.pos_key_hash) {
      await this.kv.delete(POS_KEY_HASH_PREFIX + prevState.pos_key_hash).catch(() => undefined);
    }

    await this.kv.saveIfUnchanged(
      POS_KEY_HASH_PREFIX + hash,
      '',
      JSON.stringify({ uid: user.uid, created: nowUtcIso() })
    );

    const pos = await this.mutateVendorState(user.uid, (doc) => {
      doc.pos_key_hash = hash;
      doc.pos_key_prefix = prefix;
      return {
        changed: true,
        result: {
          configured: true,
          key_prefix: prefix,
          last_sync: doc.pos_last_sync || null,
          events: doc.pos_events,
        },
      };
    });

    return { api_key: rawKey, pos };
  }

  async processPosSync(rawKey: string, eventsRaw: unknown) {
    const cleanKey = String(rawKey || '').trim();
    if (!cleanKey.startsWith('maze_pos_')) {
      throw new ApiError(401, 'Invalid POS Store Sync API Key');
    }
    const hash = crypto.createHash('sha256').update(cleanKey, 'utf8').digest('hex');
    const mappingRaw = await this.kv.get(POS_KEY_HASH_PREFIX + hash);
    if (!mappingRaw) {
      throw new ApiError(401, 'Invalid or revoked POS Store Sync API Key');
    }
    const mapping = JSON.parse(mappingRaw) as { uid: string };
    assertTestAccountEnabledForAuth(mapping.uid);
    await this.assertProductionDevAccountsActivated(mapping.uid);
    const vendor = await this.userByUid(mapping.uid);
    assertTestAccountEnabledForAuth(vendor?.uid);
    await this.assertProductionDevAccountsActivated(vendor?.uid);
    if (!vendor || vendor.pending) {
      throw new ApiError(404, 'Vendor account not found');
    }

    if (!Array.isArray(eventsRaw) || eventsRaw.length === 0 || eventsRaw.length > 250) {
      throw new ApiError(400, 'Send between 1 and 250 POS sync events per batch');
    }

    const stamp = nowUtcIso();
    const today = todayIso();

    const summary = await this.mutateVendorState(vendor.uid, (doc) => {
      if (doc.pos_key_hash !== hash) {
        throw new ApiError(401, 'Revoked POS Store Sync API Key');
      }
      const seenIds = new Set(doc.pos_events.map((e) => e.event_id));
      let applied = 0;
      let duplicate = 0;
      let unmatched = 0;
      const newEvents: PosSyncEvent[] = [];

      for (const rawEv of eventsRaw) {
        if (!rawEv || typeof rawEv !== 'object') continue;
        const r = rawEv as Record<string, unknown>;
        const eventId = String(r.event_id || '').trim().slice(0, 64) || crypto.randomBytes(6).toString('hex');
        const type =
          r.type === 'restock' || r.type === 'price_update' ? r.type : 'sale';
        const skuRef = String(r.sku_code || r.barcode || r.sku_name || '').trim().slice(0, 80);
        const qty = Number(r.qty ?? 1);

        if (seenIds.has(eventId)) {
          duplicate += 1;
          newEvents.push({
            id: crypto.randomBytes(4).toString('hex'),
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
        const sku = doc.skus.find(
          (s) =>
            (needle && s.sku_code.toLowerCase() === needle) ||
            (needle && (s.barcode || '').toLowerCase() === needle) ||
            (needle && s.name.toLowerCase() === needle)
        );

        if (!sku) {
          unmatched += 1;
          newEvents.push({
            id: crypto.randomBytes(4).toString('hex'),
            event_id: eventId,
            type,
            sku_ref: skuRef || 'unknown',
            qty,
            status: 'unmatched',
            message: `No SKU matched "${skuRef}"`,
            created: stamp,
          });
          continue;
        }

        if (type === 'sale') {
          const saleQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
          const unitPrice =
            r.unit_price !== undefined && Number(r.unit_price) >= 0
              ? Number(r.unit_price)
              : sku.sell_price;
          sku.units_remaining = Math.max(0, Math.round((sku.units_remaining - saleQty) * 1000) / 1000);
          sku.updated = stamp;
          const total = Math.round(saleQty * unitPrice * 100) / 100;
          const cogs = Math.round(saleQty * sku.cost_price * 100) / 100;
          doc.sales.unshift({
            id: crypto.randomBytes(5).toString('hex'),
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
          newEvents.push({
            id: crypto.randomBytes(4).toString('hex'),
            event_id: eventId,
            type,
            sku_ref: sku.sku_code,
            qty: saleQty,
            status: 'applied',
            message: `Deducted ${saleQty} -> ${sku.units_remaining} left`,
            created: stamp,
          });
        } else if (type === 'restock') {
          const addQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
          const unitCost =
            r.unit_cost !== undefined && Number(r.unit_cost) >= 0
              ? Number(r.unit_cost)
              : sku.cost_price;
          sku.units_remaining = Math.round((sku.units_remaining + addQty) * 1000) / 1000;
          if (sku.units_remaining > (sku.initial_stock ?? 0)) {
            sku.initial_stock = sku.units_remaining;
          }
          sku.cost_price = unitCost;
          sku.updated = stamp;
          doc.restocks.unshift({
            id: crypto.randomBytes(5).toString('hex'),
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
          newEvents.push({
            id: crypto.randomBytes(4).toString('hex'),
            event_id: eventId,
            type,
            sku_ref: sku.sku_code,
            qty: addQty,
            status: 'applied',
            message: `Added ${addQty} -> ${sku.units_remaining} units`,
            created: stamp,
          });
        } else {
          const nextPrice = Number(r.sell_price ?? r.price ?? -1);
          if (Number.isFinite(nextPrice) && nextPrice >= 0) {
            sku.sell_price = nextPrice;
            sku.updated = stamp;
            applied += 1;
            newEvents.push({
              id: crypto.randomBytes(4).toString('hex'),
              event_id: eventId,
              type,
              sku_ref: sku.sku_code,
              qty: 0,
              status: 'applied',
              message: `Price updated to Ksh ${nextPrice}`,
              created: stamp,
            });
          }
        }
      }

      doc.pos_last_sync = stamp;
      doc.pos_events = [...newEvents, ...doc.pos_events].slice(0, MAX_POS_EVENTS);
      return {
        changed: true,
        result: { skus: doc.skus, applied, duplicate, unmatched, last_sync: stamp },
      };
    });

    if (summary.applied > 0) {
      await this.rebuildPublicVendorListings(vendor, summary.skus);
      await this.stampVendorActivity(vendor.uid, { last_stock_update_at: summary.last_sync }).catch(() => undefined);
      if ((vendor.vendor_profile?.price_visibility || 'public') === 'public') {
        const dirUpdates = summary.skus
          .filter((s) => s.published !== false && s.sell_price > 0)
          .slice(0, 60)
          .map((s) => ({
            name: s.name,
            brand: s.brand,
            barcode: s.barcode,
            department: normalizeBusinessVerticalId(s.category),
            unit: s.unit,
            specs: s.specs,
            verified_price: s.promo_price && s.promo_price > 0 ? s.promo_price : s.sell_price,
            verified_source: (s.barcode ? 'barcode' : 'business') as 'barcode' | 'business',
            verified_store: vendor.vendor_profile?.shop_name || vendor.username,
            verified_county: vendor.vendor_profile?.county,
            image_url: s.image_url,
          }));
        if (dirUpdates.length > 0) {
          await this.upsertVerifiedCatalogItems(dirUpdates).catch(() => undefined);
        }
      }
    }

    return {
      applied: summary.applied,
      duplicate: summary.duplicate,
      unmatched: summary.unmatched,
      last_sync: summary.last_sync,
    };
  }

  private defaultTrialPlan(lastStockAt?: string, lastPromoAt?: string): VendorTrialPlan {
    const now = new Date();
    const expires = new Date(now.getTime() + TRIAL_DURATION_DAYS * 86_400_000);
    return {
      status: 'trial_active',
      tier: 'sme',
      started_at: now.toISOString(),
      expires_at: expires.toISOString(),
      view_limit: 500,
      current_views: 0,
      locked_discount_pct: 0,
      ...(lastStockAt ? { last_stock_update_at: lastStockAt } : {}),
      ...(lastPromoAt ? { last_promo_posted_at: lastPromoAt } : {}),
    };
  }

  private async stampVendorActivity(
    uid: string,
    patch: Partial<Pick<VendorTrialPlan, 'last_stock_update_at' | 'last_promo_posted_at' | 'current_views' | 'status'>>
  ) {
    await this.mutateUserRecord(uid, (target) => {
      if (!target.vendor_profile) return { changed: false, result: undefined };
      const cur = target.vendor_profile.trial_plan || this.defaultTrialPlan();
      target.vendor_profile = {
        ...target.vendor_profile,
        trial_plan: {
          ...cur,
          ...patch,
        },
      };
      return { changed: true, result: undefined };
    });
  }

  private async upsertVerifiedCatalogItems(
    inputs: Array<{
      name: string;
      brand?: string;
      barcode?: string;
      department: string;
      unit: string;
      specs?: string;
      verified_price: number;
      verified_source: 'business' | 'barcode' | 'crowd';
      verified_store: string;
      verified_county?: string;
      image_url?: string;
    }>
  ): Promise<VerifiedCatalogRecord[]> {
    const cleanInputs = inputs.filter((i) => i.name.trim() && Number.isFinite(i.verified_price) && i.verified_price > 0);
    if (cleanInputs.length === 0) return [];
    const now = todayIso();

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(VERIFIED_CATALOG_KEY);
      const doc = decodePayload<{ items?: VerifiedCatalogRecord[] }>(raw) || {};
      const list = Array.isArray(doc.items) ? [...doc.items] : [];

      for (const inp of cleanInputs) {
        const cleanName = inp.name.trim().slice(0, 100);
        const cleanBrand = inp.brand?.trim().slice(0, 60) || undefined;
        const cleanUnit = inp.unit.trim().slice(0, 20) || 'unit(s)';
        const cleanBarcode = normalizeBarcode(inp.barcode || '');
        const canonicalKey = buildCanonicalProductKey(cleanName, cleanBrand, cleanUnit) || undefined;
        const key = cleanBarcode
          ? `bc:${cleanBarcode}`
          : canonicalKey
          ? `ck:${canonicalKey}`
          : `nm:${cleanName.toLowerCase()}`;

        const idx = list.findIndex(
          (r) =>
            r.key === key ||
            (cleanBarcode && r.barcode === cleanBarcode) ||
            (canonicalKey && r.canonical_key === canonicalKey) ||
            r.name.trim().toLowerCase() === cleanName.toLowerCase()
        );
        const existing = idx >= 0 ? list[idx] : undefined;
        const nextRec: VerifiedCatalogRecord = {
          id: existing?.id || `ver_${crypto.randomBytes(5).toString('hex')}`,
          key,
          name: cleanName,
          ...(cleanBrand || existing?.brand ? { brand: cleanBrand || existing?.brand } : {}),
          ...(cleanBarcode || existing?.barcode ? { barcode: cleanBarcode || existing?.barcode } : {}),
          department: normalizeBusinessVerticalId(inp.department || existing?.department || 'Shopping'),
          unit: cleanUnit,
          ...(canonicalKey || existing?.canonical_key ? { canonical_key: canonicalKey || existing?.canonical_key } : {}),
          ...(inp.specs || existing?.specs ? { specs: inp.specs || existing?.specs } : {}),
          verified_price: Math.round(inp.verified_price * 100) / 100,
          verified_source: inp.verified_source,
          verified_count: (existing?.verified_count || 0) + 1,
          verified_store: inp.verified_store.trim().slice(0, 80) || 'Verified Kenyan Shop',
          ...(inp.verified_county || existing?.verified_county
            ? { verified_county: inp.verified_county || existing?.verified_county }
            : {}),
          verified_updated: now,
          ...(inp.image_url || existing?.image_url ? { image_url: inp.image_url || existing?.image_url } : {}),
        };
        if (idx >= 0) {
          list.splice(idx, 1);
        }
        list.unshift(nextRec);
      }

      const trimmed = list.slice(0, 2000);
      try {
        await this.kv.saveIfUnchanged(VERIFIED_CATALOG_KEY, fingerprint(raw), encodePayload({ items: trimmed }, true));
        return trimmed;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    return [];
  }

  async verifyCatalogProduct(user: StoredUserRecord, payload: Record<string, unknown>) {
    const name = String(payload.product || payload.name || '').trim().slice(0, 100);
    if (!name) throw new ApiError(400, 'Enter or scan a product name');
    const price = Number(payload.price ?? payload.verified_price ?? -1);
    if (!Number.isFinite(price) || price <= 0) {
      throw new ApiError(400, 'Enter a valid verified price in KES');
    }
    const storeName =
      String(payload.store || user.vendor_profile?.shop_name || '').trim().slice(0, 80) ||
      'Verified Market Entry';
    const brand = String(payload.brand || '').trim().slice(0, 60) || undefined;
    const unit = String(payload.unit || 'unit(s)').trim().slice(0, 20) || 'unit(s)';
    const barcode = normalizeBarcode(String(payload.barcode || ''));
    const county = String(payload.county || user.vendor_profile?.county || '').trim().slice(0, 50) || undefined;
    const department = normalizeBusinessVerticalId(String(payload.department || payload.category || 'Shopping'));
    const sourceKind: 'business' | 'barcode' | 'crowd' =
      barcode ? 'barcode' : user.role === 'vendor' ? 'business' : 'crowd';

    const updatedList = await this.upsertVerifiedCatalogItems([
      {
        name,
        brand,
        barcode: barcode || undefined,
        department,
        unit,
        specs: typeof payload.specs === 'string' ? payload.specs.trim().slice(0, 200) : undefined,
        verified_price: price,
        verified_source: sourceKind,
        verified_store: storeName,
        verified_county: county,
        image_url: sanitizeProductPhotoDataUrl(payload.image_url),
      },
    ]);

    if (payload.also_share_crowd !== false) {
      await this.shareMarketPrice(user, {
        product: name,
        brand: brand || '',
        barcode: barcode || undefined,
        qty: 1,
        unit,
        store: storeName,
        price,
        anonymous: Boolean(payload.anonymous),
        verified: true,
        source_kind: sourceKind,
        county,
        department,
        image_url: payload.image_url,
      }).catch(() => undefined);
    }

    return { ok: true, record: updatedList[0] || null };
  }

  async searchCatalogWithVerified(opts: {
    q?: string;
    department?: string;
    county?: string;
    canonicalKey?: string;
    page?: number;
    limit?: number;
  }) {
    const base = searchKenyaCatalog500k(opts);
    const [verRaw, pricesRaw, vendorFeed] = await Promise.all([
      this.kv.get(VERIFIED_CATALOG_KEY),
      this.kv.get(MARKET_PRICES_KEY),
      this.getVendorFeed(null, { limit: 300 }).catch(() => ({ changed: true as const, listings: [] as VendorListing[] })),
    ]);
    const verifiedRecords = decodePayload<{ items?: VerifiedCatalogRecord[] }>(verRaw)?.items || [];
    const marketPrices = decodePayload<{ entries?: MarketPriceEntry[] }>(pricesRaw)?.entries || [];
    const vendorListings = vendorFeed.changed ? vendorFeed.listings : [];

    const mergedItems: ExtraCatalogItem[] = base.items.map((item) =>
      mergeVerifiedCatalogItem(item, verifiedRecords, vendorListings, marketPrices)
    );

    // On page 1, include matching verified/scanned/logged items not already listed on this page
    const pageNum = opts.page || 1;
    if (pageNum === 1) {
      const q = (opts.q || '').trim().toLowerCase();
      const deptFilter = opts.department && opts.department !== 'All' ? normalizeBusinessVerticalId(opts.department) : '';
      const countyFilter = (opts.county || '').trim().toLowerCase();
      const seenKeys = new Set(
        mergedItems.map((i) => `${i.name.trim().toLowerCase()}|${(i.barcode || '').toLowerCase()}`)
      );

      const extraVerified: ExtraCatalogItem[] = [];
      for (const rec of verifiedRecords) {
        if (deptFilter && normalizeBusinessVerticalId(rec.department) !== deptFilter) continue;
        if (countyFilter && rec.verified_county && rec.verified_county.toLowerCase() !== countyFilter) continue;
        if (q) {
          const hay = `${rec.name} ${rec.brand || ''} ${rec.barcode || ''} ${rec.verified_store} ${rec.department}`.toLowerCase();
          if (!q.split(/\s+/).every((tok) => hay.includes(tok))) continue;
        }
        const k = `${rec.name.trim().toLowerCase()}|${(rec.barcode || '').toLowerCase()}`;
        if (seenKeys.has(k)) continue;
        seenKeys.add(k);
        extraVerified.push({
          id: rec.id,
          name: rec.name,
          ...(rec.barcode ? { barcode: rec.barcode } : {}),
          department: rec.department,
          category: rec.department,
          ...(rec.brand ? { brand: rec.brand } : {}),
          unit: rec.unit || 'unit(s)',
          ...(rec.canonical_key ? { canonical_key: rec.canonical_key } : {}),
          ...(rec.specs ? { specs: rec.specs } : {}),
          ref_price: rec.verified_price,
          store_hint: rec.verified_store,
          ...(rec.verified_county ? { county: rec.verified_county } : {}),
          ...(rec.image_url ? { image_url: rec.image_url } : {}),
          verified: true,
          verified_price: rec.verified_price,
          verified_source: rec.verified_source,
          verified_count: rec.verified_count,
          verified_store: rec.verified_store,
          verified_county: rec.verified_county,
          verified_updated: rec.verified_updated,
        });
        if (extraVerified.length >= 12) break;
      }
      if (extraVerified.length > 0) {
        const limit = opts.limit || 40;
        const combined = [...extraVerified, ...mergedItems].slice(0, limit);
        return {
          ...base,
          items: combined,
          total: base.total + extraVerified.length,
        };
      }
    }

    return {
      ...base,
      items: mergedItems,
    };
  }

  async recordMarketSignal(
    _user: StoredUserRecord | null,
    payload: {
      kind: 'search' | 'view' | 'trip_add';
      query?: string;
      county?: string;
      town?: string;
      vendor_uid?: string;
      product?: string;
    }
  ) {
    const kind =
      payload.kind === 'trip_add' || payload.kind === 'view' ? payload.kind : 'search';
    const cleanQuery = String(payload.query || '').trim().slice(0, 80);
    const cleanCounty = String(payload.county || '').trim().slice(0, 50);
    const cleanVendorUid = String(payload.vendor_uid || '').trim().slice(0, 60);
    const cleanProduct = String(payload.product || '').trim().slice(0, 100);
    if (!cleanQuery && !cleanVendorUid && !cleanProduct) return { ok: true };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const raw = await this.kv.get(MARKET_DEMAND_KEY);
      const doc = decodePayload<{
        searches?: Record<string, { query: string; count: number; county?: string }>;
        vendors?: Record<
          string,
          {
            views: number;
            trip_adds: number;
            skus: Record<string, { product: string; views: number; trip_adds: number }>;
          }
        >;
      }>(raw) || { searches: {}, vendors: {} };

      const searches = { ...(doc.searches || {}) };
      const vendors = { ...(doc.vendors || {}) };

      if (kind === 'search' && cleanQuery.length >= 2) {
        const sKey = `${cleanCounty.toLowerCase()}:${cleanQuery.toLowerCase()}`;
        const prev = searches[sKey] || { query: cleanQuery, count: 0, ...(cleanCounty ? { county: cleanCounty } : {}) };
        searches[sKey] = {
          query: cleanQuery,
          count: prev.count + 1,
          ...(cleanCounty ? { county: cleanCounty } : {}),
        };
      }

      if (cleanVendorUid && (kind === 'view' || kind === 'trip_add')) {
        const vRec = vendors[cleanVendorUid] || { views: 0, trip_adds: 0, skus: {} };
        if (kind === 'view') vRec.views += 1;
        if (kind === 'trip_add') vRec.trip_adds += 1;
        if (cleanProduct) {
          const pKey = cleanProduct.toLowerCase();
          const prevSku = vRec.skus[pKey] || { product: cleanProduct, views: 0, trip_adds: 0 };
          vRec.skus[pKey] = {
            product: cleanProduct,
            views: prevSku.views + (kind === 'view' ? 1 : 0),
            trip_adds: prevSku.trip_adds + (kind === 'trip_add' ? 1 : 0),
          };
        }
        vendors[cleanVendorUid] = vRec;
      }

      // Keep map bounded
      const searchEntries = Object.entries(searches)
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 250);
      const boundedDoc = {
        searches: Object.fromEntries(searchEntries),
        vendors,
      };
      try {
        await this.kv.saveIfUnchanged(MARKET_DEMAND_KEY, fingerprint(raw), encodePayload(boundedDoc, true));
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 2) continue;
        break;
      }
    }

    if (cleanVendorUid && (kind === 'view' || kind === 'trip_add')) {
      await this.mutateUserRecord(cleanVendorUid, (target) => {
        if (!target.vendor_profile) return { changed: false, result: undefined };
        const cur = target.vendor_profile.trial_plan || this.defaultTrialPlan();
        const nextViews = cur.current_views + 1;
        const nextStatus =
          cur.status === 'trial_active' && nextViews >= cur.view_limit
            ? 'milestone_reached'
            : cur.status;
        target.vendor_profile = {
          ...target.vendor_profile,
          trial_plan: {
            ...cur,
            current_views: nextViews,
            status: nextStatus,
          },
        };
        return { changed: true, result: undefined };
      }).catch(() => undefined);
    }

    return { ok: true };
  }

  private async getDemandAnalyticsForVendor(user: StoredUserRecord): Promise<BusinessDemandAnalytics> {
    const raw = await this.kv.get(MARKET_DEMAND_KEY);
    const doc = decodePayload<{
      searches?: Record<string, { query: string; count: number; county?: string }>;
      vendors?: Record<
        string,
        {
          views: number;
          trip_adds: number;
          skus: Record<string, { product: string; views: number; trip_adds: number }>;
        }
      >;
    }>(raw);

    const shopCounty = (user.vendor_profile?.county || '').trim().toLowerCase();
    const allSearches = Object.values(doc?.searches || {});
    const filteredSearches = allSearches
      .filter((s) => !shopCounty || !s.county || s.county.toLowerCase() === shopCounty)
      .sort((a, b) => b.count - a.count);
    const totalCountySearchVolume = filteredSearches.reduce((acc, s) => acc + Number(s.count || 0), 0);
    const search_demand_band: BusinessDemandAnalytics['search_demand_band'] =
      totalCountySearchVolume === 0
        ? 'Quiet'
        : totalCountySearchVolume >= 20
          ? 'Trending'
          : totalCountySearchVolume >= 10
            ? 'High'
            : totalCountySearchVolume >= 4
              ? 'Moderate'
              : 'Rising';
    const local_searches: BusinessDemandAnalytics['local_searches'] = filteredSearches
      .slice(0, 10)
      .map((s) => {
        const c = Number(s.count || 0);
        const demand_level: BusinessDemandAnalytics['local_searches'][number]['demand_level'] =
          c >= 10 ? 'Trending' : c >= 5 ? 'High' : c >= 2 ? 'Moderate' : 'Rising';
        return {
          query: s.query,
          demand_level,
          ...(s.county ? { county: s.county } : {}),
        };
      });

    const vStats = doc?.vendors?.[user.uid];
    const top_viewed_skus = Object.values(vStats?.skus || {})
      .sort((a, b) => b.trip_adds + b.views - (a.trip_adds + a.views))
      .slice(0, 8);

    return {
      period_views: vStats?.views || user.vendor_profile?.trial_plan?.current_views || 0,
      trip_adds: vStats?.trip_adds || 0,
      search_demand_band,
      local_searches,
      top_viewed_skus,
      updated: nowUtcIso(),
    };
  }

  async recordMarketIntentBatch(rawEvents: unknown): Promise<{ ok: boolean; recorded: number }> {
    const items = Array.isArray(rawEvents) ? rawEvents.slice(0, 50) : [];
    const normalized = items
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .map((e) => {
        const rawKind = String(e.kind || 'search').trim().toLowerCase();
        const kind: 'search' | 'view' | 'trip_add' =
          rawKind === 'trip_add' || rawKind === 'basket_add'
            ? 'trip_add'
            : rawKind === 'view'
              ? 'view'
              : 'search';
        return {
          kind,
          query: String(e.query || '').trim().slice(0, 80),
          county: String(e.county || '').trim().slice(0, 50),
          vendor_uid: String(e.vendor_uid || '').trim().slice(0, 60),
          product: String(e.product || '').trim().slice(0, 100),
        };
      })
      .filter((e) => e.query || e.vendor_uid || e.product);

    if (normalized.length === 0) return { ok: true, recorded: 0 };

    const vendorIncrementCounts = new Map<string, number>();
    for (const ev of normalized) {
      if (ev.vendor_uid && (ev.kind === 'view' || ev.kind === 'trip_add')) {
        vendorIncrementCounts.set(ev.vendor_uid, (vendorIncrementCounts.get(ev.vendor_uid) || 0) + 1);
      }
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const raw = await this.kv.get(MARKET_DEMAND_KEY);
      const doc = decodePayload<{
        searches?: Record<string, { query: string; count: number; county?: string }>;
        vendors?: Record<
          string,
          {
            views: number;
            trip_adds: number;
            skus: Record<string, { product: string; views: number; trip_adds: number }>;
          }
        >;
      }>(raw) || { searches: {}, vendors: {} };

      const searches = { ...(doc.searches || {}) };
      const vendors = { ...(doc.vendors || {}) };

      for (const ev of normalized) {
        if (ev.kind === 'search' && ev.query.length >= 2) {
          const sKey = `${ev.county.toLowerCase()}:${ev.query.toLowerCase()}`;
          const prev = searches[sKey] || {
            query: ev.query,
            count: 0,
            ...(ev.county ? { county: ev.county } : {}),
          };
          searches[sKey] = {
            query: ev.query,
            count: prev.count + 1,
            ...(ev.county ? { county: ev.county } : {}),
          };
        }
        if (ev.vendor_uid && (ev.kind === 'view' || ev.kind === 'trip_add')) {
          const vRec = vendors[ev.vendor_uid] || { views: 0, trip_adds: 0, skus: {} };
          if (ev.kind === 'view') vRec.views += 1;
          if (ev.kind === 'trip_add') vRec.trip_adds += 1;
          if (ev.product) {
            const pKey = ev.product.toLowerCase();
            const prevSku = vRec.skus[pKey] || { product: ev.product, views: 0, trip_adds: 0 };
            vRec.skus[pKey] = {
              product: ev.product,
              views: prevSku.views + (ev.kind === 'view' ? 1 : 0),
              trip_adds: prevSku.trip_adds + (ev.kind === 'trip_add' ? 1 : 0),
            };
          }
          vendors[ev.vendor_uid] = vRec;
        }
      }

      const searchEntries = Object.entries(searches)
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 250);
      try {
        await this.kv.saveIfUnchanged(
          MARKET_DEMAND_KEY,
          fingerprint(raw),
          encodePayload({ searches: Object.fromEntries(searchEntries), vendors }, true)
        );
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 2) continue;
        break;
      }
    }

    for (const [vendorUid, delta] of vendorIncrementCounts.entries()) {
      await this.mutateUserRecord(vendorUid, (target) => {
        if (!target.vendor_profile) return { changed: false, result: undefined };
        const cur = target.vendor_profile.trial_plan || this.defaultTrialPlan();
        const nextViews = cur.current_views + delta;
        const nextStatus =
          cur.status === 'trial_active' && nextViews >= cur.view_limit
            ? 'milestone_reached'
            : cur.status;
        target.vendor_profile = {
          ...target.vendor_profile,
          trial_plan: {
            ...cur,
            current_views: nextViews,
            status: nextStatus,
          },
        };
        return { changed: true, result: undefined };
      }).catch(() => undefined);
    }

    return { ok: true, recorded: normalized.length };
  }

  async getVendorIntentStats(vendorUid: string): Promise<BusinessDemandAnalytics> {
    const user = await this.userByUid(vendorUid);
    if (!user) {
      throw new ApiError(404, 'Vendor account not found');
    }
    return this.getDemandAnalyticsForVendor(user);
  }

  // ---------- KRA eTIMS (OSCU / VSCU) Multi-Tenant Fiscalization ----------
  async getEtimsState(user: StoredUserRecord) {
    const state = await this.loadVendorState(user.uid);
    return {
      etims_config: sanitizePublicEtimsConfig(
        state.etims_config,
        Boolean(state.etims_cmc_enc),
        state.etims_cmc_masked || undefined
      ),
      etims_queue: state.etims_queue || [],
    };
  }

  async saveEtimsConfig(user: StoredUserRecord, payload: Record<string, unknown>) {
    const mode =
      payload.mode === 'oscu' || payload.mode === 'vscu' ? payload.mode : 'disabled';
    if (mode !== 'disabled') {
      const ent = await this.computeUserEntitlements(user);
      if (!ent.feature_gates.kra_etims) {
        throw new ApiError(
          402,
          'KRA eTIMS OSCU/VSCU requires the Growth+ plan or the +KES 1,000/mo eTIMS Add-on. Manage your plan on Maze Web.',
          'quota_exceeded'
        );
      }
    }
    const taxRegime =
      payload.tax_regime === 'turnover_tax' || payload.tax_regime === 'non_vat'
        ? payload.tax_regime
        : 'vat_registered';
    const tin = String(payload.tin || '').trim().toUpperCase().slice(0, 20);
    if (mode !== 'disabled' && !isValidKraPin(tin)) {
      throw new ApiError(
        400,
        'Enter a valid KRA PIN (e.g. A001234567Z or P051234567A) before enabling KRA eTIMS'
      );
    }
    const bhfId = String(payload.bhf_id || '00').trim().padStart(2, '0').slice(0, 4);
    const dvcSrlNo = String(payload.dvc_srl_no || '').trim().slice(0, 60);
    const env = payload.env === 'production' ? 'production' : 'sandbox';
    const vscuEndpoint = String(payload.vscu_endpoint_url || 'http://127.0.0.1:8088')
      .trim()
      .slice(0, 160);
    const defaultTax =
      taxRegime === 'non_vat' || taxRegime === 'turnover_tax'
        ? 'D'
        : normalizeKraTaxType(payload.default_tax_ty_cd, 'B');
    const pricesTaxInclusive =
      payload.prices_tax_inclusive === undefined ? true : Boolean(payload.prices_tax_inclusive);
    const levyPct = Math.max(0, Math.min(25, Number(payload.catering_or_levy_pct || 0) || 0));
    const autoFiscalizePos =
      payload.auto_fiscalize_pos === undefined ? true : Boolean(payload.auto_fiscalize_pos);
    const plainCmcKey = typeof payload.cmc_key === 'string' ? payload.cmc_key.trim() : '';
    const clearCmc = payload.clear_cmc_key === true || payload.clear_credentials === true;
    const curState = clearCmc ? null : await this.loadVendorState(user.uid);
    const hasExistingCmc = Boolean(String(curState?.etims_cmc_enc || '').trim());
    const etimsKek =
      plainCmcKey || (!clearCmc && hasExistingCmc) ? await this.etimsKekSecret() : '';
    const strictSecrets = isStrictSecretsEnvironment();

    const saved = await this.mutateVendorState(user.uid, (doc) => {
      const prevCfg = doc.etims_config || defaultEtimsConfig();
      if (clearCmc) {
        doc.etims_cmc_enc = null;
        doc.etims_cmc_masked = null;
      } else {
        if (String(doc.etims_cmc_enc || '').trim()) {
          const existingCmc = etimsKek
            ? decryptEtimsCmcKey(doc.etims_cmc_enc, etimsKek, {
                requireExplicitKek: strictSecrets,
              })
            : null;
          if (existingCmc === null) {
            throw new ApiError(
              409,
              'Stored KRA eTIMS CMC key could not be decrypted with the current security key. Pass clear_credentials: true to replace it.',
              'CREDENTIALS_DECRYPT_FAILED'
            );
          }
        }
        if (plainCmcKey) {
          doc.etims_cmc_enc = encryptEtimsCmcKey(plainCmcKey, etimsKek, {
            requireExplicitKek: strictSecrets,
          });
          doc.etims_cmc_masked = maskEtimsCmcKey(plainCmcKey) || '••••••••';
        }
      }
      const nextCfg = sanitizePublicEtimsConfig(
        {
          ...prevCfg,
          mode,
          tax_regime: taxRegime,
          tin,
          bhf_id: bhfId,
          dvc_srl_no: dvcSrlNo,
          env,
          vscu_endpoint_url: vscuEndpoint,
          default_tax_ty_cd: defaultTax,
          prices_tax_inclusive: pricesTaxInclusive,
          catering_or_levy_pct: levyPct,
          auto_fiscalize_pos: autoFiscalizePos,
          category_tax_rules:
            payload.category_tax_rules !== undefined
              ? sanitizeCategoryTaxRules(payload.category_tax_rules)
              : prevCfg.category_tax_rules,
          scheduled_tax_rules:
            payload.scheduled_tax_rules !== undefined
              ? sanitizeScheduledTaxRules(payload.scheduled_tax_rules)
              : prevCfg.scheduled_tax_rules,
        },
        Boolean(doc.etims_cmc_enc),
        doc.etims_cmc_masked || undefined
      );
      doc.etims_config = nextCfg;
      return {
        changed: true,
        result: {
          etims_config: nextCfg,
          etims_queue: doc.etims_queue || [],
        },
      };
    });

    if (user.vendor_profile) {
      await this.mutateUserRecord(user.uid, (target) => {
        if (!target.vendor_profile) return { changed: false, result: null };
        target.vendor_profile = {
          ...target.vendor_profile,
          ...(tin ? { kra_pin: tin } : {}),
          tax_regime: taxRegime,
          etims_mode: mode,
        };
        return { changed: true, result: null };
      }).catch(() => undefined);
    }

    return saved;
  }

  async initEtimsDevice(user: StoredUserRecord, payload: Record<string, unknown>) {
    const ent = await this.computeUserEntitlements(user);
    if (!ent.feature_gates.kra_etims) {
      throw new ApiError(
        402,
        'KRA eTIMS OSCU initialization requires the Growth+ plan or active eTIMS Add-on on Maze Web.',
        'quota_exceeded'
      );
    }
    const state = await this.loadVendorState(user.uid);
    const curCfg = sanitizePublicEtimsConfig(
      state.etims_config,
      Boolean(state.etims_cmc_enc),
      state.etims_cmc_masked || undefined
    );
    const tin = String(payload.tin || curCfg.tin || '').trim().toUpperCase().slice(0, 20);
    const bhfId = String(payload.bhf_id || curCfg.bhf_id || '00').trim().padStart(2, '0').slice(0, 4);
    const dvcSrlNo = String(payload.dvc_srl_no || curCfg.dvc_srl_no || '').trim().slice(0, 60);
    const env = payload.env === 'production' ? 'production' : payload.env === 'sandbox' ? 'sandbox' : curCfg.env;
    if (!isValidKraPin(tin)) {
      throw new ApiError(400, 'Enter a valid KRA PIN (TIN) before initializing the OSCU device.');
    }
    if (!dvcSrlNo) {
      throw new ApiError(400, 'Enter the KRA Device Serial Number (dvcSrlNo) before initializing.');
    }

    const initRes = await initOscuDeviceInfo({
      baseUrlOverride: process.env.KRA_ETIMS_OSCU_BASE_URL,
      env,
      tin,
      bhfId,
      dvcSrlNo,
    });
    if (!initRes.ok || !initRes.cmcKey) {
      return {
        ok: false,
        message: initRes.message,
        resultCd: initRes.resultCd,
        etims_config: curCfg,
      };
    }

    const etimsKek = await this.etimsKekSecret();
    const encCmc = encryptEtimsCmcKey(initRes.cmcKey, etimsKek, {
      requireExplicitKek: isStrictSecretsEnvironment(),
    });
    const maskedCmc = maskEtimsCmcKey(initRes.cmcKey) || '••••••••';
    const stamp = nowUtcIso();
    const saved = await this.mutateVendorState(user.uid, (doc) => {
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
          env,
          last_synced_at: stamp,
        },
        true,
        maskedCmc
      );
      doc.etims_config = nextCfg;
      return { changed: true, result: nextCfg };
    });

    return {
      ok: true,
      message: initRes.message,
      sdc_id: initRes.sdcId,
      mrc_no: initRes.mrcNo,
      etims_config: saved,
    };
  }

  async testEtimsConnection(user: StoredUserRecord, payload: Record<string, unknown>) {
    const ent = await this.computeUserEntitlements(user);
    if (!ent.feature_gates.kra_etims) {
      throw new ApiError(
        402,
        'KRA eTIMS connection testing requires the Growth+ plan or active eTIMS Add-on.',
        'quota_exceeded'
      );
    }
    const state = await this.loadVendorState(user.uid);
    const curCfg = sanitizePublicEtimsConfig(
      state.etims_config,
      Boolean(state.etims_cmc_enc),
      state.etims_cmc_masked || undefined
    );
    const mode = payload.mode === 'vscu' ? 'vscu' : payload.mode === 'oscu' ? 'oscu' : curCfg.mode;
    const tin = String(payload.tin || curCfg.tin || '').trim().toUpperCase();
    const bhfId = String(payload.bhf_id || curCfg.bhf_id || '00').trim().padStart(2, '0');
    const env = payload.env === 'production' ? 'production' : payload.env === 'sandbox' ? 'sandbox' : curCfg.env;

    if (mode === 'vscu') {
      const vscuUrl = String(payload.vscu_endpoint_url || curCfg.vscu_endpoint_url || 'http://127.0.0.1:8088')
        .trim()
        .replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(vscuUrl)) {
        return { ok: false, mode: 'vscu', message: 'Enter a valid http:// or https:// VSCU daemon URL.' };
      }
      return {
        ok: true,
        mode: 'vscu',
        vscu_endpoint_url: vscuUrl,
        message: `VSCU config validated for ${tin || 'PIN'} (${bhfId}). Click Test Local Daemon in POS to probe ${vscuUrl} directly from your LAN.`,
      };
    }

    const cmcKey = decryptEtimsCmcKey(state.etims_cmc_enc, await this.etimsKekSecret(), {
      requireExplicitKek: isStrictSecretsEnvironment(),
    });
    const res = await testOscuConnection({
      baseUrlOverride: process.env.KRA_ETIMS_OSCU_BASE_URL,
      env,
      tin,
      bhfId,
      cmcKey,
    });
    return {
      ...res,
      mode: 'oscu',
    };
  }

  async fiscalizeEtimsReceipt(user: StoredUserRecord, payload: Record<string, unknown>) {
    const ent = await this.computeUserEntitlements(user);
    if (!ent.feature_gates.kra_etims) {
      throw new ApiError(
        402,
        'KRA eTIMS receipt fiscalization requires the Growth+ plan or active +KES 1,000/mo eTIMS Add-on.',
        'quota_exceeded'
      );
    }
    const receiptIdInput = String(payload.receipt_id || '').trim();
    const saleIdInput = String(payload.sale_id || '').trim();
    if (!receiptIdInput && !saleIdInput) {
      throw new ApiError(400, 'Specify receipt_id or sale_id to fiscalize');
    }

    const prep = await this.mutateVendorState(user.uid, (doc) => {
      const cfg = sanitizePublicEtimsConfig(
        doc.etims_config,
        Boolean(doc.etims_cmc_enc),
        doc.etims_cmc_masked || undefined
      );
      if (cfg.mode === 'disabled') {
        throw new ApiError(400, 'Enable KRA eTIMS (OSCU or VSCU) in Tax Settings first');
      }
      if (!isValidKraPin(cfg.tin)) {
        throw new ApiError(400, 'Configure a valid KRA PIN in eTIMS Settings first');
      }

      const targetSale = saleIdInput
        ? doc.sales.find((s) => s.id === saleIdInput)
        : doc.sales.find((s) => (s.receipt_id || s.id) === receiptIdInput);
      if (!targetSale) throw new ApiError(404, 'Receipt / sale not found');
      const targetReceiptId = targetSale.receipt_id || targetSale.id;
      const lines = doc.sales.filter((s) => (s.receipt_id || s.id) === targetReceiptId);
      if (lines.length === 0) throw new ApiError(404, 'Receipt lines not found');

      const already = lines.find(
        (s) =>
          s.etims?.status === 'fiscalized' ||
          s.etims?.status === 'vscu_signed' ||
          s.etims?.status === 'credit_note'
      );
      if (already) {
        return {
          changed: false,
          result: {
            alreadyFiscalized: true,
            receiptId: targetReceiptId,
            receiptNo: targetSale.receipt_no || targetReceiptId,
            etims_config: cfg,
            sales: doc.sales,
            etims_queue: doc.etims_queue || [],
            queueItem: null as EtimsQueueItem | null,
            cmcEnc: doc.etims_cmc_enc || null,
            metadata: already.etims!,
          },
        };
      }

      const targetReceiptNo = targetSale.receipt_no || targetReceiptId;
      let queueItem = (doc.etims_queue || []).find((q) => q.receipt_id === targetReceiptId) || null;
      const stamp = nowUtcIso();
      if (!queueItem) {
        const nextInvcNo = Math.max(0, Number(cfg.last_invc_no || 0)) + 1;
        cfg.last_invc_no = nextInvcNo;
        doc.etims_config = cfg;

        const payloadLines = lines.map((l) => {
          const sku = doc.skus.find((k) => k.id === l.sku_id) || {
            sku_code: l.sku_id,
            name: l.sku_name,
            category: 'General',
            unit: 'unit(s)',
          };
          const taxTyCd =
            l.tax_ty_cd || effectiveTaxTypeForSku(sku as VendorSku, cfg.tax_regime, cfg.default_tax_ty_cd);
          return {
            sku: sku as VendorSku,
            qty: Math.abs(l.qty),
            unitPrice: Math.abs(l.unit_price),
            taxTyCd,
          };
        });

        const rcptTyCd = targetSale.rcpt_ty_cd === 'R' ? 'R' : 'S';
        const { payload: kraPayload, totals: kraTotals } = buildSaveTrnsSalesOsdcPayload({
          tin: cfg.tin,
          bhfId: cfg.bhf_id,
          invcNo: nextInvcNo,
          orgInvcNo: targetSale.etims?.org_invc_no,
          rcptTyCd,
          paymentMethod: targetSale.payment_method || 'cash',
          salesDateIso: targetSale.date,
          customerName: targetSale.customer_name,
          customerKraPin: targetSale.customer_kra_pin,
          cashierName: targetSale.cashier_name,
          taxInclusive: cfg.prices_tax_inclusive,
          lines: payloadLines,
        });

        queueItem = {
          id: `eq_${crypto.randomBytes(5).toString('hex')}`,
          receipt_id: targetReceiptId,
          receipt_no: targetReceiptNo,
          invc_no: nextInvcNo,
          ...(targetSale.etims?.org_invc_no ? { org_invc_no: targetSale.etims.org_invc_no } : {}),
          rcpt_ty_cd: rcptTyCd,
          mode: cfg.mode,
          date: targetSale.date,
          total_amt: kraTotals.totAmt,
          tax_amt: kraTotals.totTaxAmt,
          payload: kraPayload,
          status: 'pending',
          attempts: 0,
          created: stamp,
          updated: stamp,
        };
        doc.etims_queue = [queueItem, ...(doc.etims_queue || [])].slice(0, 400);
      }

      const initMeta: EtimsReceiptMetadata = {
        receipt_id: targetReceiptId,
        receipt_no: targetReceiptNo,
        mode: cfg.mode,
        status: cfg.mode === 'vscu' ? 'vscu_queued' : 'pending_oscu',
        queued_offline: true,
        tin: cfg.tin,
        bhf_id: cfg.bhf_id,
        invc_no: queueItem.invc_no,
        ...(queueItem.org_invc_no ? { org_invc_no: queueItem.org_invc_no } : {}),
        rcpt_ty_cd: queueItem.rcpt_ty_cd,
        pmt_ty_cd: mapPaymentMethodToKraCode(targetSale.payment_method || 'cash'),
        tot_amt: queueItem.total_amt,
        tot_tax_amt: queueItem.tax_amt,
      };
      for (const s of lines) {
        s.receipt_id = targetReceiptId;
        s.etims = s.etims || initMeta;
      }

      return {
        changed: true,
        result: {
          alreadyFiscalized: false,
          receiptId: targetReceiptId,
          receiptNo: targetReceiptNo,
          etims_config: cfg,
          sales: doc.sales,
          etims_queue: doc.etims_queue || [],
          queueItem,
          cmcEnc: doc.etims_cmc_enc || null,
          metadata: initMeta,
        },
      };
    });

    if (prep.alreadyFiscalized || !prep.queueItem) {
      return {
        sales: prep.sales,
        etims_config: prep.etims_config,
        etims_queue: prep.etims_queue,
        metadata: prep.metadata,
      };
    }

    if (prep.etims_config.mode === 'oscu') {
      const cmcKey = decryptEtimsCmcKey(prep.cmcEnc, await this.etimsKekSecret(), {
        requireExplicitKek: isStrictSecretsEnvironment(),
      });
      const txResult = await transmitOscuSalesReceipt({
        baseUrlOverride: process.env.KRA_ETIMS_OSCU_BASE_URL,
        env: prep.etims_config.env,
        tin: prep.etims_config.tin,
        bhfId: prep.etims_config.bhf_id,
        cmcKey,
        receiptId: prep.receiptId,
        receiptNo: prep.receiptNo,
        invcNo: prep.queueItem.invc_no,
        orgInvcNo: prep.queueItem.org_invc_no,
        rcptTyCd: prep.queueItem.rcpt_ty_cd,
        payload: prep.queueItem.payload,
        nowIso: nowUtcIso(),
      });

      const updated = await this.mutateVendorState(user.uid, (doc) => {
        const nowStamp = nowUtcIso();
        for (const s of doc.sales) {
          if ((s.receipt_id || s.id) === prep.receiptId) {
            s.etims = txResult.metadata;
          }
        }
        doc.etims_queue = (doc.etims_queue || []).map((q) =>
          q.id === prep.queueItem!.id
            ? {
                ...q,
                status: txResult.fiscalized ? ('synced' as const) : ('pending' as const),
                attempts: q.attempts + 1,
                last_error: txResult.errorMessage,
                updated: nowStamp,
              }
            : q
        );
        if (txResult.fiscalized && doc.etims_config) {
          doc.etims_config.last_synced_at = nowStamp;
        }
        return {
          changed: true,
          result: {
            sales: doc.sales,
            etims_config: sanitizePublicEtimsConfig(
              doc.etims_config,
              Boolean(doc.etims_cmc_enc),
              doc.etims_cmc_masked || undefined
            ),
            etims_queue: doc.etims_queue || [],
            metadata: txResult.metadata,
          },
        };
      });
      return updated;
    }

    return {
      sales: prep.sales,
      etims_config: prep.etims_config,
      etims_queue: prep.etims_queue,
      metadata: prep.metadata,
    };
  }

  async issueEtimsCreditNote(user: StoredUserRecord, payload: Record<string, unknown>) {
    const receiptIdInput = String(payload.receipt_id || '').trim();
    const saleIdInput = String(payload.sale_id || '').trim();
    if (!receiptIdInput && !saleIdInput) {
      throw new ApiError(400, 'Specify receipt_id or sale_id for the credit note');
    }
    const rfdRsnCd: KraRefundReasonCode = normalizeKraRefundReasonCode(payload.rfd_rsn_cd ?? payload.refund_reason_code);
    const reasonSpec = getKraRefundReasonSpec(rfdRsnCd);
    const reasonNote = String(payload.reason || reasonSpec.label).trim().slice(0, 140);
    const requestedItemsRaw = Array.isArray(payload.items) ? payload.items : null;
    const stamp = nowUtcIso();
    const today = todayIso();

    const commit = await this.mutateVendorState(user.uid, (doc) => {
      const cfg = sanitizePublicEtimsConfig(
        doc.etims_config,
        Boolean(doc.etims_cmc_enc),
        doc.etims_cmc_masked || undefined
      );
      const targetSale = saleIdInput
        ? doc.sales.find((s) => s.id === saleIdInput)
        : doc.sales.find((s) => (s.receipt_id || s.id) === receiptIdInput);
      if (!targetSale) throw new ApiError(404, 'Original sale receipt not found');
      if (targetSale.rcpt_ty_cd === 'R') {
        throw new ApiError(400, 'Cannot issue a credit note against another credit note');
      }
      const origReceiptId = targetSale.receipt_id || targetSale.id;
      const etimsRequired = cfg.mode !== 'disabled' && isValidKraPin(cfg.tin);
      if (etimsRequired) {
        const hasSignedOriginal = Boolean(
          targetSale.etims?.cu_invc_no &&
            (targetSale.etims.status === 'fiscalized' || targetSale.etims.status === 'vscu_signed')
        );
        if (!hasSignedOriginal) {
          throw new ApiError(
            409,
            'Original receipt must be fiscalized with a KRA CU Invoice Number before issuing an eTIMS Credit Note. Sync your eTIMS queue first.'
          );
        }
      }

      const origLines = doc.sales.filter((s) => (s.receipt_id || s.id) === origReceiptId);
      const existingCreditLines = doc.sales.filter(
        (s) => s.rcpt_ty_cd === 'R' && s.credit_note_of_receipt_id === origReceiptId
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
          if (!orig) throw new ApiError(400, 'Selected credit note item was not on the original receipt');
          const reqQty = Number(reqObj.qty ?? 0);
          if (!Number.isFinite(reqQty) || reqQty <= 0) continue;
          const alreadyQty = refundedBySaleId.get(orig.id) ?? refundedBySaleId.get(orig.sku_id) ?? 0;
          const remainingQty = Math.max(0, Math.round((Math.abs(orig.qty) - alreadyQty) * 1000) / 1000);
          if (reqQty > remainingQty + 0.0001) {
            throw new ApiError(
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
        throw new ApiError(409, 'All quantities on this receipt have already been refunded via Credit Notes.');
      }

      const cnReceiptId = `cn_${crypto.randomBytes(5).toString('hex')}`;
      const cnReceiptNo = `CN-${today.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const orgInvcNo = targetSale.etims?.invc_no || Math.max(1, Number(cfg.last_invc_no || 1));

      let nextInvcNo: number | undefined;
      let cnMeta: EtimsReceiptMetadata | undefined;
      let pendingQueueItem: EtimsQueueItem | null = null;
      const etimsLines: Array<{ sku: VendorSku; qty: number; unitPrice: number; taxTyCd: KraTaxTypeCode }> = [];
      const cnSales: VendorSale[] = [];

      if (etimsRequired) {
        nextInvcNo = Math.max(0, Number(cfg.last_invc_no || 0)) + 1;
        cfg.last_invc_no = nextInvcNo;
        doc.etims_config = cfg;
        cnMeta = {
          receipt_id: cnReceiptId,
          receipt_no: cnReceiptNo,
          mode: cfg.mode,
          env: cfg.env,
          status: cfg.mode === 'vscu' ? 'vscu_queued' : 'pending_oscu',
          queued_offline: true,
          tin: cfg.tin,
          bhf_id: cfg.bhf_id,
          invc_no: nextInvcNo,
          org_invc_no: orgInvcNo,
          rcpt_ty_cd: 'R',
          rfd_rsn_cd: rfdRsnCd,
          rfd_rsn_label: reasonSpec.label,
        };
      }

      const refundMethod = sanitizeSalePaymentMethod(
        payload.refund_payment_method,
        targetSale.payment_method || 'cash'
      );
      const shouldRestock = reasonSpec.restocksInventory;

      for (const { orig, qty: absQty } of linesToRefund) {
        const sku = doc.skus.find((k) => k.id === orig.sku_id);
        if (sku && shouldRestock) {
          sku.units_remaining = Math.round((sku.units_remaining + absQty) * 1000) / 1000;
          sku.updated = stamp;
        }
        const absPrice = Math.abs(orig.unit_price);
        const absTotal = roundHalfUp2(absQty * absPrice);
        const absCogs = roundHalfUp2(absQty * orig.cost_price);
        const taxTyCd =
          orig.tax_ty_cd ||
          effectiveTaxTypeForSku(sku, cfg.tax_regime, cfg.default_tax_ty_cd);
        const taxCalc = calculateEtimsLineTax({
          qty: absQty,
          unitPrice: absPrice,
          taxTyCd,
          taxInclusive: cfg.prices_tax_inclusive,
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
          id: crypto.randomBytes(5).toString('hex'),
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
          note: `Credit Note (${reasonNote}${shouldRestock ? '' : ' · Damaged/No Restock'}) · Ref ${orig.receipt_no || origReceiptId}`,
          payment_method: refundMethod,
          customer_name: orig.customer_name,
          customer_phone: orig.customer_phone,
          customer_kra_pin: orig.customer_kra_pin,
          paid: true,
          cashier_name: orig.cashier_name,
          tax_ty_cd: taxTyCd,
          taxable_amount: taxCalc.taxblAmt,
          tax_amount: taxCalc.taxAmt,
          rcpt_ty_cd: 'R',
          rfd_rsn_cd: rfdRsnCd,
          refund_restocked: shouldRestock,
          credit_note_of_sale_id: orig.id,
          credit_note_of_receipt_id: origReceiptId,
          ...(cnMeta ? { etims: { ...cnMeta } } : {}),
        });
      }

      if (nextInvcNo && etimsRequired) {
        const { payload: kraPayload, totals: kraTotals } = buildSaveTrnsSalesOsdcPayload({
          tin: cfg.tin,
          bhfId: cfg.bhf_id,
          invcNo: nextInvcNo,
          orgInvcNo,
          rcptTyCd: 'R',
          rfdRsnCd,
          paymentMethod: refundMethod,
          salesDateIso: today,
          customerName: targetSale.customer_name,
          customerKraPin: targetSale.customer_kra_pin,
          cashierName: targetSale.cashier_name,
          taxInclusive: cfg.prices_tax_inclusive,
          lines: etimsLines,
        });
        pendingQueueItem = {
          id: `eq_${crypto.randomBytes(5).toString('hex')}`,
          receipt_id: cnReceiptId,
          receipt_no: cnReceiptNo,
          invc_no: nextInvcNo,
          org_invc_no: orgInvcNo,
          rcpt_ty_cd: 'R',
          mode: cfg.mode,
          date: today,
          total_amt: kraTotals.totAmt,
          tax_amt: kraTotals.totTaxAmt,
          payload: kraPayload,
          status: 'pending',
          attempts: 0,
          created: stamp,
          updated: stamp,
        };
        doc.etims_queue = [pendingQueueItem, ...(doc.etims_queue || [])].slice(0, 400);
      }

      const eventTicketDeltas: Array<{ eventId: string; soldDelta: number }> = [];
      if (shouldRestock) {
        for (const s of cnSales) {
          const sku = doc.skus.find((k) => k.id === s.sku_id);
          if (sku?.linked_event_id) {
            eventTicketDeltas.push({ eventId: sku.linked_event_id, soldDelta: -Math.abs(s.qty) });
          }
        }
      }

      doc.sales = [...cnSales, ...doc.sales];
      return {
        changed: true,
        result: {
          skus: doc.skus,
          sales: doc.sales,
          etims_config: cfg,
          etims_queue: doc.etims_queue || [],
          credit_note_receipt_id: cnReceiptId,
          credit_note_receipt_no: cnReceiptNo,
          rfd_rsn_cd: rfdRsnCd,
          refund_restocked: shouldRestock,
          pendingQueueItem,
          cmcEnc: doc.etims_cmc_enc || null,
          eventTicketDeltas,
          cnSales,
        },
      };
    });

    if (commit.eventTicketDeltas.length > 0) {
      const deltaMap = new Map<string, number>();
      for (const item of commit.eventTicketDeltas) {
        deltaMap.set(item.eventId, (deltaMap.get(item.eventId) || 0) + item.soldDelta);
      }
      await this.applyEventTicketDeltas(user.uid, deltaMap, Boolean(user.admin)).catch(() => undefined);
    }

    if (commit.pendingQueueItem && commit.pendingQueueItem.mode === 'oscu') {
      const cfg = commit.etims_config;
      const cmcKey = decryptEtimsCmcKey(commit.cmcEnc, await this.etimsKekSecret(), {
        requireExplicitKek: isStrictSecretsEnvironment(),
      });
      const txResult = await transmitOscuSalesReceipt({
        baseUrlOverride: process.env.KRA_ETIMS_OSCU_BASE_URL,
        env: cfg.env,
        tin: cfg.tin,
        bhfId: cfg.bhf_id,
        cmcKey,
        receiptId: commit.credit_note_receipt_id,
        receiptNo: commit.credit_note_receipt_no,
        invcNo: commit.pendingQueueItem.invc_no,
        orgInvcNo: commit.pendingQueueItem.org_invc_no,
        rcptTyCd: 'R',
        payload: commit.pendingQueueItem.payload,
        nowIso: nowUtcIso(),
      });
      const updated = await this.mutateVendorState(user.uid, (doc) => {
        const nowStamp = nowUtcIso();
        for (const s of doc.sales) {
          if (s.receipt_id === commit.credit_note_receipt_id) {
            s.etims = txResult.metadata;
          }
        }
        doc.etims_queue = (doc.etims_queue || []).map((q) =>
          q.id === commit.pendingQueueItem!.id
            ? {
                ...q,
                status: txResult.fiscalized ? ('synced' as const) : ('pending' as const),
                attempts: q.attempts + 1,
                last_error: txResult.errorMessage,
                updated: nowStamp,
              }
            : q
        );
        if (txResult.fiscalized && doc.etims_config) {
          doc.etims_config.last_synced_at = nowStamp;
        }
        return {
          changed: true,
          result: {
            sales: doc.sales,
            etims_config: sanitizePublicEtimsConfig(
              doc.etims_config,
              Boolean(doc.etims_cmc_enc),
              doc.etims_cmc_masked || undefined
            ),
            etims_queue: doc.etims_queue || [],
          },
        };
      });
      commit.sales = updated.sales;
      commit.etims_config = updated.etims_config;
      commit.etims_queue = updated.etims_queue;
    }

    await this.rebuildPublicVendorListings(user, commit.skus);
    if (Array.isArray(commit.cnSales) && commit.cnSales.length > 0) {
      const coa = await this.ensureBusinessCoaSeededNode(user.uid, user.vendor_profile?.business_type);
      const cnJournal = buildJournalForCreditNote({
        journalId: `j_cn_${commit.credit_note_receipt_id}`,
        businessId: user.uid,
        entryDate: (commit.cnSales[0]?.date || todayIso()).slice(0, 10),
        cnReceiptId: commit.credit_note_receipt_id,
        cnReceiptNo: commit.credit_note_receipt_no,
        cnSales: commit.cnSales,
        restockInventory: Boolean(commit.refund_restocked),
        createdBy: user.username,
      });
      await this.postBalancedJournalNode(user.uid, cnJournal, coa).catch(() => undefined);
    }
    return {
      skus: commit.skus,
      sales: commit.sales,
      etims_config: commit.etims_config,
      etims_queue: commit.etims_queue,
      credit_note_receipt_id: commit.credit_note_receipt_id,
      credit_note_receipt_no: commit.credit_note_receipt_no,
      rfd_rsn_cd: commit.rfd_rsn_cd,
      refund_restocked: commit.refund_restocked,
    };
  }

  async syncEtimsQueue(user: StoredUserRecord, payload: Record<string, unknown> = {}) {
    // 1) Process any local VSCU daemon signatures sent by POS client
    const vscuAcks = Array.isArray(payload.vscu_acks) ? payload.vscu_acks : [];
    if (vscuAcks.length > 0) {
      await this.mutateVendorState(user.uid, (doc) => {
        const cfg = sanitizePublicEtimsConfig(
          doc.etims_config,
          Boolean(doc.etims_cmc_enc),
          doc.etims_cmc_masked || undefined
        );
        const nowStamp = nowUtcIso();
        let changed = false;
        for (const rawAck of vscuAcks) {
          if (!rawAck || typeof rawAck !== 'object') continue;
          const a = rawAck as Record<string, unknown>;
          const qId = String(a.queue_id || '').trim();
          const rcptId = String(a.receipt_id || '').trim();
          const qItem = (doc.etims_queue || []).find(
            (q) => (qId && q.id === qId) || (rcptId && q.receipt_id === rcptId)
          );
          if (!qItem) continue;
          changed = true;
          if (typeof a.last_error === 'string' && a.last_error.trim() && !a.rcpt_sign) {
            qItem.status = 'failed';
            qItem.attempts += 1;
            qItem.last_error = a.last_error.trim().slice(0, 200);
            qItem.updated = nowStamp;
            for (const s of doc.sales) {
              if ((s.receipt_id || s.id) === qItem.receipt_id && s.etims) {
                s.etims.status = 'failed';
                s.etims.error_message = qItem.last_error;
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
            for (const s of doc.sales) {
              if ((s.receipt_id || s.id) === qItem.receipt_id) {
                s.etims = {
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
            if (doc.etims_config) doc.etims_config.last_synced_at = nowStamp;
          }
        }
        return { changed, result: null };
      });
    }

    // 2) Retry pending OSCU items
    const snapshot = await this.loadVendorState(user.uid);
    const cfg = sanitizePublicEtimsConfig(
      snapshot.etims_config,
      Boolean(snapshot.etims_cmc_enc),
      snapshot.etims_cmc_masked || undefined
    );
    const pendingOscu = (snapshot.etims_queue || []).filter(
      (q) => q.mode === 'oscu' && (q.status === 'pending' || q.status === 'failed')
    );

    let synced = vscuAcks.length;
    let failed = 0;
    if (pendingOscu.length > 0 && cfg.mode === 'oscu' && isValidKraPin(cfg.tin)) {
      const cmcKey = decryptEtimsCmcKey(snapshot.etims_cmc_enc, await this.etimsKekSecret(), {
        requireExplicitKek: isStrictSecretsEnvironment(),
      });
      const results: Array<{ q: EtimsQueueItem; fiscalized: boolean; metadata: EtimsReceiptMetadata; err?: string }> = [];
      for (const q of pendingOscu.slice(0, 25)) {
        const tx = await transmitOscuSalesReceipt({
          baseUrlOverride: process.env.KRA_ETIMS_OSCU_BASE_URL,
          env: cfg.env,
          tin: cfg.tin,
          bhfId: cfg.bhf_id,
          cmcKey,
          receiptId: q.receipt_id,
          receiptNo: q.receipt_no,
          invcNo: q.invc_no,
          orgInvcNo: q.org_invc_no,
          rcptTyCd: q.rcpt_ty_cd,
          payload: q.payload,
          nowIso: nowUtcIso(),
        });
        if (tx.fiscalized) synced += 1;
        else failed += 1;
        results.push({ q, fiscalized: tx.fiscalized, metadata: tx.metadata, err: tx.errorMessage });
      }
      await this.mutateVendorState(user.uid, (doc) => {
        const nowStamp = nowUtcIso();
        for (const r of results) {
          for (const s of doc.sales) {
            if ((s.receipt_id || s.id) === r.q.receipt_id) {
              s.etims = r.metadata;
            }
          }
          doc.etims_queue = (doc.etims_queue || []).map((q) =>
            q.id === r.q.id
              ? {
                  ...q,
                  status: r.fiscalized ? ('synced' as const) : ('pending' as const),
                  attempts: q.attempts + 1,
                  last_error: r.err,
                  updated: nowStamp,
                }
              : q
          );
        }
        if (results.some((r) => r.fiscalized) && doc.etims_config) {
          doc.etims_config.last_synced_at = nowStamp;
        }
        return { changed: true, result: null };
      });
    }

    const latest = await this.loadVendorState(user.uid);
    return {
      synced,
      failed,
      sales: latest.sales,
      etims_config: sanitizePublicEtimsConfig(
        latest.etims_config,
        Boolean(latest.etims_cmc_enc),
        latest.etims_cmc_masked || undefined
      ),
      etims_queue: latest.etims_queue || [],
    };
  }

  // ---------- Messaging (Support + Peer Search Messaging) ----------
  private threadKey(threadId: string): string {
    return MSG_KEY_PREFIX + threadId;
  }

  private async touchSupportThreadIndex(uid: string, stamp: string): Promise<void> {
    if (!uid || uid === ANNOUNCEMENTS_THREAD_ID || uid.startsWith('peer:')) return;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(SUPPORT_ACTIVE_KEY);
      const map = decodePayload<Record<string, string>>(raw) || {};
      map[uid] = stamp;
      const entries = Object.entries(map);
      let nextMap = map;
      if (entries.length > 500) {
        entries.sort((a, b) => b[1].localeCompare(a[1]));
        nextMap = Object.fromEntries(entries.slice(0, 500));
      }
      try {
        await this.kv.saveIfUnchanged(SUPPORT_ACTIVE_KEY, fingerprint(raw), encodePayload(nextMap, true));
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        return;
      }
    }
  }

  private async removeSupportThreadIndex(uid: string): Promise<void> {
    if (!uid) return;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const raw = await this.kv.get(SUPPORT_ACTIVE_KEY);
      if (!raw) return;
      const map = decodePayload<Record<string, string>>(raw) || {};
      if (!(uid in map)) return;
      delete map[uid];
      try {
        await this.kv.saveIfUnchanged(SUPPORT_ACTIVE_KEY, fingerprint(raw), encodePayload(map, true));
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 2) continue;
        return;
      }
    }
  }

  async searchMessageableUsers(caller: StoredUserRecord, query: string): Promise<SearchableUser[]> {
    await this.ensureShardedAuth();
    const q = query.trim().toLowerCase();
    const shardKeys = Array.from({ length: VISIBLE_SHARD_COUNT }, (_, i) => `${DIR_VISIBLE_SHARD_PREFIX}${i}`);
    const raws = await this.kv.getMany(shardKeys);
    const out: SearchableUser[] = [];
    for (const r of raws) {
      if (!r) continue;
      const entries = decodePayload<VisibleUserDirectoryEntry[]>(r) || [];
      for (const u of entries) {
        if (u.uid === caller.uid || !u.msg_visible) continue;
        if (q) {
          const hit =
            u.username.toLowerCase().includes(q) ||
            (u.shop_name || '').toLowerCase().includes(q) ||
            (u.town || '').toLowerCase().includes(q);
          if (!hit) continue;
        }
        out.push({
          uid: u.uid,
          username: u.username,
          role: u.role,
          shop_name: u.shop_name,
          county: u.county,
          town: u.town,
          icon: u.icon,
        });
        if (out.length >= 30) return out;
      }
    }
    return out;
  }

  private async registerPeerThread(uidA: string, uidB: string, peerThreadId: string): Promise<void> {
    for (const uid of [uidA, uidB]) {
      const key = PEER_THREADS_PREFIX + uid;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const raw = await this.kv.get(key);
        const list = decodePayload<string[]>(raw) || [];
        if (list.includes(peerThreadId)) break;
        const next = [peerThreadId, ...list].slice(0, 100);
        try {
          await this.kv.saveIfUnchanged(key, fingerprint(raw), encodePayload(next, false));
          break;
        } catch (err) {
          if (err instanceof ConflictError && attempt < 2) continue;
          break;
        }
      }
    }
  }

  private async resolveTargetThread(
    user: StoredUserRecord,
    threadArg?: string | null
  ): Promise<{
    kind: 'support' | 'peer' | 'announcement';
    threadId: string;
    peerName: string;
    otherUid: string | null;
    side: string;
  }> {
    const cleanArg = (threadArg || '').trim();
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
      if (parts.length !== 3) throw new ApiError(400, 'Invalid peer conversation');
      const [, u1, u2] = parts;
      if (user.uid !== u1 && user.uid !== u2) {
        throw new ApiError(403, 'Not allowed');
      }
      const otherUid = user.uid === u1 ? u2 : u1;
      const other = await this.userByUid(otherUid);
      if (!other || other.pending) throw new ApiError(404, 'User not found');

      const canonicalId = makePeerThreadId(u1, u2);
      // Require recipient to be searchable or an active storefront vendor unless an existing thread already exists
      const isVendorRecipient = other.role === 'vendor' || Boolean(other.vendor_profile?.shop_name);
      if (!other.msg_visible && !isVendorRecipient) {
        const existingRaw = await this.kv.get(this.threadKey(canonicalId));
        if (!existingRaw) {
          throw new ApiError(403, 'This user is not accepting direct message requests');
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
      const target = cleanArg ? await this.userByUid(cleanArg) : null;
      if (!target || target.admin || target.pending) throw new ApiError(404, 'Conversation not found');
      return {
        kind: 'support',
        threadId: target.uid,
        peerName: target.username,
        otherUid: target.uid,
        side: 'admin',
      };
    }

    if (cleanArg && cleanArg !== user.uid) {
      throw new ApiError(403, 'Not allowed');
    }
    return {
      kind: 'support',
      threadId: user.uid,
      peerName: 'Maze Support',
      otherUid: null,
      side: 'user',
    };
  }

  private isIncoming(kind: 'support' | 'peer' | 'announcement', side: string, m: ChatMessage): boolean {
    if (kind === 'announcement') {
      return side !== 'admin' && m.from === 'admin';
    }
    if (kind === 'peer') {
      return m.from !== side && m.from !== 'system';
    }
    return side === 'admin' ? m.from === 'user' || m.from === 'system' : m.from === 'admin';
  }

  private async mutateThread(
    threadId: string,
    markUids: string[],
    bumpGlobalAdminMark: boolean,
    change: (doc: { uid: string; thread_id: string; messages: ChatMessage[] }) => boolean
  ) {
    const key = this.threadKey(threadId);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(key);
      const doc = decodePayload<{ uid?: string; thread_id?: string; messages?: ChatMessage[] }>(raw) || {};
      const normalized = {
        uid: doc.uid || threadId,
        thread_id: threadId,
        messages: Array.isArray(doc.messages) ? doc.messages : [],
      };
      if (!change(normalized)) return normalized;
      if (normalized.messages.length > MAX_MSG_THREAD) {
        normalized.messages = normalized.messages.slice(-MAX_MSG_THREAD);
      }
      try {
        await this.kv.saveIfUnchanged(key, fingerprint(raw), encodePayload(normalized, true));
        await Promise.all(markUids.map((uid) => this.kv.bump(MARK_PREFIX + uid)));
        if (bumpGlobalAdminMark) {
          await this.kv.bump(MARK_KEY);
        }
        return normalized;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'The chat is busy. Try again.');
        }
        throw err;
      }
    }
    throw new ApiError(409, 'The chat is busy. Try again.');
  }

  async addSystemMessage(uid: string, body: string): Promise<void> {
    const stamp = nowUtcIso();
    await this.mutateThread(uid, [uid], true, (doc) => {
      doc.messages.push({
        id: `sys${Date.now().toString(36)}${doc.messages.length}`,
        thread_id: uid,
        from: 'system',
        body: body.slice(0, MAX_MSG_BODY),
        created: stamp,
        received: stamp,
        delivered: null,
        read: null,
      });
      return true;
    });
    await this.touchSupportThreadIndex(uid, stamp);
  }

  async sendMessages(
    user: StoredUserRecord,
    threadArg: string | null | undefined,
    items: unknown
  ) {
    const target = await this.resolveTargetThread(user, threadArg);
    if (target.kind === 'announcement' && !user.admin) {
      throw new ApiError(403, 'Only Maze Admin can post announcements');
    }
    if (!Array.isArray(items) || items.length === 0 || items.length > MAX_MSG_BATCH) {
      throw new ApiError(400, `Send between 1 and ${MAX_MSG_BATCH} messages at a time`);
    }

    const clean: Array<Omit<ChatMessage, 'received' | 'delivered' | 'read'>> = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') throw new ApiError(400, 'Invalid message');
      const rec = item as Record<string, unknown>;
      if (typeof rec.id !== 'string' || !MSG_ID_RE.test(rec.id)) {
        throw new ApiError(400, 'Invalid message');
      }
      if (typeof rec.body !== 'string' || rec.body.trim().length < 1 || rec.body.trim().length > MAX_MSG_BODY) {
        throw new ApiError(400, `A message must be 1 to ${MAX_MSG_BODY} characters`);
      }
      const created = typeof rec.created === 'string' ? rec.created.slice(0, 40) : '';
      clean.push({
        id: rec.id,
        thread_id: target.threadId,
        from: target.kind === 'announcement' ? 'admin' : target.side,
        sender_name: user.username,
        ...(user.vendor_profile?.icon ? { sender_icon: user.vendor_profile.icon } : {}),
        sender_role: user.role || (user.admin ? 'admin' : 'consumer'),
        ...(user.vendor_profile?.shop_name ? { sender_shop_name: user.vendor_profile.shop_name } : {}),
        body: rec.body.trim(),
        created,
      });
    }

    const markUids =
      target.kind === 'peer' && target.otherUid
        ? [user.uid, target.otherUid]
        : target.kind === 'announcement'
          ? [user.uid]
          : [target.threadId];

    let addedCount = 0;
    await this.mutateThread(
      target.threadId,
      markUids,
      target.kind === 'support' || target.kind === 'announcement',
      (doc) => {
        const have = new Set(doc.messages.map((m) => m.id));
        const fresh = clean.filter((m) => !have.has(m.id));
        addedCount = fresh.length;
        for (const m of fresh) {
          doc.messages.push({
            ...m,
            received: nowUtcIso(),
            delivered: null,
            read: null,
          });
        }
        return fresh.length > 0;
      }
    );

    if (addedCount > 0 && target.kind === 'announcement') {
      await this.kv.bump(ANNOUNCE_MARK_KEY);
    }

    if (addedCount > 0 && target.kind === 'support') {
      await this.touchSupportThreadIndex(target.threadId, nowUtcIso());
    }

    if (target.kind === 'peer' && target.otherUid) {
      await this.registerPeerThread(user.uid, target.otherUid, target.threadId);
    }

    return { stored: clean.map((m) => m.id), thread_id: target.threadId };
  }

  async getThreadMessages(user: StoredUserRecord, threadArg?: string | null) {
    const target = await this.resolveTargetThread(user, threadArg);
    const stamp = nowUtcIso();
    const markUids =
      target.kind === 'peer' && target.otherUid
        ? [user.uid, target.otherUid]
        : target.kind === 'announcement'
          ? [user.uid]
          : [target.threadId];

    const doc = await this.mutateThread(
      target.threadId,
      markUids,
      target.kind === 'support',
      (d) => {
        let changed = false;
        for (const m of d.messages) {
          if (this.isIncoming(target.kind, target.side, m) && !m.delivered) {
            m.delivered = stamp;
            changed = true;
          }
        }
        return changed;
      }
    );
    const otherUser = target.otherUid ? await this.userByUid(target.otherUid) : null;
    const otherMeta = otherUser
      ? {
          role: (otherUser.role || (otherUser.admin ? 'admin' : 'consumer')) as 'consumer' | 'vendor' | 'admin',
          shop_name: otherUser.vendor_profile?.shop_name || undefined,
          icon: otherUser.vendor_profile?.icon || undefined,
        }
      : target.kind === 'announcement'
        ? {
            role: 'admin' as const,
            icon: 'icon:maze-announcements',
          }
        : {};
    const enrichedMessages = doc.messages.map((m) => {
      if (m.from === user.uid || (target.kind === 'support' && m.from === target.side)) {
        return {
          ...m,
          sender_icon: m.sender_icon || user.vendor_profile?.icon,
          sender_role: m.sender_role || (user.role || (user.admin ? 'admin' : 'consumer')),
          sender_shop_name: m.sender_shop_name || user.vendor_profile?.shop_name,
        };
      }
      if (target.kind === 'peer' && otherUser && m.from === otherUser.uid) {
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
    return {
      uid: target.threadId,
      thread_id: target.threadId,
      username: target.peerName,
      kind: target.kind,
      readonly: target.kind === 'announcement' ? !user.admin : false,
      ...otherMeta,
      messages: enrichedMessages,
    };
  }

  async markThreadRead(user: StoredUserRecord, threadArg?: string | null) {
    const target = await this.resolveTargetThread(user, threadArg);
    const stamp = nowUtcIso();
    if (target.kind === 'announcement') {
      const prevRaw = await this.kv.get(ANNOUNCE_READ_PREFIX + user.uid);
      const prevCursor = prevRaw ? prevRaw.trim() : '';
      let count = 0;
      await this.mutateThread(
        target.threadId,
        [user.uid],
        false,
        (d) => {
          let changed = false;
          for (const m of d.messages) {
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
          return changed;
        }
      );
      await this.kv.setEx(ANNOUNCE_READ_PREFIX + user.uid, stamp, 86_400 * 365);
      await this.kv.bump(MARK_PREFIX + user.uid);
      return { read: count };
    }

    const markUids =
      target.kind === 'peer' && target.otherUid
        ? [user.uid, target.otherUid]
        : [target.threadId];
    let count = 0;
    await this.mutateThread(
      target.threadId,
      markUids,
      target.kind === 'support',
      (d) => {
        for (const m of d.messages) {
          if (this.isIncoming(target.kind, target.side, m) && !m.read) {
            m.delivered = m.delivered || stamp;
            m.read = stamp;
            count += 1;
          }
        }
        return count > 0;
      }
    );
    return { read: count };
  }

  async listChatThreads(user: StoredUserRecord): Promise<ChatThreadSummary[]> {
    await this.ensureShardedAuth();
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

    // App-wide Maze Announcements group (visible to everyone; admin-only write)
    const [annRaw, annReadRaw] = await this.kv.getMany([
      this.threadKey(ANNOUNCEMENTS_THREAD_ID),
      ANNOUNCE_READ_PREFIX + user.uid,
    ]);
    const annParsed = decodePayload<{ messages?: ChatMessage[] }>(annRaw) || {};
    const annMsgs = annParsed.messages || [];
    const annLast = annMsgs.length ? annMsgs[annMsgs.length - 1] : null;
    const annCursor = annReadRaw ? annReadRaw.trim() : '';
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
      const supMapRaw = await this.kv.get(SUPPORT_ACTIVE_KEY);
      const supMap = decodePayload<Record<string, string>>(supMapRaw) || {};
      const activeSupportUids = Object.entries(supMap)
        .sort((a, b) => b[1].localeCompare(a[1]))
        .slice(0, SUPPORT_THREAD_LIMIT)
        .map(([uid]) => uid);
      if (activeSupportUids.length > 0) {
        const [userMap, raws] = await Promise.all([
          this.usersByUids(activeSupportUids),
          this.kv.getMany(activeSupportUids.map((uid) => this.threadKey(uid))),
        ]);
        activeSupportUids.forEach((uid, idx) => {
          const u = userMap.get(uid);
          if (!u || u.admin || u.pending) return;
          const parsed = decodePayload<{ messages?: ChatMessage[] }>(raws[idx]) || {};
          const msgs = parsed.messages || [];
          if (msgs.length === 0) return;
          const last = msgs[msgs.length - 1];
          const unread = msgs.filter((m) => this.isIncoming('support', 'admin', m) && !m.read).length;
          threads.push({
            uid: u.uid,
            thread_id: u.uid,
            username: u.username,
            kind: 'support',
            role: (u.role || 'consumer') as 'consumer' | 'vendor' | 'admin',
            shop_name: u.vendor_profile?.shop_name || undefined,
            icon: u.vendor_profile?.icon || undefined,
            unread,
            last: toLastSummary(last),
          });
        });
      }
    } else {
      const rawSup = await this.kv.get(this.threadKey(user.uid));
      const supParsed = decodePayload<{ messages?: ChatMessage[] }>(rawSup) || {};
      const supMsgs = supParsed.messages || [];
      const supLast = supMsgs.length ? supMsgs[supMsgs.length - 1] : null;
      threads.push({
        uid: user.uid,
        thread_id: user.uid,
        username: 'Maze Support',
        kind: 'support',
        role: 'admin',
        subtitle: 'Direct help & account support',
        icon: 'icon:maze-support',
        unread: supMsgs.filter((m) => this.isIncoming('support', 'user', m) && !m.read).length,
        last: toLastSummary(supLast),
      });
    }

    // Peer threads
    const peerIdsRaw = await this.kv.get(PEER_THREADS_PREFIX + user.uid);
    const peerIds = decodePayload<string[]>(peerIdsRaw) || [];
    if (peerIds.length > 0) {
      const otherUids = peerIds
        .map((pid) => {
          const parts = pid.split(':');
          return parts.length === 3 ? (parts[1] === user.uid ? parts[2] : parts[1]) : '';
        })
        .filter(Boolean);
      const [otherUsersMap, peerRaws] = await Promise.all([
        this.usersByUids(otherUids),
        this.kv.getMany(peerIds.map((pid) => this.threadKey(pid))),
      ]);
      peerIds.forEach((pid, idx) => {
        const parts = pid.split(':');
        if (parts.length !== 3) return;
        const otherUid = parts[1] === user.uid ? parts[2] : parts[1];
        const otherUser = otherUsersMap.get(otherUid);
        const parsed = decodePayload<{ messages?: ChatMessage[] }>(peerRaws[idx]) || {};
        const msgs = parsed.messages || [];
        const last = msgs.length ? msgs[msgs.length - 1] : null;
        const unread = msgs.filter((m) => this.isIncoming('peer', user.uid, m) && !m.read).length;
        threads.push({
          uid: pid,
          thread_id: pid,
          username: otherUser?.username || 'Deleted Member',
          kind: 'peer',
          role: otherUser ? (otherUser.role || (otherUser.admin ? 'admin' : 'consumer')) : undefined,
          shop_name: otherUser?.vendor_profile?.shop_name || undefined,
          icon: otherUser?.vendor_profile?.icon || undefined,
          unread,
          last: toLastSummary(last),
        });
      });
    }

    return threads.sort((a, b) => {
      if (a.kind === 'announcement' && b.kind !== 'announcement') return -1;
      if (b.kind === 'announcement' && a.kind !== 'announcement') return 1;
      if (a.last && b.last) return (b.last.received || '').localeCompare(a.last.received || '');
      if (a.last && !b.last) return -1;
      if (!a.last && b.last) return 1;
      return a.username.toLowerCase().localeCompare(b.username.toLowerCase());
    });
  }

  async getMessageMark(user: StoredUserRecord): Promise<string> {
    if (user.admin) {
      const [g, u, a] = await this.kv.getMany([MARK_KEY, MARK_PREFIX + user.uid, ANNOUNCE_MARK_KEY]);
      return `${g || '0'}:${u || '0'}:${a || '0'}`;
    }
    const [u, a] = await this.kv.getMany([MARK_PREFIX + user.uid, ANNOUNCE_MARK_KEY]);
    return `${u || '0'}:${a || '0'}`;
  }

  // ---------- Event <-> POS Ticket SKU Sync Helpers ----------
  private async upsertEventTicketSku(event: LocalEvent): Promise<string | undefined> {
    const totalSeats = Math.max(0, Number(event.total_seats || 0));
    const entryFee = Math.max(0, Number(event.entry_fee_kes || 0));
    if (totalSeats <= 0 && entryFee <= 0 && !event.linked_sku_id) {
      return undefined;
    }
    const stamp = nowUtcIso();
    const targetSkuId =
      event.linked_sku_id || `evt_sku_${event.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const sold = Math.max(0, Number(event.tickets_sold || 0));

    const result = await this.mutateVendorState(event.owner_uid, (doc) => {
      const idx = doc.skus.findIndex(
        (s) => s.id === targetSkuId || s.linked_event_id === event.id
      );
      const existing = idx >= 0 ? doc.skus[idx] : undefined;
      const unitsRemaining =
        totalSeats > 0
          ? Math.max(0, totalSeats - sold)
          : Math.max(0, existing?.units_remaining ?? 100);
      const baseTitle = event.title.trim();
      const ticketName = /ticket|pass|entry/i.test(baseTitle)
        ? baseTitle.slice(0, 100)
        : `${baseTitle} Ticket`.slice(0, 100);
      const sku: VendorSku = {
        ...(existing || {}),
        id: existing?.id || targetSkuId,
        sku_code: existing?.sku_code || `EVT-${event.id.slice(-6).toUpperCase()}`,
        name: ticketName,
        category: 'Events & Planners',
        unit: existing?.unit || 'ticket',
        specs: `${event.event_date} ${event.event_time} · ${event.venue}, ${event.county}`.slice(0, 280),
        cost_price: existing?.cost_price ?? 0,
        sell_price: entryFee,
        units_remaining: unitsRemaining,
        initial_stock: totalSeats > 0 ? totalSeats : existing?.initial_stock ?? unitsRemaining,
        reorder_level: existing?.reorder_level ?? Math.min(10, Math.max(1, Math.round((totalSeats || 20) * 0.1))),
        published: existing?.published ?? true,
        linked_event_id: event.id,
        updated: stamp,
      };
      if (idx >= 0) {
        doc.skus[idx] = sku;
      } else {
        doc.skus.unshift(sku);
      }
      return { changed: true, result: { skuId: sku.id, skus: doc.skus } };
    });

    const owner = await this.userByUid(event.owner_uid);
    if (owner) {
      await this.rebuildPublicVendorListings(owner, result.skus).catch(() => undefined);
    }
    return result.skuId;
  }

  private async syncLoggedEventTicketsToVendorState(
    event: LocalEvent,
    deltaSold: number
  ): Promise<string | undefined> {
    const skuId = await this.upsertEventTicketSku(event);
    if (!skuId || deltaSold <= 0) return skuId;

    const stamp = nowUtcIso();
    const today = todayIso();
    await this.mutateVendorState(event.owner_uid, (doc) => {
      const sku = doc.skus.find((s) => s.id === skuId || s.linked_event_id === event.id);
      if (!sku) return { changed: false, result: null };
      const unitPrice = Math.max(0, Number(event.entry_fee_kes ?? sku.sell_price ?? 0));
      const total = roundHalfUp2(deltaSold * unitPrice);
      const receiptId = `rcpt_evt_${crypto.randomBytes(4).toString('hex')}`;
      doc.sales.unshift({
        id: crypto.randomBytes(5).toString('hex'),
        receipt_id: receiptId,
        receipt_no: `EVT-${today.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        sku_id: sku.id,
        sku_name: sku.name,
        qty: deltaSold,
        unit_price: unitPrice,
        cost_price: sku.cost_price || 0,
        total,
        profit: roundHalfUp2(total - deltaSold * (sku.cost_price || 0)),
        channel: 'manual',
        date: today,
        note: `Event Ticket Log (${event.title})`.slice(0, 160),
        payment_method: 'cash',
        cash_amount: total,
        paid: true,
        rcpt_ty_cd: 'S',
      });
      sku.updated = stamp;
      return { changed: true, result: null };
    });
    return skuId;
  }

  private async applyEventTicketDeltas(
    ownerUid: string,
    deltas: Map<string, number>,
    isAdmin = false
  ): Promise<void> {
    if (deltas.size === 0) return;
    const stamp = nowUtcIso();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(EVENTS_KEY);
      const list = decodePayload<LocalEvent[]>(raw) || [];
      let changed = false;
      const next = list.map((ev) => {
        const delta = deltas.get(ev.id);
        if (!delta) return ev;
        if (ev.owner_uid !== ownerUid && !isAdmin) return ev;
        const seats = Math.max(0, Number(ev.total_seats || 0));
        const curSold = Math.max(0, Number(ev.tickets_sold || 0));
        let nextSold = Math.round(curSold + delta);
        if (nextSold < 0) nextSold = 0;
        if (seats > 0 && nextSold > seats) nextSold = seats;
        if (nextSold === curSold) return ev;
        changed = true;
        return { ...ev, tickets_sold: nextSold, updated: stamp };
      });
      if (!changed) return;
      try {
        await this.kv.saveIfUnchanged(EVENTS_KEY, fingerprint(raw), encodePayload(next, true));
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        return;
      }
    }
  }

  // ---------- Multi-Tenant Per-Shop Daraja STK Push & M-Pesa QR ----------
  private async darajaKekSecret(): Promise<string> {
    const kvKey = `${KEY_PREFIX}sys:daraja_kek`;
    return resolveSecretWithKvFallback({
      chain: [
        { name: 'DARAJA_KEK_SECRET', value: process.env.DARAJA_KEK_SECRET },
        { name: 'ETIMS_KEK_SECRET', value: process.env.ETIMS_KEK_SECRET },
      ],
      missingLabel: 'DARAJA_KEK_SECRET',
      readExisting: () => this.kv.get(kvKey),
      generateAndStore: async () => {
        const generated = crypto.randomBytes(32).toString('hex');
        await this.kv.set(kvKey, generated);
        return (await this.kv.get(kvKey)) || generated;
      },
    });
  }

  async getMerchantDarajaConfig(
    user: StoredUserRecord,
    baseUrl?: string
  ): Promise<MerchantDarajaConfig> {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const state = await this.loadVendorState(user.uid);
    const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, await this.darajaKekSecret(), {
      requireExplicitKek: isStrictSecretsEnvironment(),
    });
    return sanitizePublicDarajaConfig(
      state.daraja_config ||
        (user.vendor_profile?.mpesa_till_or_paybill
          ? { shortcode: user.vendor_profile.mpesa_till_or_paybill, shortcode_type: 'till' }
          : null),
      secrets,
      baseUrl
    );
  }

  async saveMerchantDarajaConfig(
    user: StoredUserRecord,
    payload: Record<string, unknown>,
    baseUrl?: string
  ): Promise<MerchantDarajaConfig> {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const env = sanitizeDarajaEnv(payload.env);
    const shortcodeType = sanitizeShortcodeType(payload.shortcode_type);
    const shortcode = String(payload.shortcode || '').trim().slice(0, 24);
    const storeShortcode = String(payload.store_shortcode || '').trim().slice(0, 24);
    const acctPrefix = String(payload.account_reference_prefix || '').trim().slice(0, 24);
    const clearCreds = payload.clear_credentials === true;
    const rawQrImg =
      payload.static_qr_image_url !== undefined
        ? sanitizeProductPhotoDataUrl(payload.static_qr_image_url)
        : undefined;
    const enabled = payload.enabled !== false;
    const stamp = nowUtcIso();
    const kek = await this.darajaKekSecret();

    const strictSecrets = isStrictSecretsEnvironment();
    let retiredDarajaHandle = '';
    const saved = await this.mutateVendorState(user.uid, (doc) => {
      const existingSecrets = clearCreds
        ? null
        : decryptDarajaSecrets(doc.daraja_secrets_enc, kek, {
            requireExplicitKek: strictSecrets,
          });
      if (!clearCreds && String(doc.daraja_secrets_enc || '').trim() && existingSecrets === null) {
        throw new ApiError(
          409,
          'Stored M-Pesa Daraja credentials could not be decrypted with the current security key. Pass clear_credentials: true to replace them.',
          'CREDENTIALS_DECRYPT_FAILED'
        );
      }
      const nextConsumerKey =
        typeof payload.consumer_key === 'string' && payload.consumer_key.trim()
          ? payload.consumer_key.trim()
          : clearCreds ? '' : existingSecrets?.consumer_key || '';
      const nextConsumerSecret =
        typeof payload.consumer_secret === 'string' && payload.consumer_secret.trim()
          ? payload.consumer_secret.trim()
          : clearCreds ? '' : existingSecrets?.consumer_secret || '';
      const nextPasskey =
        typeof payload.passkey === 'string' && payload.passkey.trim()
          ? payload.passkey.trim()
          : clearCreds ? '' : existingSecrets?.passkey || '';

      const mergedSecrets = {
        consumer_key: nextConsumerKey,
        consumer_secret: nextConsumerSecret,
        passkey: nextPasskey,
      };
      const enc = encryptDarajaSecrets(mergedSecrets, kek, {
        requireExplicitKek: strictSecrets,
      });
      const webhookToken =
        doc.daraja_config?.webhook_token || crypto.randomBytes(16).toString('hex');
      const nextAuthMode = sanitizeWebhookAuthMode(payload.auth_mode);
      const staticQrImg =
        payload.static_qr_image_url === ''
          ? undefined
          : rawQrImg !== undefined
            ? rawQrImg
            : doc.daraja_config?.static_qr_image_url;

      const publicCfg = sanitizePublicDarajaConfig(
        {
          enabled,
          env,
          shortcode_type: shortcodeType,
          shortcode,
          store_shortcode: storeShortcode,
          account_reference_prefix: acctPrefix,
          webhook_token: webhookToken,
          auth_mode: nextAuthMode,
          webhook_handle: doc.daraja_config?.webhook_handle,
          webhook_token_rotated_at: doc.daraja_config?.webhook_token_rotated_at,
          static_qr_image_url: staticQrImg,
          updated: stamp,
        },
        mergedSecrets,
        baseUrl
      );

      retiredDarajaHandle = String(doc.daraja_config?.webhook_handle || '').trim();
      doc.daraja_config = publicCfg;
      doc.daraja_secrets_enc = enc || null;
      return {
        changed: true,
        result: { config: publicCfg, webhookToken },
      };
    });

    // F-07: 90-day TTL (refreshed on activity); hmac mode maps the non-secret handle.
    if (saved.webhookToken && saved.config.auth_mode !== 'hmac') {
      await this.kv.setEx(DARAJA_WH_PREFIX + saved.webhookToken, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
    }
    const darajaHandle = saved.config.webhook_handle || '';
    if (saved.config.auth_mode === 'hmac' && darajaHandle) {
      await this.kv.setEx(
        DARAJA_WH_HANDLE_PREFIX + darajaHandle,
        user.uid,
        WEBHOOK_TOKEN_TTL_SECONDS
      );
    } else if (retiredDarajaHandle) {
      await this.kv.delete(DARAJA_WH_HANDLE_PREFIX + retiredDarajaHandle).catch(() => undefined);
    }
    if (saved.config.auth_mode === 'hmac' && saved.webhookToken) {
      // hmac mode: the token must never authenticate a URL
      await this.kv.delete(DARAJA_WH_PREFIX + saved.webhookToken).catch(() => undefined);
    }

    if (shortcode && user.vendor_profile && user.vendor_profile.mpesa_till_or_paybill !== shortcode) {
      await this.mutateUserRecord(user.uid, (target) => {
        if (target.vendor_profile) {
          target.vendor_profile = { ...target.vendor_profile, mpesa_till_or_paybill: shortcode };
          return { changed: true, result: undefined };
        }
        return { changed: false, result: undefined };
      }).catch(() => undefined);
    }

    return saved.config;
  }

  async initiateShopPosStkPush(
    user: StoredUserRecord,
    payload: Record<string, unknown>,
    baseUrl?: string
  ) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const ent = await this.computeUserEntitlements(user);
    if (!ent.feature_gates.daraja_stk_push) {
      throw new ApiError(
        402,
        'Direct M-Pesa Daraja STK Push requires the Growth plan or higher. Use Simple Till/Paybill QR or manage your plan on Maze Web.',
        'quota_exceeded'
      );
    }
    const phone = normalizeKenyaPhone(String(payload.phone || ''));
    if (!phone) {
      throw new ApiError(400, 'Enter a valid Safaricom M-Pesa phone number (e.g. 0712345678)');
    }
    const amount = Math.round(Number(payload.amount || 0));
    if (!Number.isFinite(amount) || amount < 1 || amount > 500_000) {
      throw new ApiError(400, 'Enter a valid M-Pesa STK amount (KES 1 to 500,000)');
    }

    const state = await this.loadVendorState(user.uid);
    const cfg = sanitizePublicDarajaConfig(
      state.daraja_config,
      null,
      baseUrl
    );
    const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, await this.darajaKekSecret(), {
      requireExplicitKek: isStrictSecretsEnvironment(),
    });
    if (
      !cfg.shortcode ||
      !secrets?.consumer_key ||
      !secrets?.consumer_secret ||
      !secrets?.passkey
    ) {
      throw new ApiError(
        400,
        'Configure your shop Daraja API credentials first (More -> M-Pesa Daraja Setup) or use Simple Till/Paybill QR.',
        'shop_daraja_not_configured'
      );
    }

    let webhookToken = cfg.webhook_token || '';
    if (!webhookToken) {
      webhookToken = crypto.randomBytes(16).toString('hex');
      await this.mutateVendorState(user.uid, (doc) => {
        if (!doc.daraja_config) return { changed: false, result: null };
        doc.daraja_config.webhook_token = webhookToken;
        return { changed: true, result: null };
      });
    }
    // F-07: Safaricom Daraja cannot attach HMAC signature headers to its
    // callbacks, so direct STK push only works in token callback mode.
    if (sanitizeWebhookAuthMode(cfg.auth_mode) === 'hmac') {
      throw new ApiError(
        400,
        'Direct Daraja STK push requires token callback mode because Safaricom cannot attach HMAC signature headers. Switch auth_mode back to "token" (or rotate the webhook token) and try again.',
        'webhook_hmac_mode_incompatible'
      );
    }
    await this.kv.setEx(DARAJA_WH_PREFIX + webhookToken, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);

    const baseCallbackUrl =
      cfg.callback_url && /^https?:\/\//i.test(cfg.callback_url)
        ? cfg.callback_url
        : baseUrl
          ? `${baseUrl.replace(/\/+$/, '')}/api/mpesa/shop-callback/${webhookToken}`
          : (process.env.MPESA_CALLBACK_URL || '').trim();

    if (!baseCallbackUrl || !/^https?:\/\//i.test(baseCallbackUrl)) {
      throw new ApiError(400, 'Public HTTPS callback URL is required for Daraja STK Push');
    }

    const cbToken = generateCallbackToken();
    const cbHash = hashCallbackToken(cbToken);
    const callbackUrl = appendCallbackTokenToUrl(baseCallbackUrl, cbToken);

    const refPrefix = cfg.account_reference_prefix || user.vendor_profile?.shop_name || 'ShopPOS';
    const reference = String(payload.reference || `${refPrefix}-${Date.now().toString().slice(-4)}`)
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
        transactionDesc: `${user.vendor_profile?.shop_name || 'Shop'} POS`.slice(0, 20),
      });
    } catch (err) {
      throw new ApiError(
        502,
        err instanceof Error ? err.message : 'Safaricom Daraja STK Push request failed'
      );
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
      created: stamp,
      updated: stamp,
      callback_token_hash: cbHash,
    };

    await this.mutateVendorState(user.uid, (doc) => {
      doc.pos_stk_attempts = [attempt, ...(doc.pos_stk_attempts || [])].slice(0, 100);
      return { changed: true, result: null };
    });

    return {
      ok: true,
      attempt: omitCallbackTokenHash(attempt),
      customer_message: stkRes.customerMessage || 'Customer prompted to enter M-Pesa PIN.',
    };
  }

  async getShopPosStkStatus(user: StoredUserRecord, checkoutRequestId: string) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const cleanId = String(checkoutRequestId || '').trim();
    if (!cleanId) throw new ApiError(400, 'Missing CheckoutRequestID');

    const state = await this.loadVendorState(user.uid);
    const attempt = (state.pos_stk_attempts || []).find((a) => a.checkout_request_id === cleanId);
    if (attempt) {
      if (attempt.status === 'pending') {
        const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, await this.darajaKekSecret(), {
          requireExplicitKek: isStrictSecretsEnvironment(),
        });
        if (state.daraja_config?.shortcode && secrets?.consumer_key && secrets?.consumer_secret && secrets?.passkey) {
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
            const nextStatus = queried.resultCode === 0 ? ('completed' as const) : ('failed' as const);
            const stamp = nowUtcIso();
            const updated = await this.mutateVendorState(user.uid, (doc) => {
              const target = (doc.pos_stk_attempts || []).find((a) => a.checkout_request_id === cleanId);
              if (!target || target.status !== 'pending') {
                return { changed: false, result: target || attempt };
              }
              target.status = nextStatus;
              target.result_code = queried.resultCode;
              target.result_desc = queried.resultDesc;
              target.updated = stamp;
              return { changed: true, result: { ...target } };
            });
            return { ok: true, attempt: omitCallbackTokenHash(updated) };
          }
        }
      }

      return { ok: true, attempt: omitCallbackTokenHash(attempt) };
    }

    const orders = decodePayload<MarketplaceOrder[]>(await this.kv.get(MARKETPLACE_ORDERS_KEY)) || [];
    let ord = orders.find((o) => o.business_id === user.uid && o.vendor_mpesa_ref === cleanId);
    if (!ord) throw new ApiError(404, 'Checkout request not found for this shop');

    const isOrdPending =
      ord.payment_status === 'STK_PENDING_VENDOR_DIRECT' ||
      ord.payment_status === 'PENDING_VENDOR_DIRECT';
    if (isOrdPending) {
      const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, await this.darajaKekSecret(), {
        requireExplicitKek: isStrictSecretsEnvironment(),
      });
      if (state.daraja_config?.shortcode && secrets?.consumer_key && secrets?.consumer_secret && secrets?.passkey) {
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
          const nextPaymentStatus: MarketplaceOrder['payment_status'] =
            queried.resultCode === 0 ? 'PAID_VENDOR_DIRECT' : 'FAILED_VENDOR_DIRECT';
          const stamp = nowUtcIso();
          for (let attemptIdx = 0; attemptIdx < 4; attemptIdx += 1) {
            const rawOrd = await this.kv.get(MARKETPLACE_ORDERS_KEY);
            const curList = decodePayload<MarketplaceOrder[]>(rawOrd) || [];
            const idx = curList.findIndex(
              (o) => o.id === ord!.id && o.business_id === user.uid
            );
            if (idx < 0) break;
            const curOrd = curList[idx];
            if (
              curOrd.payment_status !== 'STK_PENDING_VENDOR_DIRECT' &&
              curOrd.payment_status !== 'PENDING_VENDOR_DIRECT'
            ) {
              ord = curOrd;
              break;
            }
            curList[idx] = { ...curOrd, payment_status: nextPaymentStatus, updated_at: stamp };
            try {
              await this.kv.saveIfUnchanged(
                MARKETPLACE_ORDERS_KEY,
                fingerprint(rawOrd),
                encodePayload(curList, true)
              );
              ord = curList[idx];
              break;
            } catch (err) {
              if (err instanceof ConflictError && attemptIdx < 3) continue;
              throw err;
            }
          }
        }
      }
    }

    const mappedStatus =
      ord.payment_status === 'PAID_VENDOR_DIRECT' || ord.payment_status === 'PAID_TO_VENDOR'
        ? 'completed'
        : ord.payment_status === 'FAILED_VENDOR_DIRECT'
          ? 'failed'
          : 'pending';
    return {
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
    };
  }

  async handleTenantDarajaCallback(
    webhookToken: string,
    body: Record<string, unknown>,
    callbackToken?: string | null,
    webhookAuth?: { rawBody?: string; timestamp?: string | null; signature?: string | null }
  ) {
    const cleanToken = String(webhookToken || '').trim();
    if (!/^[a-f0-9]{16,64}$/i.test(cleanToken)) return { ResultCode: 0, ResultDesc: 'Accepted' };
    // F-07: path segment is the (legacy) secret token or the HMAC-mode handle.
    let merchantUid = await this.kv.get(DARAJA_WH_PREFIX + cleanToken);
    if (!merchantUid) {
      merchantUid = await this.kv.get(DARAJA_WH_HANDLE_PREFIX + cleanToken);
    }
    if (!merchantUid) return { ResultCode: 0, ResultDesc: 'Accepted' };

    // F-07: HMAC signature gate (mandatory in hmac mode; opt-in otherwise).
    const whState = await this.loadVendorState(merchantUid);
    if (
      sanitizeWebhookAuthMode(whState.daraja_config?.auth_mode) === 'hmac' ||
      hasWebhookSignatureHeaders(webhookAuth?.timestamp || null, webhookAuth?.signature || null)
    ) {
      const sigOk = await verifyWebhookSignature({
        secret: String(whState.daraja_config?.webhook_token || ''),
        timestampHeader: webhookAuth?.timestamp || null,
        signatureHeader: webhookAuth?.signature || null,
        rawBody: String(webhookAuth?.rawBody ?? ''),
      });
      if (!sigOk) {
        throw new ApiError(401, 'Invalid webhook signature', 'invalid_webhook_signature');
      }
    }

    const parsed = parseStkCallbackPayload(body);
    const checkoutId = parsed.checkoutRequestId;
    const stamp = nowUtcIso();

    if (checkoutId) {
      const state = await this.loadVendorState(merchantUid);
      const attempt = (state.pos_stk_attempts || []).find(
        (a) => a.checkout_request_id === checkoutId && a.owner_uid === merchantUid
      );
      const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, await this.darajaKekSecret(), {
        requireExplicitKek: isStrictSecretsEnvironment(),
      });
      const canQueryTenant = Boolean(
        state.daraja_config?.shortcode &&
          secrets?.consumer_key &&
          secrets?.consumer_secret &&
          secrets?.passkey
      );

      if (attempt) {
        if (attempt.status !== 'pending') {
          return { ResultCode: 0, ResultDesc: 'Accepted' };
        }
        if (
          attempt.callback_token_hash &&
          !verifyCallbackToken(callbackToken, attempt.callback_token_hash)
        ) {
          return { ResultCode: 0, ResultDesc: 'Accepted' };
        }
        if (!doesStkCallbackAmountMatch(parsed, attempt.amount)) {
          return { ResultCode: 0, ResultDesc: 'Accepted' };
        }
        if (!canQueryTenant) {
          return { ResultCode: 0, ResultDesc: 'Accepted' };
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
          return { ResultCode: 0, ResultDesc: 'Accepted' };
        }

        await this.mutateVendorState(merchantUid, (doc) => {
          const target = (doc.pos_stk_attempts || []).find(
            (a) => a.checkout_request_id === checkoutId && a.owner_uid === merchantUid
          );
          if (!target || target.status !== 'pending') {
            return { changed: false, result: null };
          }
          target.status = queried.resultCode === 0 ? 'completed' : 'failed';
          target.result_code = queried.resultCode;
          target.result_desc = String(queried.resultDesc || parsed.resultDesc || '').slice(0, 200);
          if (queried.resultCode === 0 && parsed.mpesaReceipt) {
            target.mpesa_receipt = parsed.mpesaReceipt;
          }
          target.updated = stamp;
          return { changed: true, result: null };
        });
        return { ResultCode: 0, ResultDesc: 'Accepted' };
      }

      const orders = decodePayload<MarketplaceOrder[]>(await this.kv.get(MARKETPLACE_ORDERS_KEY)) || [];
      const ord = orders.find((o) => o.business_id === merchantUid && o.vendor_mpesa_ref === checkoutId);
      if (ord) {
        const isOrdPending =
          ord.payment_status === 'STK_PENDING_VENDOR_DIRECT' ||
          ord.payment_status === 'PENDING_VENDOR_DIRECT';
        if (!isOrdPending) {
          return { ResultCode: 0, ResultDesc: 'Accepted' };
        }
        if (ord.callback_token_hash && !verifyCallbackToken(callbackToken, ord.callback_token_hash)) {
          return { ResultCode: 0, ResultDesc: 'Accepted' };
        }
        if (!doesStkCallbackAmountMatch(parsed, ord.total_kes)) {
          return { ResultCode: 0, ResultDesc: 'Accepted' };
        }
        if (!canQueryTenant) {
          return { ResultCode: 0, ResultDesc: 'Accepted' };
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
          return { ResultCode: 0, ResultDesc: 'Accepted' };
        }
        const nextPaymentStatus: MarketplaceOrder['payment_status'] =
          queried.resultCode === 0 ? 'PAID_VENDOR_DIRECT' : 'FAILED_VENDOR_DIRECT';
        for (let attemptIdx = 0; attemptIdx < 4; attemptIdx += 1) {
          const rawOrd = await this.kv.get(MARKETPLACE_ORDERS_KEY);
          const curList = decodePayload<MarketplaceOrder[]>(rawOrd) || [];
          const idx = curList.findIndex(
            (o) => o.id === ord.id && o.business_id === merchantUid
          );
          if (idx < 0) break;
          const curOrd = curList[idx];
          if (
            curOrd.payment_status !== 'STK_PENDING_VENDOR_DIRECT' &&
            curOrd.payment_status !== 'PENDING_VENDOR_DIRECT'
          ) {
            break;
          }
          curList[idx] = { ...curOrd, payment_status: nextPaymentStatus, updated_at: stamp };
          try {
            await this.kv.saveIfUnchanged(
              MARKETPLACE_ORDERS_KEY,
              fingerprint(rawOrd),
              encodePayload(curList, true)
            );
            break;
          } catch (err) {
            if (err instanceof ConflictError && attemptIdx < 3) continue;
            throw err;
          }
        }
      }
      return { ResultCode: 0, ResultDesc: 'Accepted' };
    }

    // Daraja C2B Confirmation / Validation payload handling (isolated strictly to merchantUid)
    const c2bTx = parseDarajaC2bWebhook(body, stamp);
    if (c2bTx) {
      await this.mutateVendorState(merchantUid, (doc) => {
        const pool = [...(doc.mpesa_c2b_pool || [])];
        if (pool.some((x) => x.trans_id === c2bTx.trans_id)) {
          return { changed: false, result: null };
        }
        const alreadyRecorded = doc.sales.find(
          (s) =>
            s.rcpt_ty_cd !== 'R' &&
            ((s.payment_reference || '').toUpperCase() === c2bTx.trans_id ||
              (s.c2b_trans_id || '').toUpperCase() === c2bTx.trans_id)
        );
        if (alreadyRecorded) {
          c2bTx.status = 'CLAIMED';
          c2bTx.claimed_receipt_id = alreadyRecorded.receipt_id;
          c2bTx.claimed_sale_id = alreadyRecorded.id;
        }
        doc.mpesa_c2b_pool = [c2bTx, ...pool].slice(0, 100);
        return { changed: true, result: null };
      });
    }

    return { ResultCode: 0, ResultDesc: 'Accepted' };
  }

  async getShopUnclaimedMpesaC2b(user: StoredUserRecord, includeClaimed = false) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const state = await this.loadVendorState(user.uid);
    const pool = state.mpesa_c2b_pool || [];
    const transactions = includeClaimed ? pool.slice(0, 50) : pool.filter((x) => x.status === 'UNCLAIMED').slice(0, 40);
    return { transactions };
  }

  async simulateSandboxC2bPayment(user: StoredUserRecord, payload: Record<string, unknown>) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const state = await this.loadVendorState(user.uid);
    if (classifyRuntimeEnvironment().isProduction || state.daraja_config?.env === 'production') {
      throw new ApiError(403, 'C2B sandbox simulation is disabled in Production mode.');
    }
    const amount = Math.round(Number(payload.amount || 0) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new ApiError(400, 'Enter a positive KES amount');
    }
    const transId =
      String(payload.trans_id || `SIM${crypto.randomBytes(4).toString('hex').toUpperCase()}`).slice(0, 14);
    const billRef = String(payload.bill_ref || '').trim().slice(0, 40);
    const payerName = String(payload.payer_name || 'Walk-in Test Customer').trim().slice(0, 60);
    const shortCode = state.daraja_config?.shortcode || user.vendor_profile?.mpesa_till_or_paybill || '174379';
    const tx = parseDarajaC2bWebhook(
      {
        TransID: transId,
        TransAmount: amount,
        BusinessShortCode: shortCode,
        BillRefNumber: billRef,
        FirstName: payerName,
        MSISDN: '254712345678',
      },
      nowUtcIso()
    );
    if (!tx) throw new ApiError(400, 'Invalid simulation payload');
    const saved = await this.mutateVendorState(user.uid, (doc) => {
      const pool = [...(doc.mpesa_c2b_pool || [])];
      if (!pool.some((x) => x.trans_id === tx.trans_id)) {
        doc.mpesa_c2b_pool = [tx, ...pool].slice(0, 100);
        return { changed: true, result: tx };
      }
      return { changed: false, result: tx };
    });
    return { ok: true, transaction: saved };
  }

  async getShopZReport(user: StoredUserRecord, startIso?: string, endIso?: string) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const state = await this.loadVendorState(user.uid);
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
    const shift = summarizeShiftPayments(filteredSales);
    const summary = summarizeBusiness(state.skus, filteredRestocks, filteredSales, new Date(), {
      etimsConfig: cfg,
    });
    return {
      ok: true,
      start: startIso || null,
      end: endIso || null,
      shift,
      summary,
      unclaimed_c2b_count: (state.mpesa_c2b_pool || []).filter((x) => x.status === 'UNCLAIMED').length,
    };
  }

  async generateShopPosMpesaQr(
    user: StoredUserRecord,
    payload: Record<string, unknown>
  ): Promise<MerchantQrResult> {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const state = await this.loadVendorState(user.uid);
    const shortcode =
      String(payload.shortcode || '').trim() ||
      state.daraja_config?.shortcode ||
      user.vendor_profile?.mpesa_till_or_paybill ||
      '';
    if (!shortcode) {
      throw new ApiError(
        400,
        'Enter your M-Pesa Till, Paybill, or Pochi number in M-Pesa Setup before generating a payment QR.'
      );
    }
    const shortcodeType: DarajaShortcodeType = payload.shortcode_type
      ? sanitizeShortcodeType(payload.shortcode_type)
      : state.daraja_config?.shortcode_type || 'till';
    const env: DarajaEnv = state.daraja_config?.env || 'sandbox';
    const secrets = decryptDarajaSecrets(state.daraja_secrets_enc, await this.darajaKekSecret(), {
      requireExplicitKek: isStrictSecretsEnvironment(),
    });
    const shopName = user.vendor_profile?.shop_name || user.username;
    const amount = Math.max(0, Math.round(Number(payload.amount || 0)));
    const reference =
      String(payload.reference || state.daraja_config?.account_reference_prefix || shopName)
        .trim()
        .slice(0, 20) || 'POS';

    return generateTenantDynamicQr({
      uid: user.uid,
      env,
      shortcode,
      storeShortcode: state.daraja_config?.store_shortcode,
      shortcodeType,
      consumerKey: secrets?.consumer_key,
      consumerSecret: secrets?.consumer_secret,
      shopName,
      amount,
      reference,
    });
  }

  private async cardEcrKekSecret(): Promise<string> {
    const kvKey = `${KEY_PREFIX}sys:card_ecr_kek`;
    return resolveSecretWithKvFallback({
      chain: [
        { name: 'CARD_ECR_KEK_SECRET', value: process.env.CARD_ECR_KEK_SECRET },
        { name: 'DARAJA_KEK_SECRET', value: process.env.DARAJA_KEK_SECRET },
        { name: 'ETIMS_KEK_SECRET', value: process.env.ETIMS_KEK_SECRET },
      ],
      missingLabel: 'CARD_ECR_KEK_SECRET',
      readExisting: () => this.kv.get(kvKey),
      generateAndStore: async () => {
        const generated = crypto.randomBytes(32).toString('hex');
        await this.kv.set(kvKey, generated);
        return (await this.kv.get(kvKey)) || generated;
      },
    });
  }

  async getMerchantCardEcrConfig(
    user: StoredUserRecord,
    baseUrl?: string
  ): Promise<MerchantCardEcrConfig> {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const state = await this.loadVendorState(user.uid);
    const secrets = decryptCardSecrets(state.card_secrets_enc, await this.cardEcrKekSecret(), {
      requireExplicitKek: isStrictSecretsEnvironment(),
    });
    return sanitizePublicCardEcrConfig(
      state.card_ecr_config || { terminals: defaultCardTerminals() },
      secrets,
      baseUrl
    );
  }

  async saveMerchantCardEcrConfig(
    user: StoredUserRecord,
    payload: Record<string, unknown>,
    baseUrl?: string
  ): Promise<MerchantCardEcrConfig> {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const cloudProvider = sanitizeCloudEcrProvider(payload.cloud_provider);
    const cloudEnv: DarajaEnv = payload.cloud_env === 'production' ? 'production' : 'sandbox';
    const terminals =
      payload.terminals !== undefined
        ? sanitizeTerminalList(payload.terminals)
        : undefined;
    let cloudEndpointUrl: string | undefined;
    if (payload.cloud_endpoint_url !== undefined) {
      try {
        cloudEndpointUrl = validateCloudEcrEndpointUrl(payload.cloud_endpoint_url);
      } catch (err) {
        throw new ApiError(400, err instanceof Error ? err.message : 'Invalid Cloud ECR URL');
      }
    }
    let localBridgeUrl: string | undefined;
    if (payload.local_bridge_url !== undefined) {
      try {
        localBridgeUrl = validateLocalBridgeUrl(payload.local_bridge_url);
      } catch (err) {
        throw new ApiError(400, err instanceof Error ? err.message : 'Invalid Local Bridge URL');
      }
    }

    const clearCreds = payload.clear_credentials === true;
    const stamp = nowUtcIso();
    const kek = await this.cardEcrKekSecret();

    const strictSecrets = isStrictSecretsEnvironment();
    let retiredCardHandle = '';
    const saved = await this.mutateVendorState(user.uid, (doc) => {
      const existingSecrets = clearCreds
        ? null
        : decryptCardSecrets(doc.card_secrets_enc, kek, {
            requireExplicitKek: strictSecrets,
          });
      if (!clearCreds && String(doc.card_secrets_enc || '').trim() && existingSecrets === null) {
        throw new ApiError(
          409,
          'Stored Card ECR credentials could not be decrypted with the current security key. Pass clear_credentials: true to replace them.',
          'CREDENTIALS_DECRYPT_FAILED'
        );
      }
      const nextApiKey = clearCreds
        ? ''
        : typeof payload.api_key === 'string' && payload.api_key.trim()
          ? payload.api_key.trim()
          : existingSecrets?.api_key || '';
      const nextApiSecret = clearCreds
        ? ''
        : typeof payload.api_secret === 'string' && payload.api_secret.trim()
          ? payload.api_secret.trim()
          : existingSecrets?.api_secret || '';
      const mergedSecrets = { api_key: nextApiKey, api_secret: nextApiSecret };
      const enc = encryptCardSecrets(mergedSecrets, kek, {
        requireExplicitKek: strictSecrets,
      });
      const webhookToken =
        doc.card_ecr_config?.webhook_token || crypto.randomBytes(16).toString('hex');
      const nextCardAuthMode = sanitizeWebhookAuthMode(payload.auth_mode);

      const publicCfg = sanitizePublicCardEcrConfig(
        {
          default_terminal_id:
            typeof payload.default_terminal_id === 'string'
              ? payload.default_terminal_id
              : doc.card_ecr_config?.default_terminal_id,
          terminals:
            terminals !== undefined
              ? terminals
              : doc.card_ecr_config?.terminals || defaultCardTerminals(),
          cloud_provider: cloudProvider,
          cloud_env: cloudEnv,
          cloud_endpoint_url:
            cloudEndpointUrl !== undefined
              ? cloudEndpointUrl
              : doc.card_ecr_config?.cloud_endpoint_url,
          local_bridge_url:
            localBridgeUrl !== undefined
              ? localBridgeUrl
              : doc.card_ecr_config?.local_bridge_url,
          auto_complete_on_approval:
            payload.auto_complete_on_approval !== undefined
              ? Boolean(payload.auto_complete_on_approval)
              : Boolean(doc.card_ecr_config?.auto_complete_on_approval),
          webhook_token: webhookToken,
          auth_mode: nextCardAuthMode,
          webhook_handle: doc.card_ecr_config?.webhook_handle,
          webhook_token_rotated_at: doc.card_ecr_config?.webhook_token_rotated_at,
          updated: stamp,
        },
        mergedSecrets,
        baseUrl
      );

      retiredCardHandle = String(doc.card_ecr_config?.webhook_handle || '').trim();
      doc.card_ecr_config = publicCfg;
      doc.card_secrets_enc = enc || null;
      return {
        changed: true,
        result: { config: publicCfg, webhookToken },
      };
    });

    // F-07: 90-day TTL (refreshed on activity); hmac mode maps the non-secret handle.
    if (saved.webhookToken && saved.config.auth_mode !== 'hmac') {
      await this.kv.setEx(CARD_ECR_WH_PREFIX + saved.webhookToken, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
    }
    const cardHandle = saved.config.webhook_handle || '';
    if (saved.config.auth_mode === 'hmac' && cardHandle) {
      await this.kv.setEx(
        CARD_ECR_WH_HANDLE_PREFIX + cardHandle,
        user.uid,
        WEBHOOK_TOKEN_TTL_SECONDS
      );
    } else if (retiredCardHandle) {
      await this.kv.delete(CARD_ECR_WH_HANDLE_PREFIX + retiredCardHandle).catch(() => undefined);
    }
    if (saved.config.auth_mode === 'hmac' && saved.webhookToken) {
      await this.kv.delete(CARD_ECR_WH_PREFIX + saved.webhookToken).catch(() => undefined);
    }

    return saved.config;
  }

  async initiateShopCardEcrCharge(
    user: StoredUserRecord,
    payload: Record<string, unknown>,
    baseUrl?: string
  ) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const amount = Math.round(Number(payload.amount || 0) * 100) / 100;
    if (!Number.isFinite(amount) || amount < 1 || amount > 5_000_000) {
      throw new ApiError(400, 'Enter a valid card amount (KES 1 to 5,000,000)');
    }

    const state = await this.loadVendorState(user.uid);
    const secrets = decryptCardSecrets(state.card_secrets_enc, await this.cardEcrKekSecret(), {
      requireExplicitKek: isStrictSecretsEnvironment(),
    });
    const cfg = sanitizePublicCardEcrConfig(
      state.card_ecr_config || { terminals: defaultCardTerminals() },
      secrets,
      baseUrl
    );

    const terminalId = String(payload.terminal_id || cfg.default_terminal_id || '').trim();
    const terminal =
      cfg.terminals.find((t) => t.id === terminalId) ||
      cfg.terminals.find((t) => t.mode === 'ecr_cloud') ||
      cfg.terminals[0];

    let webhookToken = cfg.webhook_token || '';
    if (!webhookToken) {
      webhookToken = crypto.randomBytes(16).toString('hex');
      await this.mutateVendorState(user.uid, (doc) => {
        if (!doc.card_ecr_config) {
          doc.card_ecr_config = cfg;
        }
        doc.card_ecr_config.webhook_token = webhookToken;
        return { changed: true, result: null };
      });
    }
    // F-07: card ECR cloud providers call back without signature headers, so
    // cloud charges only work in token callback mode.
    if (sanitizeWebhookAuthMode(cfg.auth_mode) === 'hmac') {
      throw new ApiError(
        400,
        'Card ECR charges require token callback mode because card acquirers cannot attach HMAC signature headers. Switch auth_mode back to "token" (or rotate the webhook token) and try again.',
        'webhook_hmac_mode_incompatible'
      );
    }
    await this.kv.setEx(CARD_ECR_WH_PREFIX + webhookToken, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);

    const baseCallbackUrl =
      cfg.callback_url && /^https?:\/\//i.test(cfg.callback_url)
        ? cfg.callback_url
        : baseUrl
          ? `${baseUrl.replace(/\/+$/, '')}/api/card/ecr-callback/${webhookToken}`
          : '';

    if (
      payload.sandbox_simulate === true &&
      (classifyRuntimeEnvironment().isProduction || cfg.cloud_env === 'production')
    ) {
      throw new ApiError(403, 'Card ECR sandbox simulation is disabled in Production mode.');
    }

    const cbToken = generateCallbackToken();
    const cbHash = hashCallbackToken(cbToken);
    const callbackUrl = baseCallbackUrl ? appendCallbackTokenToUrl(baseCallbackUrl, cbToken) : '';

    const attemptId = `ecr_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
    const reference =
      String(payload.reference || `CARD-${Date.now().toString().slice(-4)}`)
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
        sandboxSimulate: payload.sandbox_simulate === true,
      });
    } catch (err) {
      throw new ApiError(
        400,
        err instanceof Error ? err.message : 'Unable to push amount to Cloud ECR PDQ terminal',
        'shop_card_ecr_failed'
      );
    }

    const storedAttempt: UnifiedCardPaymentResult = {
      ...result,
      owner_uid: user.uid,
      callback_token_hash: cbHash,
    };

    await this.mutateVendorState(user.uid, (doc) => {
      doc.pos_card_attempts = [storedAttempt, ...(doc.pos_card_attempts || [])].slice(0, 100);
      return { changed: true, result: null };
    });

    return { ok: true, result: omitCallbackTokenHash(storedAttempt) };
  }

  async getShopCardEcrStatus(user: StoredUserRecord, attemptId: string) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const cleanId = String(attemptId || '').trim();
    if (!cleanId) throw new ApiError(400, 'Missing ECR attempt ID');

    const state = await this.loadVendorState(user.uid);
    const attempt = (state.pos_card_attempts || []).find((a) => a.attempt_id === cleanId);
    if (!attempt) throw new ApiError(404, 'Card ECR attempt not found for this shop');

    if (attempt.status === 'PENDING') {
      const secrets = decryptCardSecrets(state.card_secrets_enc, await this.cardEcrKekSecret(), {
        requireExplicitKek: isStrictSecretsEnvironment(),
      });
      const cfg = sanitizePublicCardEcrConfig(
        state.card_ecr_config || { terminals: defaultCardTerminals() },
        secrets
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
        const updatedAttempt = await this.mutateVendorState(user.uid, (doc) => {
          const target = (doc.pos_card_attempts || []).find((a) => a.attempt_id === cleanId);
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
          return { changed: true, result: { ...target } };
        });
        return { ok: true, result: omitCallbackTokenHash(updatedAttempt) };
      }
    }

    return { ok: true, result: omitCallbackTokenHash(attempt) };
  }

  async handleTenantCardEcrCallback(
    webhookToken: string,
    body: Record<string, unknown>,
    callbackToken?: string | null,
    webhookAuth?: { rawBody?: string; timestamp?: string | null; signature?: string | null }
  ) {
    const cleanToken = String(webhookToken || '').trim();
    if (!/^[a-f0-9]{16,64}$/i.test(cleanToken)) return { ok: true };
    // F-07: path segment is the (legacy) secret token or the HMAC-mode handle.
    let merchantUid = await this.kv.get(CARD_ECR_WH_PREFIX + cleanToken);
    if (!merchantUid) {
      merchantUid = await this.kv.get(CARD_ECR_WH_HANDLE_PREFIX + cleanToken);
    }
    if (!merchantUid) return { ok: true };

    // F-07: HMAC signature gate (mandatory in hmac mode; opt-in otherwise).
    const ecrWhState = await this.loadVendorState(merchantUid);
    if (
      sanitizeWebhookAuthMode(ecrWhState.card_ecr_config?.auth_mode) === 'hmac' ||
      hasWebhookSignatureHeaders(webhookAuth?.timestamp || null, webhookAuth?.signature || null)
    ) {
      const sigOk = await verifyWebhookSignature({
        secret: String(ecrWhState.card_ecr_config?.webhook_token || ''),
        timestampHeader: webhookAuth?.timestamp || null,
        signatureHeader: webhookAuth?.signature || null,
        rawBody: String(webhookAuth?.rawBody ?? ''),
      });
      if (!sigOk) {
        throw new ApiError(401, 'Invalid webhook signature', 'invalid_webhook_signature');
      }
    }

    const attemptId = String(
      body.attempt_id || body.OrderTrackingId || body.order_tracking_id || ''
    ).trim();
    if (!attemptId) return { ok: true };

    const state = await this.loadVendorState(merchantUid);
    const targetAttempt = (state.pos_card_attempts || []).find(
      (a) => a.attempt_id === attemptId && a.owner_uid === merchantUid
    );
    if (!targetAttempt || targetAttempt.status !== 'PENDING') {
      return { ok: true };
    }
    if (
      targetAttempt.callback_token_hash &&
      !verifyCallbackToken(callbackToken, targetAttempt.callback_token_hash)
    ) {
      return { ok: true };
    }
    const rawCbAmount = body.amount ?? body.Amount;
    if (rawCbAmount !== undefined && rawCbAmount !== null && rawCbAmount !== '') {
      const cbAmt = Number(rawCbAmount);
      if (!Number.isFinite(cbAmt) || Math.abs(cbAmt - targetAttempt.amount) > 0.01) {
        return { ok: true };
      }
    }

    const secrets = decryptCardSecrets(state.card_secrets_enc, await this.cardEcrKekSecret(), {
      requireExplicitKek: isStrictSecretsEnvironment(),
    });
    const cfg = sanitizePublicCardEcrConfig(
      state.card_ecr_config || { terminals: defaultCardTerminals() },
      secrets
    );
    const terminal =
      cfg.terminals.find((t) => t.id === targetAttempt.terminalId) ||
      cfg.terminals.find((t) => t.mode === 'ecr_cloud') ||
      cfg.terminals[0];
    const provider = terminal?.cloud_provider || cfg.cloud_provider;

    let authoritativeResult: UnifiedCardPaymentResult | null = null;
    if (provider === 'pesapal_sabi' && !cfg.cloud_endpoint_url) {
      if (!secrets?.api_key || !secrets?.api_secret) {
        return { ok: true };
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
        return { ok: true };
      }
      authoritativeResult = queried.result;
    } else {
      if (!targetAttempt.callback_token_hash) {
        return { ok: true };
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
      return { ok: true };
    }

    await this.mutateVendorState(merchantUid, (doc) => {
      const target = (doc.pos_card_attempts || []).find(
        (a) => a.attempt_id === attemptId && a.owner_uid === merchantUid
      );
      if (!target || target.status !== 'PENDING') return { changed: false, result: null };
      target.status = finalResult.status;
      if (finalResult.rrn) target.rrn = finalResult.rrn;
      if (finalResult.authCode) target.authCode = finalResult.authCode;
      if (finalResult.cardScheme) target.cardScheme = finalResult.cardScheme;
      if (finalResult.maskedPan) target.maskedPan = finalResult.maskedPan;
      if (finalResult.last4) target.last4 = finalResult.last4;
      if (finalResult.acquirerBank) target.acquirerBank = finalResult.acquirerBank;
      if (finalResult.statusMessage) target.statusMessage = finalResult.statusMessage;
      target.updated = nowUtcIso();
      return { changed: true, result: null };
    });

    return { ok: true };
  }

  /**
   * F-07: rotates a merchant payment-webhook token. In token mode the previous
   * token keeps authenticating URLs for a short grace window; in HMAC mode the
   * token is the signing key, so rotation invalidates old signatures immediately.
   */
  async rotateMerchantWebhookToken(
    user: StoredUserRecord,
    rail: 'daraja' | 'card_ecr',
    baseUrl?: string
  ): Promise<{
    rail: string;
    config: MerchantDarajaConfig | MerchantCardEcrConfig;
    previous_token_grace_seconds: number;
  }> {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const stamp = nowUtcIso();
    const rotated = await this.mutateVendorState<{
      prev: string;
      cfg: MerchantDarajaConfig | MerchantCardEcrConfig | null;
    }>(user.uid, (doc) => {
      if (rail === 'daraja') {
        if (!doc.daraja_config) return { changed: false, result: { prev: '', cfg: null } };
        const prev = String(doc.daraja_config.webhook_token || '').trim();
        let next = crypto.randomBytes(16).toString('hex');
        for (let guard = 0; next === prev && guard < 4; guard += 1) {
          next = crypto.randomBytes(16).toString('hex');
        }
        const cfgOut = sanitizePublicDarajaConfig(
          {
            ...doc.daraja_config,
            webhook_token: next,
            webhook_handle: doc.daraja_config.webhook_handle,
            webhook_token_rotated_at: stamp,
            updated: stamp,
          },
          null,
          baseUrl
        );
        doc.daraja_config = cfgOut;
        return { changed: true, result: { prev, cfg: cfgOut } };
      }
      if (!doc.card_ecr_config) return { changed: false, result: { prev: '', cfg: null } };
      const prev = String(doc.card_ecr_config.webhook_token || '').trim();
      let next = crypto.randomBytes(16).toString('hex');
      for (let guard = 0; next === prev && guard < 4; guard += 1) {
        next = crypto.randomBytes(16).toString('hex');
      }
      const cfgOut = sanitizePublicCardEcrConfig(
        {
          ...doc.card_ecr_config,
          webhook_token: next,
          webhook_handle: doc.card_ecr_config.webhook_handle,
          webhook_token_rotated_at: stamp,
          updated: stamp,
        },
        null,
        baseUrl
      );
      doc.card_ecr_config = cfgOut;
      return { changed: true, result: { prev, cfg: cfgOut } };
    });

    if (!rotated.cfg) {
      throw new ApiError(
        400,
        rail === 'daraja'
          ? 'Save your M-Pesa Daraja configuration first (More -> M-Pesa Daraja Setup).'
          : 'Save your Card ECR configuration first.',
        'webhook_not_configured'
      );
    }

    const cfg = rotated.cfg;
    const prev = rotated.prev;
    const newToken = cfg.webhook_token || '';
    const handle = cfg.webhook_handle || '';
    const isHmac = cfg.auth_mode === 'hmac';
    if (rail === 'daraja') {
      if (!isHmac && newToken) {
        await this.kv.setEx(DARAJA_WH_PREFIX + newToken, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
        if (prev && prev !== newToken) {
          await this.kv.setEx(DARAJA_WH_PREFIX + prev, user.uid, WEBHOOK_GRACE_SECONDS);
        }
      } else if (newToken) {
        await this.kv.delete(DARAJA_WH_PREFIX + newToken).catch(() => undefined);
      }
      if (isHmac && handle) {
        await this.kv.setEx(DARAJA_WH_HANDLE_PREFIX + handle, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
      }
    } else {
      if (!isHmac && newToken) {
        await this.kv.setEx(CARD_ECR_WH_PREFIX + newToken, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
        if (prev && prev !== newToken) {
          await this.kv.setEx(CARD_ECR_WH_PREFIX + prev, user.uid, WEBHOOK_GRACE_SECONDS);
        }
      } else if (newToken) {
        await this.kv.delete(CARD_ECR_WH_PREFIX + newToken).catch(() => undefined);
      }
      if (isHmac && handle) {
        await this.kv.setEx(CARD_ECR_WH_HANDLE_PREFIX + handle, user.uid, WEBHOOK_TOKEN_TTL_SECONDS);
      }
    }

    return {
      rail,
      config: cfg,
      previous_token_grace_seconds: !isHmac && prev && prev !== newToken ? WEBHOOK_GRACE_SECONDS : 0,
    };
  }

  // ---------- Dynamic Admin Pricing, Signed Offline License, Compact Batch Sync & Basket Optimizer ----------
  private async licenseHmacSecret(): Promise<string> {
    const kvKey = `${KEY_PREFIX}sys:license_hmac_key`;
    return resolveSecretWithKvFallback({
      chain: [
        { name: 'MAZE_LICENSE_SECRET', value: process.env.MAZE_LICENSE_SECRET },
        { name: 'DARAJA_KEK_SECRET', value: process.env.DARAJA_KEK_SECRET },
        { name: 'ETIMS_KEK_SECRET', value: process.env.ETIMS_KEK_SECRET },
      ],
      missingLabel: 'MAZE_LICENSE_SECRET',
      readExisting: () => this.kv.get(kvKey),
      generateAndStore: async () => {
        const generated = crypto.randomBytes(32).toString('hex');
        await this.kv.set(kvKey, generated);
        return (await this.kv.get(kvKey)) || generated;
      },
    });
  }

  private async etimsKekSecret(): Promise<string> {
    const kvKey = `${KEY_PREFIX}sys:etims_kek`;
    return resolveSecretWithKvFallback({
      chain: [
        { name: 'ETIMS_KEK_SECRET', value: process.env.ETIMS_KEK_SECRET },
        { name: 'DARAJA_KEK_SECRET', value: process.env.DARAJA_KEK_SECRET },
      ],
      missingLabel: 'ETIMS_KEK_SECRET',
      readExisting: () => this.kv.get(kvKey),
      generateAndStore: async () => {
        const generated = crypto.randomBytes(32).toString('hex');
        await this.kv.set(kvKey, generated);
        return (await this.kv.get(kvKey)) || generated;
      },
    });
  }

  private async platformDarajaKekSecretAsync(): Promise<string> {
    return this.darajaKekSecret();
  }

  private platformStkEnvFallback(): PlatformStkEnvFallback {
    return {
      MPESA_ENV: process.env.MPESA_ENV,
      MPESA_SHORTCODE: process.env.MPESA_SHORTCODE,
      MPESA_STORE_SHORTCODE: process.env.MPESA_STORE_SHORTCODE,
      MPESA_SHORTCODE_TYPE: process.env.MPESA_SHORTCODE_TYPE,
      MPESA_CONSUMER_KEY: process.env.MPESA_CONSUMER_KEY,
      MPESA_CONSUMER_SECRET: process.env.MPESA_CONSUMER_SECRET,
      MPESA_PASSKEY: process.env.MPESA_PASSKEY,
      MPESA_CALLBACK_URL: process.env.MPESA_CALLBACK_URL,
    };
  }

  private async loadPlatformStkProfilesMap(): Promise<Record<string, StoredPlatformStkProfile>> {
    const raw = await this.kv.get(PLATFORM_STK_PROFILES_KEY);
    return decodePayload<Record<string, StoredPlatformStkProfile>>(raw) || {};
  }

  private async loadSubscriptionPaymentsList(): Promise<BusinessSubscriptionPayment[]> {
    const raw = await this.kv.get(SUBSCRIPTION_PAYMENTS_KEY);
    return decodePayload<BusinessSubscriptionPayment[]>(raw) || [];
  }

  private async loadVendorOverridesMap(): Promise<Record<string, VendorSubscriptionOverride>> {
    const raw = await this.kv.get(VENDOR_OVERRIDES_KEY);
    return decodePayload<Record<string, VendorSubscriptionOverride>>(raw) || {};
  }

  private async loadAdminAuditLogs(): Promise<AdminAuditLogEntry[]> {
    const raw = await this.kv.get(ADMIN_AUDIT_LOGS_KEY);
    return decodePayload<AdminAuditLogEntry[]>(raw) || [];
  }

  private async appendAdminAuditLog(entry: AdminAuditLogEntry): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(ADMIN_AUDIT_LOGS_KEY);
      const list = decodePayload<AdminAuditLogEntry[]>(raw) || [];
      list.unshift(entry);
      try {
        await this.kv.saveIfUnchanged(
          ADMIN_AUDIT_LOGS_KEY,
          fingerprint(raw),
          encodePayload(list.slice(0, 1000), true)
        );
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        return;
      }
    }
  }

  private async loadFailedStkLogs(): Promise<FailedStkLogEntry[]> {
    const raw = await this.kv.get(FAILED_STK_LOGS_KEY);
    return decodePayload<FailedStkLogEntry[]>(raw) || [];
  }

  private async appendFailedStkLog(entry: FailedStkLogEntry): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(FAILED_STK_LOGS_KEY);
      const list = decodePayload<FailedStkLogEntry[]>(raw) || [];
      if (entry.checkout_request_id && list.some((x) => x.checkout_request_id === entry.checkout_request_id)) {
        return;
      }
      list.unshift(entry);
      try {
        await this.kv.saveIfUnchanged(
          FAILED_STK_LOGS_KEY,
          fingerprint(raw),
          encodePayload(list.slice(0, 500), true)
        );
        return;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        return;
      }
    }
  }

  private resolveVendorPaidUntil(user: StoredUserRecord, state: VendorStateDocument): string | null {
    if (state.subscription_paid_until) return state.subscription_paid_until;
    if (user.vendor_profile?.trial_plan?.subscription_paid_until) {
      return user.vendor_profile.trial_plan.subscription_paid_until;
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

  private async computeUserEntitlements(
    user: StoredUserRecord,
    state?: VendorStateDocument,
    pricing?: PlatformPricingConfig
  ): Promise<BusinessEntitlementSummary> {
    const st = state || (await this.loadVendorState(user.uid));
    const pr = pricing || (await this.getPricingConfig());
    const overrides = await this.loadVendorOverridesMap();
    return resolveEffectiveBusinessEntitlements({
      uid: user.uid,
      username: user.username,
      admin: user.admin,
      businessType: user.vendor_profile?.business_type,
      storedTier: st.subscription_tier,
      billing: st.subscription_billing,
      paidUntil: this.resolveVendorPaidUntil(user, st),
      growthTrialStartedAt: user.vendor_profile?.growth_trial_started_at || null,
      growthTrialEndsAt: user.vendor_profile?.growth_trial_ends_at || null,
      etimsEnabled: st.etims_enabled,
      etimsExpiresAt: st.etims_expires_at || null,
      etimsSource: st.etims_source || null,
      etimsOverrideReason: st.etims_override_reason || null,
      pricing: pr,
      override: overrides[user.uid] || st.subscription_override || null,
      skuCount: st.skus.length,
      staff: (st.staff || []).map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
    });
  }

  private async activateEtimsAddonForUid(
    uid: string,
    billing: 'monthly' | 'annual' = 'monthly'
  ): Promise<{ entitlements: BusinessEntitlementSummary }> {
    const durationMs = (billing === 'annual' ? 365 : 30) * 86_400_000;
    const curState = await this.loadVendorState(uid);
    const curExpMs = Date.parse(curState.etims_expires_at || '');
    const baseStartMs = Number.isFinite(curExpMs) && curExpMs > Date.now() ? curExpMs : Date.now();
    const expiresAtIso = new Date(baseStartMs + durationMs).toISOString();

    await this.mutateVendorState(uid, (doc) => {
      doc.etims_enabled = true;
      doc.etims_expires_at = expiresAtIso;
      doc.etims_source = 'addon_paid';
      return { changed: true, result: null };
    });

    const targetUser = await this.userByUid(uid);
    const pricing = await this.getPricingConfig();
    const nextState = await this.loadVendorState(uid);
    const entitlements = targetUser
      ? await this.computeUserEntitlements(targetUser, nextState, pricing)
      : resolveEffectiveBusinessEntitlements({
          uid,
          storedTier: nextState.subscription_tier,
          billing: nextState.subscription_billing,
          paidUntil: nextState.subscription_paid_until,
          etimsEnabled: true,
          etimsExpiresAt: expiresAtIso,
          etimsSource: 'addon_paid',
          pricing,
          skuCount: nextState.skus.length,
        });
    return { entitlements };
  }

  private async issueSignedLicense(
    uid: string,
    tier: SubscriptionTierId,
    billing: 'monthly' | 'annual' = 'monthly',
    pricing?: PlatformPricingConfig
  ): Promise<SignedOfflineLicense> {
    const pol = pricing ? { pricing } : await this.getPolicies();
    const spec = resolveSubscriptionTierSpec(tier, pol.pricing);
    const nowMs = Date.now();
    const durationDays = billing === 'annual' ? 365 : 30;
    const secret = await this.licenseHmacSecret();
    return signOfflineLicense(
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
  }

  private async activatePaidSubscriptionForUid(
    uid: string,
    tierId: SubscriptionTierId,
    billing: 'monthly' | 'annual'
  ): Promise<{ license: SignedOfflineLicense; entitlements: BusinessEntitlementSummary }> {
    const pricing = await this.getPricingConfig();
    const spec = resolveSubscriptionTierSpec(tierId, pricing);
    const stamp = nowUtcIso();
    const durationMs = (billing === 'annual' ? 365 : 30) * 86_400_000;
    const targetUser = await this.userByUid(uid);
    const curState = await this.loadVendorState(uid);
    const curPaidUntilMs = Date.parse(
      (targetUser ? this.resolveVendorPaidUntil(targetUser, curState) : curState.subscription_paid_until) || ''
    );
    const baseStartMs =
      curState.subscription_tier === tierId && Number.isFinite(curPaidUntilMs) && curPaidUntilMs > Date.now()
        ? curPaidUntilMs
        : Date.now();
    const paidUntilIso = new Date(baseStartMs + durationMs).toISOString();

    const license = await this.issueSignedLicense(uid, tierId, billing, pricing);
    const nextLicense: SignedOfflineLicense = await signOfflineLicense(
      {
        ...license.payload,
        expires_at_ms: Math.max(license.payload.expires_at_ms, Date.parse(paidUntilIso)),
      },
      await this.licenseHmacSecret()
    );

    const overrides = await this.loadVendorOverridesMap();
    await this.mutateVendorState(uid, (doc) => {
      doc.license = nextLicense;
      doc.subscription_tier = tierId;
      doc.subscription_billing = billing;
      doc.subscription_paid_until = tierId === 'free' ? null : paidUntilIso;
      if (doc.staff && doc.staff.length > 0 && targetUser) {
        const nextEnt = resolveEffectiveBusinessEntitlements({
          uid: targetUser.uid,
          username: targetUser.username,
          admin: targetUser.admin,
          businessType: targetUser.vendor_profile?.business_type,
          storedTier: tierId,
          billing,
          paidUntil: doc.subscription_paid_until,
          growthTrialStartedAt: targetUser.vendor_profile?.growth_trial_started_at || null,
          growthTrialEndsAt: targetUser.vendor_profile?.growth_trial_ends_at || null,
          etimsEnabled: doc.etims_enabled,
          etimsExpiresAt: doc.etims_expires_at || null,
          etimsSource: doc.etims_source || null,
          etimsOverrideReason: doc.etims_override_reason || null,
          pricing,
          override: overrides[uid] || doc.subscription_override || null,
          skuCount: doc.skus.length,
          staff: doc.staff.map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
        });
        const tr = computeDowngradeStaffTransition({ staff: doc.staff, entitlements: nextEnt });
        const pausedSet = new Set(tr.pausedIds);
        const restoredSet = new Set(tr.restoredIds);
        doc.staff = doc.staff.map((m) =>
          pausedSet.has(m.id)
            ? { ...m, active: false, status: 'paused_by_downgrade' as const }
            : restoredSet.has(m.id)
              ? { ...m, active: true, status: 'active' as const }
              : m
        );
      }
      return { changed: true, result: null };
    });

    await this.mutateUserRecord(uid, (target) => {
      if (!target.vendor_profile) return { changed: false, result: null };
      target.vendor_profile = {
        ...target.vendor_profile,
        trial_plan: {
          ...(target.vendor_profile.trial_plan || this.defaultTrialPlan()),
          status: tierId === 'free' ? 'paused' : 'subscribed',
          tier:
            tierId === 'business' || tierId === 'enterprise'
              ? 'chain'
              : tierId === 'growth'
                ? 'sme'
                : 'micro',
          subscription_active: tierId !== 'free',
          subscription_paid_until: tierId === 'free' ? undefined : paidUntilIso,
          last_billed_at: stamp,
          monthly_fee_kes: spec.monthly_kes,
          notes: `${spec.label} (${billing})`,
        },
      };
      return { changed: true, result: null };
    }).catch(() => undefined);

    const updatedUser = await this.userByUid(uid);
    const updatedState = await this.loadVendorState(uid);
    const entitlements = updatedUser
      ? await this.computeUserEntitlements(updatedUser, updatedState, pricing)
      : resolveEffectiveBusinessEntitlements({
          uid,
          storedTier: tierId,
          billing,
          paidUntil: paidUntilIso,
          pricing,
          skuCount: updatedState.skus.length,
        });

    return { license: nextLicense, entitlements };
  }

  async getPricingConfig(): Promise<PlatformPricingConfig> {
    const policies = await this.getPolicies();
    return normalizePlatformPricing(policies.pricing, policies.updated || nowUtcIso().slice(0, 19));
  }

  async adminSavePricing(
    user: StoredUserRecord,
    payload: Record<string, unknown>
  ): Promise<{ policies: Policies; pricing: PlatformPricingConfig }> {
    this.requireAdmin(user);
    const existing = await this.getPolicies();
    const stamp = nowUtcIso().slice(0, 19);
    const prevPricing = normalizePlatformPricing(existing.pricing, stamp);
    const rawInput =
      payload.pricing && typeof payload.pricing === 'object' && !Array.isArray(payload.pricing)
        ? (payload.pricing as Partial<PlatformPricingConfig>)
        : (payload as Partial<PlatformPricingConfig>);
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
    const nextPricing = normalizePlatformPricing(reconciledInput, stamp, user.username);
    const nextPolicies = normalizePolicies(
      {
        ...existing,
        pricing: nextPricing,
      },
      stamp
    );
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(POLICIES_KEY);
      try {
        await this.kv.saveIfUnchanged(POLICIES_KEY, fingerprint(raw), encodePayload(nextPolicies, true));
        await this.appendAdminAuditLog({
          id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
          actor_uid: user.uid,
          actor_username: user.username,
          action: 'pricing_update',
          reason: 'Updated platform subscription tiers & dynamic vertical SKU limits',
          details: `Starter:${nextPricing.subscription_tiers.starter.monthly_kes} · Growth:${nextPricing.subscription_tiers.growth.monthly_kes} · Business:${nextPricing.subscription_tiers.business.monthly_kes}`,
          created_at: nowUtcIso(),
        }).catch(() => undefined);
        return { policies: nextPolicies, pricing: nextPolicies.pricing! };
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        if (err instanceof ConflictError) {
          throw new ApiError(409, 'Pricing storage is busy. Try again.');
        }
        throw err;
      }
    }
    return { policies: nextPolicies, pricing: nextPolicies.pricing! };
  }

  async refreshBusinessLicense(user: StoredUserRecord, payload: Record<string, unknown> = {}) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const state = await this.loadVendorState(user.uid);
    const pricing = await this.getPricingConfig();
    const entitlements = await this.computeUserEntitlements(user, state, pricing);
    const tier: SubscriptionTierId = entitlements.effective_tier;
    const billing: 'monthly' | 'annual' =
      payload.billing === 'annual' ? 'annual' : state.subscription_billing || 'monthly';
    const license = await this.issueSignedLicense(user.uid, tier, billing, pricing);
    await this.mutateVendorState(user.uid, (doc) => {
      doc.license = license;
      doc.subscription_billing = billing;
      return { changed: true, result: null };
    });
    return {
      ok: true,
      license,
      tier,
      billing,
      entitlements,
      server_now_ms: Date.now(),
    };
  }

  async listBusinessSubscriptionPayments(user: StoredUserRecord) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const all = await this.loadSubscriptionPaymentsList();
    const payments = all
      .filter((p) => p.uid === user.uid)
      .slice(0, 50)
      .map((p) => omitCallbackTokenHash(p));
    const entitlements = await this.computeUserEntitlements(user);
    return { ok: true, payments, entitlements };
  }

  async getBusinessSubscriptionPaymentStatus(
    user: StoredUserRecord,
    paymentId: string,
    baseUrl = ''
  ) {
    const cleanId = String(paymentId || '').trim();
    const all = await this.loadSubscriptionPaymentsList();
    let payment = all.find((p) => p.id === cleanId) || null;
    if (!payment) throw new ApiError(404, 'Subscription payment record not found');
    if (payment.uid !== user.uid && !user.admin) throw new ApiError(403, 'Not allowed');

    if (
      payment.status === 'pending' &&
      payment.method === 'mpesa_stk' &&
      payment.checkout_request_id
    ) {
      try {
        const stkMap = await this.loadPlatformStkProfilesMap();
        const queryPurpose =
          payment.payment_purpose === 'ETIMS_ADDON' ? 'etims_addon' : 'subscriptions';
        const qRes = await queryPlatformStkStatus({
          purpose: queryPurpose,
          storedMap: stkMap,
          kekSecret: await this.platformDarajaKekSecretAsync(),
          requireExplicitKek: isStrictSecretsEnvironment(),
          envFallback: this.platformStkEnvFallback(),
          baseUrl,
          checkoutRequestId: payment.checkout_request_id,
        });
        if (!qRes.pending && qRes.resultCode !== undefined) {
          const settled = await this.settleSubscriptionPaymentFromQuery(
            { paymentId: cleanId },
            qRes,
            undefined,
            'mpesa_stk_query'
          );
          if (settled) {
            payment = settled;
          }
        }
      } catch (err) {
        if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
        // Non-fatal: keep polling cleanly
      }
    }

    const ownerUser = (await this.userByUid(payment.uid)) || user;
    const ownerState = await this.loadVendorState(payment.uid);
    const entitlements = await this.computeUserEntitlements(ownerUser, ownerState);
    return {
      ok: true,
      payment: omitCallbackTokenHash(payment),
      license: ownerState.license || null,
      entitlements,
    };
  }

  async checkoutBusinessSubscription(
    user: StoredUserRecord,
    payload: Record<string, unknown>,
    baseUrl = ''
  ) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const sourcePlatform = String(payload.source_platform || 'web').trim().toLowerCase();
    if (sourcePlatform === 'android_twa' || sourcePlatform === 'windows') {
      throw new ApiError(
        403,
        'Play Store and Microsoft Store policy requires completing Maze® subscriptions and billing on the Maze® Web Dashboard.',
        'web_billing_required'
      );
    }

    const tierId = normalizeSubscriptionTierId(payload.tier);
    const billing: 'monthly' | 'annual' = payload.billing === 'annual' ? 'annual' : 'monthly';
    const rawMethod = String(payload.method || 'mpesa_stk').trim().toLowerCase();
    const method: SubscriptionPaymentMethod =
      rawMethod === 'cash' ||
      rawMethod === 'mpesa_manual' ||
      rawMethod === 'bank_transfer' ||
      rawMethod === 'card'
        ? rawMethod
        : 'mpesa_stk';

    const pricing = await this.getPricingConfig();
    const spec = resolveSubscriptionTierSpec(tierId, pricing);
    const curState = await this.loadVendorState(user.uid);
    const curEntitlements = await this.computeUserEntitlements(user, curState, pricing);
    const baseAmountKes = billing === 'annual' ? spec.annual_kes : spec.monthly_kes;
    const disc = applySubscriptionDiscount(baseAmountKes, curEntitlements.discount_pct);

    const compCoversTarget =
      curEntitlements.comped &&
      tierRank(curEntitlements.effective_tier) >= tierRank(tierId);

    // Free plan, admin/dev exempt, comped cover, or 100% founding discount activates immediately without payment
    if (
      tierId === 'free' ||
      curEntitlements.exempt ||
      compCoversTarget ||
      disc.final_amount_kes === 0
    ) {
      const targetTier = curEntitlements.exempt ? 'enterprise' : tierId;
      const { license, entitlements } = await this.activatePaidSubscriptionForUid(
        user.uid,
        targetTier,
        billing
      );
      return {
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
      };
    }

    const stamp = nowUtcIso();
    const payId = `sub_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const reference = String(payload.reference || '').trim().slice(0, 80) || undefined;
    const notes = String(payload.notes || '').trim().slice(0, 240) || undefined;
    let phone: string | undefined;
    let checkoutRequestId: string | undefined;
    let merchantRequestId: string | undefined;
    let customerMessage: string | undefined;
    let cbHash: string | undefined;

    if (method === 'mpesa_stk') {
      phone = normalizeKenyaMsisdn(payload.phone);
      const stkMap = await this.loadPlatformStkProfilesMap();
      const cbToken = generateCallbackToken();
      cbHash = hashCallbackToken(cbToken);
      try {
        const stkRes = await triggerPlatformStkPush({
          purpose: 'subscriptions',
          storedMap: stkMap,
          kekSecret: await this.platformDarajaKekSecretAsync(),
          requireExplicitKek: isStrictSecretsEnvironment(),
          envFallback: this.platformStkEnvFallback(),
          baseUrl,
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
        if (code === 'mpesa_not_configured' || status === 503) {
          throw new ApiError(
            503,
            'Platform M-Pesa STK gateway for Subscriptions is not configured yet. Choose Cash, Manual M-Pesa, or Bank Transfer, or ask Admin to configure Platform M-Pesa STK Profiles.',
            'mpesa_not_configured'
          );
        }
        const errMsg = err instanceof Error ? err.message : 'Safaricom M-Pesa STK push failed';
        await this.appendFailedStkLog({
          id: `stkfail_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
          owner_uid: user.uid,
          username: user.username,
          shop_name: user.vendor_profile?.shop_name || user.username,
          payment_purpose: 'SUBSCRIPTION',
          phone,
          amount_kes: disc.final_amount_kes,
          error_message: errMsg,
          created_at: nowUtcIso(),
        }).catch(() => undefined);
        throw new ApiError(502, errMsg);
      }
    } else if (payload.phone) {
      phone = String(payload.phone).trim().slice(0, 24);
    }

    const payment: BusinessSubscriptionPayment = {
      id: payId,
      uid: user.uid,
      username: user.username,
      shop_name: user.vendor_profile?.shop_name || user.username,
      business_type: normalizeBusinessVerticalId(user.vendor_profile?.business_type),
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

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(SUBSCRIPTION_PAYMENTS_KEY);
      const list = decodePayload<BusinessSubscriptionPayment[]>(raw) || [];
      list.unshift(payment);
      try {
        await this.kv.saveIfUnchanged(
          SUBSCRIPTION_PAYMENTS_KEY,
          fingerprint(raw),
          encodePayload(list.slice(0, 1000), true)
        );
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }

    return {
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
    };
  }

  async checkoutEtimsAddon(
    user: StoredUserRecord,
    payload: Record<string, unknown>,
    baseUrl = ''
  ) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    const sourcePlatform = String(payload.source_platform || 'web').trim().toLowerCase();
    if (sourcePlatform === 'android_twa' || sourcePlatform === 'windows') {
      throw new ApiError(
        403,
        'Play Store and Microsoft Store policy requires activating the KRA eTIMS add-on on the Maze® Web Dashboard.',
        'web_billing_required'
      );
    }

    const billing: 'monthly' | 'annual' = payload.billing === 'annual' ? 'annual' : 'monthly';
    const rawMethod = String(payload.method || 'mpesa_stk').trim().toLowerCase();
    const method: SubscriptionPaymentMethod =
      rawMethod === 'cash' ||
      rawMethod === 'mpesa_manual' ||
      rawMethod === 'bank_transfer' ||
      rawMethod === 'card'
        ? rawMethod
        : 'mpesa_stk';

    const pricing = await this.getPricingConfig();
    const curEntitlements = await this.computeUserEntitlements(user, undefined, pricing);

    if (curEntitlements.exempt || tierRank(curEntitlements.effective_tier) >= tierRank('growth')) {
      return {
        ok: true,
        pending: false,
        already_included: true,
        billing,
        amount_kes: 0,
        entitlements: curEntitlements,
        server_now_ms: Date.now(),
      };
    }

    const baseAmountKes =
      billing === 'annual'
        ? Math.max(0, Math.round(Number(pricing.etims_addon_annual_kes ?? 10000)))
        : Math.max(0, Math.round(Number(pricing.etims_addon_monthly_kes ?? 1000)));
    const disc = applySubscriptionDiscount(baseAmountKes, curEntitlements.discount_pct);

    if (disc.final_amount_kes === 0) {
      const { entitlements } = await this.activateEtimsAddonForUid(user.uid, billing);
      return {
        ok: true,
        pending: false,
        billing,
        amount_kes: 0,
        entitlements,
        server_now_ms: Date.now(),
      };
    }

    const stamp = nowUtcIso();
    const payId = `etims_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const reference = String(payload.reference || '').trim().slice(0, 80) || undefined;
    const notes = String(payload.notes || '').trim().slice(0, 240) || undefined;
    let phone: string | undefined;
    let checkoutRequestId: string | undefined;
    let merchantRequestId: string | undefined;
    let customerMessage: string | undefined;
    let cbHash: string | undefined;

    if (method === 'mpesa_stk') {
      phone = normalizeKenyaMsisdn(payload.phone);
      const stkMap = await this.loadPlatformStkProfilesMap();
      const cbToken = generateCallbackToken();
      cbHash = hashCallbackToken(cbToken);
      try {
        const stkRes = await triggerPlatformStkPush({
          purpose: 'etims_addon',
          storedMap: stkMap,
          kekSecret: await this.platformDarajaKekSecretAsync(),
          requireExplicitKek: isStrictSecretsEnvironment(),
          envFallback: this.platformStkEnvFallback(),
          baseUrl,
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
        if (code === 'mpesa_not_configured' || status === 503) {
          throw new ApiError(
            503,
            'Platform M-Pesa STK gateway is not configured yet. Choose Cash, Manual M-Pesa, or Bank Transfer, or ask Admin to configure Platform M-Pesa STK Profiles.',
            'mpesa_not_configured'
          );
        }
        const errMsg = err instanceof Error ? err.message : 'Safaricom M-Pesa STK push failed';
        await this.appendFailedStkLog({
          id: `stkfail_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
          owner_uid: user.uid,
          username: user.username,
          shop_name: user.vendor_profile?.shop_name || user.username,
          payment_purpose: 'ETIMS_ADDON',
          phone,
          amount_kes: disc.final_amount_kes,
          error_message: errMsg,
          created_at: nowUtcIso(),
        }).catch(() => undefined);
        throw new ApiError(502, errMsg);
      }
    } else if (payload.phone) {
      phone = String(payload.phone).trim().slice(0, 24);
    }

    const payment: BusinessSubscriptionPayment = {
      id: payId,
      uid: user.uid,
      username: user.username,
      shop_name: user.vendor_profile?.shop_name || user.username,
      business_type: normalizeBusinessVerticalId(user.vendor_profile?.business_type),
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

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(SUBSCRIPTION_PAYMENTS_KEY);
      const list = decodePayload<BusinessSubscriptionPayment[]>(raw) || [];
      list.unshift(payment);
      try {
        await this.kv.saveIfUnchanged(
          SUBSCRIPTION_PAYMENTS_KEY,
          fingerprint(raw),
          encodePayload(list.slice(0, 1000), true)
        );
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }

    return {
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
    };
  }

  async adminGetPlatformStkProfiles(
    admin: StoredUserRecord,
    baseUrl = ''
  ): Promise<PlatformStkProfile[]> {
    this.requireAdmin(admin);
    const map = await this.loadPlatformStkProfilesMap();
    const strictSecrets = isStrictSecretsEnvironment();
    return listPublicPlatformStkProfiles({
      storedMap: map,
      kekSecret: await this.platformDarajaKekSecretAsync(),
      requireExplicitKek: strictSecrets,
      envFallback: this.platformStkEnvFallback(),
      baseUrl,
    });
  }

  async adminSavePlatformStkProfile(
    admin: StoredUserRecord,
    payload: Record<string, unknown>,
    baseUrl = ''
  ): Promise<PlatformStkProfile[]> {
    this.requireAdmin(admin);
    const stamp = nowUtcIso();
    const darajaKek = await this.platformDarajaKekSecretAsync();
    const strictSecrets = isStrictSecretsEnvironment();
    let updatedMap: Record<string, StoredPlatformStkProfile> = {};
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(PLATFORM_STK_PROFILES_KEY);
      const cur = decodePayload<Record<string, StoredPlatformStkProfile>>(raw) || {};
      try {
        updatedMap = upsertStoredPlatformStkProfile({
          storedMap: cur,
          payload,
          kekSecret: darajaKek,
          requireExplicitKek: strictSecrets,
          nowIso: stamp,
        });
      } catch (err) {
        if (isPlatformStkConflictError(err)) {
          throw new ApiError(err.status, err.message, err.code);
        }
        throw err;
      }
      try {
        await this.kv.saveIfUnchanged(
          PLATFORM_STK_PROFILES_KEY,
          fingerprint(raw),
          encodePayload(updatedMap, true)
        );
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    await this.appendAdminAuditLog({
      id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      actor_uid: admin.uid,
      actor_username: admin.username,
      action: 'platform_stk_update',
      reference: normalizeStkPurposeKey(String(payload.purpose || 'general')),
      reason: 'Updated platform Daraja STK gateway profile',
      created_at: stamp,
    }).catch(() => undefined);
    return listPublicPlatformStkProfiles({
      storedMap: updatedMap,
      kekSecret: darajaKek,
      requireExplicitKek: strictSecrets,
      envFallback: this.platformStkEnvFallback(),
      baseUrl,
    });
  }

  async adminDeletePlatformStkProfile(
    admin: StoredUserRecord,
    purposeRaw: string,
    baseUrl = ''
  ): Promise<PlatformStkProfile[]> {
    this.requireAdmin(admin);
    const purpose = normalizeStkPurposeKey(purposeRaw);
    let updatedMap: Record<string, StoredPlatformStkProfile> = {};
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(PLATFORM_STK_PROFILES_KEY);
      const cur = decodePayload<Record<string, StoredPlatformStkProfile>>(raw) || {};
      delete cur[purpose];
      updatedMap = cur;
      try {
        await this.kv.saveIfUnchanged(
          PLATFORM_STK_PROFILES_KEY,
          fingerprint(raw),
          encodePayload(updatedMap, true)
        );
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    await this.appendAdminAuditLog({
      id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      actor_uid: admin.uid,
      actor_username: admin.username,
      action: 'platform_stk_update',
      reference: purpose,
      reason: 'Removed platform Daraja STK gateway profile',
      created_at: nowUtcIso(),
    }).catch(() => undefined);
    return listPublicPlatformStkProfiles({
      storedMap: updatedMap,
      kekSecret: await this.platformDarajaKekSecretAsync(),
      requireExplicitKek: isStrictSecretsEnvironment(),
      envFallback: this.platformStkEnvFallback(),
      baseUrl,
    });
  }

  async adminListSubscriptionPayments(
    admin: StoredUserRecord,
    opts?: { status?: string; method?: string; q?: string }
  ): Promise<BusinessSubscriptionPayment[]> {
    this.requireAdmin(admin);
    const list = await this.loadSubscriptionPaymentsList();
    const statusF = String(opts?.status || '').trim().toLowerCase();
    const methodF = String(opts?.method || '').trim().toLowerCase();
    const q = String(opts?.q || '').trim().toLowerCase();
    return list.filter((p) => {
      if (statusF && statusF !== 'all' && p.status !== statusF) return false;
      if (methodF && methodF !== 'all' && p.method !== methodF) return false;
      if (q) {
        const hay = `${p.username} ${p.shop_name || ''} ${p.reference || ''} ${p.mpesa_receipt || ''} ${p.phone || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  async adminResolveSubscriptionPayment(
    admin: StoredUserRecord,
    payload: Record<string, unknown>
  ) {
    this.requireAdmin(admin);
    const action = String(payload.action || 'mark_paid').trim();
    const stamp = nowUtcIso();

    if (action === 'record_direct') {
      const targetUid = String(payload.uid || '').trim();
      if (!targetUid) throw new ApiError(400, 'Target business UID is required');
      const targetUser = await this.userByUid(targetUid);
      if (!targetUser) throw new ApiError(404, 'Business account not found');
      const refClean = String(payload.reference || '').trim().slice(0, 80);
      const notesClean = String(payload.notes || payload.reason || '').trim().slice(0, 240);
      if (refClean.length < 2) {
        throw new ApiError(400, 'Receipt / transaction reference number is required when logging cash or manual payments.');
      }
      if (notesClean.length < 3) {
        throw new ApiError(400, 'Enter a reason or collector note for the immutable audit log.');
      }
      const tierId = normalizeSubscriptionTierId(payload.tier);
      const billing: 'monthly' | 'annual' = payload.billing === 'annual' ? 'annual' : 'monthly';
      const rawMethod = String(payload.method || 'cash').trim().toLowerCase();
      const method: SubscriptionPaymentMethod =
        rawMethod === 'mpesa_manual' ||
        rawMethod === 'bank_transfer' ||
        rawMethod === 'card' ||
        rawMethod === 'mpesa_stk'
          ? rawMethod
          : 'cash';

      const pricing = await this.getPricingConfig();
      const spec = resolveSubscriptionTierSpec(tierId, pricing);
      const curEnt = await this.computeUserEntitlements(targetUser, undefined, pricing);
      const baseAmount = billing === 'annual' ? spec.annual_kes : spec.monthly_kes;
      const customAmtRaw =
        payload.amount_kes !== undefined && payload.amount_kes !== ''
          ? Number(payload.amount_kes)
          : undefined;
      const disc = applySubscriptionDiscount(baseAmount, curEnt.discount_pct);
      const finalAmt =
        customAmtRaw !== undefined && Number.isFinite(customAmtRaw) && customAmtRaw >= 0
          ? Math.round(customAmtRaw)
          : disc.final_amount_kes;

      const payment: BusinessSubscriptionPayment = {
        id: `sub_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        uid: targetUser.uid,
        username: targetUser.username,
        shop_name: targetUser.vendor_profile?.shop_name || targetUser.username,
        business_type: normalizeBusinessVerticalId(targetUser.vendor_profile?.business_type),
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
        marked_paid_by: admin.username,
      };

      for (let attempt = 0; attempt < 4; attempt += 1) {
        const raw = await this.kv.get(SUBSCRIPTION_PAYMENTS_KEY);
        const list = decodePayload<BusinessSubscriptionPayment[]>(raw) || [];
        list.unshift(payment);
        try {
          await this.kv.saveIfUnchanged(
            SUBSCRIPTION_PAYMENTS_KEY,
            fingerprint(raw),
            encodePayload(list.slice(0, 1000), true)
          );
          break;
        } catch (err) {
          if (err instanceof ConflictError && attempt < 3) continue;
          throw err;
        }
      }

      const { license, entitlements } = await this.activatePaidSubscriptionForUid(
        targetUser.uid,
        tierId,
        billing
      );
      await this.appendAdminAuditLog({
        id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        actor_uid: admin.uid,
        actor_username: admin.username,
        action: 'subscription_record_direct',
        target_uid: targetUser.uid,
        target_username: targetUser.username,
        reference: refClean,
        reason: notesClean,
        amount_kes: finalAmt,
        details: `${tierId}/${billing} via ${method}`,
        created_at: stamp,
      }).catch(() => undefined);
      return { ok: true, payment, license, entitlements };
    }

    const paymentId = String(payload.payment_id || '').trim();
    if (!paymentId) throw new ApiError(400, 'payment_id is required');

    let updatedPayment: BusinessSubscriptionPayment | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(SUBSCRIPTION_PAYMENTS_KEY);
      const list = decodePayload<BusinessSubscriptionPayment[]>(raw) || [];
      const idx = list.findIndex((p) => p.id === paymentId);
      if (idx < 0) throw new ApiError(404, 'Subscription payment invoice not found');
      const cur = list[idx];
      const nextStatus = action === 'reject' ? 'cancelled' : 'paid';
      const ref = String(payload.reference || cur.reference || '').trim().slice(0, 80) || undefined;
      const notes = String(payload.notes || payload.reason || cur.notes || '').trim().slice(0, 240) || undefined;
      if (nextStatus === 'paid') {
        if (!ref || ref.length < 2) {
          throw new ApiError(400, 'Enter a receipt or reference number before approving this payment.');
        }
        if (!notes || notes.length < 3) {
          throw new ApiError(400, 'Enter an approval reason or collector note for the audit log.');
        }
      }
      const next: BusinessSubscriptionPayment = {
        ...cur,
        status: nextStatus,
        ...(ref ? { reference: ref } : {}),
        ...(notes ? { notes } : {}),
        ...(nextStatus === 'paid' && cur.method === 'mpesa_manual' && ref ? { mpesa_receipt: ref } : {}),
        ...(nextStatus === 'paid' ? { paid_at: cur.paid_at || stamp, marked_paid_by: admin.username } : {}),
        updated_at: stamp,
      };
      list[idx] = next;
      try {
        await this.kv.saveIfUnchanged(
          SUBSCRIPTION_PAYMENTS_KEY,
          fingerprint(raw),
          encodePayload(list.slice(0, 1000), true)
        );
        updatedPayment = next;
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }

    if (!updatedPayment) throw new ApiError(404, 'Subscription payment invoice not found');

    if (updatedPayment.status === 'paid') {
      if (updatedPayment.payment_purpose === 'ETIMS_ADDON') {
        const { entitlements } = await this.activateEtimsAddonForUid(
          updatedPayment.uid,
          updatedPayment.billing
        );
        await this.appendAdminAuditLog({
          id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
          actor_uid: admin.uid,
          actor_username: admin.username,
          action: 'subscription_mark_paid',
          target_uid: updatedPayment.uid,
          target_username: updatedPayment.username,
          reference: updatedPayment.reference,
          reason: updatedPayment.notes || 'eTIMS Add-on payment approved',
          amount_kes: updatedPayment.amount_kes,
          details: `ETIMS_ADDON/${updatedPayment.billing} (${updatedPayment.id})`,
          created_at: stamp,
        }).catch(() => undefined);
        return { ok: true, payment: updatedPayment, entitlements };
      }

      const { license, entitlements } = await this.activatePaidSubscriptionForUid(
        updatedPayment.uid,
        updatedPayment.tier,
        updatedPayment.billing
      );
      await this.appendAdminAuditLog({
        id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        actor_uid: admin.uid,
        actor_username: admin.username,
        action: 'subscription_mark_paid',
        target_uid: updatedPayment.uid,
        target_username: updatedPayment.username,
        reference: updatedPayment.reference,
        reason: updatedPayment.notes || 'Manual payment approved',
        amount_kes: updatedPayment.amount_kes,
        details: `${updatedPayment.tier}/${updatedPayment.billing} (${updatedPayment.id})`,
        created_at: stamp,
      }).catch(() => undefined);
      return { ok: true, payment: updatedPayment, license, entitlements };
    }

    return { ok: true, payment: updatedPayment };
  }

  async adminSetVendorEtimsOverride(
    admin: StoredUserRecord,
    payload: Record<string, unknown>
  ) {
    this.requireAdmin(admin);
    const uid = String(payload.uid || '').trim();
    if (!uid) throw new ApiError(400, 'Business uid is required');
    const targetUser = await this.userByUid(uid);
    if (!targetUser) throw new ApiError(404, 'Business account not found');

    const enable = payload.etims_enabled !== false;
    const reason = String(payload.reason || '').trim().slice(0, 200) || (enable ? 'Admin eTIMS access granted' : 'Admin eTIMS override revoked');
    const rawExpires = typeof payload.expires_at === 'string' && payload.expires_at.trim()
      ? payload.expires_at.trim().slice(0, 40)
      : null;
    if (enable && rawExpires) {
      const ms = Date.parse(rawExpires);
      if (!Number.isFinite(ms) || ms <= Date.now()) {
        throw new ApiError(400, 'eTIMS expiry date must be in the future.');
      }
    }

    const stamp = nowUtcIso();
    await this.mutateVendorState(uid, (doc) => {
      doc.etims_enabled = enable;
      doc.etims_expires_at = enable ? rawExpires : null;
      doc.etims_source = enable ? 'admin_override' : 'disabled';
      doc.etims_override_reason = enable ? reason : null;
      return { changed: true, result: null };
    });

    const entitlements = await this.computeUserEntitlements(targetUser);
    await this.appendAdminAuditLog({
      id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      actor_uid: admin.uid,
      actor_username: admin.username,
      action: enable ? 'etims_override_set' : 'etims_override_remove',
      target_uid: uid,
      target_username: targetUser.username,
      reason,
      details: enable ? `etims=ON exp=${rawExpires || 'INDEFINITE'}` : 'etims=REVOKED',
      created_at: stamp,
    }).catch(() => undefined);

    return { ok: true, entitlements };
  }

  async adminSetVendorOverride(
    admin: StoredUserRecord,
    payload: Record<string, unknown>
  ) {
    this.requireAdmin(admin);
    const uid = String(payload.uid || '').trim();
    if (!uid) throw new ApiError(400, 'Business uid is required');
    const targetUser = await this.userByUid(uid);
    if (!targetUser) throw new ApiError(404, 'Business account not found');

    const clear = payload.clear === true;
    const compTierRaw = payload.comp_free_tier;
    const compTier =
      !clear && compTierRaw && String(compTierRaw) !== 'none'
        ? normalizeSubscriptionTierId(compTierRaw)
        : null;
    const rawDiscount = clear ? 0 : Number(payload.discount_pct ?? 0);
    const discountPct = Number.isFinite(rawDiscount)
      ? Math.max(0, Math.min(100, Math.round(rawDiscount)))
      : 0;
    const expiresAt =
      !clear && typeof payload.expires_at === 'string' && payload.expires_at.trim()
        ? payload.expires_at.trim().slice(0, 40)
        : null;
    const lifetimeFounding = !clear && payload.lifetime_founding === true;
    const reason =
      !clear && typeof payload.reason === 'string' && payload.reason.trim()
        ? payload.reason.trim().slice(0, 200)
        : undefined;

    const stamp = nowUtcIso();
    const isEmpty = clear || ((!compTier || compTier === 'free') && discountPct === 0);
    if (!isEmpty && !expiresAt && !lifetimeFounding) {
      throw new ApiError(
        400,
        'Specify an expiry date or explicitly check "Lifetime Founding Member" for indefinite overrides.'
      );
    }
    if (!isEmpty && expiresAt) {
      const expMs = Date.parse(expiresAt);
      if (!Number.isFinite(expMs) || expMs <= Date.now()) {
        throw new ApiError(400, 'Override expiry date must be in the future.');
      }
    }

    const overrideObj: VendorSubscriptionOverride | null = isEmpty
      ? null
      : {
          uid,
          username: targetUser.username,
          shop_name: targetUser.vendor_profile?.shop_name || targetUser.username,
          business_type: normalizeBusinessVerticalId(targetUser.vendor_profile?.business_type),
          comp_free_tier: compTier && compTier !== 'free' ? compTier : null,
          expires_at: lifetimeFounding ? null : expiresAt,
          lifetime_founding: lifetimeFounding,
          discount_pct: discountPct,
          reason,
          granted_by: admin.username,
          granted_at: stamp,
        };

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(VENDOR_OVERRIDES_KEY);
      const map = decodePayload<Record<string, VendorSubscriptionOverride>>(raw) || {};
      if (overrideObj) map[uid] = overrideObj;
      else delete map[uid];
      try {
        await this.kv.saveIfUnchanged(
          VENDOR_OVERRIDES_KEY,
          fingerprint(raw),
          encodePayload(map, true)
        );
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }

    const pricing = await this.getPricingConfig();
    const curState = await this.loadVendorState(uid);
    let updatedEnt = resolveEffectiveBusinessEntitlements({
      uid: targetUser.uid,
      username: targetUser.username,
      admin: targetUser.admin,
      businessType: targetUser.vendor_profile?.business_type,
      storedTier: curState.subscription_tier,
      billing: curState.subscription_billing,
      paidUntil: this.resolveVendorPaidUntil(targetUser, curState),
      growthTrialStartedAt: targetUser.vendor_profile?.growth_trial_started_at || null,
      growthTrialEndsAt: targetUser.vendor_profile?.growth_trial_ends_at || null,
      etimsEnabled: curState.etims_enabled,
      etimsExpiresAt: curState.etims_expires_at || null,
      etimsSource: curState.etims_source || null,
      etimsOverrideReason: curState.etims_override_reason || null,
      pricing,
      override: overrideObj,
      skuCount: curState.skus.length,
      staff: (curState.staff || []).map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
    });
    const freshLicense = await this.issueSignedLicense(
      uid,
      updatedEnt.effective_tier,
      curState.subscription_billing || 'monthly',
      pricing
    );
    await this.mutateVendorState(uid, (doc) => {
      doc.subscription_override = overrideObj;
      doc.license = freshLicense;
      if (doc.staff && doc.staff.length > 0) {
        const tr = computeDowngradeStaffTransition({ staff: doc.staff, entitlements: updatedEnt });
        const pausedSet = new Set(tr.pausedIds);
        const restoredSet = new Set(tr.restoredIds);
        doc.staff = doc.staff.map((m) =>
          pausedSet.has(m.id)
            ? { ...m, active: false, status: 'paused_by_downgrade' as const }
            : restoredSet.has(m.id)
              ? { ...m, active: true, status: 'active' as const }
              : m
        );
      }
      return { changed: true, result: null };
    });
    updatedEnt = await this.computeUserEntitlements(targetUser, undefined, pricing);

    await this.appendAdminAuditLog({
      id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      actor_uid: admin.uid,
      actor_username: admin.username,
      action: overrideObj ? 'subscription_override_set' : 'subscription_override_remove',
      target_uid: uid,
      target_username: targetUser.username,
      reason: reason || (overrideObj ? 'Admin override granted' : 'Admin override cleared'),
      details: overrideObj
        ? `tier=${overrideObj.comp_free_tier || 'none'}, discount=${discountPct}%, exp=${overrideObj.lifetime_founding ? 'LIFETIME_FOUNDING' : overrideObj.expires_at}`
        : 'Cleared override',
      created_at: stamp,
    }).catch(() => undefined);

    return { ok: true, override: overrideObj, entitlements: updatedEnt, license: freshLicense };
  }

  private async listAllActiveUsers(extraUids: string[] = []): Promise<StoredUserRecord[]> {
    await this.ensureShardedAuth();
    const shardKeys = Array.from(
      { length: ACCOUNT_SHARD_COUNT },
      (_, i) => `${DIR_ACCOUNTS_SHARD_PREFIX}${i}`
    );
    const shardRaws = await this.kv.getMany(shardKeys);
    const uidSet = new Set<string>(extraUids.filter(Boolean));
    for (const r of shardRaws) {
      if (!r) continue;
      const list = decodePayload<AdminAccountSummary[]>(r) || [];
      for (const acc of list) {
        if (acc?.uid) uidSet.add(acc.uid);
      }
    }
    if (uidSet.size === 0) return [];
    const userMap = await this.usersByUids(Array.from(uidSet));
    return Array.from(userMap.values());
  }

  async adminGetDeepSummary(admin: StoredUserRecord): Promise<AdminDeepSummaryResponse> {
    this.requireAdmin(admin);
    const [subPayments, overridesMap, pricing, adsDoc, eventsRaw, mpesaRaw, failedStkLogs, adminAuditLogs] =
      await Promise.all([
        this.loadSubscriptionPaymentsList(),
        this.loadVendorOverridesMap(),
        this.getPricingConfig(),
        this.kv.get(MARKET_ADS_KEY),
        this.kv.get(EVENTS_KEY),
        this.kv.get(MPESA_PAYMENTS_KEY),
        this.loadFailedStkLogs(),
        this.loadAdminAuditLogs(),
      ]);
    const extraUids = [
      ...subPayments.map((p) => p.uid),
      ...Object.keys(overridesMap),
    ];
    const allUsers = await this.listAllActiveUsers(extraUids);

    const vendorUsers = allUsers.filter((u) => u.role === 'vendor' || u.admin);
    const vendorStates = await Promise.all(
      vendorUsers.map((u) => this.loadVendorState(u.uid).catch(() => this.emptyVendorState()))
    );

    const vendorsInput: VendorUsageSummaryInput[] = vendorUsers.map((u, idx) => {
      const st = vendorStates[idx];
      const staff = st.staff || [];
      return {
        uid: u.uid,
        username: u.username,
        admin: Boolean(u.admin),
        approved: u.approved !== false,
        created: u.created,
        vendorProfile: u.vendor_profile || null,
        storedTier: st.subscription_tier || 'free',
        billing: st.subscription_billing || 'monthly',
        paidUntil: this.resolveVendorPaidUntil(u, st),
        growthTrialStartedAt: u.vendor_profile?.growth_trial_started_at || null,
        growthTrialEndsAt: u.vendor_profile?.growth_trial_ends_at || null,
        skuCount: st.skus.length,
        staffCount: staff.filter((s) => s.active !== false).length,
        managerCount: staff.filter((s) => s.active !== false && s.role === 'manager').length,
        pausedStaffCount: staff.filter((s) => s.status === 'paused_by_downgrade' && s.active === false).length,
        etimsEnabled: st.etims_enabled,
        etimsExpiresAt: st.etims_expires_at || null,
        etimsSource: st.etims_source || null,
        etimsOverrideReason: st.etims_override_reason || null,
        override: overridesMap[u.uid] || st.subscription_override || null,
      };
    });

    const ads = decodePayload<{ ads?: SponsoredAd[] }>(adsDoc)?.ads || [];
    const events = decodePayload<LocalEvent[]>(eventsRaw) || [];
    const mpesaPayments = decodePayload<MpesaPaymentRecord[]>(mpesaRaw) || [];

    return buildAdminDeepSummary({
      vendorsInput,
      subscriptionPayments: subPayments,
      overrides: Object.values(overridesMap),
      mpesaPayments,
      failedStkLogs,
      adminAuditLogs,
      ads,
      events,
      pricing,
      nowIso: nowUtcIso(),
    });
  }

  async recordCompactSalesBatch(user: StoredUserRecord, payload: Record<string, unknown>) {
    if (user.role !== 'vendor' && !user.admin) {
      throw new ApiError(403, 'Vendor account required');
    }
    let batch: CompactBatchPayload;
    if (typeof payload.payload_gz_b64 === 'string' && payload.payload_gz_b64.trim()) {
      batch = await gzipDecompressJsonBase64<CompactBatchPayload>(payload.payload_gz_b64.trim());
    } else if (payload && typeof payload === 'object' && Array.isArray(payload.lines)) {
      batch = payload as unknown as CompactBatchPayload;
    } else {
      throw new ApiError(400, 'Provide payload_gz_b64 or compact batch lines');
    }

    const batchId = String(batch.batch_id || '').trim() || `bat_${crypto.randomBytes(5).toString('hex')}`;
    const branchId = String(batch.branch_id || 'main').trim().slice(0, 48) || 'main';
    const businessDate = /^\d{4}-\d{2}-\d{2}$/.test(String(batch.business_date || ''))
      ? String(batch.business_date)
      : todayIso();
    const lines: CompactBatchSaleLine[] = Array.isArray(batch.lines) ? batch.lines : [];
    if (lines.length === 0) {
      throw new ApiError(400, 'Compact batch contains zero sale lines');
    }

    const stamp = nowUtcIso();
    const stockDisplayMode = user.vendor_profile?.stock_display_mode === 'relative' ? 'relative' : 'exact';

    const commit = await this.mutateVendorState(user.uid, (doc) => {
      const seen = new Set(doc.batch_ids_seen || []);
      if (seen.has(batchId)) {
        return {
          changed: false,
          result: {
            idempotent_replay: true,
            batch_id: batchId,
            applied_lines: 0,
            skus: doc.skus,
            sales: doc.sales,
            needsListingRebuild: false,
          },
        };
      }

      const cfg = sanitizePublicEtimsConfig(
        doc.etims_config,
        Boolean(doc.etims_cmc_enc),
        doc.etims_cmc_masked || undefined
      );
      const added: VendorSale[] = [];
      let needsListingRebuild = false;

      for (const ln of lines) {
        if (!ln || typeof ln !== 'object') continue;
        const sku = doc.skus.find((s) => s.id === ln.s);
        if (!sku) continue;
        const qty = Number(ln.q || 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const unitPrice = Number(ln.p ?? sku.sell_price);
        const total = roundHalfUp2(Number.isFinite(unitPrice) && unitPrice >= 0 ? qty * unitPrice : qty * sku.sell_price);
        const cogs = roundHalfUp2(qty * sku.cost_price);
        const prevUnits = sku.units_remaining;
        sku.units_remaining = Math.max(0, Math.round((sku.units_remaining - qty) * 1000) / 1000);
        sku.updated = stamp;

        const safetyBuf =
          sku.stock_safety_buffer !== undefined
            ? sku.stock_safety_buffer
            : user.vendor_profile?.stock_safety_buffer ?? 0;
        if (!shouldSkipRelativeListingWrite(prevUnits, sku.units_remaining, sku.reorder_level, safetyBuf, stockDisplayMode)) {
          needsListingRebuild = true;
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
        const receiptId = String(ln.r || `${batchId}_${added.length}`).slice(0, 48);
        const lineDate = ln.ts ? new Date(ln.ts).toISOString().slice(0, 10) : businessDate;
        added.push({
          id: crypto.randomBytes(5).toString('hex'),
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

      doc.sales = [...added, ...doc.sales].slice(0, MAX_VENDOR_LOGS);
      doc.batch_ids_seen = [batchId, ...(doc.batch_ids_seen || [])].slice(0, 200);
      return {
        changed: true,
        result: {
          idempotent_replay: false,
          batch_id: batchId,
          applied_lines: added.length,
          skus: doc.skus,
          sales: doc.sales,
          needsListingRebuild,
        },
      };
    });

    if (commit.needsListingRebuild) {
      await this.rebuildPublicVendorListings(user, commit.skus);
    }

    return {
      ok: true,
      batch_id: commit.batch_id,
      idempotent_replay: commit.idempotent_replay,
      applied_lines: commit.applied_lines,
      skus: commit.skus,
      sales: commit.sales,
    };
  }

  async optimizeConsumerBasketRoute(
    _user: StoredUserRecord | null,
    payload: Record<string, unknown>
  ) {
    const rawItems = Array.isArray(payload.trip_items) ? payload.trip_items : [];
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
      payload.consumer_location && typeof payload.consumer_location === 'object'
        ? (payload.consumer_location as ConsumerLocationPreference)
        : null;
    const maxDistanceKm =
      payload.max_distance_km !== undefined && Number.isFinite(Number(payload.max_distance_km))
        ? Number(payload.max_distance_km)
        : undefined;
    const limit =
      payload.limit !== undefined && Number.isFinite(Number(payload.limit))
        ? Number(payload.limit)
        : 6;

    const feed = await this.getVendorFeed(null, {
      county: loc?.county || undefined,
      limit: 500,
    });
    const vendorListings = feed.changed ? feed.listings : [];
    return optimizeConsumerBasket({
      tripItems,
      vendorListings,
      consumerLocation: loc,
      maxDistanceKm,
      limit,
    });
  }

  // ---------- Canonical WebP Media Storage (D1/KV Inline WebP Default + R2 Toggle) ----------

  async uploadCanonicalMedia(
    user: StoredUserRecord,
    payload: Record<string, unknown>
  ): Promise<{
    ok: boolean;
    deduplicated: boolean;
    storage_adapter: 'd1_inline_webp' | 'cloudflare_r2';
    media_id: string;
    canonical_id: string;
    url: string;
    size_bytes: number;
  }> {
    const dataUrl = String(payload.data_url || '').trim();
    const m = dataUrl.match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/i);
    if (!m) {
      throw new ApiError(400, 'Upload a compressed WebP or JPEG data URL (under 80KB).');
    }
    const mimeType = m[1].toLowerCase();
    const bin = Buffer.from(m[2], 'base64');
    if (bin.length > 105 * 1024) {
      throw new ApiError(413, 'Media exceeds WebP target. Please compress before upload.');
    }
    const contentHash = crypto.createHash('sha256').update(bin).digest('hex');
    const requestedCanon = String(payload.canonical_id || '').trim().slice(0, 120);
    const canonicalId = requestedCanon || `hash_${contentHash.slice(0, 24)}`;
    const policies = await this.getPolicies();
    const preferredMode = policies.storage_mode === 'cloudflare_r2' ? 'cloudflare_r2' : 'd1_inline_webp';

    interface CanonicalMediaDocEntry {
      media_id: string;
      canonical_id: string;
      content_hash: string;
      mime_type: string;
      width: number;
      height: number;
      size_bytes: number;
      base64: string;
      uploaded_by: string;
      created_at: string;
    }

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(CANONICAL_MEDIA_KEY);
      const map = decodePayload<Record<string, CanonicalMediaDocEntry>>(raw) || {};
      const existingByHash = Object.values(map).find(
        (entry) => entry.content_hash === contentHash
      );
      if (existingByHash) {
        return {
          ok: true,
          deduplicated: true,
          storage_adapter: preferredMode,
          media_id: existingByHash.media_id,
          canonical_id: existingByHash.canonical_id,
          url: `/api/media/${encodeURIComponent(existingByHash.canonical_id)}`,
          size_bytes: existingByHash.size_bytes,
        };
      }
      const existingCanon = map[canonicalId];
      const mediaId = existingCanon?.media_id || `med_${crypto.randomBytes(6).toString('hex')}`;
      map[canonicalId] = {
        media_id: mediaId,
        canonical_id: canonicalId,
        content_hash: contentHash,
        mime_type: mimeType,
        width: Math.max(0, Math.round(Number(payload.width || 0))),
        height: Math.max(0, Math.round(Number(payload.height || 0))),
        size_bytes: bin.length,
        base64: m[2],
        uploaded_by: user.uid,
        created_at: nowUtcIso(),
      };
      try {
        await this.kv.saveIfUnchanged(CANONICAL_MEDIA_KEY, fingerprint(raw), encodePayload(map, true));
        return {
          ok: true,
          deduplicated: false,
          storage_adapter: 'd1_inline_webp',
          media_id: mediaId,
          canonical_id: canonicalId,
          url: `/api/media/${encodeURIComponent(canonicalId)}`,
          size_bytes: bin.length,
        };
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    throw new ApiError(409, 'Media storage is busy. Try again.');
  }

  async getCanonicalMedia(rawParam: string): Promise<{ bytes: Buffer; mime_type: string } | null> {
    const needle = String(rawParam || '').trim();
    if (!needle) return null;
    const raw = await this.kv.get(CANONICAL_MEDIA_KEY);
    const map = decodePayload<
      Record<
        string,
        { media_id: string; canonical_id: string; mime_type: string; base64: string }
      >
    >(raw);
    if (!map) return null;
    const hit =
      map[needle] ||
      Object.values(map).find((e) => e.canonical_id === needle || e.media_id === needle) ||
      null;
    if (!hit?.base64) return null;
    return {
      bytes: Buffer.from(hit.base64, 'base64'),
      mime_type: hit.mime_type || 'image/webp',
    };
  }

  // ---------- Business Double-Entry ERP, Fixed Assets & Affiliate ROI ----------

  private async loadBusinessErpDoc(uid: string): Promise<{
    coa: CoaAccount[];
    balances: AccountBalanceRollup[];
    journals: JournalEntryRecord[];
    fixed_assets: FixedAssetRecord[];
  }> {
    const raw = await this.kv.get(ERP_STATE_PREFIX + uid);
    const parsed = decodePayload<{
      coa?: CoaAccount[];
      balances?: AccountBalanceRollup[];
      journals?: JournalEntryRecord[];
      fixed_assets?: FixedAssetRecord[];
    }>(raw);
    return {
      coa: Array.isArray(parsed?.coa) ? parsed.coa : [],
      balances: Array.isArray(parsed?.balances) ? parsed.balances : [],
      journals: Array.isArray(parsed?.journals) ? parsed.journals : [],
      fixed_assets: Array.isArray(parsed?.fixed_assets) ? parsed.fixed_assets : [],
    };
  }

  private async mutateBusinessErpDoc<T>(
    uid: string,
    fn: (doc: {
      coa: CoaAccount[];
      balances: AccountBalanceRollup[];
      journals: JournalEntryRecord[];
      fixed_assets: FixedAssetRecord[];
    }) => { changed: boolean; result: T }
  ): Promise<T> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const raw = await this.kv.get(ERP_STATE_PREFIX + uid);
      const doc = decodePayload<{
        coa?: CoaAccount[];
        balances?: AccountBalanceRollup[];
        journals?: JournalEntryRecord[];
        fixed_assets?: FixedAssetRecord[];
      }>(raw);
      const next = {
        coa: Array.isArray(doc?.coa) ? doc.coa : [],
        balances: Array.isArray(doc?.balances) ? doc.balances : [],
        journals: Array.isArray(doc?.journals) ? doc.journals : [],
        fixed_assets: Array.isArray(doc?.fixed_assets) ? doc.fixed_assets : [],
      };
      const out = fn(next);
      if (!out.changed) return out.result;
      try {
        await this.kv.saveIfUnchanged(
          ERP_STATE_PREFIX + uid,
          fingerprint(raw),
          encodePayload(next, true)
        );
        return out.result;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 4) continue;
        throw err;
      }
    }
    throw new ApiError(409, 'Accounting ledger is busy. Try again.');
  }

  private async ensureBusinessCoaSeededNode(uid: string, businessType?: string): Promise<CoaAccount[]> {
    const seeded = seedChartOfAccountsForBusiness(uid, businessType);
    return this.mutateBusinessErpDoc(uid, (doc) => {
      const existingByCode = new Map(doc.coa.map((c) => [c.account_code, c]));
      let changed = false;
      for (const s of seeded) {
        const cur = existingByCode.get(s.account_code);
        if (!cur) {
          doc.coa.push(s);
          changed = true;
        } else if (
          (s.account_code === '1300' || s.account_code === '1350') &&
          (cur.name !== s.name || cur.subtype !== s.subtype)
        ) {
          cur.name = s.name;
          cur.subtype = s.subtype;
          changed = true;
        }
      }
      doc.coa.sort((a, b) => a.account_code.localeCompare(b.account_code));
      return { changed, result: doc.coa };
    });
  }

  private async postBalancedJournalNode(
    uid: string,
    entry: JournalEntryRecord | null,
    coa: CoaAccount[]
  ): Promise<void> {
    if (!entry || !entry.lines || entry.lines.length < 2) return;
    await this.mutateBusinessErpDoc(uid, (doc) => {
      if (
        entry.source_id &&
        entry.source_type !== 'MANUAL' &&
        doc.journals.some(
          (j) => j.source_type === entry.source_type && j.source_id === entry.source_id
        )
      ) {
        return { changed: false, result: null };
      }
      const activeCoa = doc.coa.length ? doc.coa : coa;
      const coaByCode = new Map(activeCoa.map((c) => [c.account_code, c]));
      doc.journals = [entry, ...doc.journals].slice(0, 1500);
      for (const ln of entry.lines || []) {
        const acct = coaByCode.get(ln.account_code);
        const debitNormal = acct ? acct.normal_side === 'DEBIT' : true;
        const netDelta = debitNormal ? ln.debit_kes - ln.credit_kes : ln.credit_kes - ln.debit_kes;
        const existingBal = doc.balances.find(
          (b) => b.account_code === ln.account_code && b.period_ym === entry.period_ym
        );
        if (existingBal) {
          existingBal.debit_total = roundHalfUp2(existingBal.debit_total + ln.debit_kes);
          existingBal.credit_total = roundHalfUp2(existingBal.credit_total + ln.credit_kes);
          existingBal.net_balance = roundHalfUp2(existingBal.net_balance + netDelta);
          existingBal.updated_at = entry.created_at;
        } else {
          doc.balances.push({
            business_id: uid,
            account_code: ln.account_code,
            period_ym: entry.period_ym,
            debit_total: roundHalfUp2(ln.debit_kes),
            credit_total: roundHalfUp2(ln.credit_kes),
            net_balance: roundHalfUp2(netDelta),
            updated_at: entry.created_at,
          });
        }
      }
      return { changed: true, result: null };
    });
  }

  private async backfillBusinessErpIfEmptyNode(
    user: StoredUserRecord,
    state: VendorStateDocument
  ): Promise<CoaAccount[]> {
    const coa = await this.ensureBusinessCoaSeededNode(user.uid, user.vendor_profile?.business_type);
    const cur = await this.loadBusinessErpDoc(user.uid);
    if (cur.journals.length > 0) return cur.coa.length ? cur.coa : coa;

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
        });
        await this.postBalancedJournalNode(user.uid, cn, coa).catch(() => undefined);
      } else {
        const j = buildJournalForPosSalesBatch({
          journalId: `j_bf_pos_${rcptId.slice(0, 18)}`,
          businessId: user.uid,
          businessType: user.vendor_profile?.business_type,
          entryDate: (lines[0]?.date || nowUtcIso()).slice(0, 10),
          receiptId: rcptId,
          receiptNo: lines[0]?.receipt_no || rcptId,
          sales: lines,
          createdBy: user.username,
        });
        await this.postBalancedJournalNode(user.uid, j, coa).catch(() => undefined);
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
      });
      await this.postBalancedJournalNode(user.uid, rj, coa).catch(() => undefined);
    }
    return coa;
  }

  private async redeemAffiliateCodeOnSaleNode(opts: {
    user: StoredUserRecord;
    redeemCode: string;
    saleId: string;
    kraRcptNo: string;
    actualOrderTotalKes: number;
    coa: CoaAccount[];
  }) {
    const code = String(opts.redeemCode || '').trim().toUpperCase();
    if (!code) return null;
    const stamp = nowUtcIso();
    const cycleYm = stamp.slice(0, 7);
    let redeemedAttr: AffiliateAttributionRecord | null = null;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(AFFILIATE_ATTRS_KEY);
      const list = decodePayload<AffiliateAttributionRecord[]>(raw) || [];
      const idx = list.findIndex((a) => a.code === code && a.business_id === opts.user.uid);
      if (idx < 0) return null;
      const cur = list[idx];
      const prof = opts.user.vendor_profile;
      const rate = prof?.affiliate_opt_in
        ? Math.max(0, Math.min(35, Number(cur.commission_rate_pct || prof.affiliate_commission_rate || 5)))
        : 0;
      const gmv = Math.max(0, Number(opts.actualOrderTotalKes || cur.order_total_kes || 0));
      const commissionKes = Math.round(((gmv * rate) / 100) * 100) / 100;
      const updated: AffiliateAttributionRecord = {
        ...cur,
        status: 'REDEEMED_AND_PAID',
        sale_id: opts.saleId,
        kra_rcpt_no: opts.kraRcptNo,
        order_total_kes: gmv,
        commission_rate_pct: rate,
        commission_amount_kes: commissionKes,
        billed_cycle_ym: cycleYm,
        redeemed_at: stamp,
      };
      list[idx] = updated;
      try {
        await this.kv.saveIfUnchanged(AFFILIATE_ATTRS_KEY, fingerprint(raw), encodePayload(list, true));
        redeemedAttr = updated;
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(MARKETPLACE_ORDERS_KEY);
      const orders = decodePayload<MarketplaceOrder[]>(raw) || [];
      const idx = orders.findIndex((o) => o.order_code === code && o.business_id === opts.user.uid);
      if (idx < 0) break;
      orders[idx] = {
        ...orders[idx],
        status: 'REDEEMED_AND_PAID',
        payment_status: 'PAID_TO_VENDOR',
        redeemed_sale_id: opts.saleId,
        kra_rcpt_no: opts.kraRcptNo,
        updated_at: stamp,
      };
      try {
        await this.kv.saveIfUnchanged(MARKETPLACE_ORDERS_KEY, fingerprint(raw), encodePayload(orders, true));
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        break;
      }
    }

    if (redeemedAttr && redeemedAttr.commission_amount_kes > 0) {
      const bizExp = buildBalancedJournalEntry({
        id: `j_aff_exp_${code}`,
        business_id: opts.user.uid,
        entry_date: stamp.slice(0, 10),
        source_type: 'AFFILIATE',
        source_id: code,
        memo: `Maze Affiliate Commission (${redeemedAttr.commission_rate_pct}%) · ${code}`,
        created_by: opts.user.username,
        lines: [
          {
            account_code: '5260',
            debit_kes: redeemedAttr.commission_amount_kes,
            credit_kes: 0,
            line_memo: `Attributed GMV KES ${redeemedAttr.order_total_kes}`,
          },
          {
            account_code: '2010',
            debit_kes: 0,
            credit_kes: redeemedAttr.commission_amount_kes,
            line_memo: 'Payable to Maze Platform',
          },
        ],
      });
      await this.postBalancedJournalNode(opts.user.uid, bizExp, opts.coa).catch(() => undefined);
    }

    return redeemedAttr ? { code, commission_kes: redeemedAttr.commission_amount_kes } : null;
  }

  async getBusinessErpSummary(
    user: StoredUserRecord,
    rawPeriodYm?: string
  ): Promise<BusinessErpSummaryResponse> {
    const periodYm = /^\d{4}-\d{2}$/.test(String(rawPeriodYm || ''))
      ? String(rawPeriodYm)
      : todayIso().slice(0, 7);
    const [state, entitlements] = await Promise.all([
      this.loadVendorState(user.uid),
      this.computeUserEntitlements(user),
    ]);
    await this.backfillBusinessErpIfEmptyNode(user, state);
    const erpDoc = await this.loadBusinessErpDoc(user.uid);
    const taxRegime = state.etims_config?.tax_regime || user.vendor_profile?.tax_regime || 'vat_registered';
    const statements = buildStatementsFromBalances({
      coa: erpDoc.coa,
      balances: erpDoc.balances,
      periodYm,
      taxRegime,
    });
    const starterTaste = computeStarterTasteSummary({
      sales: state.sales || [],
      restocks: state.restocks || [],
      statements,
      nowIso: nowUtcIso(),
    });
    const verticalKpis = computeVerticalSpecificKpis({
      businessType: user.vendor_profile?.business_type,
      skus: state.skus || [],
      sales: state.sales || [],
      restocks: state.restocks || [],
      dispatches: state.dispatches || [],
      statements,
    });
    const eclAging = computeDeniEclAging(state.sales || [], nowUtcIso());
    const avgDailyRev = starterTaste.rolling_7d_revenue_kes / 7;
    const avgDailyOut = Math.max(
      starterTaste.rolling_7d_cash_out_kes / 7,
      starterTaste.monthly_fixed_overhead_kes / 30
    );
    const runway90d = computeCashRunwayForecast({
      startingCashKes: statements.cash_flow.closing_cash_and_mpesa_kes,
      avgDailyRevenueKes: avgDailyRev,
      avgDailyOutflowKes: avgDailyOut,
      monthlyBreakEvenTargetKes: starterTaste.monthly_break_even_revenue_kes,
    });
    return {
      ok: true,
      period_ym: periodYm,
      business_type: normalizeBusinessVerticalId(user.vendor_profile?.business_type),
      access_level: entitlements.feature_gates.erp_tier_access || 'preview',
      coa: erpDoc.coa,
      balances: erpDoc.balances,
      starter_taste: starterTaste,
      statements,
      vertical_kpis: verticalKpis,
      ecl_aging: eclAging,
      fixed_assets: erpDoc.fixed_assets,
      runway_90d: runway90d,
      recent_journals: erpDoc.journals.slice(0, 40),
    };
  }

  async postManualErpJournal(user: StoredUserRecord, payload: Record<string, unknown>) {
    const entitlements = await this.computeUserEntitlements(user);
    const level = entitlements.feature_gates.erp_tier_access || 'preview';
    if (level === 'preview' || level === 'starter_taste') {
      throw new ApiError(
        402,
        'Upgrade to Growth or Business to post double-entry journals.',
        'quota_exceeded'
      );
    }
    const coa = await this.ensureBusinessCoaSeededNode(user.uid, user.vendor_profile?.business_type);
    const entryDate = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.entry_date || ''))
      ? String(payload.entry_date)
      : todayIso();
    const sourceType =
      payload.source_type === 'PAYROLL' ||
      payload.source_type === 'EXPENSE' ||
      payload.source_type === 'FX_REVAL'
        ? payload.source_type
        : 'MANUAL';
    const memo = String(payload.memo || 'Manual accounting journal').trim().slice(0, 200);
    const currency = (['KES', 'USD', 'EUR', 'UGX', 'TZS'].includes(String(payload.currency || 'KES'))
      ? String(payload.currency)
      : 'KES') as ErpCurrencyCode;
    const fxRate = Number(payload.fx_rate || DEFAULT_FX_RATES_TO_KES[currency] || 1);
    const linesRaw = Array.isArray(payload.lines) ? (payload.lines as JournalLineInput[]) : [];

    let entry: JournalEntryRecord;
    try {
      entry = buildBalancedJournalEntry({
        id: `j_man_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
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
      throw new ApiError(400, err instanceof Error ? err.message : 'Journal entry is not balanced.');
    }
    await this.postBalancedJournalNode(user.uid, entry, coa);
    return { ok: true, entry };
  }

  async listFixedAssets(user: StoredUserRecord) {
    const doc = await this.loadBusinessErpDoc(user.uid);
    return { ok: true, assets: doc.fixed_assets };
  }

  async createFixedAsset(user: StoredUserRecord, payload: Record<string, unknown>) {
    const entitlements = await this.computeUserEntitlements(user);
    if (entitlements.feature_gates.erp_tier_access !== 'enterprise_actuarial') {
      throw new ApiError(
        402,
        'Fixed Asset Register requires Business or Enterprise tier.',
        'quota_exceeded'
      );
    }
    const name = String(payload.name || '').trim().slice(0, 80);
    const assetCat = String(payload.asset_category || 'Equipment').trim().slice(0, 48);
    const purchaseDate = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.purchase_date || ''))
      ? String(payload.purchase_date)
      : todayIso();
    const costKes = Math.max(0, Number(payload.cost_kes || 0));
    const salvageKes = Math.max(0, Math.min(costKes, Number(payload.salvage_value_kes || 0)));
    const lifeMonths = Math.max(1, Math.min(360, Math.round(Number(payload.useful_life_months || 36))));
    if (!name || costKes <= 0) {
      throw new ApiError(400, 'Asset name and positive cost are required');
    }

    const stamp = nowUtcIso();
    const asset: FixedAssetRecord = {
      id: `ast_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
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

    const coa = await this.ensureBusinessCoaSeededNode(user.uid, user.vendor_profile?.business_type);
    await this.mutateBusinessErpDoc(user.uid, (doc) => {
      doc.fixed_assets = [asset, ...doc.fixed_assets];
      return { changed: true, result: null };
    });

    const fundingAcct =
      payload.funding_account === '1010'
        ? '1010'
        : payload.funding_account === '3010'
          ? '3010'
          : '1030';
    const capJournal = buildBalancedJournalEntry({
      id: `j_cap_${asset.id}`,
      business_id: user.uid,
      entry_date: purchaseDate,
      source_type: 'MANUAL',
      source_id: asset.id,
      memo: `Fixed Asset Acquired · ${name}`,
      created_by: user.username,
      lines: [
        { account_code: '1500', debit_kes: costKes, credit_kes: 0, line_memo: assetCat },
        {
          account_code: fundingAcct,
          debit_kes: 0,
          credit_kes: costKes,
          line_memo: 'Asset purchase funding',
        },
      ],
    });
    await this.postBalancedJournalNode(user.uid, capJournal, coa).catch(() => undefined);
    return { ok: true, asset };
  }

  async runMonthlyDepreciation(user: StoredUserRecord, rawPeriodYm?: string) {
    const entitlements = await this.computeUserEntitlements(user);
    if (entitlements.feature_gates.erp_tier_access !== 'enterprise_actuarial') {
      throw new ApiError(
        402,
        'Fixed Asset Depreciation runs require Business or Enterprise tier.',
        'quota_exceeded'
      );
    }
    const periodYm = /^\d{4}-\d{2}$/.test(String(rawPeriodYm || ''))
      ? String(rawPeriodYm)
      : todayIso().slice(0, 7);
    const coa = await this.ensureBusinessCoaSeededNode(user.uid, user.vendor_profile?.business_type);
    const doc = await this.loadBusinessErpDoc(user.uid);
    const stamp = nowUtcIso();
    let postedCount = 0;
    let totalDepKes = 0;
    const updates = new Map<
      string,
      { acc: number; status: FixedAssetRecord['status'] }
    >();

    for (const asset of doc.fixed_assets) {
      if (asset.status !== 'ACTIVE' || asset.last_depreciated_ym === periodYm) continue;
      const { entry, monthlyDepKes } = buildJournalForDepreciation({
        journalId: `j_dep_${asset.id}_${periodYm}`,
        businessId: user.uid,
        entryDate: `${periodYm}-28`,
        asset,
        createdBy: user.username,
      });
      if (!entry || monthlyDepKes <= 0) continue;
      await this.postBalancedJournalNode(user.uid, entry, coa);
      const nextAcc = Math.round((asset.accumulated_dep_kes + monthlyDepKes) * 100) / 100;
      const fullyDep = nextAcc >= asset.cost_kes - asset.salvage_value_kes - 0.05;
      updates.set(asset.id, { acc: nextAcc, status: fullyDep ? 'FULLY_DEPRECIATED' : 'ACTIVE' });
      postedCount += 1;
      totalDepKes += monthlyDepKes;
    }

    if (updates.size > 0) {
      await this.mutateBusinessErpDoc(user.uid, (d) => {
        for (const ast of d.fixed_assets) {
          const u = updates.get(ast.id);
          if (u) {
            ast.accumulated_dep_kes = u.acc;
            ast.last_depreciated_ym = periodYm;
            ast.status = u.status;
            ast.updated_at = stamp;
          }
        }
        return { changed: true, result: null };
      });
    }

    return {
      ok: true,
      period_ym: periodYm,
      posted_count: postedCount,
      total_depreciation_kes: Math.round(totalDepKes * 100) / 100,
    };
  }

  async getBusinessAffiliateRoi(user: StoredUserRecord): Promise<BusinessAffiliateRoiResponse> {
    const [attrRaw, ordRaw] = await Promise.all([
      this.kv.get(AFFILIATE_ATTRS_KEY),
      this.kv.get(MARKETPLACE_ORDERS_KEY),
    ]);
    const attributions = (decodePayload<AffiliateAttributionRecord[]>(attrRaw) || [])
      .filter((a) => a.business_id === user.uid)
      .slice(0, 200);
    const orders = (decodePayload<MarketplaceOrder[]>(ordRaw) || [])
      .filter((o) => o.business_id === user.uid)
      .slice(0, 100);

    const redeemed = attributions.filter((a) => a.status === 'REDEEMED_AND_PAID');
    const attributedGmv =
      Math.round(redeemed.reduce((s, a) => s + Number(a.order_total_kes || 0), 0) * 100) / 100;
    const totalComm =
      Math.round(redeemed.reduce((s, a) => s + Number(a.commission_amount_kes || 0), 0) * 100) /
      100;
    const unbilled =
      Math.round(
        redeemed
          .filter((a) => !a.billed_invoice_id)
          .reduce((s, a) => s + Number(a.commission_amount_kes || 0), 0) * 100
      ) / 100;
    const prof = user.vendor_profile;

    return {
      ok: true,
      affiliate_opt_in: Boolean(prof?.affiliate_opt_in),
      affiliate_commission_rate: Math.max(
        0,
        Number(prof?.affiliate_commission_rate ?? (prof?.affiliate_opt_in ? 5 : 0))
      ),
      store_slug: prof?.store_slug || normalizeStoreSlug(undefined, prof?.shop_name || user.username, user.uid),
      summary: {
        total_claims_and_orders: attributions.length,
        redeemed_and_paid_count: redeemed.length,
        attributed_gmv_kes: attributedGmv,
        total_commission_owed_kes: totalComm,
        unbilled_commission_kes: unbilled,
        estimated_roi_multiple:
          totalComm > 0 ? Math.round((attributedGmv / totalComm) * 10) / 10 : 0,
      },
      attributions,
      orders: orders.map((o) => omitCallbackTokenHash(o)),
    };
  }

  // ---------- Multi-Vendor E-Commerce Mall, Store Mini-Pages & Affiliate Engine ----------

  async getMarketplaceStorefront(filters: {
    q?: string;
    category?: string;
    county?: string;
    town?: string;
    dealsOnly?: boolean;
  }) {
    const [allUsers, feed, adsRaw] = await Promise.all([
      this.listAllActiveUsers(),
      this.getVendorFeed(null, { limit: 500 }),
      this.kv.get(MARKET_ADS_KEY),
    ]);
    const vendorUsers = allUsers.filter(
      (u) => !u.pending && u.approved !== false && u.role === 'vendor'
    );
    const vendorStates = await Promise.all(
      vendorUsers.map((u) => this.loadVendorState(u.uid).catch(() => this.emptyVendorState()))
    );
    const vendors = vendorUsers.map((v, idx) => ({
      uid: v.uid,
      username: v.username,
      profile: v.vendor_profile || null,
      hasDarajaStk: Boolean(
        vendorStates[idx]?.daraja_config?.enabled && vendorStates[idx]?.daraja_secrets_enc
      ),
    }));
    const skusByVendor = new Map<string, VendorSku[]>();
    vendorUsers.forEach((v, idx) => {
      skusByVendor.set(v.uid, vendorStates[idx]?.skus || []);
    });
    const rawListings = feed.changed ? feed.listings : [];
    const listings = await applyNodeCommercePromotionsToListings(this.kv, rawListings, skusByVendor);
    const ads = sortLiveAds(
      (decodePayload<{ ads?: SponsoredAd[] }>(adsRaw)?.ads || []).filter((a) => isAdLive(a))
    );
    const directory = buildStorefrontDirectoryAndDeals({
      vendors,
      listings,
      ads,
      q: filters.q,
      category: filters.category,
      county: filters.county,
      town: filters.town,
      dealsOnly: filters.dealsOnly,
    });
    return { ok: true, ...directory };
  }

  async getMarketplaceStoreBySlug(rawSlug: string) {
    const slug = decodeURIComponent(String(rawSlug || '')).trim().toLowerCase();
    const dir = await this.getMarketplaceStorefront({});
    const store =
      dir.stores.find((s) => s.store_slug.toLowerCase() === slug) ||
      dir.stores.find((s) => s.business_id.toLowerCase() === slug) ||
      null;
    if (!store) throw new ApiError(404, 'Store mini-page not found');
    const storeListings = dir.listings.filter((l) => l.vendor_uid === store.business_id);
    const storeAds = dir.ads.filter((a) => a.owner_uid === store.business_id);
    return { ok: true, store, listings: storeListings, ads: storeAds };
  }

  async createMarketplaceOrders(payload: Record<string, unknown>, baseUrl?: string) {
    const shopperName = String(payload.shopper_name || 'Walk-in Shopper').trim().slice(0, 60);
    const shopperPhone = String(payload.shopper_phone || '').trim().slice(0, 24);
    if (!shopperPhone) {
      throw new ApiError(400, 'Shopper phone number is required for pickup/delivery notifications.');
    }
    const fulfillmentMode: MarketplaceFulfillmentMode =
      payload.fulfillment_mode === 'LOCAL_DELIVERY' ? 'LOCAL_DELIVERY' : 'CLICK_COLLECT';
    const paymentMethod: MarketplaceOrderPaymentMethod =
      payload.payment_method === 'VENDOR_MPESA_STK'
        ? 'VENDOR_MPESA_STK'
        : 'CASH_ON_PICKUP_DELIVERY';
    const deliveryAddress = String(payload.delivery_address || '').trim().slice(0, 160) || undefined;
    const sourceSurface = String(payload.source_surface || 'shop_subdomain').trim().slice(0, 40);
    const referralTag = String(payload.referral_tag || '').trim().slice(0, 60) || undefined;
    const groups = Array.isArray(payload.groups)
      ? (payload.groups as Array<{ business_id: string; items: Array<{ sku_id: string; qty: number }> }>)
      : [];
    if (!groups.length) throw new ApiError(400, 'Cart is empty.');

    const parentCheckoutId = `chk_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const stamp = nowUtcIso();
    const createdOrders: MarketplaceOrder[] = [];
    const createdAttrs: AffiliateAttributionRecord[] = [];
    const darajaKek = await this.darajaKekSecret();

    for (const grp of groups) {
      const bizUid = String(grp.business_id || '').trim();
      if (!bizUid || !Array.isArray(grp.items) || !grp.items.length) continue;
      const vUser = await this.userByUid(bizUid);
      if (!vUser || vUser.pending) continue;
      const vState = await this.loadVendorState(bizUid);
      const vProf = vUser.vendor_profile || null;
      const slug =
        vProf?.store_slug || normalizeStoreSlug(undefined, vProf?.shop_name || vUser.username, vUser.uid);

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
        typeof payload.buyer_business_id === 'string' && payload.buyer_business_id.trim()
          ? payload.buyer_business_id.trim().slice(0, 80)
          : undefined;
      if (buyerBizId) {
        order.buyer_business_id = buyerBizId;
      }

      if (
        paymentMethod === 'VENDOR_MPESA_STK' &&
        vState.daraja_config?.enabled &&
        vState.daraja_secrets_enc
      ) {
        const secrets = decryptDarajaSecrets(vState.daraja_secrets_enc, darajaKek, {
          requireExplicitKek: isStrictSecretsEnvironment(),
        });
        const stkPhone = normalizeKenyaPhone(shopperPhone);
        const explicitCb =
          vState.daraja_config.callback_url && /^https?:\/\//i.test(vState.daraja_config.callback_url)
            ? vState.daraja_config.callback_url
            : '';
        let webhookToken = vState.daraja_config.webhook_token || '';
        if (!webhookToken && (baseUrl || explicitCb)) {
          webhookToken = crypto.randomBytes(16).toString('hex');
          await this.mutateVendorState(vUser.uid, (doc) => {
            if (!doc.daraja_config || doc.daraja_config.webhook_token) {
              return { changed: false, result: null };
            }
            doc.daraja_config.webhook_token = webhookToken;
            return { changed: true, result: null };
          });
        }
        if (webhookToken && sanitizeWebhookAuthMode(vState.daraja_config.auth_mode) !== 'hmac') {
          await this.kv.setEx(DARAJA_WH_PREFIX + webhookToken, vUser.uid, WEBHOOK_TOKEN_TTL_SECONDS);
        }
        const baseCb =
          explicitCb ||
          (baseUrl && webhookToken
            ? `${baseUrl.replace(/\/+$/, '')}/api/mpesa/shop-callback/${encodeURIComponent(webhookToken)}`
            : '');
        // F-07: Safaricom cannot sign callbacks, so direct STK only works in
        // token callback mode; otherwise the order stays on the pending path.
        const mktStkHmacMode = sanitizeWebhookAuthMode(vState.daraja_config.auth_mode) === 'hmac';
        if (
          !mktStkHmacMode &&
          stkPhone &&
          secrets?.consumer_key &&
          secrets?.consumer_secret &&
          secrets?.passkey &&
          baseCb
        ) {
          const cbToken = generateCallbackToken();
          const cbHash = hashCallbackToken(cbToken);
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
            callbackUrl: appendCallbackTokenToUrl(baseCb, cbToken),
            accountReference: order.order_code,
            transactionDesc: `Order ${order.order_code}`,
          }).catch(() => null);
          if (stk?.checkoutRequestId) {
            order.vendor_mpesa_ref = stk.checkoutRequestId;
            order.callback_token_hash = cbHash;
          }
        }
      }

      createdOrders.push(order);
      createdAttrs.push(attribution);
    }

    if (!createdOrders.length) {
      throw new ApiError(400, 'Could not place order for selected store items.');
    }

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(MARKETPLACE_ORDERS_KEY);
      const list = decodePayload<MarketplaceOrder[]>(raw) || [];
      const next = [...createdOrders, ...list].slice(0, 1500);
      try {
        await this.kv.saveIfUnchanged(MARKETPLACE_ORDERS_KEY, fingerprint(raw), encodePayload(next, true));
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(AFFILIATE_ATTRS_KEY);
      const list = decodePayload<AffiliateAttributionRecord[]>(raw) || [];
      const next = [...createdAttrs, ...list].slice(0, 2000);
      try {
        await this.kv.saveIfUnchanged(AFFILIATE_ATTRS_KEY, fingerprint(raw), encodePayload(next, true));
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }

    return {
      ok: true,
      parent_checkout_id: parentCheckoutId,
      orders: createdOrders.map((o) => omitCallbackTokenHash(o)),
    };
  }

  async claimMarketplaceVoucher(payload: Record<string, unknown>) {
    const businessId = String(payload.business_id || '').trim();
    if (!businessId) throw new ApiError(400, 'business_id is required');
    const vUser = await this.userByUid(businessId);
    if (!vUser) throw new ApiError(404, 'Vendor store not found');
    const vProf = vUser.vendor_profile || null;
    const code = generateShortCode('CLM');
    const stamp = nowUtcIso();
    const shopperHash = hashShopperIdentifier(
      String(payload.shopper_phone || payload.shopper_name || crypto.randomBytes(4).toString('hex'))
    );
    const discPct = Math.max(0, Math.min(80, Number(payload.discount_pct || 10)));
    const rate = vProf?.affiliate_opt_in
      ? Math.max(0, Math.min(35, Number(vProf.affiliate_commission_rate ?? 5)))
      : 0;
    const attr: AffiliateAttributionRecord = {
      id: `attr_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      code,
      code_type: 'VOUCHER_CLAIM',
      shopper_hash: shopperHash,
      business_id: vUser.uid,
      shop_name: vProf?.shop_name || vUser.username,
      sku_id: String(payload.sku_id || '').trim() || undefined,
      sku_name: String(payload.sku_name || '').trim() || undefined,
      promo_id: String(payload.promo_id || '').trim() || undefined,
      promo_title: String(payload.promo_title || 'In-Store Promo Voucher').trim().slice(0, 80),
      discovery_timestamp: stamp,
      source_surface: String(payload.source_surface || 'shop_subdomain').slice(0, 40),
      referral_tag: String(payload.referral_tag || '').trim().slice(0, 60) || undefined,
      discount_pct: discPct,
      discount_kes: Math.max(0, Number(payload.discount_kes || 0)),
      order_total_kes: Math.max(0, Number(payload.est_total_kes || 0)),
      status: 'CLAIMED',
      commission_rate_pct: rate,
      commission_amount_kes: 0,
      created_at: stamp,
    };

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(AFFILIATE_ATTRS_KEY);
      const list = decodePayload<AffiliateAttributionRecord[]>(raw) || [];
      const next = [attr, ...list].slice(0, 2000);
      try {
        await this.kv.saveIfUnchanged(AFFILIATE_ATTRS_KEY, fingerprint(raw), encodePayload(next, true));
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    return { ok: true, claim: attr };
  }

  async listBusinessOrders(user: StoredUserRecord) {
    const [ordRaw, attrRaw] = await Promise.all([
      this.kv.get(MARKETPLACE_ORDERS_KEY),
      this.kv.get(AFFILIATE_ATTRS_KEY),
    ]);
    const orders = (decodePayload<MarketplaceOrder[]>(ordRaw) || [])
      .filter((o) => o.business_id === user.uid)
      .slice(0, 120)
      .map((o) => omitCallbackTokenHash(o));
    const attributions = (decodePayload<AffiliateAttributionRecord[]>(attrRaw) || [])
      .filter((a) => a.business_id === user.uid)
      .slice(0, 120);
    const unreadNewCount = orders.filter((o) => o.status === 'NEW').length;
    return { ok: true, orders, unread_new_count: unreadNewCount, attributions };
  }

  async updateBusinessOrderStatus(user: StoredUserRecord, payload: Record<string, unknown>) {
    const orderCode = String(payload.order_code || payload.code || '').trim().toUpperCase();
    const status = (
      ['NEW', 'CONFIRMED', 'READY', 'DELIVERED', 'REDEEMED_AND_PAID', 'CANCELLED'].includes(
        String(payload.status || '')
      )
        ? String(payload.status)
        : 'CONFIRMED'
    ) as MarketplaceOrder['status'];
    const stamp = nowUtcIso();
    let updatedOrder: MarketplaceOrder | null = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(MARKETPLACE_ORDERS_KEY);
      const list = decodePayload<MarketplaceOrder[]>(raw) || [];
      const idx = list.findIndex((o) => o.order_code === orderCode && o.business_id === user.uid);
      if (idx < 0) throw new ApiError(404, `Order ${orderCode} not found.`);
      list[idx] = { ...list[idx], status, updated_at: stamp };
      updatedOrder = list[idx];
      try {
        await this.kv.saveIfUnchanged(MARKETPLACE_ORDERS_KEY, fingerprint(raw), encodePayload(list, true));
        break;
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    // B2B restock safety guard: marking DELIVERED only notifies buyer's Purchases -> Receive Stock queue;
    // it NEVER increments buyer stock, NEVER changes WAC, and NEVER posts ERP journals.
    if (status === 'DELIVERED' && updatedOrder?.buyer_business_id) {
      const buyerUid = updatedOrder.buyer_business_id;
      await this.mutateVendorState(buyerUid, (bDoc) => {
        const orders = bDoc.b2b_restock_orders || [];
        const existingIdx = orders.findIndex(
          (po) => po.linked_marketplace_order_code === orderCode || po.po_number === orderCode
        );
        if (existingIdx >= 0) {
          const cur = orders[existingIdx];
          if (cur.status === 'ORDERED' || cur.status === 'DISPATCHED') {
            orders[existingIdx] = {
              ...cur,
              status: 'DELIVERED',
              delivered_by_wholesaler_at: stamp,
              updated_at: stamp,
            };
            bDoc.b2b_restock_orders = orders;
            return { changed: true, result: null };
          }
          return { changed: false, result: null };
        }
        const newPo: B2bRestockOrder = {
          id: `b2b_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
          po_number: orderCode,
          buyer_business_id: buyerUid,
          supplier_business_id: updatedOrder!.business_id,
          supplier_name: updatedOrder!.shop_name || user.username,
          linked_marketplace_order_code: orderCode,
          status: 'DELIVERED',
          payment_status: 'credit',
          delivered_by_wholesaler_at: stamp,
          short_delivery_flagged: false,
          total_ordered_kes: Number(updatedOrder!.total_kes || 0),
          items: (updatedOrder!.items || []).map((it, idx) => ({
            line_id: `${orderCode}_${idx + 1}`,
            listing_id: it.listing_id,
            item_name: it.product_name,
            category: 'Inventory',
            unit: it.unit || 'unit(s)',
            ordered_qty: Number(it.qty || 1),
            unit_cost: Number(it.promo_price_kes ?? it.unit_price_kes ?? 0),
          })),
          created_at: updatedOrder!.created_at || stamp,
          updated_at: stamp,
        };
        bDoc.b2b_restock_orders = [newPo, ...orders];
        return { changed: true, result: null };
      }).catch(() => undefined);
    }
    return { ok: true, order_code: orderCode, status };
  }

  async redeemPosCode(user: StoredUserRecord, payload: Record<string, unknown>) {
    const code = String(payload.code || '').trim().toUpperCase();
    if (!code) throw new ApiError(400, 'Enter ORD-XXXX or CLM-XXXX code');
    const [ordRaw, attrRaw] = await Promise.all([
      this.kv.get(MARKETPLACE_ORDERS_KEY),
      this.kv.get(AFFILIATE_ATTRS_KEY),
    ]);
    const ord = (decodePayload<MarketplaceOrder[]>(ordRaw) || []).find(
      (o) => o.order_code === code && o.business_id === user.uid
    );
    const attr = (decodePayload<AffiliateAttributionRecord[]>(attrRaw) || []).find(
      (a) => a.code === code && a.business_id === user.uid
    );
    if (!ord && !attr) {
      throw new ApiError(404, `Code "${code}" not found for this shop.`);
    }
    if ((ord && ord.status === 'REDEEMED_AND_PAID') || (attr && attr.status === 'REDEEMED_AND_PAID')) {
      throw new ApiError(409, `Code "${code}" has already been redeemed and fiscalized.`);
    }
    return {
      ok: true,
      code,
      type: ord ? ('ORDER' as const) : ('VOUCHER_CLAIM' as const),
      order: ord ? omitCallbackTokenHash(ord) : null,
      claim: attr || null,
      items_for_cart: ord ? ord.items : [],
      discount_pct: attr?.discount_pct || 0,
      discount_kes: attr?.discount_kes || 0,
    };
  }

  // ---------- Super-Admin Double-Entry SaaS Platform ERP ----------

  async adminGetSaasErpSummary(
    admin: StoredUserRecord,
    rawPeriodYm?: string
  ): Promise<AdminSaasErpResponse> {
    this.requireAdmin(admin);
    const periodYm = /^\d{4}-\d{2}$/.test(String(rawPeriodYm || ''))
      ? String(rawPeriodYm)
      : todayIso().slice(0, 7);

    const [subPayments, overridesMap, pricing, mpesaRaw, attrRaw, expRaw] = await Promise.all([
      this.loadSubscriptionPaymentsList(),
      this.loadVendorOverridesMap(),
      this.getPricingConfig(),
      this.kv.get(MPESA_PAYMENTS_KEY),
      this.kv.get(AFFILIATE_ATTRS_KEY),
      this.kv.get(ADMIN_SAAS_EXPENSES_KEY),
    ]);

    const extraUids = [...subPayments.map((p) => p.uid), ...Object.keys(overridesMap)];
    const allUsers = await this.listAllActiveUsers(extraUids);
    const vendorUsers = allUsers.filter((u) => u.role === 'vendor' || u.admin);
    const vendorStates = await Promise.all(
      vendorUsers.map((u) => this.loadVendorState(u.uid).catch(() => this.emptyVendorState()))
    );

    const vendorsInput: VendorUsageSummaryInput[] = vendorUsers.map((u, idx) => {
      const st = vendorStates[idx];
      const staff = st.staff || [];
      return {
        uid: u.uid,
        username: u.username,
        admin: Boolean(u.admin),
        approved: u.approved !== false,
        created: u.created,
        vendorProfile: u.vendor_profile || null,
        storedTier: st.subscription_tier || 'free',
        billing: st.subscription_billing || 'monthly',
        paidUntil: this.resolveVendorPaidUntil(u, st),
        growthTrialStartedAt: u.vendor_profile?.growth_trial_started_at || null,
        growthTrialEndsAt: u.vendor_profile?.growth_trial_ends_at || null,
        skuCount: st.skus.length,
        staffCount: staff.filter((s) => s.active !== false).length,
        managerCount: staff.filter((s) => s.active !== false && s.role === 'manager').length,
        override: overridesMap[u.uid] || st.subscription_override || null,
      };
    });

    const mpesaPayments = decodePayload<MpesaPaymentRecord[]>(mpesaRaw) || [];
    const attributions = decodePayload<AffiliateAttributionRecord[]>(attrRaw) || [];
    const expenses = decodePayload<AdminSaasExpense[]>(expRaw) || [];

    return buildAdminSaasErpSummary({
      periodYm,
      subscriptionPayments: subPayments,
      mpesaPayments,
      attributions,
      expenses,
      vendorsInput,
      pricing,
      nowIso: nowUtcIso(),
    });
  }

  async adminCreateSaasExpense(admin: StoredUserRecord, payload: Record<string, unknown>) {
    this.requireAdmin(admin);
    const categoryCode =
      payload.category_code === '5210' || payload.category_code === '5220'
        ? payload.category_code
        : '5230';
    const title = String(payload.title || '').trim().slice(0, 120);
    const amountKes = Math.max(0, Number(payload.amount_kes || 0));
    if (!title || amountKes <= 0) {
      throw new ApiError(400, 'Title and positive amount are required.');
    }
    const expense: AdminSaasExpense = {
      id: `admexp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      category_code: categoryCode,
      title,
      vendor_name: String(payload.vendor_name || '').trim().slice(0, 80) || undefined,
      amount_kes: amountKes,
      expense_date: /^\d{4}-\d{2}-\d{2}$/.test(String(payload.expense_date || ''))
        ? String(payload.expense_date)
        : todayIso(),
      payment_method: String(payload.payment_method || 'mpesa').trim().slice(0, 24),
      reference: String(payload.reference || '').trim().slice(0, 60) || undefined,
      notes: String(payload.notes || '').trim().slice(0, 200) || undefined,
      created_by: admin.username,
      created_at: nowUtcIso(),
    };
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const raw = await this.kv.get(ADMIN_SAAS_EXPENSES_KEY);
      const list = decodePayload<AdminSaasExpense[]>(raw) || [];
      const next = [expense, ...list].slice(0, 500);
      try {
        await this.kv.saveIfUnchanged(
          ADMIN_SAAS_EXPENSES_KEY,
          fingerprint(raw),
          encodePayload(next, true)
        );
        return { ok: true, expense };
      } catch (err) {
        if (err instanceof ConflictError && attempt < 3) continue;
        throw err;
      }
    }
    return { ok: true, expense };
  }

  // ---------- Manual Purchaser Stock-In & Direct Zero-Custody B2B Restock Inbox ----------

  async listB2bRestockOrders(user: StoredUserRecord) {
    const state = await this.loadVendorState(user.uid);
    const incoming = state.incoming_b2b_orders || [];
    return {
      ok: true,
      b2b_restock_orders: state.b2b_restock_orders || [],
      incoming_b2b_orders: incoming,
      incoming_unread_count: incoming.filter((o) => o.status === 'PENDING_SUPPLIER').length,
    };
  }

  private async syncOrderToBuyerAndSupplier(order: B2bRestockOrder): Promise<void> {
    if (order.buyer_business_id) {
      await this.mutateVendorState(order.buyer_business_id, (doc) => {
        const list = [...(doc.b2b_restock_orders || [])];
        const idx = list.findIndex((o) => o.id === order.id);
        if (idx >= 0) {
          list[idx] = order;
        } else {
          list.unshift(order);
        }
        doc.b2b_restock_orders = list;
        return { changed: true, result: null };
      }).catch(() => undefined);
    }
    if (order.supplier_business_id && order.supplier_business_id !== order.buyer_business_id) {
      await this.mutateVendorState(order.supplier_business_id, (doc) => {
        const list = [...(doc.incoming_b2b_orders || [])];
        const idx = list.findIndex((o) => o.id === order.id);
        if (idx >= 0) {
          list[idx] = order;
        } else {
          list.unshift(order);
        }
        doc.incoming_b2b_orders = list;
        return { changed: true, result: null };
      }).catch(() => undefined);
    }
  }

  async createB2bRestockOrder(user: StoredUserRecord, payload: Record<string, unknown>) {
    const supplierBizId = payload.supplier_business_id
      ? String(payload.supplier_business_id).trim()
      : undefined;
    if (supplierBizId && supplierBizId === user.uid) {
      throw new ApiError(400, 'Cannot submit a B2B restock order to your own business.');
    }
    const supplierUser = supplierBizId ? await this.userByUid(supplierBizId) : null;
    const supplierName =
      String(payload.supplier_name || supplierUser?.vendor_profile?.shop_name || 'Wholesale Supplier')
        .trim()
        .slice(0, 80);
    if (!supplierName) throw new ApiError(400, 'Supplier name is required.');
    const itemsRaw = Array.isArray(payload.items) ? payload.items : [];
    if (itemsRaw.length === 0) {
      throw new ApiError(400, 'Add at least one item to the B2B purchase order.');
    }
    const stamp = nowUtcIso();
    const cleanItems: B2bRestockOrderItem[] = [];
    let totalOrderedKes = 0;
    for (let i = 0; i < itemsRaw.length; i += 1) {
      const raw = itemsRaw[i] as Record<string, unknown>;
      const itemName = String(raw.item_name ?? raw.name ?? '').trim().slice(0, 100);
      if (!itemName) throw new ApiError(400, 'Every PO line must include an item name.');
      const orderedQty = Number(raw.ordered_qty ?? raw.qty ?? 0);
      const unitCost = Number(raw.unit_cost ?? 0);
      if (!Number.isFinite(orderedQty) || orderedQty <= 0 || !Number.isFinite(unitCost) || unitCost < 0) {
        throw new ApiError(400, `Enter valid ordered quantity and unit cost for "${itemName}".`);
      }
      totalOrderedKes = Math.round((totalOrderedKes + orderedQty * unitCost) * 100) / 100;
      cleanItems.push({
        line_id: String(raw.line_id || '').trim() || `ln_${crypto.randomBytes(4).toString('hex')}`,
        ...(raw.sku_id ? { sku_id: String(raw.sku_id).trim() } : {}),
        ...(raw.listing_id ? { listing_id: String(raw.listing_id).trim() } : {}),
        item_name: itemName,
        ...(raw.brand ? { brand: String(raw.brand).trim().slice(0, 60) } : {}),
        category: String(raw.category || 'Inventory').trim().slice(0, 50),
        unit: String(raw.unit || 'unit(s)').trim().slice(0, 20),
        ...(raw.units_per_case ? { units_per_case: String(raw.units_per_case).trim().slice(0, 40) } : {}),
        ...(raw.moq !== undefined && Number(raw.moq) > 0 ? { moq: Math.round(Number(raw.moq)) } : {}),
        ordered_qty: Math.round(orderedQty * 1000) / 1000,
        unit_cost: Math.round(unitCost * 100) / 100,
        ...(raw.sell_price !== undefined && Number(raw.sell_price) >= 0
          ? { sell_price: Number(raw.sell_price) }
          : {}),
      });
    }

    const orderCode =
      String(payload.order_code || '').trim().toUpperCase().slice(0, 24) ||
      `B2B-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const poNumber =
      String(payload.po_number || '').trim().toUpperCase().slice(0, 32) ||
      `PO-${orderCode.replace(/^B2B-/, '')}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
    const initialStatus: B2bRestockOrderStatus =
      payload.status === 'DELIVERED'
        ? 'DELIVERED'
        : payload.status === 'DISPATCHED'
          ? 'DISPATCHED'
          : payload.status === 'ORDERED'
            ? 'ORDERED'
            : supplierBizId
              ? 'PENDING_SUPPLIER'
              : 'ORDERED';

    const buyerProfile = user.vendor_profile;
    const buyerBusinessName = String(
      payload.buyer_business_name || buyerProfile?.shop_name || user.username
    )
      .trim()
      .slice(0, 80);
    const buyerLocation = String(
      payload.buyer_location ||
        [buyerProfile?.exact_location, buyerProfile?.town, buyerProfile?.county]
          .filter(Boolean)
          .join(', ')
    )
      .trim()
      .slice(0, 140);
    const buyerPhone = String(
      payload.buyer_phone || buyerProfile?.contact_info || user.phone_number || ''
    )
      .trim()
      .slice(0, 32);

    const supProfile = supplierUser?.vendor_profile;
    const supplierPayHints = [
      supProfile?.mpesa_till_or_paybill ? `M-Pesa Till/Paybill: ${supProfile.mpesa_till_or_paybill}` : '',
      supProfile?.bank_account_hint ? `Bank: ${supProfile.bank_account_hint}` : '',
      supProfile?.contact_info ? `Tel: ${supProfile.contact_info}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    const fulfillmentType = String(payload.fulfillment_type || 'Depot Pickup')
      .trim()
      .slice(0, 60);
    const notes = String(payload.notes || '').trim().slice(0, 240) || undefined;

    const order: B2bRestockOrder = {
      id: `b2b_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      order_code: orderCode,
      po_number: poNumber,
      buyer_business_id: user.uid,
      ...(buyerBusinessName ? { buyer_business_name: buyerBusinessName } : {}),
      ...(buyerLocation ? { buyer_location: buyerLocation } : {}),
      ...(buyerPhone ? { buyer_phone: buyerPhone } : {}),
      ...(supplierBizId ? { supplier_business_id: supplierBizId } : {}),
      supplier_name: supplierName,
      ...(payload.supplier_contact || supProfile?.contact_info
        ? {
            supplier_contact: String(payload.supplier_contact || supProfile?.contact_info || '')
              .trim()
              .slice(0, 80),
          }
        : {}),
      ...(payload.supplier_kra_pin || supProfile?.kra_pin
        ? {
            supplier_kra_pin: String(payload.supplier_kra_pin || supProfile?.kra_pin || '')
              .trim()
              .toUpperCase()
              .slice(0, 20),
          }
        : {}),
      ...(supplierPayHints ? { supplier_payment_instructions: supplierPayHints } : {}),
      fulfillment_type: fulfillmentType,
      ...(notes ? { notes } : {}),
      ...(payload.linked_marketplace_order_code
        ? {
            linked_marketplace_order_code: String(payload.linked_marketplace_order_code)
              .trim()
              .toUpperCase()
              .slice(0, 32),
          }
        : {}),
      status: initialStatus,
      payment_status: payload.payment_status === 'paid' ? 'paid' : 'credit',
      vat_eligible: Boolean(payload.vat_eligible),
      ...(payload.expected_date
        ? { expected_date: String(payload.expected_date).slice(0, 10) }
        : {}),
      ...(initialStatus === 'DELIVERED' ? { delivered_by_wholesaler_at: stamp } : {}),
      short_delivery_flagged: false,
      total_ordered_kes: totalOrderedKes,
      items: cleanItems,
      created_at: stamp,
      updated_at: stamp,
    };

    const result = await this.mutateVendorState(user.uid, (doc) => {
      // Creating or marking DELIVERED/COMPLETED on a B2B order MUST NEVER increment inventory or WAC.
      doc.b2b_restock_orders = [order, ...(doc.b2b_restock_orders || [])].slice(0, 300);
      return {
        changed: true,
        result: {
          order,
          b2b_restock_orders: doc.b2b_restock_orders,
          skus: doc.skus,
        },
      };
    });

    if (supplierBizId) {
      await this.mutateVendorState(supplierBizId, (doc) => {
        doc.incoming_b2b_orders = [order, ...(doc.incoming_b2b_orders || [])].slice(0, 300);
        return { changed: true, result: null };
      }).catch(() => undefined);
    }

    return { ok: true, ...result };
  }

  async supplierActionB2bRestockOrder(user: StoredUserRecord, payload: Record<string, unknown>) {
    const orderId = String(payload.order_id || payload.id || payload.order_code || '').trim();
    const action = String(payload.action || '').trim().toLowerCase();
    const allowedActions = ['accept', 'modify', 'decline', 'complete'];
    if (!orderId || !allowedActions.includes(action)) {
      throw new ApiError(400, 'Valid order_id and supplier action (accept, modify, decline, complete) required.');
    }
    const stamp = nowUtcIso();
    const result = await this.mutateVendorState(user.uid, (doc) => {
      const incoming = [...(doc.incoming_b2b_orders || [])];
      const idx = incoming.findIndex(
        (o) => o.id === orderId || o.order_code === orderId || o.po_number === orderId
      );
      if (idx < 0) throw new ApiError(404, 'Incoming B2B restock order not found.');
      const cur = incoming[idx];
      if (cur.supplier_business_id && cur.supplier_business_id !== user.uid) {
        throw new ApiError(403, 'Not authorized to manage this supplier order.');
      }
      if (
        cur.status === 'RECEIVED' ||
        cur.status === 'PARTIALLY_RECEIVED' ||
        cur.status === 'SHORT_DELIVERY_FLAGGED'
      ) {
        throw new ApiError(409, 'Buyer has already verified stock receipt for this order.');
      }

      let nextItems = cur.items;
      let nextTotal = cur.total_ordered_kes;
      if (action === 'modify' && Array.isArray(payload.items)) {
        const qtyByLineId = new Map<string, number>();
        for (const row of payload.items) {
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
              ...(payload.decline_reason
                ? { decline_reason: String(payload.decline_reason).trim().slice(0, 180) }
                : {}),
            }
          : {}),
        ...(nextStatus === 'COMPLETED'
          ? {
              completed_at: stamp,
              delivered_by_wholesaler_at: cur.delivered_by_wholesaler_at || stamp,
              ...(payload.pos_receipt_id ? { pos_receipt_id: String(payload.pos_receipt_id).trim() } : {}),
              ...(payload.pos_receipt_no ? { pos_receipt_no: String(payload.pos_receipt_no).trim() } : {}),
              ...(payload.etims_cu_invc_no
                ? { etims_cu_invc_no: String(payload.etims_cu_invc_no).trim() }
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
    });

    await this.syncOrderToBuyerAndSupplier(result.order);
    return { ok: true, ...result };
  }

  async completeB2bOrderFromPosSale(
    supplier: StoredUserRecord,
    b2bOrderId: string,
    saleMeta: { receiptId?: string; receiptNo?: string; etimsCuInvcNo?: string }
  ) {
    return this.supplierActionB2bRestockOrder(supplier, {
      order_id: b2bOrderId,
      action: 'complete',
      pos_receipt_id: saleMeta.receiptId,
      pos_receipt_no: saleMeta.receiptNo,
      etims_cu_invc_no: saleMeta.etimsCuInvcNo,
    });
  }

  async updateB2bRestockOrderStatus(user: StoredUserRecord, payload: Record<string, unknown>) {
    const orderId = String(payload.order_id || payload.id || '').trim();
    const rawStatus = String(payload.status || '').trim().toUpperCase();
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
      throw new ApiError(400, 'Valid order_id and status required.');
    }
    const nextStatus = rawStatus as B2bRestockOrderStatus;
    const stamp = nowUtcIso();
    const result = await this.mutateVendorState(user.uid, (doc) => {
      const orders = doc.b2b_restock_orders || [];
      const idx = orders.findIndex(
        (o) => o.id === orderId || o.po_number === orderId || o.order_code === orderId
      );
      if (idx < 0) throw new ApiError(404, 'B2B restock order not found.');
      const cur = orders[idx];
      if (
        cur.status === 'RECEIVED' ||
        cur.status === 'PARTIALLY_RECEIVED' ||
        cur.status === 'SHORT_DELIVERY_FLAGGED'
      ) {
        throw new ApiError(409, 'Verified order status cannot be reverted.');
      }
      // Explicitly DO NOT touch doc.skus, doc.restocks, or ERP ledger on wholesaler DELIVERED/COMPLETED!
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
      doc.b2b_restock_orders = orders;
      return {
        changed: true,
        result: {
          order: updated,
          b2b_restock_orders: doc.b2b_restock_orders,
          skus: doc.skus,
        },
      };
    });
    if (result.order.supplier_business_id) {
      await this.syncOrderToBuyerAndSupplier(result.order);
    }
    return { ok: true, ...result };
  }

  async receiveB2bRestockOrder(user: StoredUserRecord, payload: Record<string, unknown>) {
    const orderId = String(payload.order_id || payload.id || '').trim();
    if (!orderId) throw new ApiError(400, 'Missing B2B restock order_id.');
    const linesRawInput = Array.isArray(payload.lines) ? payload.lines : [];
    const confirmAll = payload.confirm_all === true;
    if (linesRawInput.length === 0 && !confirmAll) {
      throw new ApiError(400, 'Submit physical verification lines for received items.');
    }
    const receivedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.received_date || ''))
      ? String(payload.received_date)
      : todayIso();
    const stamp = nowUtcIso();
    const paymentStatus: 'paid' | 'credit' = payload.payment_status === 'paid' ? 'paid' : 'credit';
    const orderVatEligible = payload.vat_eligible === true;
    const supplierKraPin = String(payload.supplier_kra_pin || '').trim().toUpperCase().slice(0, 20) || undefined;
    const etimsCuInvcNo = String(payload.etims_cu_invc_no || '').trim().slice(0, 60) || undefined;
    const verifiedBy = String(payload.verified_by || user.username).trim().slice(0, 60) || user.username;

    const policies = await this.getPolicies();
    const overridesMap = await this.loadVendorOverridesMap();

    const result = await this.mutateVendorState(user.uid, (doc) => {
      const entitlements = resolveEffectiveBusinessEntitlements({
        uid: user.uid,
        username: user.username,
        admin: user.admin,
        businessType: user.vendor_profile?.business_type,
        storedTier: doc.subscription_tier,
        billing: doc.subscription_billing,
        paidUntil: this.resolveVendorPaidUntil(user, doc),
        growthTrialStartedAt: user.vendor_profile?.growth_trial_started_at || null,
        growthTrialEndsAt: user.vendor_profile?.growth_trial_ends_at || null,
        etimsEnabled: doc.etims_enabled,
        etimsExpiresAt: doc.etims_expires_at || null,
        etimsSource: doc.etims_source || null,
        etimsOverrideReason: doc.etims_override_reason || null,
        pricing: policies.pricing,
        override: overridesMap[user.uid] || doc.subscription_override || null,
        skuCount: doc.skus.length,
        staff: (doc.staff || []).map(({ pin_salt: _s, pin_hash: _h, ...pub }) => pub),
      });
      if (paymentStatus === 'credit' && entitlements.feature_gates.credit_ledger_mode === 'read_only') {
        throw new ApiError(
          402,
          'Supplier credit purchases are locked in Read-Only mode on the Free plan. Select Paid or upgrade your plan.',
          'quota_exceeded'
        );
      }

      const orders = doc.b2b_restock_orders || [];
      const orderIdx = orders.findIndex(
        (o) => o.id === orderId || o.po_number === orderId || o.order_code === orderId
      );
      if (orderIdx < 0) throw new ApiError(404, 'B2B restock order not found.');
      const curOrder = orders[orderIdx];
      if (
        curOrder.status === 'RECEIVED' ||
        curOrder.status === 'PARTIALLY_RECEIVED' ||
        curOrder.status === 'SHORT_DELIVERY_FLAGGED'
      ) {
        throw new ApiError(409, `Order ${curOrder.po_number} has already been physically verified.`);
      }
      if (curOrder.status === 'CANCELLED' || curOrder.status === 'DECLINED') {
        throw new ApiError(409, `Order ${curOrder.po_number} is ${curOrder.status.toLowerCase()} and cannot be stocked in.`);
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
          throw new ApiError(400, `Invalid received/damaged quantity or unit cost for "${item.item_name}".`);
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
          (input.sku_id ? doc.skus.find((s) => s.id === String(input.sku_id)) : undefined) ||
          (item.sku_id && item.sku_id !== item.listing_id?.split(':')[1]
            ? doc.skus.find((s) => s.id === item.sku_id)
            : undefined) ||
          doc.skus.find((s) => s.name.toLowerCase() === item.item_name.toLowerCase());

        const prevUnits = sku ? Math.max(0, Number(sku.units_remaining || 0)) : 0;
        const prevCost = sku ? Math.max(0, Number(sku.cost_price || 0)) : 0;
        const wacAfter =
          cleanActual > 0
            ? computeWeightedAverageCost(prevUnits, prevCost, cleanActual, cleanCost)
            : prevCost;

        if (cleanActual > 0) {
          if (sku) {
            sku.units_remaining = Math.round((prevUnits + cleanActual) * 1000) / 1000;
            if (sku.units_remaining > (sku.initial_stock ?? 0)) {
              sku.initial_stock = sku.units_remaining;
            }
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
            const newId = crypto.randomBytes(5).toString('hex');
            try {
              assertWithinSkuQuota({
                entitlements,
                existingSkuIdsAfterDelete: new Set(doc.skus.map((s) => s.id)),
                incomingUpsertIds: [newId],
              });
            } catch (err) {
              if (err instanceof QuotaExceededError) {
                throw new ApiError(402, err.message, 'quota_exceeded');
              }
              throw err;
            }
            const newSku: VendorSku = {
              id: newId,
              sku_code: item.item_name.replace(/[^A-Za-z0-9]+/g, '-').toUpperCase().slice(0, 16),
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
            doc.skus.unshift(newSku);
            sku = newSku;
          }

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
            id: crypto.randomBytes(5).toString('hex'),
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
        throw new ApiError(400, 'Enter actual received or damaged/short quantities before submitting.');
      }

      const nextStatus: B2bRestockOrderStatus = anyShort
        ? totalReceivedQty === 0
          ? 'SHORT_DELIVERY_FLAGGED'
          : 'PARTIALLY_RECEIVED'
        : 'RECEIVED';

      const journalId =
        addedRestocks.length > 0 ? `j_b2b_${curOrder.id.slice(-10)}_${Date.now().toString(36)}` : undefined;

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
      doc.b2b_restock_orders = orders;
      if (addedRestocks.length > 0) {
        doc.restocks = [...addedRestocks, ...doc.restocks];
      }

      return {
        changed: true,
        result: {
          order: updatedOrder,
          b2b_restock_orders: doc.b2b_restock_orders,
          skus: doc.skus,
          restocks: doc.restocks,
          addedRestocks,
          journalId,
        },
      };
    });

    await this.rebuildPublicVendorListings(user, result.skus);
    await this.stampVendorActivity(user.uid, { last_stock_update_at: stamp }).catch(() => undefined);
    if (result.order.supplier_business_id) {
      await this.syncOrderToBuyerAndSupplier(result.order);
    }

    let postedJournal: JournalEntryRecord | null = null;
    if (result.addedRestocks.length > 0 && result.journalId) {
      const coa = await this.ensureBusinessCoaSeededNode(user.uid, user.vendor_profile?.business_type);
      postedJournal = buildJournalForRestocksAndExpenses({
        journalId: result.journalId,
        businessId: user.uid,
        entryDate: receivedDate,
        restocks: result.addedRestocks,
        createdBy: verifiedBy,
      });
      await this.postBalancedJournalNode(user.uid, postedJournal, coa).catch(() => undefined);
    }

    return {
      ok: true,
      order: result.order,
      b2b_restock_orders: result.b2b_restock_orders,
      skus: result.skus,
      restocks: result.restocks,
      journal: postedJournal,
    };
  }

  async resolveB2bShortDeliveryFollowup(user: StoredUserRecord, payload: Record<string, unknown>) {
    const orderId = String(payload.order_id || payload.id || '').trim();
    if (!orderId) throw new ApiError(400, 'Missing order_id.');
    const note = String(payload.note || 'Supplier follow-up resolved').trim().slice(0, 200);
    const stamp = nowUtcIso();
    const result = await this.mutateVendorState(user.uid, (doc) => {
      const orders = doc.b2b_restock_orders || [];
      const idx = orders.findIndex(
        (o) => o.id === orderId || o.po_number === orderId || o.order_code === orderId
      );
      if (idx < 0) throw new ApiError(404, 'B2B restock order not found.');
      orders[idx] = {
        ...orders[idx],
        status: 'RECEIVED',
        short_delivery_resolved: true,
        supplier_followup_status: 'resolved',
        supplier_followup_note: note,
        updated_at: stamp,
      };
      doc.b2b_restock_orders = orders;
      for (const r of doc.restocks) {
        if (r.b2b_order_id === orders[idx].id) {
          r.short_delivery_resolved = true;
        }
      }
      return {
        changed: true,
        result: {
          order: orders[idx],
          b2b_restock_orders: doc.b2b_restock_orders,
          restocks: doc.restocks,
        },
      };
    });
    if (result.order.supplier_business_id) {
      await this.syncOrderToBuyerAndSupplier(result.order);
    }
    return { ok: true, ...result };
  }

  async handleCommerceRequest(
    user: StoredUserRecord,
    method: string,
    routePath: string,
    query: Record<string, unknown>,
    body: Record<string, unknown>
  ) {
    const state = await this.loadVendorState(user.uid);
    return handleNodeCommerceRoute({
      method,
      path: routePath,
      query,
      body,
      businessId: user.uid,
      kv: this.kv,
      skus: state.skus || [],
      onListingsDirty: async () => {
        const latest = await this.loadVendorState(user.uid);
        await this.rebuildPublicVendorListings(user, latest.skus || []);
      },
    });
  }
}
