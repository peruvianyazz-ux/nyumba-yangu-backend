import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToUtf8, managedNonce, randomBytes, utf8ToBytes } from '@noble/ciphers/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import type {
  CardTerminalMode,
  CardTerminalProfile,
  CloudEcrProviderId,
  DarajaEnv,
  MerchantCardEcrConfig,
  UnifiedCardPaymentResult,
} from './types.ts';
import { SecuritySecretError } from './runtimeEnv.ts';
import {
  generateWebhookHandle,
  sanitizeWebhookAuthMode,
  type WebhookAuthMode,
} from './webhookAuth.ts';

export interface CardCryptoOptions {
  requireExplicitKek?: boolean;
}

export interface MerchantCardEcrSecrets {
  api_key: string;
  api_secret: string;
}

export const KENYA_PDQ_ACQUIRERS = [
  'KCB PDQ',
  'Equity PDQ',
  'Absa PDQ',
  'NCBA PDQ',
  'Co-op Bank PDQ',
  'Stanbic PDQ',
  'I&M Bank PDQ',
  'Pesapal Sabi',
  'DPO Pay',
  'Cellulant',
  'iPay',
] as const;

export const CARD_SCHEMES = [
  'Visa',
  'Mastercard',
  'American Express',
  'UnionPay',
  'M-Pesa GlobalPay',
] as const;

const CIPHER = managedNonce(xchacha20poly1305);
let ephemeralCardKek: Uint8Array | null = null;

function resolveCardKekBytes(secret?: string, opts?: CardCryptoOptions): Uint8Array {
  const clean = String(secret || '').trim();
  if (clean.length > 0) {
    return sha256(utf8ToBytes(`maze_card_ecr_kek_v1:${clean}`));
  }
  if (opts?.requireExplicitKek) {
    throw new SecuritySecretError('CARD_ECR_KEK_SECRET');
  }
  if (!ephemeralCardKek) {
    ephemeralCardKek = randomBytes(32);
  }
  return ephemeralCardKek;
}

function bytesToB64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function b64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function encryptCardSecrets(
  secrets: MerchantCardEcrSecrets,
  kekSecret?: string,
  opts?: CardCryptoOptions
): string {
  const payload: MerchantCardEcrSecrets = {
    api_key: String(secrets.api_key || '').trim(),
    api_secret: String(secrets.api_secret || '').trim(),
  };
  if (!payload.api_key && !payload.api_secret) {
    return '';
  }
  const kek = resolveCardKekBytes(kekSecret, opts);
  const sealed = CIPHER(kek).encrypt(utf8ToBytes(JSON.stringify(payload)));
  return `card_v1:${bytesToB64(sealed)}`;
}

export function decryptCardSecrets(
  storedCiphertext?: string | null,
  kekSecret?: string,
  opts?: CardCryptoOptions
): MerchantCardEcrSecrets | null {
  const raw = String(storedCiphertext || '').trim();
  if (!raw || !raw.startsWith('card_v1:')) return null;
  const kek = resolveCardKekBytes(kekSecret, opts);
  try {
    const bytes = b64ToBytes(raw.slice('card_v1:'.length));
    const plain = CIPHER(kek).decrypt(bytes);
    const parsed = JSON.parse(bytesToUtf8(plain)) as Partial<MerchantCardEcrSecrets>;
    return {
      api_key: String(parsed.api_key || '').trim(),
      api_secret: String(parsed.api_secret || '').trim(),
    };
  } catch {
    return null;
  }
}

export function maskCardSecret(secret?: string | null): string | undefined {
  const clean = String(secret || '').trim();
  if (!clean) return undefined;
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(10, Math.max(4, clean.length - 4)))}${clean.slice(-4)}`;
}

export function sanitizeCardTerminalMode(raw: unknown): CardTerminalMode {
  if (raw === 'ecr_cloud' || raw === 'ecr_local') return raw;
  return 'manual';
}

export function sanitizeCloudEcrProvider(raw: unknown): CloudEcrProviderId {
  if (raw === 'dpo_pay' || raw === 'cellulant' || raw === 'custom_cloud_ecr') {
    return raw;
  }
  return 'pesapal_sabi';
}

export function isPrivateOrDisallowedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === 'localhost.localdomain' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host.endsWith('.local') ||
    host === '::' ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1' ||
    host.startsWith('::ffff:') ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates Cloud ECR REST endpoints (Mode B) to enforce HTTPS and block SSRF targets.
 */
export function validateCloudEcrEndpointUrl(raw: unknown): string {
  const clean = String(raw || '').trim().slice(0, 240);
  if (!clean) return '';
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error('Enter a valid HTTPS Cloud ECR endpoint URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Cloud ECR endpoint URL must use HTTPS.');
  }
  if (isPrivateOrDisallowedHost(parsed.hostname)) {
    throw new Error('Cloud ECR endpoint cannot point to localhost or private network addresses.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Validates Local Hardware Bridge URLs (Mode C) so browser/desktop clients only talk to localhost/127.0.0.1.
 */
export function validateLocalBridgeUrl(raw: unknown): string {
  const clean = String(raw || '').trim().slice(0, 180);
  if (!clean) return '';
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error('Enter a valid local hardware bridge URL (e.g. http://127.0.0.1:9191/ecr/charge).');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error('Local hardware bridge URL must use http:// or ws://.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('Local hardware bridge URL must target 127.0.0.1 or localhost.');
  }
  return parsed.toString();
}

export function sanitizeTerminalList(raw: unknown): CardTerminalProfile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CardTerminalProfile[] = [];
  for (let i = 0; i < raw.length && out.length < 20; i += 1) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;
    const rawId = String(item.id || `term_${i + 1}`)
      .replace(/[^A-Za-z0-9_-]/g, '')
      .slice(0, 32);
    const id = rawId || `term_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const label = String(item.label || '').trim().slice(0, 60);
    const acquirer = String(item.acquirer_bank || 'KCB PDQ').trim().slice(0, 40);
    if (!label && !acquirer) continue;
    let bridgeUrl = '';
    if (item.local_bridge_url) {
      try {
        bridgeUrl = validateLocalBridgeUrl(item.local_bridge_url);
      } catch {
        bridgeUrl = '';
      }
    }
    out.push({
      id,
      label: label || acquirer,
      mode: sanitizeCardTerminalMode(item.mode),
      acquirer_bank: acquirer,
      default_scheme: item.default_scheme ? String(item.default_scheme).trim().slice(0, 24) : undefined,
      terminal_serial: item.terminal_serial ? String(item.terminal_serial).trim().slice(0, 40) : undefined,
      cloud_provider: item.cloud_provider ? sanitizeCloudEcrProvider(item.cloud_provider) : undefined,
      ...(bridgeUrl ? { local_bridge_url: bridgeUrl } : {}),
      active: item.active !== false,
    });
  }
  return out;
}

export function defaultCardTerminals(): CardTerminalProfile[] {
  return [
    {
      id: 'term_kcb_manual',
      label: 'Counter 1 - KCB PDQ',
      mode: 'manual',
      acquirer_bank: 'KCB PDQ',
      default_scheme: 'Visa',
      active: true,
    },
    {
      id: 'term_equity_manual',
      label: 'Counter 1 - Equity PDQ',
      mode: 'manual',
      acquirer_bank: 'Equity PDQ',
      default_scheme: 'Mastercard',
      active: true,
    },
  ];
}

export function sanitizePublicCardEcrConfig(
  stored: Partial<MerchantCardEcrConfig> | null | undefined,
  secrets: Partial<MerchantCardEcrSecrets> | null | undefined,
  baseUrl?: string
): MerchantCardEcrConfig {
  const terminals = sanitizeTerminalList(stored?.terminals);
  const env: DarajaEnv = stored?.cloud_env === 'production' ? 'production' : 'sandbox';
  const cloudProvider = sanitizeCloudEcrProvider(stored?.cloud_provider);
  const hasKey = Boolean(secrets?.api_key || stored?.has_api_key);
  const hasSecret = Boolean(secrets?.api_secret || stored?.has_api_secret);
  const webhookToken = String(stored?.webhook_token || '').trim().slice(0, 64);
  // F-07: token mode keeps the (provider-compatible) token in the callback path;
  // hmac mode puts a non-secret handle in the path and authenticates via HMAC headers.
  const authMode: WebhookAuthMode = sanitizeWebhookAuthMode(stored?.auth_mode);
  const webhookHandle =
    authMode === 'hmac'
      ? String(stored?.webhook_handle || '').trim().slice(0, 64) || generateWebhookHandle()
      : '';
  const pathSegment = authMode === 'hmac' ? webhookHandle : webhookToken;
  const callbackPath = pathSegment ? `/api/card/ecr-callback/${pathSegment}` : '';
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const callbackUrl = callbackPath
    ? cleanBase
      ? `${cleanBase}${callbackPath}`
      : callbackPath
    : stored?.callback_url;

  let cloudEndpointUrl = '';
  if (stored?.cloud_endpoint_url) {
    try {
      cloudEndpointUrl = validateCloudEcrEndpointUrl(stored.cloud_endpoint_url);
    } catch {
      cloudEndpointUrl = '';
    }
  }

  let localBridgeUrl = '';
  if (stored?.local_bridge_url) {
    try {
      localBridgeUrl = validateLocalBridgeUrl(stored.local_bridge_url);
    } catch {
      localBridgeUrl = '';
    }
  }

  const defaultTermId =
    stored?.default_terminal_id && terminals.some((t) => t.id === stored.default_terminal_id)
      ? stored.default_terminal_id
      : terminals[0]?.id;

  return {
    ...(defaultTermId ? { default_terminal_id: defaultTermId } : {}),
    terminals,
    cloud_provider: cloudProvider,
    cloud_env: env,
    ...(cloudEndpointUrl ? { cloud_endpoint_url: cloudEndpointUrl } : {}),
    ...(localBridgeUrl ? { local_bridge_url: localBridgeUrl } : {}),
    auto_complete_on_approval: Boolean(stored?.auto_complete_on_approval),
    has_api_key: hasKey,
    has_api_secret: hasSecret,
    ...(secrets?.api_key
      ? { api_key_masked: maskCardSecret(secrets.api_key) }
      : stored?.api_key_masked
        ? { api_key_masked: stored.api_key_masked }
        : {}),
    ...(webhookToken ? { webhook_token: webhookToken } : {}),
    ...(authMode !== 'token' ? { auth_mode: authMode } : {}),
    ...(webhookHandle ? { webhook_handle: webhookHandle } : {}),
    ...(stored?.webhook_token_rotated_at ? { webhook_token_rotated_at: stored.webhook_token_rotated_at } : {}),
    ...(callbackUrl ? { callback_url: callbackUrl } : {}),
    updated: stored?.updated || '',
  };
}

export function formatCardPaymentProvider(acquirerOrLabel?: string, scheme?: string): string {
  const a = String(acquirerOrLabel || '').trim();
  const s = String(scheme || '').trim();
  if (a && s && !a.toLowerCase().includes(s.toLowerCase())) {
    return `${a} · ${s}`;
  }
  return a || s || 'Bank Card';
}

export function formatCardPaymentReference(rrn?: string, last4?: string): string {
  const cleanRrn = String(rrn || '').trim().toUpperCase();
  const cleanLast4 = String(last4 || '').replace(/\D+/g, '').slice(-4);
  if (cleanRrn && cleanLast4) return `${cleanRrn} •${cleanLast4}`;
  if (cleanRrn) return cleanRrn;
  if (cleanLast4) return `****${cleanLast4}`;
  return '';
}

export function normalizeUnifiedCardResult(
  raw: Record<string, unknown>,
  defaults: {
    attemptId: string;
    mode: 'MANUAL' | 'ECR_CLOUD' | 'ECR_LOCAL';
    amount: number;
    acquirerBank?: string;
    cardScheme?: string;
    terminalId?: string;
    terminalLabel?: string;
  }
): UnifiedCardPaymentResult {
  const rawStatus = String(raw.status || raw.payment_status_description || '').toUpperCase();
  let status: UnifiedCardPaymentResult['status'] = 'PENDING';
  if (
    rawStatus === 'APPROVED' ||
    rawStatus === 'COMPLETED' ||
    rawStatus === 'PAID' ||
    rawStatus === 'SUCCESS'
  ) {
    status = 'APPROVED';
  } else if (
    rawStatus === 'DECLINED' ||
    rawStatus === 'FAILED' ||
    rawStatus === 'CANCELLED' ||
    rawStatus === 'REJECTED'
  ) {
    status = 'DECLINED';
  } else if (rawStatus === 'TIMEOUT' || rawStatus === 'EXPIRED') {
    status = 'TIMEOUT';
  }

  const maskedPan = raw.maskedPan
    ? String(raw.maskedPan).slice(0, 24)
    : raw.masked_pan
      ? String(raw.masked_pan).slice(0, 24)
      : undefined;
  const last4 = raw.last4
    ? String(raw.last4).replace(/\D+/g, '').slice(-4)
    : maskedPan
      ? maskedPan.replace(/\D+/g, '').slice(-4)
      : undefined;

  return {
    attempt_id: String(raw.attempt_id || raw.order_tracking_id || defaults.attemptId),
    mode: defaults.mode,
    status,
    amount: Number(raw.amount || defaults.amount) || defaults.amount,
    rrn: raw.rrn
      ? String(raw.rrn).toUpperCase().slice(0, 40)
      : raw.confirmation_code
        ? String(raw.confirmation_code).toUpperCase().slice(0, 40)
        : undefined,
    authCode: raw.authCode
      ? String(raw.authCode).toUpperCase().slice(0, 24)
      : raw.auth_code
        ? String(raw.auth_code).toUpperCase().slice(0, 24)
        : undefined,
    cardScheme: raw.cardScheme
      ? String(raw.cardScheme).slice(0, 24)
      : raw.card_scheme
        ? String(raw.card_scheme).slice(0, 24)
        : defaults.cardScheme,
    maskedPan: maskedPan || (last4 ? `**** **** **** ${last4}` : undefined),
    last4,
    acquirerBank: raw.acquirerBank
      ? String(raw.acquirerBank).slice(0, 40)
      : defaults.acquirerBank,
    terminalId: defaults.terminalId,
    terminalLabel: defaults.terminalLabel,
    kraPaymentCode: '04',
    statusMessage: raw.statusMessage
      ? String(raw.statusMessage).slice(0, 180)
      : raw.message
        ? String(raw.message).slice(0, 180)
        : undefined,
    updated: new Date().toISOString(),
  };
}

export async function initiateCloudEcrCharge(params: {
  attemptId: string;
  provider: CloudEcrProviderId;
  env: DarajaEnv;
  endpointUrl?: string;
  apiKey?: string;
  apiSecret?: string;
  amount: number;
  reference: string;
  callbackUrl: string;
  terminal?: CardTerminalProfile;
  sandboxSimulate?: boolean;
}): Promise<UnifiedCardPaymentResult> {
  const stamp = new Date().toISOString();
  const amount = Math.max(1, Math.round(params.amount * 100) / 100);

  if (params.sandboxSimulate && params.env === 'sandbox') {
    return {
      attempt_id: params.attemptId,
      mode: 'ECR_CLOUD',
      status: 'APPROVED',
      amount,
      rrn: `6337${Date.now().toString().slice(-8)}`,
      authCode: String(Math.floor(100000 + Math.random() * 899999)),
      cardScheme: params.terminal?.default_scheme || 'Visa',
      maskedPan: '4111********1234',
      last4: '1234',
      acquirerBank: params.terminal?.acquirer_bank || 'Pesapal Sabi',
      terminalId: params.terminal?.id,
      terminalLabel: params.terminal?.label,
      kraPaymentCode: '04',
      statusMessage: 'Sandbox ECR simulated tap/PIN approval',
      created: stamp,
      updated: stamp,
    };
  }

  if (params.endpointUrl) {
    const safeUrl = validateCloudEcrEndpointUrl(params.endpointUrl);
    const resp = await fetch(safeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
        ...(params.apiSecret ? { 'X-Api-Secret': params.apiSecret } : {}),
      },
      body: JSON.stringify({
        attempt_id: params.attemptId,
        provider: params.provider,
        currency: 'KES',
        amount,
        reference: params.reference,
        terminal_id: params.terminal?.terminal_serial || params.terminal?.id,
        callback_url: params.callbackUrl,
        kra_payment_code: '04',
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
      throw new Error(
        String(data.error || data.message || `Cloud ECR push rejected (${resp.status})`)
      );
    }
    return normalizeUnifiedCardResult(data, {
      attemptId: params.attemptId,
      mode: 'ECR_CLOUD',
      amount,
      acquirerBank: params.terminal?.acquirer_bank || params.provider,
      cardScheme: params.terminal?.default_scheme,
      terminalId: params.terminal?.id,
      terminalLabel: params.terminal?.label,
    });
  }

  // Pesapal API 3.0 / Sabi default flow when merchant provides consumer key + secret
  if (params.provider === 'pesapal_sabi' && params.apiKey && params.apiSecret) {
    const base =
      params.env === 'production'
        ? 'https://pay.pesapal.com/v3/api'
        : 'https://cybqa.pesapal.com/pesapalv3/api';
    const authResp = await fetch(`${base}/Auth/RequestToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        consumer_key: params.apiKey,
        consumer_secret: params.apiSecret,
      }),
    });
    const authData = (await authResp.json().catch(() => ({}))) as {
      token?: string;
      error?: { message?: string };
    };
    if (!authResp.ok || !authData.token) {
      throw new Error(
        authData.error?.message || `Pesapal ECR auth failed (${authResp.status})`
      );
    }
    const orderResp = await fetch(`${base}/Transactions/SubmitOrderRequest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authData.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        id: params.attemptId.slice(0, 50),
        currency: 'KES',
        amount,
        description: `Maze POS ${params.reference}`.slice(0, 100),
        callback_url: params.callbackUrl,
        notification_id: params.terminal?.terminal_serial || undefined,
      }),
    });
    const orderData = (await orderResp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!orderResp.ok || !orderData.order_tracking_id) {
      throw new Error(
        String(
          (orderData.error as { message?: string } | undefined)?.message ||
            `Pesapal terminal push rejected (${orderResp.status})`
        )
      );
    }
    return {
      attempt_id: String(orderData.order_tracking_id),
      mode: 'ECR_CLOUD',
      status: 'PENDING',
      amount,
      cardScheme: params.terminal?.default_scheme,
      acquirerBank: params.terminal?.acquirer_bank || 'Pesapal Sabi',
      terminalId: params.terminal?.id,
      terminalLabel: params.terminal?.label,
      kraPaymentCode: '04',
      statusMessage: 'Pushed to Pesapal Sabi terminal — awaiting customer card tap/PIN.',
      created: stamp,
      updated: stamp,
    };
  }

  throw new Error(
    'Configure Cloud ECR API Key/Secret or Endpoint URL in Card & PDQ Setup first (or switch terminal to Manual / Sandbox test).'
  );
}

export async function queryCloudEcrChargeStatus(params: {
  attemptId: string;
  provider: CloudEcrProviderId;
  env: DarajaEnv;
  endpointUrl?: string;
  apiKey?: string;
  apiSecret?: string;
  expectedAmount: number;
  terminal?: CardTerminalProfile;
}): Promise<{
  supported: boolean;
  pending: boolean;
  result?: UnifiedCardPaymentResult;
}> {
  if (params.provider === 'pesapal_sabi' && params.apiKey && params.apiSecret && !params.endpointUrl) {
    const base =
      params.env === 'production'
        ? 'https://pay.pesapal.com/v3/api'
        : 'https://cybqa.pesapal.com/pesapalv3/api';
    const authResp = await fetch(`${base}/Auth/RequestToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        consumer_key: params.apiKey,
        consumer_secret: params.apiSecret,
      }),
    });
    const authData = (await authResp.json().catch(() => ({}))) as { token?: string };
    if (!authResp.ok || !authData.token) {
      return { supported: true, pending: true };
    }

    const statusResp = await fetch(
      `${base}/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(params.attemptId)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${authData.token}`,
          Accept: 'application/json',
        },
      }
    );
    const data = (await statusResp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!statusResp.ok) {
      return { supported: true, pending: true };
    }
    if (data.amount !== undefined && data.amount !== null && data.amount !== '') {
      const qAmt = Number(data.amount);
      if (!Number.isFinite(qAmt) || Math.abs(qAmt - params.expectedAmount) > 0.01) {
        return { supported: true, pending: true };
      }
    }
    const statusCode = Number(data.status_code);
    const mappedRaw: Record<string, unknown> = {
      ...data,
      attempt_id: params.attemptId,
      card_scheme: data.payment_method || params.terminal?.default_scheme,
      masked_pan: data.payment_account,
      message: data.description || data.message,
    };
    if (!mappedRaw.payment_status_description && !mappedRaw.status && Number.isFinite(statusCode)) {
      if (statusCode === 1) mappedRaw.status = 'APPROVED';
      else if (statusCode === 2 || statusCode === 3) mappedRaw.status = 'DECLINED';
    }
    const normalized = normalizeUnifiedCardResult(mappedRaw, {
      attemptId: params.attemptId,
      mode: 'ECR_CLOUD',
      amount: params.expectedAmount,
      acquirerBank: params.terminal?.acquirer_bank || 'Pesapal Sabi',
      cardScheme: params.terminal?.default_scheme,
      terminalId: params.terminal?.id,
      terminalLabel: params.terminal?.label,
    });
    if (normalized.status === 'PENDING') {
      return { supported: true, pending: true };
    }
    return { supported: true, pending: false, result: normalized };
  }

  return { supported: false, pending: true };
}
