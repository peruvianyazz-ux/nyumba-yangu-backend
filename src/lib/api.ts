import type { AdminTaxonomyState, BrandList, BrandRequest, BusinessBrand, ProductCategory, ProductFieldData, StoreAisle, TaxonomyCategoriesResponse } from '../shared/taxonomy/types.ts';
import { sendWithApproval } from './tillApproval.ts';
import type { IotaAction, IotaConversation, IotaMode, IotaAdminOverview, IotaReply, IotaStatus } from '../shared/iota.ts';
import { clearRowCopies, type RowPage, type RowPosition, type RowsMarker } from './rowSync.ts';
import type { MallFacet } from '../shared/taxonomy/mallFacets';
import type {
  ActiveSessionInfo,
  AdTierId,
  AdminAccountSummary,
  AdminDeepSummaryResponse,
  AdminOverviewResponse,
  B2bRestockOrder,
  B2bRestockOrderStatus,
  BankSettlementStatus,
  BankTransferRail,
  BasketOptimizeResponse,
  BasketTripDemandItem,
  BusinessDemandAnalytics,
  BusinessEntitlementSummary,
  BusinessSubscriptionPayment,
  BusinessTaxRegime,
  C2bPoolTransaction,
  CardTerminalProfile,
  CashDenominations,
  CatalogSearchResponse,
  CategoryTaxRule,
  ChatMessage,
  ChatThreadSummary,
  CloudEcrProviderId,
  CompactBatchPayload,
  ConsumerLocationPreference,
  DarajaEnv,
  DarajaShortcodeType,
  BlindCloseReceipt,
  EncryptedFileMeta,
  ErpConnectorType,
  EtimsIntegrationMode,
  EtimsQueueItem,
  EtimsReceiptMetadata,
  EtimsVendorConfig,
  HouseholdData,
  KraRefundReasonCode,
  KraTaxTypeCode,
  LocalEvent,
  MarketPriceEntry,
  MerchantCardEcrConfig,
  MerchantDarajaConfig,
  MerchantQrResult,
  MpesaPaymentRecord,
  PlatformPricingConfig,
  PlatformStkProfile,
  PlatformStkPurpose,
  Policies,
  PosAuditEvent,
  PosConnectorStatus,
  PosStkPaymentAttempt,
  PriceVisibilityMode,
  RegisterShift,
  SaleCaptureMode,
  SalePaymentMethod,
  ScheduledTaxRule,
  SearchableUser,
  SessionInfo,
  ShiftCashMovement,
  ShiftCashMovementType,
  ShiftPaymentSummary,
  SignedOfflineLicense,
  SponsoredAd,
  SponsoredAdStatus,
  SubscriptionPaymentMethod,
  SubscriptionTierId,
  SyncConflict,
  TransportDispatchRecord,
  TransportRoute,
  UnifiedCardPaymentResult,
  VendorExpenseMode,
  VendorListing,
  VendorProfile,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
  VendorStaffMember,
  VendorStaffRole,
  VendorSubscriptionOverride,
  VendorTrialPlan,
  VerifiedCatalogRecord,
  VaultEnvelope,
  AdminSaasErpResponse,
  AdminSaasExpense,
  AffiliateAttributionRecord,
  BusinessAffiliateRoiResponse,
  BusinessErpSummaryResponse,
  CoaAccount,
  ErpCurrencyCode,
  FixedAssetRecord,
  JournalEntryRecord,
  JournalLineInput,
  MarketplaceFulfillmentMode,
  MarketplaceOrder,
  MarketplaceOrderPaymentMethod,
  MarketplaceStoreDirectoryEntry,
  MediaStorageMode,
} from '../shared/types.ts';
import type { SystemRoleKey } from '../shared/accounting/coaTemplates.ts';
import type { summarizeBusiness } from '../shared/summaryCore.ts';
import type { TestAccountsStatusResponse } from '../shared/testAccounts.ts';
import { decodeZ, encodeZ } from './compress.ts';
import { stripStaticProducts, withStaticProducts } from '../shared/syncCore.ts';
import {
  PRODUCTION_WORKER_URL,
  isProductionWorkerUrl,
  normalizeAllowedApiBaseUrl,
  resolveFrontendRuntimeConfig,
  type FrontendRuntimeConfig,
} from '../shared/frontendEnv.ts';
import { currentStaffToken, isStaffTokenErrorCode, reportStaffTokenRejected, clearStaffToken } from './staffSession.ts';

export const DEFAULT_CLOUDFLARE_API_URL = PRODUCTION_WORKER_URL;
const NATIVE_TOKEN_KEY = 'maze_native_token_v1';
const SERVER_OVERRIDE_KEY = 'maze_server_url';

export function isNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = window.location.protocol;
  if (proto === 'capacitor:' || proto === 'ionic:' || proto === 'file:' || proto === 'maze:') {
    return true;
  }
  if (typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent || '')) {
    return true;
  }
  if (
    window.location.hostname === 'localhost' &&
    !window.location.port &&
    proto === 'https:'
  ) {
    return true;
  }
  return Boolean(
    (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
  );
}

function readImportMetaEnv(): {
  VITE_APP_ENV?: string;
  VITE_API_BASE_URL?: string;
  DEV?: boolean;
  MODE?: string;
} {
  return (
    (
      import.meta as unknown as {
        env?: {
          VITE_APP_ENV?: string;
          VITE_API_BASE_URL?: string;
          DEV?: boolean;
          MODE?: string;
        };
      }
    ).env || {}
  );
}

export function getFrontendRuntimeConfig(): FrontendRuntimeConfig {
  const env = readImportMetaEnv();
  let customOverrideUrl: string | undefined;
  if (typeof window !== 'undefined') {
    try {
      customOverrideUrl = localStorage.getItem(SERVER_OVERRIDE_KEY) || undefined;
    } catch {
      customOverrideUrl = undefined;
    }
  }
  const currentOrigin =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : undefined;
  const isTestEnv =
    env.MODE === 'test' ||
    (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test');

  return resolveFrontendRuntimeConfig({
    viteAppEnv: env.VITE_APP_ENV,
    viteApiBaseUrl: env.VITE_API_BASE_URL,
    customOverrideUrl,
    isDev: Boolean(env.DEV),
    isTest: Boolean(isTestEnv),
    isNativeShell: isNativeShell(),
    currentOrigin,
  });
}

export function assertFrontendApiReady(): FrontendRuntimeConfig {
  const cfg = getFrontendRuntimeConfig();
  if (!cfg.isConfigured) {
    throw new ApiHttpError(
      0,
      cfg.errorMessage || 'Frontend API environment is not configured.',
      cfg.errorCode || 'FRONTEND_CONFIG_ERROR'
    );
  }
  return cfg;
}

export function getApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  return getFrontendRuntimeConfig().apiBaseUrl;
}

export function setApiBaseUrl(url: string): void {
  try {
    const trimmed = url.trim();
    if (!trimmed) {
      localStorage.removeItem(SERVER_OVERRIDE_KEY);
      return;
    }
    const valid = normalizeAllowedApiBaseUrl(trimmed);
    if (!valid) {
      throw new Error('Custom server URL must use https:// (or http://localhost for local testing).');
    }
    const cfg = getFrontendRuntimeConfig();
    if (cfg.appEnv !== 'production' && isProductionWorkerUrl(valid)) {
      throw new Error('Non-production builds cannot target the production Worker URL.');
    }
    localStorage.setItem(SERVER_OVERRIDE_KEY, valid);
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Custom server URL') ||
        err.message.includes('Non-production builds'))
    ) {
      throw err;
    }
  }
}

export function getStoredToken(): string | null {
  if (!isNativeShell()) return null;
  try {
    return localStorage.getItem(NATIVE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  if (!isNativeShell()) return;
  try {
    if (token) localStorage.setItem(NATIVE_TOKEN_KEY, token);
    else localStorage.removeItem(NATIVE_TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export type TillApprovalSetting = { action: 'line_void' | 'credit_note' | 'cash_drop' | 'price_override'; required: boolean; above_minor: number };

export class ApiHttpError extends Error {
  status: number;
  code?: string;
  retryAfter?: number;
  /** The refusal body, for a till approval that needs its action and amount. */
  data?: Record<string, unknown>;

  constructor(status: number, message: string, code?: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function extractApiErrorInfo(
  payload: Record<string, unknown>,
  fallbackMessage: string
): { message: string; code?: string; retryAfter?: number } {
  const rawErr = payload.error;
  if (rawErr && typeof rawErr === 'object' && !Array.isArray(rawErr)) {
    const errObj = rawErr as Record<string, unknown>;
    return {
      message:
        typeof errObj.message === 'string' && errObj.message.trim()
          ? errObj.message
          : fallbackMessage,
      code:
        typeof errObj.code === 'string'
          ? errObj.code
          : typeof payload.code === 'string'
            ? payload.code
            : undefined,
      retryAfter:
        typeof payload.retry_after === 'number' ? payload.retry_after : undefined,
    };
  }
  return {
    message:
      typeof rawErr === 'string' && rawErr.trim()
        ? rawErr
        : typeof payload.message === 'string' && payload.message.trim()
          ? payload.message
          : fallbackMessage,
    code: typeof payload.code === 'string' ? payload.code : undefined,
    retryAfter:
      typeof payload.retry_after === 'number' ? payload.retry_after : undefined,
  };
}

function apiHeaders(hasBody: boolean, token?: string | null, extraHeaders?: Record<string, string>) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(extraHeaders || {}),
  };
  if (hasBody) {
    headers['Content-Type'] = 'application/json';
  }
  const effectiveToken = token || getStoredToken();
  if (effectiveToken && !extraHeaders?.['x-store-key']) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  // Not tied to effectiveToken: the website signs in by cookie, and the staff token must still be sent.
  if (!extraHeaders?.['x-store-key']) {
    const staffTok = currentStaffToken();
    if (staffTok && !headers['x-staff-token']) headers['x-staff-token'] = staffTok;
  }
  return headers;
}

/** Sends a message and hands over the answer as it is written. */
async function streamIotaChat(
  token: string | null,
  body: { message: string; mode: IotaMode; conversation_id?: string },
  onText: (piece: string) => void
): Promise<IotaReply> {
  assertFrontendApiReady();
  const controller = new AbortController();
  // Restarted with every piece: only a silent connection is given up on.
  let timer = setTimeout(() => controller.abort(), 90_000);
  const offline = () => new ApiHttpError(0, 'The connection was lost. Try again.');
  try {
    const response = await fetch(resolveApiUrl('/api/iota/chat'), {
      method: 'POST',
      headers: apiHeaders(true, token),
      credentials: 'include',
      body: JSON.stringify({ ...body, stream: true }),
      signal: controller.signal,
    }).catch(() => {
      throw offline();
    });
    if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (response.ok) return data as unknown as IotaReply;
      const info = extractApiErrorInfo(data, 'Iota could not answer. Try again.');
      if (response.status === 401 && isStaffTokenErrorCode(info.code)) reportStaffTokenRejected(info.message);
      throw new ApiHttpError(response.status, info.message, info.code, info.retryAfter);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw offline();
      });
      if (done) throw offline();
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), 90_000);
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] || 'null');
        if (event === 'delta') onText(data.text);
        else if (event === 'error') throw new ApiHttpError(502, data.message);
        else if (event === 'done') return data as IotaReply;
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

async function requestJson<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  token?: string | null,
  extraHeaders?: Record<string, string>,
  timeoutMs?: number
): Promise<T> {
  const headers = apiHeaders(body !== undefined, token, extraHeaders);

  assertFrontendApiReady();
  let response: Response;
  const controller =
    typeof timeoutMs === 'number' && timeoutMs > 0 && typeof AbortController !== 'undefined'
      ? new AbortController()
      : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    response = await fetch(resolveApiUrl(path), {
      method,
      headers,
      credentials: 'include',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch {
    throw new ApiHttpError(0, 'Unable to reach server — working with your cached copy.');
  } finally {
    if (timer) clearTimeout(timer);
  }

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const errInfo = extractApiErrorInfo(data, 'Request failed. Please try again.');
    if (response.status === 401 && isStaffTokenErrorCode(errInfo.code)) {
      reportStaffTokenRejected(errInfo.message);
    } else if (
      response.status === 401 &&
      typeof window !== 'undefined' &&
      path !== '/api/session' &&
      // A wrong PIN is a 401 too. It must not end the whole session (A-3ui).
      path !== '/api/business/staff/verify-pin' &&
      path !== '/api/business/staff/company-login' &&
      path !== '/api/business/approvals/grant'
    ) {
      try {
        window.dispatchEvent(
          new CustomEvent('maze:unauthorized', {
            detail: { message: errInfo.message, code: errInfo.code },
          })
        );
      } catch {
        // ignore
      }
    }
    const refusal = new ApiHttpError(response.status, errInfo.message, errInfo.code, errInfo.retryAfter);
    refusal.data = data;
    throw refusal;
  }
  return data as T;
}

type MazeDeviceMetadata = { device_id: string; device_type: string; device_name: string; os: string; os_version: string; browser: string; browser_version: string; firmware: string };

function getMazeDeviceMetadata(): MazeDeviceMetadata {
  const storageKey = 'maze_device_identity_v1';
  let deviceId = '';
  try {
    deviceId = window.localStorage.getItem(storageKey) || '';
    if (!/^[a-f0-9-]{36}$/i.test(deviceId)) {
      deviceId = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random()*16|0; return (c==='x'?r:(r&3|8)).toString(16); });
      window.localStorage.setItem(storageKey, deviceId);
    }
  } catch { deviceId = ''; }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform || '' : '';
  const android = /Android\s([\d.]+)/i.exec(ua);
  const ios = /(?:iPhone OS|CPU OS)\s([\d_]+)/i.exec(ua);
  const windows = /Windows NT\s([\d.]+)/i.exec(ua);
  const mac = /Mac OS X\s([\d_]+)/i.exec(ua);
  const chrome = /(?:Chrome|CriOS)\/([\d.]+)/i.exec(ua);
  const firefox = /(?:Firefox|FxiOS)\/([\d.]+)/i.exec(ua);
  const edge = /Edg(?:A|iOS)?\/([\d.]+)/i.exec(ua);
  const safari = /Version\/([\d.]+).*Safari/i.exec(ua);
  const browser = edge ? 'Microsoft Edge' : /SamsungBrowser/i.test(ua) ? 'Samsung Internet' : chrome ? 'Chrome' : firefox ? 'Firefox' : safari ? 'Safari' : 'Unknown browser';
  const browserVersion = edge?.[1] || chrome?.[1] || firefox?.[1] || safari?.[1] || '';
  const deviceType = /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua)) ? 'Tablet' : /Mobile|Android|iPhone/i.test(ua) ? 'Phone' : 'Computer';
  const model = /;\s*([^;)]+)\s+Build\//i.exec(ua)?.[1] || (/\((?:Linux;\s*)?Android[^;]*;\s*([^;)]+)/i.exec(ua)?.[1] ?? '');
  const os = android ? 'Android' : ios ? 'iOS' : windows ? 'Windows' : mac ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : platform || 'Unknown';
  const osVersion = (android?.[1] || ios?.[1]?.replace(/_/g,'.') || windows?.[1] || mac?.[1]?.replace(/_/g,'.') || '');
  return { device_id: deviceId, device_type: deviceType, device_name: model.trim().slice(0,80) || (deviceType === 'Phone' ? 'Android / iOS phone' : deviceType), os, os_version: osVersion, browser, browser_version: browserVersion, firmware: '' };
}

function makeClientIdemKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

/** Calls that build their own headers need the staff token too. */
export function withStaffToken(headers: Record<string, string>): void {
  const staffTok = currentStaffToken();
  if (staffTok) headers['x-staff-token'] = staffTok;
}

async function requestText(
  method: 'GET',
  path: string,
  token?: string | null
): Promise<string> {
  const headers: Record<string, string> = {
    Accept: 'text/csv, text/plain, */*',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;
  const staffTok = currentStaffToken();
  if (staffTok) headers['x-staff-token'] = staffTok;
  assertFrontendApiReady();
  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      method,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiHttpError(0, 'Unable to reach server — working with your cached copy.');
  }
  if (!response.ok) {
    const errJson = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const errInfo = extractApiErrorInfo(errJson, 'Download failed. Please try again.');
    if (response.status === 401 && isStaffTokenErrorCode(errInfo.code)) reportStaffTokenRejected(errInfo.message);
    throw new ApiHttpError(response.status, errInfo.message, errInfo.code);
  }
  return await response.text();
}

const inFlightPublicGets = new Map<string, Promise<unknown>>();
const shortPublicGetCache = new Map<string, { expiresAt: number; data: unknown }>();

function cachedPublicGet<T>(
  cacheKey: string,
  ttlMs: number,
  fetcher: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  const cached = shortPublicGetCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return Promise.resolve(cached.data as T);
  }
  const existing = inFlightPublicGets.get(cacheKey);
  if (existing) return existing as Promise<T>;
  const pending = fetcher()
    .then((res) => {
      if (ttlMs > 0) {
        if (shortPublicGetCache.size > 80) shortPublicGetCache.clear();
        shortPublicGetCache.set(cacheKey, { expiresAt: Date.now() + ttlMs, data: res });
      }
      return res;
    })
    .finally(() => {
      inFlightPublicGets.delete(cacheKey);
    });
  inFlightPublicGets.set(cacheKey, pending);
  return pending;
}

export function clearCatalogCache(): void {
  for (const key of Array.from(shortPublicGetCache.keys())) {
    if (key.startsWith('catalog:')) {
      shortPublicGetCache.delete(key);
    }
  }
}

export const api = {
  ping: () => requestJson<{ ok: boolean }>('GET', '/api/ping'),

  // Pass the active session explicitly after company sign-in. A stale stored bearer token
  // takes precedence over the cookie and can otherwise restore a different session.
  restoreSession: (token?: string | null) => requestJson<SessionInfo>('GET', '/api/session', undefined, token),

  signIn: async (username: string, password: string, remember: boolean, dashboardOnly = false) => {
    const res = await requestJson<SessionInfo>('POST', '/api/sign-in', {
      username,
      password,
      remember,
      web_cookie: !isNativeShell(),
      ...getMazeDeviceMetadata(),
      // Staff sign-in on this device: a sign-in-only session until a staff member signs in with company ID and password.
      ...(dashboardOnly ? { dashboard_only: true } : {}),
    });
    if (res.token) setStoredToken(res.token);
    return res;
  },

  signup: (
    username: string,
    email: string,
    password: string,
    acceptedTerms: boolean,
    role: 'consumer' | 'vendor' = 'consumer',
    vendorProfile?: VendorProfile | null,
    vaultEnvelope?: {
      vault_salt: string;
      wrapped_dek_pw: string;
      wrapped_dek_recovery: string;
      vault_ciphertext?: string;
    } | null
  ) =>
    requestJson<{ pending: boolean; email: string; cooldown?: number }>('POST', '/api/signup', {
      username,
      email,
      password,
      accepted_terms: acceptedTerms,
      role,
      vendor_profile: vendorProfile || undefined,
      vault_envelope: vaultEnvelope || undefined,
    }),

  setEmail: (username: string, password: string, email: string) =>
    requestJson<{ pending: boolean; email: string; cooldown?: number }>('POST', '/api/set-email', {
      username,
      password,
      email,
    }),

  resendCode: (username: string, password: string) =>
    requestJson<{ pending: boolean; email: string; cooldown?: number }>('POST', '/api/resend-code', {
      username,
      password,
    }),

  verifyEmail: async (username: string, password: string, code: string, remember: boolean, dashboardOnly = false) => {
    const res = await requestJson<SessionInfo>('POST', '/api/verify-email', {
      username,
      password,
      code,
      remember,
      ...(dashboardOnly ? { dashboard_only: true } : {}),
      web_cookie: !isNativeShell(),
      ...getMazeDeviceMetadata(),
    });
    if (res.token) setStoredToken(res.token);
    return res;
  },

  signInWithFirebase: async (payload: {
    id_token: string;
    remember: boolean;
    role?: 'consumer' | 'vendor';
    accepted_terms?: boolean;
    vendor_profile?: VendorProfile | null;
    dashboard_only?: boolean;
  }) => {
    const res = await requestJson<SessionInfo>('POST', '/api/auth/firebase', {
      ...payload,
      vendor_profile: payload.vendor_profile || undefined,
      web_cookie: !isNativeShell(),
      ...getMazeDeviceMetadata(),
    });
    if (res.token) setStoredToken(res.token);
    return res;
  },

  startPasswordReset: (identifier: string) =>
    requestJson<{ sent: boolean; username: string; email: string; cooldown?: number }>(
      'POST',
      '/api/forgot-password/start',
      { identifier }
    ),

  fetchPasswordResetEnvelope: (identifier: string, code: string) =>
    requestJson<{
      ok: boolean;
      reset_token: string;
      username: string;
      vault_salt: string | null;
      wrapped_dek_recovery: string | null;
    }>('POST', '/api/forgot-password/envelope', {
      identifier,
      code,
    }),

  confirmPasswordReset: (
    identifier: string,
    code: string,
    newPassword: string,
    opts?: { resetToken?: string; wrappedDekPw?: string }
  ) =>
    requestJson<{ ok: boolean; username: string }>('POST', '/api/forgot-password/confirm', {
      identifier,
      code,
      new_password: newPassword,
      ...(opts?.resetToken ? { reset_token: opts.resetToken } : {}),
      ...(opts?.wrappedDekPw ? { wrapped_dek_pw: opts.wrappedDekPw } : {}),
    }),

  changePassword: async (
    token: string | null,
    currentPassword: string,
    newPassword: string,
    wrappedDekPw?: string
  ) => {
    const res = await requestJson<{ ok: boolean; token: string; staff_token?: string }>(
      'POST',
      '/api/change-password',
      {
        current_password: currentPassword,
        new_password: newPassword,
        ...(wrappedDekPw ? { wrapped_dek_pw: wrappedDekPw } : {}),
        web_cookie: !isNativeShell(),
      },
      token
    );
    if (res.token) setStoredToken(res.token);
    return res;
  },

  initVaultEnvelope: (
    token: string | null,
    payload: {
      vault_salt: string;
      wrapped_dek_pw: string;
      wrapped_dek_recovery: string;
      vault_ciphertext: string;
    }
  ) =>
    requestJson<{ ok: boolean; vault_envelope: VaultEnvelope }>(
      'POST',
      '/api/vault/envelope',
      payload,
      token
    ),

  disableVaultEnvelope: (
    token: string | null,
    payload: { password?: string; confirm?: string; firebase_id_token?: string }
  ) => requestJson<{ ok: boolean }>('POST', '/api/vault/disable', payload, token),

  pullVault: (token: string | null) =>
    requestJson<{
      exists: boolean;
      vault_salt: string | null;
      wrapped_dek_pw: string | null;
      vault_ciphertext: string;
      version: number;
      updated_at: number;
    }>('POST', '/api/vault/pull', {}, token),

  pushVault: async (
    token: string | null,
    vaultCiphertext: string,
    expectedVersion: number
  ): Promise<
    | { conflict: false; version: number; updated_at: number }
    | { conflict: true; vault_ciphertext: string; version: number; updated_at: number }
  > => {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'maze-web',
    };
    assertFrontendApiReady();
    const effectiveToken = token || getStoredToken();
    if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;
    withStaffToken(headers);
    const response = await fetch(resolveApiUrl('/api/vault/push'), {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({
        vault_ciphertext: vaultCiphertext,
        expected_version: expectedVersion,
      }),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (response.status === 409 && data.code === 'vault_conflict') {
      return {
        conflict: true,
        vault_ciphertext: String(data.vault_ciphertext || ''),
        version: Number(data.version || 1),
        updated_at: Number(data.updated_at || 0),
      };
    }
    if (!response.ok) {
      throw new ApiHttpError(
        response.status,
        String(data.error || 'Could not sync encrypted vault'),
        typeof data.code === 'string' ? data.code : undefined
      );
    }
    return {
      conflict: false,
      version: Number(data.version || expectedVersion + 1),
      updated_at: Number(data.updated_at || 0),
    };
  },

  listEncryptedFiles: (token: string | null) =>
    requestJson<{ files: EncryptedFileMeta[] }>('GET', '/api/vault/files', undefined, token),

  uploadEncryptedFile: async (
    token: string | null,
    fileId: string,
    mimeType: string,
    encryptedBytes: Uint8Array
  ): Promise<{ ok: boolean; file: EncryptedFileMeta }> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'X-File-Mime': mimeType,
      'X-Requested-With': 'maze-web',
    };
    assertFrontendApiReady();
    const effectiveToken = token || getStoredToken();
    if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;
    withStaffToken(headers);
    const bodyCopy = new Uint8Array(encryptedBytes.byteLength);
    bodyCopy.set(encryptedBytes);
    const resp = await fetch(resolveApiUrl(`/api/vault/files/${encodeURIComponent(fileId)}`), {
      method: 'PUT',
      headers,
      credentials: 'include',
      body: bodyCopy,
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
      throw new ApiHttpError(resp.status, String(data.error || 'Upload failed'));
    }
    return data as { ok: boolean; file: EncryptedFileMeta };
  },

  downloadEncryptedFile: async (token: string | null, fileId: string): Promise<Uint8Array> => {
    assertFrontendApiReady();
    const headers: Record<string, string> = {
      'X-Requested-With': 'maze-web',
    };
    const effectiveToken = token || getStoredToken();
    if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;
    withStaffToken(headers);
    const resp = await fetch(resolveApiUrl(`/api/vault/files/${encodeURIComponent(fileId)}`), {
      method: 'GET',
      headers,
      credentials: 'include',
    });
    if (!resp.ok) {
      const errData = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      throw new ApiHttpError(resp.status, String(errData.error || 'Could not download attachment'));
    }
    return new Uint8Array(await resp.arrayBuffer());
  },

  deleteEncryptedFile: (token: string | null, fileId: string) =>
    requestJson<{ ok: boolean }>(
      'DELETE',
      `/api/vault/files/${encodeURIComponent(fileId)}`,
      undefined,
      token
    ),

  renameUsername: (token: string | null, newUsername: string) =>
    requestJson<{ username: string }>('POST', '/api/username', { new_username: newUsername }, token),

  updateProfileSettings: (
    token: string | null,
    payload: {
      msg_visible?: boolean;
      vendor_profile?: VendorProfile | null;
    },
    staffHeaders?: Record<string, string>
  ) =>
    requestJson<{
      msg_visible: boolean;
      role: 'consumer' | 'vendor' | 'admin';
      vendor_profile: VendorProfile | null;
    }>('POST', '/api/profile/settings', payload, token, staffHeaders),

  listSessions: (token: string | null) =>
    requestJson<{ sessions: ActiveSessionInfo[] }>('GET', '/api/sessions', undefined, token),

  revokeSession: (token: string | null, id: string) =>
    requestJson<{ ok: boolean; sessions: ActiveSessionInfo[] }>(
      'POST',
      '/api/sessions/revoke',
      { id },
      token
    ),

  deleteAccount: async (
    token: string | null,
    auth: string | { password?: string; confirm?: string; firebase_id_token?: string }
  ) => {
    const payload = typeof auth === 'string' ? { password: auth } : auth;
    const res = await requestJson<{ ok: boolean }>('POST', '/api/account/delete', payload, token);
    setStoredToken(null);
    return res;
  },

  signOut: async (token: string | null) => {
    try {
      const res = await requestJson<{ ok: boolean }>('POST', '/api/sign-out', {}, token);
      return res;
    } finally {
      clearStaffToken();
      setStoredToken(null);
      await clearRowCopies();
    }
  },

  sync: async (
    token: string | null,
    changes: unknown[],
    rev: number | null,
    policiesUpdated: string
  ): Promise<{
    changed: boolean;
    rev: number;
    data?: HouseholdData;
    policies?: Policies;
    conflicts: SyncConflict[];
  }> => {
    const payload: Record<string, unknown> = {
      compressed: true,
      rev,
      policies_updated: policiesUpdated,
    };
    if (changes.length > 0) {
      payload.changes_z = encodeZ(changes);
    } else {
      payload.changes = [];
    }
    const raw = await requestJson<Record<string, unknown>>('POST', '/api/sync', payload, token);
    const policies =
      typeof raw.policies_z === 'string'
        ? decodeZ<Policies>(raw.policies_z)
        : (raw.policies as Policies | undefined);

    if (raw.changed === false) {
      return {
        changed: false,
        rev: Number(raw.rev ?? rev ?? 0),
        policies,
        conflicts: [],
      };
    }

    const decodedData =
      typeof raw.data_z === 'string'
        ? decodeZ<Partial<HouseholdData>>(raw.data_z)
        : (raw.data as Partial<HouseholdData>);

    return {
      changed: true,
      rev: Number(raw.rev ?? 0),
      data: withStaticProducts(decodedData),
      policies,
      conflicts: Array.isArray(raw.conflicts) ? (raw.conflicts as SyncConflict[]) : [],
    };
  },

  fetchMarket: async (
    token: string | null,
    rev: number | null
  ): Promise<{
    changed: boolean;
    rev: number;
    prices?: MarketPriceEntry[];
    ads?: SponsoredAd[];
  }> => {
    const raw = await requestJson<Record<string, unknown>>(
      'POST',
      '/api/market/prices',
      { action: 'fetch', rev, compressed: true },
      token
    );
    if (raw.changed === false) {
      return { changed: false, rev: Number(raw.rev ?? rev ?? 0) };
    }
    const prices =
      typeof raw.prices_z === 'string'
        ? (decodeZ<{ entries: MarketPriceEntry[] }>(raw.prices_z).entries || [])
        : ((raw.prices as MarketPriceEntry[]) || []);
    const ads =
      typeof raw.ads_z === 'string'
        ? (decodeZ<{ ads: SponsoredAd[] }>(raw.ads_z).ads || [])
        : ((raw.ads as SponsoredAd[]) || []);
    return {
      changed: true,
      rev: Number(raw.rev ?? 0),
      prices,
      ads,
    };
  },

  fetchVendorMarket: async (
    token: string | null,
    rev: number | null,
    filters?: {
      q?: string;
      canonicalKey?: string;
      category?: string;
      county?: string;
      town?: string;
      b2bOnly?: boolean;
      limit?: number;
      offset?: number;
    }
  ): Promise<{
    changed: boolean;
    rev: number;
    listings?: VendorListing[];
    total?: number;
  }> => {
    const qs = new URLSearchParams({ compressed: '1' });
    if (typeof rev === 'number' && !filters) qs.set('rev', String(rev));
    if (filters?.q) qs.set('q', filters.q);
    if (filters?.canonicalKey) qs.set('canonical_key', filters.canonicalKey);
    if (filters?.category && filters.category !== 'All') qs.set('category', filters.category);
    if (filters?.county && filters.county !== 'All') qs.set('county', filters.county);
    if (filters?.town) qs.set('town', filters.town);
    if (filters?.b2bOnly) qs.set('b2b_only', '1');
    if (filters?.limit) qs.set('limit', String(filters.limit));
    if (filters?.offset) qs.set('offset', String(filters.offset));
    const raw = await requestJson<Record<string, unknown>>(
      'GET',
      `/api/market/vendors?${qs.toString()}`,
      undefined,
      token
    );
    if (raw.changed === false) {
      return { changed: false, rev: Number(raw.rev ?? rev ?? 0) };
    }
    const listings =
      typeof raw.vendors_z === 'string'
        ? (decodeZ<{ listings: VendorListing[] }>(raw.vendors_z).listings || [])
        : ((raw.listings as VendorListing[]) || []);
    return {
      changed: true,
      rev: Number(raw.rev ?? 0),
      listings,
      total: typeof raw.total === 'number' ? raw.total : listings.length,
    };
  },

  searchCatalog: async (params?: {
    q?: string;
    department?: string;
    county?: string;
    page?: number;
    limit?: number;
  }): Promise<CatalogSearchResponse> => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.department && params.department !== 'All') qs.set('department', params.department);
    if (params?.county && params.county !== 'All') qs.set('county', params.county);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const url = `/api/catalog/search${qs.toString() ? `?${qs.toString()}` : ''}`;
    return cachedPublicGet<CatalogSearchResponse>(`catalog:${url}`, 10_000, () =>
      requestJson<CatalogSearchResponse>('GET', url)
    );
  },

  verifyCatalogProduct: (
    token: string | null,
    payload: {
      product: string;
      brand?: string;
      barcode?: string;
      unit: string;
      store: string;
      price: number;
      department?: string;
      county?: string;
      specs?: string;
      anonymous?: boolean;
      also_share_crowd?: boolean;
      image_url?: string;
    }
  ) =>
    requestJson<{ ok: boolean; record: VerifiedCatalogRecord | null }>(
      'POST',
      '/api/catalog/verify',
      payload,
      token
    ),

  trackMarketSignal: (
    token: string | null,
    payload: {
      kind: 'search' | 'view' | 'trip_add';
      query?: string;
      county?: string;
      town?: string;
      vendor_uid?: string;
      product?: string;
    }
  ) =>
    requestJson<{ ok: boolean }>('POST', '/api/market/signal', payload, token).catch(() => ({
      ok: false,
    })),

  fetchRoutes: async (params?: {
    q?: string;
    originCounty?: string;
    originTown?: string;
    destinationCounty?: string;
    destinationTown?: string;
    mode?: string;
    limit?: number;
  }): Promise<{
    routes: TransportRoute[];
    estimate: {
      route: TransportRoute | null;
      distanceKm: number;
      oneWayFareKes: number;
      fareMinKes: number;
      fareMaxKes: number;
      mode: string;
      operatorHint: string;
      isExactCorridor: boolean;
    } | null;
  }> => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.originCounty) qs.set('origin_county', params.originCounty);
    if (params?.originTown) qs.set('origin_town', params.originTown);
    if (params?.destinationCounty) qs.set('destination_county', params.destinationCounty);
    if (params?.destinationTown) qs.set('destination_town', params.destinationTown);
    if (params?.mode) qs.set('mode', params.mode);
    if (params?.limit) qs.set('limit', String(params.limit));
    const url = `/api/routes${qs.toString() ? `?${qs.toString()}` : ''}`;
    return cachedPublicGet(`routes:${url}`, 30_000, () => requestJson('GET', url));
  },

  shareMarketPrice: (
    token: string | null,
    payload: {
      product: string;
      brand?: string;
      barcode?: string;
      qty: number;
      unit: string;
      store: string;
      price: number;
      anonymous: boolean;
      date?: string;
      entry_type?: 'purchase' | 'subscription';
      image_url?: string;
      county?: string;
      department?: string;
    }
  ) =>
    requestJson<{ ok: boolean; entry: MarketPriceEntry; rev: number }>(
      'POST',
      '/api/market/prices',
      payload,
      token
    ),

  updateMarketPrice: (
    token: string | null,
    payload: {
      id: string;
      product: string;
      brand?: string;
      qty: number;
      unit: string;
      store: string;
      price: number;
      anonymous: boolean;
      date?: string;
      image_url?: string;
    }
  ) =>
    requestJson<{ entry: MarketPriceEntry; rev: number }>(
      'POST',
      '/api/market/prices/update',
      payload,
      token
    ),

  deleteMarketPrice: (token: string | null, id: string, reason?: string) =>
    requestJson<{ ok: boolean; deleted: string; rev: number }>(
      'POST',
      '/api/market/prices/delete',
      { id, reason },
      token
    ),

  reportMarketPrice: (token: string | null, id: string, reason: string) =>
    requestJson<{ ok: boolean }>(
      'POST',
      '/api/market/prices/report',
      { id, reason },
      token
    ),

  searchMessageUsers: (token: string | null, q: string) =>
    requestJson<{ users: SearchableUser[] }>(
      'GET',
      `/api/messages/search?q=${encodeURIComponent(q)}`,
      undefined,
      token
    ),

  sendMessages: (
    token: string | null,
    messages: Array<{ id: string; body: string; created: string }>,
    thread?: string | null
  ) =>
    requestJson<{ stored: string[]; thread_id: string }>(
      'POST',
      '/api/messages/send',
      thread ? { messages, thread } : { messages },
      token
    ),

  getThread: (token: string | null, thread?: string | null) =>
    requestJson<{
      uid: string;
      thread_id: string;
      username: string;
      kind?: 'support' | 'peer' | 'announcement';
      readonly?: boolean;
      role?: 'consumer' | 'vendor' | 'admin';
      shop_name?: string;
      icon?: string;
      messages: ChatMessage[];
    }>('POST', '/api/messages/thread', thread ? { thread } : {}, token),

  markChatRead: (token: string | null, thread?: string | null) =>
    requestJson<{ read: number }>('POST', '/api/messages/read', thread ? { thread } : {}, token),

  listThreads: (token: string | null) =>
    requestJson<{ threads: ChatThreadSummary[] }>('POST', '/api/messages/threads', {}, token),

  getChatMark: (token: string | null) =>
    requestJson<{ mark: string }>('POST', '/api/messages/mark', {}, token),

  fetchEvents: (county?: string) => {
    const qs = county && county !== 'All' ? `?county=${encodeURIComponent(county)}` : '';
    return requestJson<{ events: LocalEvent[] }>('GET', `/api/events${qs}`);
  },

  saveEvent: (
    token: string | null,
    payload: {
      id?: string;
      title: string;
      category: string;
      event_type?: string;
      dress_code?: string;
      county: string;
      venue: string;
      event_date: string;
      event_time: string;
      entry_fee_kes: number;
      total_seats?: number;
      tickets_sold?: number;
      setup_cost_kes?: number;
      linked_sku_id?: string;
      description: string;
      organizer_name: string;
    }
  ) => requestJson<{ ok: boolean; event: LocalEvent }>('POST', '/api/events', payload, token),

  logEventTickets: (
    token: string | null,
    id: string,
    payload: { tickets_sold?: number; delta?: number }
  ) =>
    requestJson<{ ok: boolean; event: LocalEvent }>(
      'POST',
      `/api/events/${encodeURIComponent(id)}/tickets`,
      payload,
      token
    ),

  deleteEvent: (token: string | null, id: string) =>
    requestJson<{ ok: boolean; deleted: string }>(
      'DELETE',
      `/api/events/${encodeURIComponent(id)}`,
      undefined,
      token
    ),

  requestEventFeature: (
    token: string | null,
    payload: {
      id?: string;
      title: string;
      category: string;
      event_type?: string;
      dress_code?: string;
      county: string;
      venue: string;
      event_date: string;
      event_time: string;
      entry_fee_kes: number;
      total_seats?: number;
      tickets_sold?: number;
      setup_cost_kes?: number;
      linked_sku_id?: string;
      description: string;
      organizer_name: string;
      phone: string;
    }
  ) =>
    requestJson<{
      ok: boolean;
      event: LocalEvent;
      checkout_request_id: string;
      merchant_request_id: string;
      amount_kes: number;
      customer_message: string;
    }>('POST', '/api/events/feature-request', payload, token),

  getEventStatus: (token: string | null, id: string) =>
    requestJson<{ event: LocalEvent | null; payment: MpesaPaymentRecord | null }>(
      'GET',
      `/api/events/${encodeURIComponent(id)}/status`,
      undefined,
      token
    ),

  // Business / Vendor APIs
  iotaStatus: (token: string | null) => requestJson<IotaStatus>('GET', '/api/iota', undefined, token),
  iotaConversation: (token: string | null, id: string) =>
    requestJson<IotaConversation>('GET', `/api/iota/conversations/${encodeURIComponent(id)}`, undefined, token),
  iotaDelete: (token: string | null, id: string) =>
    requestJson<{ ok: boolean }>('DELETE', `/api/iota/conversations/${encodeURIComponent(id)}`, undefined, token),
  iotaChat: streamIotaChat,
  iotaDeleteAll: (token: string | null) => requestJson<{ ok: boolean }>('DELETE', '/api/iota/conversations', undefined, token),
  iotaAdmin: (token: string | null, days: number) =>
    requestJson<IotaAdminOverview>('GET', `/api/iota/usage?days=${days}`, undefined, token),
  iotaSetLimits: (token: string | null, account: string, limits: { daily_tokens: number | null; monthly_usd: number | null }) =>
    requestJson<{ ok: boolean }>('PUT', `/api/iota/admin/limits/${encodeURIComponent(account)}`, limits, token),
  iotaAction: (token: string | null, id: string, choice: 'confirm' | 'cancel') =>
    requestJson<IotaAction>('POST', `/api/iota/actions/${encodeURIComponent(id)}/${choice}`, {}, token),

  getBusinessRows: (token: string | null, position: RowPosition) => {
    const query = new URLSearchParams({ p: JSON.stringify(position.p), d: JSON.stringify(position.d) });
    if (position.s) query.set('s', JSON.stringify(position.s));
    return requestJson<RowPage>('GET', `/api/business/rows?${query}`, undefined, token);
  },

  getBusinessState: (token: string | null, since?: string) => {
    const query = since ? `?since=${encodeURIComponent(since)}` : '';
    return requestJson<{
      unchanged?: boolean;
      state_version?: string | null;
      /** Set when products and sales are read separately; skus and sales are then empty. */
      rows?: RowsMarker;
      profile?: VendorProfile | null;
      msg_visible?: boolean;
      skus?: VendorSku[];
      restocks?: VendorRestockPurchase[];
      b2b_restock_orders?: B2bRestockOrder[];
      incoming_b2b_orders?: B2bRestockOrder[];
      incoming_b2b_unread_count?: number;
      sales?: VendorSale[];
      dispatches?: TransportDispatchRecord[];
      staff?: VendorStaffMember[];
      ads?: SponsoredAd[];
      pos?: PosConnectorStatus;
      etims_config?: EtimsVendorConfig;
      etims_queue?: EtimsQueueItem[];
      daraja_config?: MerchantDarajaConfig;
      pos_stk_attempts?: PosStkPaymentAttempt[];
      mpesa_c2b_pool?: C2bPoolTransaction[];
      card_ecr_config?: MerchantCardEcrConfig;
      pos_card_attempts?: UnifiedCardPaymentResult[];
      demand_analytics?: BusinessDemandAnalytics;
      active_shift?: RegisterShift | null;
      shifts?: RegisterShift[];
      shift_movements?: ShiftCashMovement[];
      pos_audit_events?: PosAuditEvent[];
      offline_license?: SignedOfflineLicense | null;
      subscription_tier?: SubscriptionTierId;
      subscription_billing?: 'monthly' | 'annual';
      subscription_paid_until?: string | null;
      subscription_override?: VendorSubscriptionOverride | null;
      subscription_payments?: BusinessSubscriptionPayment[];
      entitlements?: BusinessEntitlementSummary;
      server_now_ms?: number;
    }>('GET', `/api/business/state${query}`, undefined, token);
  },

  bulkSaveSkus: (token: string | null, upserts: Partial<VendorSku>[], deleteIds: string[] = []) =>
    requestJson<{ skus: VendorSku[]; vendor_rev: number; state_version?: string | null }>(
      'POST',
      '/api/business/skus/bulk',
      { upserts, delete_ids: deleteIds },
      token
    ),

  recordVendorRestocks: (
    token: string | null,
    items: Array<{
      sku_id?: string;
      item_name: string;
      brand?: string;
      supplier: string;
      category: string;
      unit?: string;
      specs?: string;
      qty: number;
      unit_cost: number;
      sell_price?: number;
      note?: string;
      payment_status?: 'paid' | 'credit';
      paid?: boolean;
      add_to_skus?: boolean;
      expense_mode?: VendorExpenseMode;
      tax_ty_cd?: KraTaxTypeCode;
      vat_eligible?: boolean;
      input_vat_amount?: number;
      supplier_kra_pin?: string;
      etims_cu_invc_no?: string;
      custom_fields?: Record<string, string>;
    }>,
    date?: string
  ) =>
    requestJson<{ skus: VendorSku[]; restocks: VendorRestockPurchase[]; state_version?: string | null }>(
      'POST',
      '/api/business/restocks',
      { items, date },
      token
    ),

  manageVendorRestock: (
    token: string | null,
    payload: {
      action: 'update' | 'delete';
      id: string;
      qty?: number;
      unit_cost?: number;
      supplier?: string;
      category?: string;
      date?: string;
      note?: string;
      payment_status?: 'paid' | 'credit';
      paid?: boolean;
    }
  ) =>
    requestJson<{ skus: VendorSku[]; restocks: VendorRestockPurchase[]; state_version?: string | null }>(
      'POST',
      '/api/business/restocks/manage',
      payload,
      token
    ),

  listB2bRestockOrders: (token: string | null) =>
    requestJson<{
      ok: boolean;
      b2b_restock_orders: B2bRestockOrder[];
      incoming_b2b_orders?: B2bRestockOrder[];
      incoming_unread_count?: number;
    }>(
      'GET',
      '/api/business/b2b-restock-orders',
      undefined,
      token
    ),

  createB2bRestockOrder: (
    token: string | null,
    payload: {
      order_code?: string;
      po_number?: string;
      supplier_business_id?: string;
      supplier_name: string;
      supplier_contact?: string;
      supplier_kra_pin?: string;
      buyer_business_name?: string;
      buyer_location?: string;
      buyer_phone?: string;
      fulfillment_type?: string;
      notes?: string;
      linked_marketplace_order_code?: string;
      status?: B2bRestockOrderStatus;
      payment_status?: 'paid' | 'credit';
      vat_eligible?: boolean;
      expected_date?: string;
      items: Array<{
        line_id?: string;
        sku_id?: string;
        listing_id?: string;
        item_name: string;
        brand?: string;
        category?: string;
        unit?: string;
        units_per_case?: string;
        moq?: number;
        ordered_qty: number;
        unit_cost: number;
        sell_price?: number;
      }>;
      approval_id?: string;
      branch_id?: string;
    },
    extraHeaders?: Record<string, string>
  ) =>
    requestJson<{
      ok: boolean;
      order: B2bRestockOrder;
      b2b_restock_orders: B2bRestockOrder[];
      skus: VendorSku[];
    }>('POST', '/api/business/b2b-restock-orders', payload, token, extraHeaders),

  supplierActionB2bRestockOrder: (
    token: string | null,
    payload: {
      order_id: string;
      action: 'accept' | 'modify' | 'decline' | 'complete';
      items?: Array<{ line_id: string; ordered_qty: number }>;
      decline_reason?: string;
      pos_receipt_id?: string;
      pos_receipt_no?: string;
      etims_cu_invc_no?: string;
    }
  ) =>
    requestJson<{
      ok: boolean;
      order: B2bRestockOrder;
      incoming_b2b_orders: B2bRestockOrder[];
      incoming_unread_count: number;
    }>('POST', '/api/business/b2b-restock-orders/supplier-action', payload, token),

  updateB2bRestockOrderStatus: (
    token: string | null,
    payload: { order_id: string; status: B2bRestockOrderStatus }
  ) =>
    requestJson<{
      ok: boolean;
      order: B2bRestockOrder;
      b2b_restock_orders: B2bRestockOrder[];
      skus: VendorSku[];
    }>('POST', '/api/business/b2b-restock-orders/status', payload, token),

  receiveB2bRestockOrder: (
    token: string | null,
    payload: {
      order_id: string;
      confirm_all?: boolean;
      received_date?: string;
      payment_status: 'paid' | 'credit';
      vat_eligible?: boolean;
      supplier_kra_pin?: string;
      etims_cu_invc_no?: string;
      verified_by?: string;
      lines?: Array<{
        line_id: string;
        sku_id?: string;
        actual_qty_received: number;
        damaged_short_qty?: number;
        unit_cost: number;
        sell_price?: number;
        batch_no?: string;
        expiry_date?: string;
        short_delivery_note?: string;
        vat_eligible?: boolean;
        tax_ty_cd?: KraTaxTypeCode;
      }>;
    }
  ) =>
    requestJson<{
      ok: boolean;
      order: B2bRestockOrder;
      b2b_restock_orders: B2bRestockOrder[];
      skus: VendorSku[];
      restocks: VendorRestockPurchase[];
      journal?: unknown;
    }>('POST', '/api/business/b2b-restock-orders/receive', payload, token),

  resolveB2bShortDeliveryFollowup: (
    token: string | null,
    payload: { order_id: string; note?: string }
  ) =>
    requestJson<{
      ok: boolean;
      order: B2bRestockOrder;
      b2b_restock_orders: B2bRestockOrder[];
      restocks: VendorRestockPurchase[];
    }>('POST', '/api/business/b2b-restock-orders/followup', payload, token),

  recordVendorSales: (
    token: string | null,
    items: Array<{
      receipt_id?: string;
      receipt_no?: string;
      sale_uuid?: string;
      sku_id: string;
      qty: number;
      unit_price?: number;
      catalog_unit_price?: number;
      discount_amount?: number;
      shift_id?: string;
      note?: string;
      payment_method?: SalePaymentMethod;
      capture_mode?: SaleCaptureMode;
      c2b_trans_id?: string;
      cash_amount?: number;
      mpesa_amount?: number;
      card_amount?: number;
      wallet_amount?: number;
      bank_amount?: number;
      payment_provider?: string;
      payment_reference?: string;
      customer_name?: string;
      customer_phone?: string;
      customer_kra_pin?: string;
      credit_due_date?: string;
      paid?: boolean;
      cashier_id?: string;
      cashier_name?: string;
      tax_ty_cd?: KraTaxTypeCode;
      auto_fiscalize?: boolean;
    }>,
    date?: string,
    auditEvents?: Partial<PosAuditEvent>[],
    timeoutMs?: number,
    redeemCode?: string,
    b2bOrderId?: string,
    approvalId?: string,
    extraHeaders?: Record<string, string>,
    loyaltyCustomerId?: string
  ) =>
    sendWithApproval(token, {
        items,
        date,
        ...(auditEvents && auditEvents.length > 0 ? { audit_events: auditEvents } : {}),
        ...(redeemCode && redeemCode.trim() ? { redeem_code: redeemCode.trim().toUpperCase() } : {}),
        ...(b2bOrderId && b2bOrderId.trim() ? { b2b_order_id: b2bOrderId.trim() } : {}),
        ...(approvalId ? { approval_id: approvalId } : {}),
        ...(loyaltyCustomerId && loyaltyCustomerId.trim()
          ? { loyalty_customer_id: loyaltyCustomerId.trim() }
          : {}),
      }, (body) => requestJson<{
      /** Set when skus and sales hold only what this sale changed. */
      delta?: boolean;
      skus: VendorSku[];
      sales: VendorSale[];
      receipt_id?: string;
      etims_config?: EtimsVendorConfig;
      etims_queue?: EtimsQueueItem[];
      mpesa_c2b_pool?: C2bPoolTransaction[];
      pos_audit_events?: PosAuditEvent[];
      idempotent_replay?: boolean;
      state_version?: string | null;
      loyalty_customer_id?: string;
      loyalty_earned_points?: number;
      loyalty_points_balance?: number;
    }>(
      'POST', '/api/business/sales', body, token, extraHeaders, timeoutMs)),

  manageVendorSale: (
    token: string | null,
    payload: {
      action: 'update' | 'delete' | 'confirm_bank_clearance' | 'record_credit_payment';
      id: string;
      qty?: number;
      unit_price?: number;
      date?: string;
      note?: string;
      payment_method?: SalePaymentMethod;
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
      customer_kra_pin?: string;
      credit_due_date?: string;
      paid?: boolean;
      amount?: number;
      method?: 'cash' | 'mpesa' | 'bank_transfer' | 'card' | 'wallet_qr';
      reference?: string;
      reason?: string;
      staff_id?: string;
      staff_name?: string;
      approval_id?: string;
      branch_id?: string;
    },
    extraHeaders?: Record<string, string>
  ) =>
    sendWithApproval(token, payload, (body) => requestJson<{
      skus: VendorSku[];
      sales: VendorSale[];
      pos_audit_events?: PosAuditEvent[];
      state_version?: string | null;
    }>('POST', '/api/business/sales/manage', body, token, extraHeaders)),

  openRegisterShift: (
    token: string | null,
    payload: {
      register_name?: string;
      opening_float_kes: number;
      opened_by_id?: string;
      opened_by_name?: string;
    }
  ) =>
    requestJson<{
      ok: boolean;
      shift: RegisterShift;
      shifts: RegisterShift[];
      shift_movements: ShiftCashMovement[];
      state_version?: string | null;
    }>('POST', '/api/business/shifts/open', payload, token),

  requestTillApproval: (
    token: string | null,
    payload: { action: string; terminal_id: string; amount_minor: number; branch_id?: string; approver_company_id: string; approver_password: string }
  ) => requestJson<{ approval_grant_id: string }>('POST', '/api/business/approvals/grant', payload, token),

  getTillApprovalSettings: (token: string | null) =>
    requestJson<{ settings: TillApprovalSetting[] }>('GET', '/api/business/approvals/settings', undefined, token),

  saveTillApprovalSetting: (token: string | null, setting: TillApprovalSetting) =>
    requestJson<{ settings: TillApprovalSetting[] }>('PUT', '/api/business/approvals/settings', setting, token),

  recordShiftMovement: (
    token: string | null,
    payload: {
      shift_id?: string;
      type: ShiftCashMovementType;
      amount_kes: number;
      reason: string;
      recorded_by_id?: string;
      recorded_by_name?: string;
      authorized_by?: string;
    }
  ) =>
    sendWithApproval(token, payload, (body) => requestJson<{
      ok: boolean;
      movement: ShiftCashMovement;
      shift_movements: ShiftCashMovement[];
      state_version?: string | null;
    }>('POST', '/api/business/shifts/movement', body, token)),

  closeRegisterShift: (
    token: string | null,
    payload: {
      shift_id?: string;
      declared_cash_kes?: number;
      denominations?: CashDenominations;
      closing_notes?: string;
      closed_by_id?: string;
      closed_by_name?: string;
      verified_by_name?: string;
      pending_audit_events?: Partial<PosAuditEvent>[];
    }
  ) =>
    requestJson<{
      ok: boolean;
      closed_shift: RegisterShift;
      receipt: BlindCloseReceipt;
      shifts: RegisterShift[];
      shift_movements: ShiftCashMovement[];
      pos_audit_events: PosAuditEvent[];
      state_version?: string | null;
    }>('POST', '/api/business/shifts/close', payload, token),

  getMyPermissions: (token: string | null, branchId?: string, staffToken?: string | null) =>
    requestJson<{ business_id: string; branch_id: string | null; role: string; permissions: string[] }>(
      'GET',
      `/api/v2/business/me/permissions${branchId ? `?branch_id=${encodeURIComponent(branchId)}` : ''}`,
      undefined,
      token,
      staffToken ? { 'x-staff-token': staffToken } : undefined
    ),

  getShiftVariance: (token: string | null, shiftId: string) =>
    requestJson<{
      shift: { id: string; z_report_seq: string; status: string };
      declared_cash_kes: number | null;
      expected_cash_kes: number | null;
      cash_variance_kes: number | null;
    }>('GET', `/api/business/shifts/variance?shift_id=${encodeURIComponent(shiftId)}`, undefined, token),

  logPosAuditEvents: (
    token: string | null,
    payload: {
      events?: Partial<PosAuditEvent>[];
      event_type?: PosAuditEvent['event_type'];
      shift_id?: string;
      sku_id?: string;
      sku_name?: string;
      qty?: number;
      original_amount?: number;
      adjusted_amount?: number;
      receipt_no?: string;
      reason?: string;
      staff_id?: string;
      staff_name?: string;
    }
  ) =>
    requestJson<{
      ok: boolean;
      logged: number;
      pos_audit_events: PosAuditEvent[];
      state_version?: string | null;
    }>('POST', '/api/business/pos-audit', payload, token),

  getEtimsConfig: (token: string | null) =>
    requestJson<{ etims_config: EtimsVendorConfig; etims_queue: EtimsQueueItem[] }>(
      'GET',
      '/api/business/etims/config',
      undefined,
      token
    ),

  saveEtimsConfig: (
    token: string | null,
    payload: {
      mode: EtimsIntegrationMode;
      tax_regime: BusinessTaxRegime;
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
    }
  ) =>
    requestJson<{ etims_config: EtimsVendorConfig; etims_queue: EtimsQueueItem[] }>(
      'POST',
      '/api/business/etims/config',
      payload,
      token
    ),

  initEtimsDevice: (
    token: string | null,
    payload: {
      tin?: string;
      bhf_id?: string;
      dvc_srl_no?: string;
      env?: 'sandbox' | 'production';
    }
  ) =>
    requestJson<{
      ok: boolean;
      message: string;
      resultCd?: string;
      sdc_id?: string;
      mrc_no?: string;
      etims_config: EtimsVendorConfig;
    }>('POST', '/api/business/etims/init-device', payload, token),

  testEtimsConnection: (
    token: string | null,
    payload: {
      mode?: EtimsIntegrationMode;
      tin?: string;
      bhf_id?: string;
      env?: 'sandbox' | 'production';
      vscu_endpoint_url?: string;
    } = {}
  ) =>
    requestJson<{
      ok: boolean;
      mode?: EtimsIntegrationMode;
      message: string;
      resultCd?: string;
      vscu_endpoint_url?: string;
    }>('POST', '/api/business/etims/test-connection', payload, token),

  fiscalizeReceipt: (
    token: string | null,
    payload: { receipt_id?: string; sale_id?: string }
  ) =>
    requestJson<{
      sales: VendorSale[];
      etims_config: EtimsVendorConfig;
      etims_queue: EtimsQueueItem[];
      metadata?: EtimsReceiptMetadata;
    }>('POST', '/api/business/etims/fiscalize', payload, token),

  issueEtimsCreditNote: (
    token: string | null,
    payload: {
      receipt_id?: string;
      sale_id?: string;
      rfd_rsn_cd?: KraRefundReasonCode;
      reason?: string;
      refund_payment_method?: SalePaymentMethod;
      items?: Array<{ sale_id?: string; sku_id?: string; qty: number }>;
      approval_id?: string;
      branch_id?: string;
    },
    extraHeaders?: Record<string, string>
  ) =>
    sendWithApproval(token, payload, (body) => requestJson<{
      skus: VendorSku[];
      sales: VendorSale[];
      etims_config: EtimsVendorConfig;
      etims_queue: EtimsQueueItem[];
      credit_note_receipt_id: string;
      credit_note_receipt_no?: string;
      rfd_rsn_cd?: KraRefundReasonCode;
      refund_restocked?: boolean;
      state_version?: string | null;
    }>('POST', '/api/business/etims/credit-note', body, token, extraHeaders)),

  syncEtimsQueue: (
    token: string | null,
    payload: {
      vscu_acks?: Array<{
        queue_id?: string;
        receipt_id?: string;
        cur_rcpt_no?: number;
        tot_rcpt_no?: number;
        intrl_data?: string;
        rcpt_sign?: string;
        sdc_date_time?: string;
        sdc_id?: string;
        last_error?: string;
      }>;
    } = {}
  ) =>
    requestJson<{
      synced: number;
      failed: number;
      sales: VendorSale[];
      etims_config: EtimsVendorConfig;
      etims_queue: EtimsQueueItem[];
      state_version?: string | null;
    }>('POST', '/api/business/etims/queue/sync', payload, token),

  saveVendorDispatch: (
    token: string | null,
    payload: Omit<TransportDispatchRecord, 'id' | 'updated'> & { id?: string }
  ) =>
    requestJson<{ dispatches: TransportDispatchRecord[]; state_version?: string | null }>(
      'POST',
      '/api/business/dispatches',
      payload,
      token
    ),

  manageVendorDispatch: (
    token: string | null,
    payload:
      | { action: 'delete'; id: string }
      | ({ action: 'update'; id: string } & Partial<TransportDispatchRecord>)
  ) =>
    requestJson<{ dispatches: TransportDispatchRecord[]; state_version?: string | null }>(
      'POST',
      '/api/business/dispatches/manage',
      payload,
      token
    ),

  listStaff: (token: string | null) =>
    requestJson<{ staff: VendorStaffMember[] }>('GET', '/api/business/staff', undefined, token),

  saveStaffMember: (
    token: string | null,
    payload: {
      action: 'save' | 'delete';
      id?: string;
      name?: string;
      role?: VendorStaffRole;
      pin?: string;
      active?: boolean;
      contract_end?: string | null;
    }
  ) =>
    requestJson<{ staff: VendorStaffMember[]; state_version?: string | null }>(
      'POST',
      '/api/business/staff/save',
      payload,
      token
    ),

  verifyStaffPin: (
    token: string | null,
    payload: { pin?: string; password?: string; staff_id?: string; requested_role?: string }
  ) =>
    requestJson<{
      ok: boolean;
      unlocked_owner: boolean;
      staff: VendorStaffMember | null;
      staff_token?: string;
      staff_token_expires_at?: string;
      role?: string;
      roles?: string[];
    }>('POST', '/api/business/staff/verify-pin', payload, token),

  companyLogin: (token: string | null, payload: { company_id: string; password: string }) =>
    requestJson<{
      ok: boolean;
      unlocked_owner: boolean;
      staff: VendorStaffMember | null;
      staff_token: string;
      staff_token_expires_at: string;
      role: string;
      roles: string[];
    }>('POST', '/api/business/staff/company-login', payload, token),

  ownerSetupStatus: (token: string | null) =>
    requestJson<{ ok: boolean; needs_setup: boolean; company_id: string | null }>('GET', '/api/business/owner-setup', undefined, token),

  requestOwnerCode: (token: string | null) =>
    requestJson<{ ok: boolean; method: 'email' | 'password'; email?: string }>('POST', '/api/business/owner-setup/code', {}, token),

  setOwnerCompanyPassword: (token: string | null, password: string, proof: { code?: string; account_password?: string }) =>
    requestJson<{ ok: boolean; company_id: string }>('POST', '/api/business/owner-setup', { password, ...proof }, token),

  staffCheckout: (token: string | null) =>
    requestJson<{ ok: boolean; signed_out: boolean }>('POST', '/api/business/staff/checkout', {}, token),

  issueStaffCredentials: (token: string | null, staffId: string) =>
    requestJson<{ ok: boolean; company_id: string; password: string; shown_once: boolean }>(
      'POST',
      '/api/business/staff/credentials',
      { staff_id: staffId },
      token
    ),

  staffSignInOptions: (token: string | null) =>
    requestJson<{ staff: Array<{ id: string; name: string; roles: string[] }> }>(
      'GET',
      '/api/business/staff/signin-options',
      undefined,
      token
    ),

  getPublicBusinessPage: (slug: string) =>
    requestJson<{ ok: boolean; page: Record<string, unknown> }>(
      'GET',
      `/api/v2/business/${encodeURIComponent(slug)}/public`,
      undefined,
      null
    ),

  getBranding: (token: string | null) =>
    requestJson<{ ok: boolean; actor_role: string | null; branding: import('../shared/orgRegistry/branding.ts').CompanyBranding }>(
      'GET', '/api/business/branding', undefined, token
    ),

  getProfilePage: (token: string | null) =>
    requestJson<{ ok: boolean; page: Record<string, unknown> | null }>(
      'GET',
      '/api/v2/business/profile-page',
      undefined,
      token
    ),

  saveProfilePage: (token: string | null, body: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>('PUT', '/api/v2/business/profile-page', body, token),

  lockToStaff: (token: string | null, staffId: string) =>
    requestJson<{ ok: boolean; staff_token: string; staff_token_expires_at: string }>(
      'POST',
      '/api/business/staff/lock-to',
      { staff_id: staffId },
      token
    ),

  submitVendorAd: (
    token: string | null,
    payload: {
      title: string;
      description: string;
      sponsor?: string;
      offer_policy?: string;
      payment_method?: string;
      link_url?: string;
      image_url?: string;
      media_type?: 'image' | 'video';
      video_url?: string;
      promo_price_kes?: number | null;
      original_price_kes?: number | null;
      promo_badge?: string;
      ad_tier?: AdTierId;
      amount_kes?: number;
    }
  ) =>
    requestJson<{ ad: SponsoredAd; rev: number }>('POST', '/api/business/ads', payload, token),

  manageVendorAd: (
    token: string | null,
    payload: {
      action: 'update' | 'delete';
      id: string;
      title?: string;
      description?: string;
      offer_policy?: string;
      payment_method?: string;
      link_url?: string;
      image_url?: string;
      media_type?: 'image' | 'video';
      video_url?: string;
      promo_price_kes?: number | null;
      original_price_kes?: number | null;
      promo_badge?: string;
    }
  ) =>
    requestJson<{ ok?: boolean; deleted?: string; ad?: SponsoredAd; rev: number }>(
      'POST',
      '/api/business/ads/manage',
      payload,
      token
    ),

  requestAdPublish: (
    token: string | null,
    payload: {
      id?: string;
      title: string;
      description: string;
      offer_policy?: string;
      payment_method?: string;
      link_url?: string;
      image_url?: string;
      media_type?: 'image' | 'video';
      video_url?: string;
      promo_price_kes?: number | null;
      original_price_kes?: number | null;
      promo_badge?: string;
      ad_tier?: AdTierId;
      phone: string;
    }
  ) =>
    requestJson<{
      ok: boolean;
      ad: SponsoredAd;
      checkout_request_id: string;
      merchant_request_id: string;
      amount_kes: number;
      customer_message: string;
    }>('POST', '/api/business/ads/publish-request', payload, token),

  getAdStatus: (token: string | null, id: string) =>
    requestJson<{ ad: SponsoredAd | null; payment: MpesaPaymentRecord | null }>(
      'GET',
      `/api/business/ads/${encodeURIComponent(id)}/status`,
      undefined,
      token
    ),

  getMerchantDarajaConfig: (token: string | null) =>
    requestJson<{ config: MerchantDarajaConfig }>(
      'GET',
      '/api/business/mpesa/config',
      undefined,
      token
    ),

  saveMerchantDarajaConfig: (
    token: string | null,
    payload: {
      enabled?: boolean;
      env?: DarajaEnv;
      shortcode_type?: DarajaShortcodeType;
      shortcode?: string;
      store_shortcode?: string;
      account_reference_prefix?: string;
      consumer_key?: string;
      consumer_secret?: string;
      passkey?: string;
      clear_credentials?: boolean;
      static_qr_image_url?: string;
    }
  ) =>
    requestJson<{ ok: boolean; config: MerchantDarajaConfig }>(
      'POST',
      '/api/business/mpesa/config',
      payload,
      token
    ),

  initiateShopStkPush: (
    token: string | null,
    payload: { phone: string; amount: number; reference?: string }
  ) =>
    requestJson<{
      ok: boolean;
      attempt: PosStkPaymentAttempt;
      customer_message: string;
    }>('POST', '/api/business/mpesa/stk-push', payload, token),

  getShopStkStatus: (token: string | null, checkoutRequestId: string) =>
    requestJson<{ ok: boolean; attempt: PosStkPaymentAttempt }>(
      'GET',
      `/api/business/mpesa/stk-status/${encodeURIComponent(checkoutRequestId)}`,
      undefined,
      token
    ),

  generateShopMpesaQr: (
    token: string | null,
    payload: {
      amount?: number;
      reference?: string;
      shortcode?: string;
      shortcode_type?: DarajaShortcodeType;
    }
  ) =>
    requestJson<{ ok: boolean; qr: MerchantQrResult }>(
      'POST',
      '/api/business/mpesa/qr',
      payload,
      token
    ),

  getUnclaimedMpesaC2b: (token: string | null, includeClaimed = false) =>
    requestJson<{ transactions: C2bPoolTransaction[] }>(
      'GET',
      `/api/business/mpesa/unclaimed${includeClaimed ? '?all=1' : ''}`,
      undefined,
      token
    ),

  simulateSandboxC2b: (
    token: string | null,
    payload: { amount: number; bill_ref?: string; payer_name?: string; trans_id?: string }
  ) =>
    requestJson<{ ok: boolean; transaction: C2bPoolTransaction }>(
      'POST',
      '/api/business/mpesa/c2b-simulate',
      payload,
      token
    ),

  getShopZReport: (token: string | null, start?: string, end?: string) => {
    const qs = new URLSearchParams();
    if (start) qs.set('start', start);
    if (end) qs.set('end', end);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      ok: boolean;
      start: string | null;
      end: string | null;
      shift: ShiftPaymentSummary;
      summary: ReturnType<typeof summarizeBusiness>;
      unclaimed_c2b_count: number;
    }>('GET', `/api/business/reports/z-report${suffix}`, undefined, token);
  },

  getMerchantCardEcrConfig: (token: string | null) =>
    requestJson<{ config: MerchantCardEcrConfig }>(
      'GET',
      '/api/business/card/config',
      undefined,
      token
    ),

  saveMerchantCardEcrConfig: (
    token: string | null,
    payload: {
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
    }
  ) =>
    requestJson<{ ok: boolean; config: MerchantCardEcrConfig }>(
      'POST',
      '/api/business/card/config',
      payload,
      token
    ),

  initiateShopCardEcrPush: (
    token: string | null,
    payload: {
      amount: number;
      terminal_id?: string;
      reference?: string;
      sandbox_simulate?: boolean;
    }
  ) =>
    requestJson<{ ok: boolean; result: UnifiedCardPaymentResult }>(
      'POST',
      '/api/business/card/ecr-push',
      payload,
      token
    ),

  getShopCardEcrStatus: (token: string | null, attemptId: string) =>
    requestJson<{ ok: boolean; result: UnifiedCardPaymentResult }>(
      'GET',
      `/api/business/card/ecr-status/${encodeURIComponent(attemptId)}`,
      undefined,
      token
    ),

  getPosStatus: (token: string | null) =>
    requestJson<{ pos: PosConnectorStatus }>('GET', '/api/business/pos/status', undefined, token),

  generatePosKey: (token: string | null) =>
    requestJson<{ api_key: string; pos: PosConnectorStatus }>(
      'POST',
      '/api/business/pos/key',
      {},
      token
    ),

  syncPosWithKey: (
    posApiKey: string,
    events: Array<{
      event_id: string;
      type: 'sale' | 'restock' | 'price_update';
      sku_code: string;
      qty?: number;
      unit_price?: number;
      unit_cost?: number;
      date?: string;
    }>
  ) =>
    requestJson<{
      ok: boolean;
      applied: number;
      duplicate: number;
      unmatched: number;
      events: PosConnectorStatus['events'];
    }>('POST', '/api/business/pos/sync', { events }, null, { 'x-store-key': posApiKey }),

  // Standard categories (read only for businesses)
  taxonomyCategories: (token: string | null) =>
    requestJson<TaxonomyCategoriesResponse>('GET', '/api/v2/business/taxonomy/categories', undefined, token),
  adminTaxonomy: (token: string | null) =>
    requestJson<AdminTaxonomyState>('GET', '/api/v2/admin/taxonomy', undefined, token),
  productCategories: (token: string | null) =>
    requestJson<{ assignments: ProductCategory[] }>('GET', '/api/v2/business/taxonomy/assignments', undefined, token),
  storeAisles: (token: string | null) =>
    requestJson<{ aisles: StoreAisle[] }>('GET', '/api/v2/business/taxonomy/aisles', undefined, token),
  saveStoreAisle: (token: string | null, payload: { aisle_id?: string; name: string; code?: string; description?: string; category_ids: string[] }) =>
    requestJson<{ aisle_id: string; saved: boolean; categories: number }>('PUT', '/api/v2/business/taxonomy/aisles', payload, token),
  setProductCategory: (token: string | null, skuIds: string[], categoryId: string | null) =>
    requestJson<{ updated: number }>('PUT', '/api/v2/business/taxonomy/assignments', { sku_ids: skuIds, category_id: categoryId }, token),
  setProductCategories: (token: string | null, assignments: Array<{ sku_id: string; category_id: string }>) =>
    requestJson<{ updated: number }>('PUT', '/api/v2/business/taxonomy/assignments', { assignments }, token),
  brands: (token: string | null) => requestJson<BrandList>('GET', '/api/v2/business/brands', undefined, token),
  addBrand: (token: string | null, name: string) =>
    requestJson<{ brand: BusinessBrand }>('POST', '/api/v2/business/brands', { name }, token),
  setProductBrand: (token: string | null, skuIds: string[], brandId: string | null) =>
    requestJson<{ updated: number }>('PUT', '/api/v2/business/brands/assignments', { sku_ids: skuIds, brand_id: brandId }, token),
  verifyBrand: (token: string | null, brandId: string) =>
    requestJson<{ status: string }>('POST', `/api/v2/business/brands/${encodeURIComponent(brandId)}/verify`, {}, token),
  adminBrandRequests: (token: string | null) =>
    requestJson<{ requests: BrandRequest[] }>('GET', '/api/v2/admin/brands/requests', undefined, token),
  adminDecideBrand: (token: string | null, requestId: string, action: 'approve' | 'reject', name?: string) =>
    requestJson<{ status: string }>('POST', `/api/v2/admin/brands/requests/${encodeURIComponent(requestId)}`, { action, name }, token),
  productFields: (token: string | null) => requestJson<ProductFieldData>('GET', '/api/v2/business/fields', undefined, token),
  addProductField: (token: string | null, field: Record<string, unknown>) =>
    requestJson<{ id: string }>('POST', '/api/v2/business/fields', field, token),
  removeProductField: (token: string | null, fieldId: string) =>
    requestJson<{ removed: boolean }>('DELETE', `/api/v2/business/fields/${encodeURIComponent(fieldId)}`, undefined, token),
  saveProductFields: (token: string | null, skuId: string, values: Record<string, unknown>) =>
    requestJson<{ saved: number }>('PUT', '/api/v2/business/fields/values', { sku_id: skuId, values }, token),
  adminPublishTaxonomy: (token: string | null) =>
    requestJson<AdminTaxonomyState>('POST', '/api/v2/admin/taxonomy/publish', {}, token),

  // Admin API (strict username + email directory ONLY; zero private inspection)
  adminOverview: (token: string | null) =>
    requestJson<AdminOverviewResponse>('GET', '/api/admin/overview', undefined, token),

  adminAccounts: (
    token: string | null,
    opts?: { q?: string; filter?: string; limit?: number; offset?: number }
  ) =>
    requestJson<{
      accounts: AdminAccountSummary[];
      total?: number;
      has_more?: boolean;
      limit?: number;
      offset?: number;
    }>('POST', '/api/admin/accounts', opts || {}, token),

  adminManageAccount: (
    token: string | null,
    payload: {
      uid: string;
      action: 'set_approved' | 'set_role' | 'verify_email' | 'delete_account';
      approved?: boolean;
      role?: 'consumer' | 'vendor';
      admin?: boolean;
    }
  ) =>
    requestJson<{ ok: boolean; account: AdminAccountSummary | null; deleted?: string }>(
      'POST',
      '/api/admin/accounts/manage',
      payload,
      token
    ),

  adminModerateContent: (
    token: string | null,
    payload: {
      action: 'delete_market_price' | 'delete_vendor_listing' | 'feature_event' | 'delete_event';
      id: string;
      reason?: string;
      is_featured?: boolean;
    }
  ) =>
    requestJson<{ ok: boolean; rev?: number; event?: LocalEvent }>(
      'POST',
      '/api/admin/moderation',
      payload,
      token
    ),

  adminListAds: (token: string | null) =>
    requestJson<{ ads: SponsoredAd[] }>('POST', '/api/admin/ads', { action: 'list' }, token),

  adminSaveAd: (token: string | null, ad: Record<string, unknown>) =>
    requestJson<{ ads: SponsoredAd[]; rev: number }>(
      'POST',
      '/api/admin/ads',
      { action: 'save', ad },
      token
    ),

  adminToggleAd: (token: string | null, id: string) =>
    requestJson<{ ads: SponsoredAd[]; rev: number }>(
      'POST',
      '/api/admin/ads',
      { action: 'toggle', id },
      token
    ),

  adminModerateAd: (token: string | null, id: string, status: SponsoredAdStatus) =>
    requestJson<{ ad: SponsoredAd; ads: SponsoredAd[]; rev: number }>(
      'POST',
      `/api/admin/ads/${encodeURIComponent(id)}/moderate`,
      { status },
      token
    ),

  adminDeleteAd: (token: string | null, id: string) =>
    requestJson<{ ads: SponsoredAd[]; rev: number }>(
      'POST',
      '/api/admin/ads',
      { action: 'delete', id },
      token
    ),

  adminTestAccountsStatus: (token: string | null) =>
    requestJson<TestAccountsStatusResponse>('GET', '/api/admin/test-accounts', undefined, token),

  adminManageTestAccounts: (
    token: string | null,
    action: 'launch' | 'delete' | 'purge_legacy'
  ) =>
    requestJson<TestAccountsStatusResponse>(
      'POST',
      '/api/admin/test-accounts',
      { action },
      token
    ),

  adminDemoSeed: (
    token: string | null,
    action: 'status' | 'inject' | 'clear'
  ) =>
    requestJson<{
      ok: boolean;
      action: string;
      counts: {
        personal_purchases: number;
        personal_subscriptions: number;
        personal_plans: number;
        business_skus: number;
        business_restocks: number;
        business_sales: number;
        business_dispatches?: number;
        business_staff: number;
        market_prices: number;
        ads: number;
      };
    }>('POST', '/api/admin/demo-seed', { action }, token),

  adminImportLegacy: (
    token: string | null,
    upstashUrl: string,
    upstashToken: string
  ) =>
    requestJson<{
      ok: boolean;
      imported_users: number;
      imported_ledgers: number;
      imported_market_prices: number;
      imported_ads: number;
    }>(
      'POST',
      '/api/admin/import-legacy',
      { upstash_url: upstashUrl, upstash_token: upstashToken },
      token
    ),

  getPolicies: () =>
    cachedPublicGet<{ policies: Policies }>('policies', 60_000, () =>
      requestJson<{ policies: Policies }>('GET', '/api/policies')
    ),

  getPricing: () =>
    cachedPublicGet<{ pricing: PlatformPricingConfig }>('pricing', 30_000, () =>
      requestJson<{ pricing: PlatformPricingConfig }>('GET', '/api/pricing')
    ),

  getReleases: () =>
    cachedPublicGet<ReleasesInfo>('releases', 60_000, () =>
      requestJson<ReleasesInfo>('GET', '/api/releases')
    ),

  adminSavePolicies: (token: string | null, policies: Partial<Policies>) =>
    requestJson<{ policies: Policies }>(
      'POST',
      '/api/admin/policies',
      { action: 'save', policies },
      token
    ),

  adminSavePricing: (token: string | null, pricing: Partial<PlatformPricingConfig>) =>
    requestJson<{ policies: Policies; pricing: PlatformPricingConfig }>(
      'POST',
      '/api/admin/pricing',
      { pricing },
      token
    ),

  submitCompactSalesBatch: (
    token: string | null,
    payload: { payload_gz_b64?: string } | CompactBatchPayload
  ) =>
    requestJson<{
      ok: boolean;
      batch_id: string;
      idempotent_replay: boolean;
      applied_lines: number;
      skus: VendorSku[];
      sales: VendorSale[];
    }>('POST', '/api/business/sales/batch', payload, token),

  refreshBusinessLicense: (
    token: string | null,
    payload: { tier?: SubscriptionTierId; billing?: 'monthly' | 'annual' } = {}
  ) =>
    requestJson<{
      ok: boolean;
      license: SignedOfflineLicense;
      tier: SubscriptionTierId;
      billing: 'monthly' | 'annual';
      entitlements?: BusinessEntitlementSummary;
      server_now_ms: number;
    }>('POST', '/api/business/license/refresh', payload, token),

  listBusinessSubscriptionPayments: (token: string | null) =>
    requestJson<{
      ok: boolean;
      payments: BusinessSubscriptionPayment[];
      entitlements: BusinessEntitlementSummary;
    }>('GET', '/api/business/subscription/payments', undefined, token),

  getBusinessSubscriptionPaymentStatus: (token: string | null, paymentId: string) =>
    requestJson<{
      ok: boolean;
      payment: BusinessSubscriptionPayment;
      license: SignedOfflineLicense | null;
      entitlements: BusinessEntitlementSummary;
    }>(
      'GET',
      `/api/business/subscription/payment-status/${encodeURIComponent(paymentId)}`,
      undefined,
      token
    ),

  checkoutBusinessSubscription: (
    token: string | null,
    payload: {
      tier: SubscriptionTierId;
      billing: 'monthly' | 'annual';
      method?: SubscriptionPaymentMethod;
      phone?: string;
      reference?: string;
      notes?: string;
      source_platform?: 'web' | 'android_twa' | 'windows';
    }
  ) =>
    requestJson<{
      ok: boolean;
      pending?: boolean;
      tier: SubscriptionTierId;
      billing: 'monthly' | 'annual';
      amount_kes: number;
      base_amount_kes?: number;
      discount_pct?: number;
      payment?: BusinessSubscriptionPayment;
      customer_message?: string;
      license?: SignedOfflineLicense;
      entitlements?: BusinessEntitlementSummary;
      server_now_ms: number;
    }>('POST', '/api/business/subscription/checkout', payload, token),

  checkoutEtimsAddon: (
    token: string | null,
    payload: {
      billing: 'monthly' | 'annual';
      method?: SubscriptionPaymentMethod;
      phone?: string;
      reference?: string;
      notes?: string;
      source_platform?: 'web' | 'android_twa' | 'windows';
    }
  ) =>
    requestJson<{
      ok: boolean;
      pending?: boolean;
      already_included?: boolean;
      billing: 'monthly' | 'annual';
      amount_kes: number;
      base_amount_kes?: number;
      discount_pct?: number;
      payment?: BusinessSubscriptionPayment;
      customer_message?: string;
      entitlements?: BusinessEntitlementSummary;
      server_now_ms: number;
    }>('POST', '/api/business/billing/etims-addon', payload, token),

  adminDeepSummary: (token: string | null) =>
    requestJson<AdminDeepSummaryResponse>('GET', '/api/admin/deep-summary', undefined, token),

  adminListSubscriptionPayments: (
    token: string | null,
    opts?: { status?: string; method?: string; q?: string }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.status) qs.set('status', opts.status);
    if (opts?.method) qs.set('method', opts.method);
    if (opts?.q) qs.set('q', opts.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ ok: boolean; payments: BusinessSubscriptionPayment[] }>(
      'GET',
      `/api/admin/subscription-payments${suffix}`,
      undefined,
      token
    );
  },

  adminResolveSubscriptionPayment: (
    token: string | null,
    payload:
      | {
          action: 'mark_paid' | 'reject';
          payment_id: string;
          reference?: string;
          notes?: string;
          reason?: string;
        }
      | {
          action: 'record_direct';
          uid: string;
          tier: SubscriptionTierId;
          billing: 'monthly' | 'annual';
          method: SubscriptionPaymentMethod;
          amount_kes?: number;
          reference?: string;
          notes?: string;
          reason?: string;
        }
  ) =>
    requestJson<{
      ok: boolean;
      payment: BusinessSubscriptionPayment;
      license?: SignedOfflineLicense;
      entitlements?: BusinessEntitlementSummary;
    }>('POST', '/api/admin/subscription-payments/resolve', payload, token),

  adminSetImportWaiver: (token: string | null, uid: string, waived: boolean) =>
    requestJson<{ ok: boolean; import_limit_waived: boolean }>('POST', '/api/admin/import-waiver', { uid, waived }, token),

  adminSetVendorOverride: (
    token: string | null,
    payload: {
      uid: string;
      comp_free_tier?: SubscriptionTierId | 'none' | null;
      expires_at?: string | null;
      lifetime_founding?: boolean;
      discount_pct?: number;
      reason?: string;
      clear?: boolean;
    }
  ) =>
    requestJson<{
      ok: boolean;
      override: VendorSubscriptionOverride | null;
      entitlements: BusinessEntitlementSummary;
      license: SignedOfflineLicense;
    }>('POST', '/api/admin/vendor-override', payload, token),

  adminSetVendorEtimsOverride: (
    token: string | null,
    payload: {
      uid: string;
      etims_enabled: boolean;
      expires_at?: string | null;
      reason?: string;
    }
  ) =>
    requestJson<{
      ok: boolean;
      entitlements: BusinessEntitlementSummary;
    }>('POST', '/api/admin/etims-override', payload, token),

  adminGetPlatformStkProfiles: (token: string | null) =>
    requestJson<{ ok: boolean; profiles: PlatformStkProfile[] }>(
      'GET',
      '/api/admin/platform-stk',
      undefined,
      token
    ),

  adminSavePlatformStkProfile: (
    token: string | null,
    payload: {
      purpose: PlatformStkPurpose;
      label?: string;
      description?: string;
      enabled?: boolean;
      env?: DarajaEnv;
      shortcode_type?: DarajaShortcodeType;
      shortcode?: string;
      store_shortcode?: string;
      account_reference_prefix?: string;
      callback_url?: string;
      consumer_key?: string;
      consumer_secret?: string;
      passkey?: string;
      clear_credentials?: boolean;
    }
  ) =>
    requestJson<{ ok: boolean; profiles: PlatformStkProfile[] }>(
      'POST',
      '/api/admin/platform-stk',
      payload,
      token
    ),

  adminDeletePlatformStkProfile: (token: string | null, purpose: string) =>
    requestJson<{ ok: boolean; profiles: PlatformStkProfile[] }>(
      'DELETE',
      `/api/admin/platform-stk/${encodeURIComponent(purpose)}`,
      undefined,
      token
    ),

  optimizeConsumerBasket: (
    token: string | null,
    payload: {
      trip_items: BasketTripDemandItem[];
      consumer_location?: ConsumerLocationPreference | null;
      max_distance_km?: number;
      limit?: number;
    }
  ) =>
    requestJson<BasketOptimizeResponse>(
      'POST',
      '/api/consumer/basket-optimize',
      payload,
      token
    ),

  uploadMedia: (
    token: string | null,
    payload: {
      kind?: 'product' | 'banner' | 'avatar' | 'event';
      data_url: string;
      canonical_id?: string;
      width?: number;
      height?: number;
    }
  ) =>
    requestJson<{
      ok: boolean;
      deduplicated: boolean;
      storage_adapter?: MediaStorageMode;
      media_id: string;
      canonical_id: string;
      url: string;
      size_bytes: number;
    }>('POST', '/api/media/upload', payload, token),

  getBusinessErpSummary: (token: string | null, periodYm?: string) => {
    const qs = periodYm ? `?period_ym=${encodeURIComponent(periodYm)}` : '';
    return requestJson<BusinessErpSummaryResponse>(
      'GET',
      `/api/business/erp/summary${qs}`,
      undefined,
      token
    );
  },

  postManualErpJournal: (
    token: string | null,
    payload: {
      entry_date?: string;
      source_type?: 'MANUAL' | 'PAYROLL' | 'EXPENSE' | 'FX_REVAL';
      memo: string;
      currency?: ErpCurrencyCode;
      fx_rate?: number;
      lines: JournalLineInput[];
    }
  ) =>
    requestJson<{ ok: boolean; entry: JournalEntryRecord }>(
      'POST',
      '/api/business/erp/manual-journal',
      payload,
      token
    ),

  listFixedAssets: (token: string | null) =>
    requestJson<{ ok: boolean; assets: FixedAssetRecord[] }>(
      'GET',
      '/api/business/erp/assets',
      undefined,
      token
    ),

  createFixedAsset: (
    token: string | null,
    payload: {
      name: string;
      asset_category?: string;
      purchase_date?: string;
      cost_kes: number;
      salvage_value_kes?: number;
      useful_life_months?: number;
      funding_account?: '1010' | '1030' | '3010';
    }
  ) =>
    requestJson<{ ok: boolean; asset: FixedAssetRecord }>(
      'POST',
      '/api/business/erp/assets',
      payload,
      token
    ),

  runMonthlyDepreciation: (token: string | null, periodYm?: string) =>
    requestJson<{
      ok: boolean;
      period_ym: string;
      posted_count: number;
      total_depreciation_kes: number;
    }>('POST', '/api/business/erp/depreciate', periodYm ? { period_ym: periodYm } : {}, token),

  getBusinessAffiliateRoi: (token: string | null) =>
    requestJson<BusinessAffiliateRoiResponse>(
      'GET',
      '/api/business/erp/affiliate-roi',
      undefined,
      token
    ),

  fetchMarketplaceStorefront: (filters?: {
    q?: string;
    category?: string;
    county?: string;
    town?: string;
    dealsOnly?: boolean;
    department?: string;
    shelf?: string;
    brand?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filters?.q) qs.set('q', filters.q);
    if (filters?.category) qs.set('category', filters.category);
    if (filters?.county) qs.set('county', filters.county);
    if (filters?.town) qs.set('town', filters.town);
    if (filters?.dealsOnly) qs.set('deals_only', '1');
    if (filters?.department) qs.set('department', filters.department);
    if (filters?.shelf) qs.set('shelf', filters.shelf);
    if (filters?.brand) qs.set('brand', filters.brand);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      ok: boolean;
      stores: MarketplaceStoreDirectoryEntry[];
      listings: VendorListing[];
      flash_deals: VendorListing[];
      ads: SponsoredAd[];
      categories: string[];
      counties: string[];
      facets?: MallFacet[];
    }>('GET', `/api/marketplace/storefront${suffix}`);
  },

  fetchMarketplaceStore: (slug: string) =>
    requestJson<{
      ok: boolean;
      store: MarketplaceStoreDirectoryEntry;
      listings: VendorListing[];
      ads: SponsoredAd[];
    }>('GET', `/api/marketplace/store/${encodeURIComponent(slug)}`),

  fetchMarketplaceProductReviews: (listingId: string) =>
    requestJson<{
      listing_id: string;
      review_count: number;
      average_rating: number;
      rating_distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
      reviews: Array<{
        id: string;
        rating: number;
        review_text: string;
        created_at: string;
        updated_at: string;
        reviewer_label: string;
      }>;
    }>('GET', `/api/marketplace/listings/${encodeURIComponent(listingId)}/reviews`),

  submitMarketplaceProductReview: (
    token: string | null,
    listingId: string,
    payload: { rating: number; review_text?: string }
  ) =>
    requestJson<{
      ok: boolean;
      listing_id: string;
      review_count: number;
      average_rating: number;
      rating_distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
      reviews: Array<{
        id: string;
        rating: number;
        review_text: string;
        created_at: string;
        updated_at: string;
        reviewer_label: string;
      }>;
    }>(
      'POST',
      `/api/marketplace/listings/${encodeURIComponent(listingId)}/reviews`,
      payload,
      token
    ),

  createMarketplaceOrders: (payload: {
    shopper_name?: string;
    shopper_phone: string;
    fulfillment_mode: MarketplaceFulfillmentMode;
    payment_method: MarketplaceOrderPaymentMethod;
    delivery_address?: string;
    source_surface?: string;
    referral_tag?: string;
    groups: Array<{
      business_id: string;
      items: Array<{ sku_id: string; qty: number }>;
    }>;
  }) =>
    requestJson<{
      ok: boolean;
      parent_checkout_id: string;
      orders: MarketplaceOrder[];
    }>('POST', '/api/marketplace/orders', payload),

  claimMarketplaceVoucher: (payload: {
    business_id: string;
    sku_id?: string;
    sku_name?: string;
    promo_id?: string;
    promo_title?: string;
    shopper_name?: string;
    shopper_phone?: string;
    discount_pct?: number;
    discount_kes?: number;
    est_total_kes?: number;
    source_surface?: string;
    referral_tag?: string;
  }) =>
    requestJson<{ ok: boolean; claim: AffiliateAttributionRecord }>(
      'POST',
      '/api/marketplace/claims',
      payload
    ),

  listBusinessOrders: (token: string | null) =>
    requestJson<{
      ok: boolean;
      orders: MarketplaceOrder[];
      unread_new_count: number;
      attributions: AffiliateAttributionRecord[];
    }>('GET', '/api/business/orders', undefined, token),

  updateBusinessOrderStatus: (
    token: string | null,
    payload: {
      order_code: string;
      status: 'NEW' | 'CONFIRMED' | 'READY' | 'DELIVERED' | 'REDEEMED_AND_PAID' | 'CANCELLED';
    }
  ) =>
    requestJson<{ ok: boolean; order_code: string; status: string }>(
      'POST',
      '/api/business/orders/status',
      payload,
      token
    ),

  redeemPosCode: (token: string | null, code: string) =>
    requestJson<{
      ok: boolean;
      code: string;
      type: 'ORDER' | 'VOUCHER_CLAIM';
      order: MarketplaceOrder | null;
      claim: AffiliateAttributionRecord | null;
      items_for_cart: MarketplaceOrder['items'];
      discount_pct: number;
      discount_kes: number;
    }>('POST', '/api/business/pos/redeem-code', { code }, token),

  adminGetSaasErpSummary: (token: string | null, periodYm?: string) => {
    const qs = periodYm ? `?period_ym=${encodeURIComponent(periodYm)}` : '';
    return requestJson<AdminSaasErpResponse>(
      'GET',
      `/api/admin/erp/summary${qs}`,
      undefined,
      token
    );
  },

  adminCreateSaasExpense: (
    token: string | null,
    payload: {
      category_code: '5210' | '5220' | '5230';
      title: string;
      vendor_name?: string;
      amount_kes: number;
      expense_date?: string;
      payment_method?: string;
      reference?: string;
      notes?: string;
    }
  ) =>
    requestJson<{ ok: boolean; expense: AdminSaasExpense }>(
      'POST',
      '/api/admin/erp/expenses',
      payload,
      token
    ),

  registerPosDevice: (
    token: string | null,
    payload: {
      device_id: string;
      label: string;
      branch_id?: string;
      platform?: string;
      last_sync_at?: string | null;
      idempotency_key?: string;
    }
  ) =>
    requestJson<{
      ok: boolean;
      business_id: string;
      device: {
        business_id: string;
        device_id: string;
        branch_id: string;
        label: string;
        platform: string;
        last_seen: string;
        last_sync_at: string | null;
      };
    }>('POST', '/api/v2/devices/register', payload, token),

  heartbeatPosDevice: (
    token: string | null,
    payload: { device_id: string; last_sync_at?: string | null }
  ) =>
    requestJson<{ ok: boolean; business_id: string; device_id: string; last_seen: string }>(
      'POST',
      '/api/v2/devices/heartbeat',
      payload,
      token
    ),

  listPosDevices: (token: string | null) =>
    requestJson<{
      ok: boolean;
      business_id: string;
      devices: Array<{
        business_id: string;
        device_id: string;
        branch_id: string;
        label: string;
        platform: string;
        last_seen: string;
        last_sync_at: string | null;
        revoked_at: string | null;
      }>;
    }>('GET', '/api/v2/devices', undefined, token),

  revokePosDevice: (token: string | null, payload: { device_id: string; reason?: string }) =>
    requestJson<{ ok: boolean; device_id: string; revoked_at?: string; already_revoked?: boolean }>('POST', '/api/v2/devices/revoke', payload, token),

  getItAdminSyncHealth: (token: string | null) =>
    requestJson<{ ok: boolean; queues: Array<{ branch_id: string; status: string; count: number; latest_update: string | null }> }>('GET', '/api/v2/it-admin/sync-health', undefined, token),

  getItAdminSecurityEvents: (token: string | null) =>
    requestJson<{ ok: boolean; events: Array<{ event_type: string; entity_type: string; entity_id: string; actor_role: string | null; created_at: string }> }>('GET', '/api/v2/it-admin/security-events', undefined, token),

  getItAdminStaffSessions: (token: string | null) =>
    requestJson<{ ok: boolean; sessions: Array<{
      session_id: string; staff_id: string; staff_name: string; staff_role: string; device_label: string;
      device_id: string | null; device_type: string | null; device_name: string | null; os: string | null;
      os_version: string | null; browser: string | null; browser_version: string | null; firmware: string | null;
      created: string; last_seen: string; expires: number;
    }> }>('GET', '/api/v2/it-admin/staff-sessions', undefined, token),

  getItAdminIntegrations: (token: string | null) =>
    requestJson<{ ok: boolean; integrations: { etims: string; mpesa: string; card: string } }>('GET', '/api/v2/it-admin/integrations', undefined, token),

  revokeStaffSessions: (token: string | null, staffId: string) =>
    requestJson<{ ok: boolean; staff_id: string; sessions_revoked: boolean; credentials_version: number }>('POST', '/api/business/staff/sessions/revoke', { staff_id: staffId }, token),

  getAccountingCoaDetails: (token: string | null) =>
    requestJson<{
      ok: boolean;
      business_id: string;
      business_type: string;
      coa: CoaAccount[];
      system_roles: Record<SystemRoleKey, string>;
      used_codes: string[];
    }>('GET', '/api/v2/accounting/coa/details', undefined, token),

  createAccountingCoaAccount: (
    token: string | null,
    payload: {
      account_code: string;
      name: string;
      account_type: CoaAccount['account_type'];
      normal_balance?: CoaAccount['normal_side'];
      parent_code?: string | null;
      is_postable?: boolean;
      active?: boolean;
      subtype?: string;
      tags?: string[];
      system_role?: SystemRoleKey | null;
    }
  ) =>
    requestJson<{
      ok: boolean;
      account: CoaAccount;
      system_roles: Record<SystemRoleKey, string>;
    }>('POST', '/api/v2/accounting/coa/accounts', payload, token, {
      'Idempotency-Key': makeClientIdemKey('coa_add'),
    }),

  updateAccountingCoaAccount: (
    token: string | null,
    accountCode: string,
    payload: {
      name?: string;
      parent_code?: string | null;
      is_postable?: boolean;
      active?: boolean;
      subtype?: string;
      tags?: string[];
      system_role?: SystemRoleKey | null;
    }
  ) =>
    requestJson<{
      ok: boolean;
      account: CoaAccount;
      system_roles: Record<SystemRoleKey, string>;
    }>(
      'PATCH',
      `/api/v2/accounting/coa/accounts/${encodeURIComponent(accountCode)}`,
      payload,
      token,
      { 'Idempotency-Key': makeClientIdemKey('coa_upd') }
    ),

  deleteAccountingCoaAccount: (token: string | null, accountCode: string) =>
    requestJson<{ ok: boolean; deleted_account_code: string }>(
      'DELETE',
      `/api/v2/accounting/coa/accounts/${encodeURIComponent(accountCode)}`,
      undefined,
      token,
      { 'Idempotency-Key': makeClientIdemKey('coa_del') }
    ),

  updateAccountingSystemRoles: (
    token: string | null,
    roles: Partial<Record<SystemRoleKey, string>>
  ) =>
    requestJson<{
      ok: boolean;
      system_roles: Record<SystemRoleKey, string>;
    }>('PUT', '/api/v2/accounting/coa/system-roles', { roles }, token, {
      'Idempotency-Key': makeClientIdemKey('coa_roles'),
    }),

  applyAccountingCoaTemplate: (
    token: string | null,
    payload: {
      business_type: string;
      overwrite_existing_names?: boolean;
      overwrite_roles?: boolean;
    }
  ) =>
    requestJson<{
      ok: boolean;
      business_type: string;
      coa: CoaAccount[];
      system_roles: Record<SystemRoleKey, string>;
    }>('POST', '/api/v2/accounting/coa/apply-template', payload, token, {
      'Idempotency-Key': makeClientIdemKey('coa_tpl'),
    }),

  downloadAccountingCoaCsv: (token: string | null) =>
    requestText('GET', '/api/v2/accounting/coa/export.csv', token),

  importAccountingCoaCsv: (token: string | null, csvText: string) =>
    requestJson<{
      ok: boolean;
      imported_count: number;
      inserted_count: number;
      updated_count: number;
      coa: CoaAccount[];
      system_roles: Record<SystemRoleKey, string>;
    }>('POST', '/api/v2/accounting/coa/import-csv', { csv_text: csvText }, token, {
      'Idempotency-Key': makeClientIdemKey('coa_imp'),
    }),
};

export interface ReleaseAssetInfo {
  tag: string;
  name: string;
  size: number;
  url: string;
  published_at: string;
}

export interface ReleasesInfo {
  latestTag: string;
  portalUrl: string;
  githubReleasesUrl: string;
  android: ReleaseAssetInfo | null;
  businessAndroid?: ReleaseAssetInfo | null;
  windowsExe: ReleaseAssetInfo | null;
  businessWindowsExe?: ReleaseAssetInfo | null;
  windowsZip: ReleaseAssetInfo | null;
}

export { stripStaticProducts };
