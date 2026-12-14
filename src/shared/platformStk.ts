import {
  appendCallbackTokenToUrl,
  decryptDarajaSecrets,
  encryptDarajaSecrets,
  initiateTenantStkPush,
  maskDarajaSecret,
  queryTenantStkStatus,
  sanitizeDarajaEnv,
  sanitizeShortcodeType,
  type MerchantDarajaSecrets,
} from './darajaCrypto.ts';
import type {
  DarajaEnv,
  DarajaShortcodeType,
  PlatformStkProfile,
  PlatformStkPurpose,
} from './types.ts';

export interface StoredPlatformStkProfile {
  purpose: PlatformStkPurpose;
  label: string;
  description?: string;
  enabled: boolean;
  env: DarajaEnv;
  shortcode_type: DarajaShortcodeType;
  shortcode: string;
  store_shortcode?: string;
  account_reference_prefix?: string;
  callback_url?: string;
  secrets_enc?: string | null;
  updated?: string;
}

export interface PlatformStkEnvFallback {
  MPESA_ENV?: string;
  MPESA_SHORTCODE?: string;
  MPESA_STORE_SHORTCODE?: string;
  MPESA_SHORTCODE_TYPE?: string;
  MPESA_CONSUMER_KEY?: string;
  MPESA_CONSUMER_SECRET?: string;
  MPESA_PASSKEY?: string;
  MPESA_CALLBACK_URL?: string;
}

export const CORE_PLATFORM_STK_PURPOSES: Array<{
  purpose: PlatformStkPurpose;
  label: string;
  description: string;
  account_reference_prefix: string;
}> = [
  {
    purpose: 'subscriptions',
    label: 'Business Subscriptions STK',
    description: 'Collects SaaS tier upgrades & renewals from Maze® Business owners on the Web.',
    account_reference_prefix: 'MAZE-SUB',
  },
  {
    purpose: 'etims_addon',
    label: 'KRA eTIMS Add-on STK',
    description: 'Collects modular KRA eTIMS add-on billing from Free & Starter workspaces on the Web.',
    account_reference_prefix: 'MAZE-ETIMS',
  },
  {
    purpose: 'ads',
    label: 'Promotional Ads STK',
    description: 'Collects M-Pesa Express payments when merchants boost shop promotions.',
    account_reference_prefix: 'MAZE-AD',
  },
  {
    purpose: 'events',
    label: 'Event Boosts STK',
    description: 'Collects Local Event featuring payments across Consumer & Business portals.',
    account_reference_prefix: 'MAZE-EVENT',
  },
];

export function normalizeStkPurposeKey(raw?: unknown): string {
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return clean || 'subscriptions';
}

export function listPublicPlatformStkProfiles(opts: {
  storedMap: Record<string, StoredPlatformStkProfile> | null | undefined;
  kekSecret?: string;
  requireExplicitKek?: boolean;
  envFallback?: PlatformStkEnvFallback;
  baseUrl?: string;
}): PlatformStkProfile[] {
  const stored = opts.storedMap && typeof opts.storedMap === 'object' ? opts.storedMap : {};
  const envFb = opts.envFallback || {};
  const envHasCreds = Boolean(
    String(envFb.MPESA_CONSUMER_KEY || '').trim() &&
      String(envFb.MPESA_CONSUMER_SECRET || '').trim() &&
      String(envFb.MPESA_SHORTCODE || '').trim() &&
      String(envFb.MPESA_PASSKEY || '').trim()
  );

  const orderedPurposes = new Set<string>([
    ...CORE_PLATFORM_STK_PURPOSES.map((p) => p.purpose),
    ...Object.keys(stored),
  ]);

  const out: PlatformStkProfile[] = [];
  for (const purpose of orderedPurposes) {
    const coreMeta = CORE_PLATFORM_STK_PURPOSES.find((c) => c.purpose === purpose);
    const rec = stored[purpose];
    const secrets = rec
      ? decryptDarajaSecrets(rec.secrets_enc, opts.kekSecret, {
          requireExplicitKek: opts.requireExplicitKek,
        })
      : null;
    const hasCustomSecrets = Boolean(
      secrets?.consumer_key && secrets?.consumer_secret && secrets?.passkey && rec?.shortcode
    );
    const defaultCallback = opts.baseUrl
      ? `${opts.baseUrl.replace(/\/+$/, '')}/api/mpesa/platform-callback/${encodeURIComponent(purpose)}`
      : undefined;

    if (rec) {
      out.push({
        purpose,
        label: rec.label || coreMeta?.label || purpose,
        description: rec.description || coreMeta?.description,
        enabled: rec.enabled !== false,
        env: sanitizeDarajaEnv(rec.env),
        shortcode_type: sanitizeShortcodeType(rec.shortcode_type),
        shortcode: rec.shortcode || '',
        store_shortcode: rec.store_shortcode || '',
        account_reference_prefix:
          rec.account_reference_prefix || coreMeta?.account_reference_prefix || `MAZE-${purpose.toUpperCase().slice(0, 8)}`,
        has_consumer_key: Boolean(secrets?.consumer_key) || (envHasCreds && !hasCustomSecrets),
        has_consumer_secret: Boolean(secrets?.consumer_secret) || (envHasCreds && !hasCustomSecrets),
        has_passkey: Boolean(secrets?.passkey) || (envHasCreds && !hasCustomSecrets),
        consumer_key_masked: secrets?.consumer_key ? maskDarajaSecret(secrets.consumer_key) : undefined,
        passkey_masked: secrets?.passkey ? maskDarajaSecret(secrets.passkey) : undefined,
        callback_url: rec.callback_url || String(envFb.MPESA_CALLBACK_URL || '').trim() || defaultCallback,
        uses_env_fallback: !hasCustomSecrets && envHasCreds,
        updated: rec.updated,
      });
    } else {
      out.push({
        purpose,
        label: coreMeta?.label || purpose,
        description: coreMeta?.description,
        enabled: envHasCreds,
        env: sanitizeDarajaEnv(envFb.MPESA_ENV),
        shortcode_type: sanitizeShortcodeType(envFb.MPESA_SHORTCODE_TYPE),
        shortcode: String(envFb.MPESA_SHORTCODE || '').trim(),
        store_shortcode: String(envFb.MPESA_STORE_SHORTCODE || '').trim(),
        account_reference_prefix:
          coreMeta?.account_reference_prefix || `MAZE-${purpose.toUpperCase().slice(0, 8)}`,
        has_consumer_key: Boolean(String(envFb.MPESA_CONSUMER_KEY || '').trim()),
        has_consumer_secret: Boolean(String(envFb.MPESA_CONSUMER_SECRET || '').trim()),
        has_passkey: Boolean(String(envFb.MPESA_PASSKEY || '').trim()),
        consumer_key_masked: envFb.MPESA_CONSUMER_KEY ? maskDarajaSecret(envFb.MPESA_CONSUMER_KEY) : undefined,
        passkey_masked: envFb.MPESA_PASSKEY ? maskDarajaSecret(envFb.MPESA_PASSKEY) : undefined,
        callback_url: String(envFb.MPESA_CALLBACK_URL || '').trim() || defaultCallback,
        uses_env_fallback: envHasCreds,
      });
    }
  }
  return out;
}

export class PlatformStkConflictError extends Error {
  readonly status = 409;
  readonly code = 'CREDENTIALS_DECRYPT_FAILED';

  constructor(
    message = 'Stored platform STK credentials could not be decrypted with the current security key. Pass clear_credentials: true to replace them.'
  ) {
    super(message);
    this.name = 'PlatformStkConflictError';
  }
}

export function isPlatformStkConflictError(err: unknown): err is PlatformStkConflictError {
  return (
    err instanceof PlatformStkConflictError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { code?: unknown }).code === 'CREDENTIALS_DECRYPT_FAILED' &&
      (err as { status?: unknown }).status === 409)
  );
}

export function upsertStoredPlatformStkProfile(opts: {
  storedMap: Record<string, StoredPlatformStkProfile> | null | undefined;
  payload: Record<string, unknown>;
  kekSecret?: string;
  requireExplicitKek?: boolean;
  nowIso: string;
}): Record<string, StoredPlatformStkProfile> {
  const nextMap: Record<string, StoredPlatformStkProfile> = {
    ...(opts.storedMap && typeof opts.storedMap === 'object' ? opts.storedMap : {}),
  };
  const purpose = normalizeStkPurposeKey(opts.payload.purpose);
  const coreMeta = CORE_PLATFORM_STK_PURPOSES.find((c) => c.purpose === purpose);
  const existing = nextMap[purpose];
  const clearCreds = opts.payload.clear_credentials === true;
  const existingSecrets = clearCreds
    ? null
    : decryptDarajaSecrets(existing?.secrets_enc, opts.kekSecret, {
        requireExplicitKek: opts.requireExplicitKek,
      });
  if (!clearCreds && String(existing?.secrets_enc || '').trim() && existingSecrets === null) {
    throw new PlatformStkConflictError();
  }

  const nextSecrets: MerchantDarajaSecrets = {
    consumer_key: clearCreds
      ? ''
      : typeof opts.payload.consumer_key === 'string' && opts.payload.consumer_key.trim()
        ? opts.payload.consumer_key.trim()
        : existingSecrets?.consumer_key || '',
    consumer_secret: clearCreds
      ? ''
      : typeof opts.payload.consumer_secret === 'string' && opts.payload.consumer_secret.trim()
        ? opts.payload.consumer_secret.trim()
        : existingSecrets?.consumer_secret || '',
    passkey: clearCreds
      ? ''
      : typeof opts.payload.passkey === 'string' && opts.payload.passkey.trim()
        ? opts.payload.passkey.trim()
        : existingSecrets?.passkey || '',
  };

  const hasAnySecret = Boolean(
    nextSecrets.consumer_key || nextSecrets.consumer_secret || nextSecrets.passkey
  );

  const label =
    String(opts.payload.label ?? existing?.label ?? coreMeta?.label ?? purpose)
      .trim()
      .slice(0, 60) || purpose;
  const description = String(
    opts.payload.description ?? existing?.description ?? coreMeta?.description ?? ''
  )
    .trim()
    .slice(0, 180);
  const shortcode = String(opts.payload.shortcode ?? existing?.shortcode ?? '')
    .trim()
    .slice(0, 24);
  const storeShortcode = String(opts.payload.store_shortcode ?? existing?.store_shortcode ?? '')
    .trim()
    .slice(0, 24);
  const acctPrefix =
    String(
      opts.payload.account_reference_prefix ??
        existing?.account_reference_prefix ??
        coreMeta?.account_reference_prefix ??
        'MAZE'
    )
      .trim()
      .slice(0, 24) || 'MAZE';
  const rawCallback = String(opts.payload.callback_url ?? existing?.callback_url ?? '').trim().slice(0, 300);

  nextMap[purpose] = {
    purpose,
    label,
    ...(description ? { description } : {}),
    enabled: opts.payload.enabled === undefined ? existing?.enabled ?? true : Boolean(opts.payload.enabled),
    env: sanitizeDarajaEnv(opts.payload.env ?? existing?.env),
    shortcode_type: sanitizeShortcodeType(opts.payload.shortcode_type ?? existing?.shortcode_type),
    shortcode,
    ...(storeShortcode ? { store_shortcode: storeShortcode } : {}),
    account_reference_prefix: acctPrefix,
    ...(rawCallback ? { callback_url: rawCallback } : {}),
    secrets_enc: hasAnySecret
      ? encryptDarajaSecrets(nextSecrets, opts.kekSecret, {
          requireExplicitKek: opts.requireExplicitKek,
        })
      : null,
    updated: opts.nowIso,
  };

  return nextMap;
}

export function resolveExecutablePlatformStkConfig(opts: {
  purpose: PlatformStkPurpose;
  storedMap: Record<string, StoredPlatformStkProfile> | null | undefined;
  kekSecret?: string;
  requireExplicitKek?: boolean;
  envFallback?: PlatformStkEnvFallback;
  baseUrl?: string;
  allowMissingCallbackUrl?: boolean;
}): {
  purpose: string;
  env: DarajaEnv;
  shortcodeType: DarajaShortcodeType;
  shortcode: string;
  storeShortcode?: string;
  accountReferencePrefix: string;
  consumerKey: string;
  consumerSecret: string;
  passkey: string;
  callbackUrl: string;
} | null {
  const purpose = normalizeStkPurposeKey(opts.purpose);
  const stored = opts.storedMap && typeof opts.storedMap === 'object' ? opts.storedMap : {};
  const candidate =
    stored[purpose] ||
    (purpose === 'etims_addon' ? stored['subscriptions'] : undefined) ||
    stored['general'] ||
    null;
  const envFb = opts.envFallback || {};
  const defaultCb = opts.baseUrl
    ? `${opts.baseUrl.replace(/\/+$/, '')}/api/mpesa/platform-callback/${encodeURIComponent(purpose)}`
    : '';

  if (candidate && candidate.enabled !== false) {
    const secrets = decryptDarajaSecrets(candidate.secrets_enc, opts.kekSecret, {
      requireExplicitKek: opts.requireExplicitKek,
    });
    const consumerKey = String(secrets?.consumer_key || envFb.MPESA_CONSUMER_KEY || '').trim();
    const consumerSecret = String(secrets?.consumer_secret || envFb.MPESA_CONSUMER_SECRET || '').trim();
    const passkey = String(secrets?.passkey || envFb.MPESA_PASSKEY || '').trim();
    const shortcode = String(candidate.shortcode || envFb.MPESA_SHORTCODE || '').trim();
    const callbackUrl = String(
      candidate.callback_url || envFb.MPESA_CALLBACK_URL || defaultCb
    ).trim();
    if (consumerKey && consumerSecret && passkey && shortcode && (callbackUrl || opts.allowMissingCallbackUrl)) {
      return {
        purpose,
        env: sanitizeDarajaEnv(candidate.env),
        shortcodeType: sanitizeShortcodeType(candidate.shortcode_type),
        shortcode,
        storeShortcode: String(candidate.store_shortcode || envFb.MPESA_STORE_SHORTCODE || '').trim() || undefined,
        accountReferencePrefix: candidate.account_reference_prefix || 'MAZE',
        consumerKey,
        consumerSecret,
        passkey,
        callbackUrl,
      };
    }
  }

  // Direct env fallback if profile wasn't disabled explicitly
  if (candidate && candidate.enabled === false) {
    return null;
  }

  const consumerKey = String(envFb.MPESA_CONSUMER_KEY || '').trim();
  const consumerSecret = String(envFb.MPESA_CONSUMER_SECRET || '').trim();
  const passkey = String(envFb.MPESA_PASSKEY || '').trim();
  const shortcode = String(envFb.MPESA_SHORTCODE || '').trim();
  const callbackUrl = String(envFb.MPESA_CALLBACK_URL || defaultCb).trim();
  if (consumerKey && consumerSecret && passkey && shortcode && (callbackUrl || opts.allowMissingCallbackUrl)) {
    return {
      purpose,
      env: sanitizeDarajaEnv(envFb.MPESA_ENV),
      shortcodeType: sanitizeShortcodeType(envFb.MPESA_SHORTCODE_TYPE),
      shortcode,
      storeShortcode: String(envFb.MPESA_STORE_SHORTCODE || '').trim() || undefined,
      accountReferencePrefix:
        CORE_PLATFORM_STK_PURPOSES.find((c) => c.purpose === purpose)?.account_reference_prefix ||
        'MAZE',
      consumerKey,
      consumerSecret,
      passkey,
      callbackUrl,
    };
  }

  return null;
}

export async function triggerPlatformStkPush(opts: {
  purpose: PlatformStkPurpose;
  storedMap: Record<string, StoredPlatformStkProfile> | null | undefined;
  kekSecret?: string;
  requireExplicitKek?: boolean;
  envFallback?: PlatformStkEnvFallback;
  baseUrl?: string;
  callbackToken?: string;
  phone: string;
  amount: number;
  accountReference?: string;
  transactionDesc: string;
}): Promise<{
  checkoutRequestId: string;
  merchantRequestId?: string;
  customerMessage?: string;
  purpose: string;
}> {
  const cfg = resolveExecutablePlatformStkConfig({
    purpose: opts.purpose,
    storedMap: opts.storedMap,
    kekSecret: opts.kekSecret,
    requireExplicitKek: opts.requireExplicitKek,
    envFallback: opts.envFallback,
    baseUrl: opts.baseUrl,
  });
  if (!cfg) {
    const err = new Error(
      `M-Pesa Express STK gateway for "${opts.purpose}" is not configured or is disabled. Configure it in Admin Console -> M-Pesa STK Profiles.`
    ) as Error & { code?: string; status?: number };
    err.code = 'mpesa_not_configured';
    err.status = 503;
    throw err;
  }

  const finalCallbackUrl = opts.callbackToken
    ? appendCallbackTokenToUrl(cfg.callbackUrl, opts.callbackToken)
    : cfg.callbackUrl;

  const result = await initiateTenantStkPush({
    uid: `platform_${cfg.purpose}`,
    env: cfg.env,
    shortcodeType: cfg.shortcodeType,
    shortcode: cfg.shortcode,
    storeShortcode: cfg.storeShortcode,
    consumerKey: cfg.consumerKey,
    consumerSecret: cfg.consumerSecret,
    passkey: cfg.passkey,
    phone: opts.phone,
    amount: opts.amount,
    callbackUrl: finalCallbackUrl,
    accountReference: opts.accountReference || cfg.accountReferencePrefix,
    transactionDesc: opts.transactionDesc,
  });

  return {
    ...result,
    purpose: cfg.purpose,
  };
}

export async function queryPlatformStkStatus(opts: {
  purpose: PlatformStkPurpose;
  storedMap: Record<string, StoredPlatformStkProfile> | null | undefined;
  kekSecret?: string;
  requireExplicitKek?: boolean;
  envFallback?: PlatformStkEnvFallback;
  baseUrl?: string;
  checkoutRequestId: string;
}): Promise<{
  resultCode?: number;
  resultDesc?: string;
  pending: boolean;
}> {
  const cfg = resolveExecutablePlatformStkConfig({
    purpose: opts.purpose,
    storedMap: opts.storedMap,
    kekSecret: opts.kekSecret,
    requireExplicitKek: opts.requireExplicitKek,
    envFallback: opts.envFallback,
    baseUrl: opts.baseUrl,
    allowMissingCallbackUrl: true,
  });
  if (!cfg) {
    return { pending: true, resultDesc: 'STK query gateway unavailable' };
  }
  return queryTenantStkStatus({
    uid: `platform_${cfg.purpose}`,
    env: cfg.env,
    shortcode: cfg.shortcode,
    storeShortcode: cfg.storeShortcode,
    consumerKey: cfg.consumerKey,
    consumerSecret: cfg.consumerSecret,
    passkey: cfg.passkey,
    checkoutRequestId: opts.checkoutRequestId,
  });
}

export function doesCallbackPurposeMatchRow(
  routePurposeRaw: string | null | undefined,
  rowPurposeRaw: string | null | undefined,
  adId?: string | null
): boolean {
  if (!routePurposeRaw || !String(routePurposeRaw).trim()) {
    return true;
  }
  const routePurpose = normalizeStkPurposeKey(routePurposeRaw);
  const rawExpected = String(rowPurposeRaw || '').trim().toUpperCase();
  const expected =
    rawExpected ||
    (adId && String(adId).startsWith('event:') ? 'EVENT_BOOST' : adId ? 'AD_PROMOTION' : 'SUBSCRIPTION');

  if (routePurpose === 'subscriptions') {
    return expected === 'SUBSCRIPTION';
  }
  if (routePurpose === 'etims_addon') {
    return expected === 'ETIMS_ADDON';
  }
  if (routePurpose === 'ads') {
    return expected === 'AD_PROMOTION' || expected === 'AD_WALLET_TOPUP';
  }
  if (routePurpose === 'events') {
    return expected === 'EVENT_BOOST';
  }
  if (routePurpose === 'sms') {
    return expected === 'SMS_BUNDLE';
  }
  if (routePurpose === 'onboarding') {
    return expected === 'ONBOARDING_FEE';
  }
  return false;
}
