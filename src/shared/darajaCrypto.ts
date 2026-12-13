import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToUtf8, managedNonce, randomBytes, utf8ToBytes } from '@noble/ciphers/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import type {
  C2bPoolTransaction,
  DarajaEnv,
  DarajaShortcodeType,
  MerchantDarajaConfig,
  MerchantQrResult,
} from './types.ts';
import { SecuritySecretError } from './runtimeEnv.ts';

export interface DarajaCryptoOptions {
  requireExplicitKek?: boolean;
}

export interface MerchantDarajaSecrets {
  consumer_key: string;
  consumer_secret: string;
  passkey: string;
}

const CIPHER = managedNonce(xchacha20poly1305);
let ephemeralProcessKek: Uint8Array | null = null;

function resolveDarajaKekBytes(secret?: string, opts?: DarajaCryptoOptions): Uint8Array {
  const clean = String(secret || '').trim();
  if (clean.length > 0) {
    return sha256(utf8ToBytes(`maze_daraja_kek_v1:${clean}`));
  }
  if (opts?.requireExplicitKek) {
    throw new SecuritySecretError('DARAJA_KEK_SECRET');
  }
  if (!ephemeralProcessKek) {
    ephemeralProcessKek = randomBytes(32);
  }
  return ephemeralProcessKek;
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

function utf8ToB64(input: string): string {
  return bytesToB64(utf8ToBytes(input));
}

export function encryptDarajaSecrets(
  secrets: MerchantDarajaSecrets,
  kekSecret?: string,
  opts?: DarajaCryptoOptions
): string {
  const payload: MerchantDarajaSecrets = {
    consumer_key: String(secrets.consumer_key || '').trim(),
    consumer_secret: String(secrets.consumer_secret || '').trim(),
    passkey: String(secrets.passkey || '').trim(),
  };
  if (!payload.consumer_key && !payload.consumer_secret && !payload.passkey) {
    return '';
  }
  const kek = resolveDarajaKekBytes(kekSecret, opts);
  const sealed = CIPHER(kek).encrypt(utf8ToBytes(JSON.stringify(payload)));
  return `daraja_v1:${bytesToB64(sealed)}`;
}

export function decryptDarajaSecrets(
  storedCiphertext?: string | null,
  kekSecret?: string,
  opts?: DarajaCryptoOptions
): MerchantDarajaSecrets | null {
  const raw = String(storedCiphertext || '').trim();
  if (!raw || !raw.startsWith('daraja_v1:')) return null;
  const kek = resolveDarajaKekBytes(kekSecret, opts);
  try {
    const bytes = b64ToBytes(raw.slice('daraja_v1:'.length));
    const plain = CIPHER(kek).decrypt(bytes);
    const parsed = JSON.parse(bytesToUtf8(plain)) as Partial<MerchantDarajaSecrets>;
    return {
      consumer_key: String(parsed.consumer_key || '').trim(),
      consumer_secret: String(parsed.consumer_secret || '').trim(),
      passkey: String(parsed.passkey || '').trim(),
    };
  } catch {
    return null;
  }
}

export function maskDarajaSecret(secret?: string | null): string | undefined {
  const clean = String(secret || '').trim();
  if (!clean) return undefined;
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(10, Math.max(4, clean.length - 4)))}${clean.slice(-4)}`;
}

export function sanitizeShortcodeType(raw: unknown): DarajaShortcodeType {
  if (raw === 'till' || raw === 'pochi') return raw;
  return 'paybill';
}

export function sanitizeDarajaEnv(raw: unknown): DarajaEnv {
  return raw === 'production' ? 'production' : 'sandbox';
}

export function sanitizePublicDarajaConfig(
  stored: Partial<MerchantDarajaConfig> | null | undefined,
  secrets: Partial<MerchantDarajaSecrets> | null | undefined,
  baseUrl?: string
): MerchantDarajaConfig {
  const env = sanitizeDarajaEnv(stored?.env);
  const shortcodeType = sanitizeShortcodeType(stored?.shortcode_type);
  const shortcode = String(stored?.shortcode || '').trim().slice(0, 24);
  const storeShortcode = String(stored?.store_shortcode || '').trim().slice(0, 24);
  const hasKey = Boolean(secrets?.consumer_key || stored?.has_consumer_key);
  const hasSecret = Boolean(secrets?.consumer_secret || stored?.has_consumer_secret);
  const hasPasskey = Boolean(secrets?.passkey || stored?.has_passkey);
  const enabled = Boolean(stored?.enabled);
  const configured = Boolean(shortcode && hasKey && hasSecret && hasPasskey);
  const webhookToken = String(stored?.webhook_token || '').trim().slice(0, 64);
  const callbackPath = webhookToken ? `/api/mpesa/shop-callback/${webhookToken}` : '';
  const c2bPath = webhookToken ? `/api/mpesa/c2b/${webhookToken}` : '';
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const callbackUrl = callbackPath
    ? cleanBase
      ? `${cleanBase}${callbackPath}`
      : callbackPath
    : stored?.callback_url;
  const c2bConfirmationUrl = c2bPath
    ? cleanBase
      ? `${cleanBase}${c2bPath}`
      : c2bPath
    : stored?.c2b_confirmation_url;

  return {
    enabled,
    configured,
    env,
    shortcode_type: shortcodeType,
    shortcode,
    ...(storeShortcode ? { store_shortcode: storeShortcode } : {}),
    account_reference_prefix: String(stored?.account_reference_prefix || '').trim().slice(0, 24),
    has_consumer_key: hasKey,
    has_consumer_secret: hasSecret,
    has_passkey: hasPasskey,
    ...(secrets?.consumer_key
      ? { consumer_key_masked: maskDarajaSecret(secrets.consumer_key) }
      : stored?.consumer_key_masked
        ? { consumer_key_masked: stored.consumer_key_masked }
        : {}),
    ...(secrets?.passkey
      ? { passkey_masked: maskDarajaSecret(secrets.passkey) }
      : stored?.passkey_masked
        ? { passkey_masked: stored.passkey_masked }
        : {}),
    ...(webhookToken ? { webhook_token: webhookToken } : {}),
    ...(callbackUrl ? { callback_url: callbackUrl } : {}),
    ...(c2bConfirmationUrl ? { c2b_confirmation_url: c2bConfirmationUrl } : {}),
    ...(stored?.static_qr_image_url ? { static_qr_image_url: stored.static_qr_image_url } : {}),
    updated: stored?.updated || '',
  };
}

export function normalizeKenyaPhone(raw: string): string | null {
  let digits = String(raw || '').trim().replace(/[\s\-()+]+/g, '');
  if (!digits) return null;
  if (digits.startsWith('0') && digits.length === 10) {
    digits = `254${digits.slice(1)}`;
  } else if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
    digits = `254${digits}`;
  }
  if (!/^254[17]\d{8}$/.test(digits)) {
    return null;
  }
  return digits;
}

export function darajaTimestampNow(date = new Date()): string {
  const eat = new Date(date.getTime() + 3 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    String(eat.getUTCFullYear()) +
    pad(eat.getUTCMonth() + 1) +
    pad(eat.getUTCDate()) +
    pad(eat.getUTCHours()) +
    pad(eat.getUTCMinutes()) +
    pad(eat.getUTCSeconds())
  );
}

export function buildDarajaPassword(
  shortcode: string,
  passkey: string,
  timestamp: string
): string {
  return utf8ToB64(`${shortcode.trim()}${passkey.trim()}${timestamp.trim()}`);
}

function tlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

export function computeEmvCrc16Ccitt(payloadWithCrcTag: string): string {
  let crc = 0xffff;
  const bytes = utf8ToBytes(payloadWithCrcTag);
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i] << 8;
    for (let j = 0; j < 8; j += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function buildCbkKeQrPayload(params: {
  shortcode: string;
  shortcodeType: DarajaShortcodeType;
  shopName?: string;
  city?: string;
  amount?: number;
  reference?: string;
}): string {
  const cleanCode = String(params.shortcode || '').replace(/\s+/g, '').slice(0, 24) || '000000';
  const cleanAmount = Math.max(0, Math.round(Number(params.amount || 0) * 100) / 100);
  const cleanRef = String(params.reference || '')
    .replace(/[^A-Za-z0-9._ -]/g, '')
    .trim()
    .slice(0, 20);
  const cleanName = String(params.shopName || 'Maze Shop')
    .replace(/[^A-Za-z0-9 ._-]/g, '')
    .trim()
    .slice(0, 25) || 'Maze Shop';
  const cleanCity = String(params.city || 'Nairobi')
    .replace(/[^A-Za-z0-9 ._-]/g, '')
    .trim()
    .slice(0, 15) || 'Nairobi';
  const channelCode =
    params.shortcodeType === 'till' ? 'BG' : params.shortcodeType === 'paybill' ? 'PB' : 'SM';

  const merchantAcctInfo = [
    tlv('00', 'ke.go.cbk.qr'),
    tlv('01', channelCode),
    tlv('02', cleanCode),
    ...(cleanRef ? [tlv('03', cleanRef)] : []),
  ].join('');

  const additionalData = cleanRef ? tlv('62', tlv('01', cleanRef)) : '';
  const body = [
    tlv('00', '01'),
    tlv('01', cleanAmount > 0 ? '12' : '11'),
    tlv('28', merchantAcctInfo),
    tlv('52', '5411'),
    tlv('53', '404'),
    ...(cleanAmount > 0 ? [tlv('54', cleanAmount % 1 === 0 ? String(cleanAmount) : cleanAmount.toFixed(2))] : []),
    tlv('58', 'KE'),
    tlv('59', cleanName),
    tlv('60', cleanCity),
    additionalData,
  ].join('');

  const withCrcPrefix = `${body}6304`;
  return `${withCrcPrefix}${computeEmvCrc16Ccitt(withCrcPrefix)}`;
}

export function parseDarajaC2bWebhook(
  body: Record<string, unknown>,
  nowIso: string
): C2bPoolTransaction | null {
  const transId = String(body.TransID || body.trans_id || '').trim().toUpperCase().slice(0, 40);
  const amount = Math.round(Number(body.TransAmount ?? body.amount ?? 0) * 100) / 100;
  if (!transId || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  const shortCode = String(body.BusinessShortCode || body.short_code || '').trim().slice(0, 24);
  const billRef = String(body.BillRefNumber || body.bill_ref || '').trim().slice(0, 48) || undefined;
  const msisdn = String(body.MSISDN || body.msisdn || '').trim().slice(0, 48) || undefined;
  const payerName = [body.FirstName, body.MiddleName, body.LastName]
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, 60) || (typeof body.payer_name === 'string' ? body.payer_name.trim().slice(0, 60) : undefined);
  const transTime = String(body.TransTime || body.trans_time || '').trim().slice(0, 24) || undefined;

  return {
    trans_id: transId,
    short_code: shortCode,
    amount,
    ...(billRef ? { bill_ref: billRef } : {}),
    ...(payerName ? { payer_name: payerName } : {}),
    ...(msisdn ? { msisdn } : {}),
    ...(transTime ? { trans_time: transTime } : {}),
    status: 'UNCLAIMED',
    received_at: nowIso,
  };
}

export function buildStaticMpesaQrPayload(params: {
  shortcode: string;
  shortcodeType: DarajaShortcodeType;
  shopName?: string;
  amount?: number;
  reference?: string;
}): MerchantQrResult {
  const cleanCode = String(params.shortcode || '').trim();
  const cleanAmount = Math.max(0, Math.round(Number(params.amount || 0)));
  const cleanRef = String(params.reference || params.shopName || 'ShopPOS')
    .replace(/[^A-Za-z0-9._ -]/g, '')
    .trim()
    .slice(0, 20);

  const labelMap: Record<DarajaShortcodeType, string> = {
    till: 'Lipa na M-Pesa Buy Goods Till',
    paybill: 'Lipa na M-Pesa Paybill',
    pochi: 'Pochi la Biashara / Send Money',
  };

  const qrPayload = buildCbkKeQrPayload({
    shortcode: cleanCode,
    shortcodeType: params.shortcodeType,
    shopName: params.shopName,
    amount: cleanAmount,
    reference: cleanRef,
  });

  const instructions =
    params.shortcodeType === 'till'
      ? `M-Pesa -> Lipa na M-Pesa -> Buy Goods & Services -> Till ${cleanCode}${cleanAmount > 0 ? ` -> KES ${cleanAmount.toLocaleString()}` : ''} (CBK KE-QR Offline/Static — verify customer enters exact amount)`
      : params.shortcodeType === 'paybill'
        ? `M-Pesa -> Lipa na M-Pesa -> Paybill ${cleanCode} -> Account "${cleanRef || 'Shop'}"${cleanAmount > 0 ? ` -> KES ${cleanAmount.toLocaleString()}` : ''}`
        : `M-Pesa -> Pochi la Biashara / Send Money -> ${cleanCode}${cleanAmount > 0 ? ` -> KES ${cleanAmount.toLocaleString()}` : ''}`;

  return {
    mode: 'static',
    shortcode_type: params.shortcodeType,
    shortcode: cleanCode,
    amount: cleanAmount,
    reference: cleanRef,
    qr_payload: qrPayload,
    instructions: `${labelMap[params.shortcodeType]}: ${instructions}`,
  };
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

const tenantOAuthCache = new Map<string, CachedToken>();

function darajaBaseUrl(env: DarajaEnv): string {
  return env === 'production'
    ? 'https://api.safaricom.co.ke'
    : 'https://sandbox.safaricom.co.ke';
}

function tokenCacheKey(uid: string, env: DarajaEnv, consumerKey: string): string {
  const keyHash = bytesToB64(sha256(utf8ToBytes(`${uid}:${env}:${consumerKey}`))).slice(0, 24);
  return `${uid}:${env}:${keyHash}`;
}

export async function getTenantDarajaOAuthToken(params: {
  uid: string;
  env: DarajaEnv;
  consumerKey: string;
  consumerSecret: string;
}): Promise<string> {
  const cKey = tokenCacheKey(params.uid, params.env, params.consumerKey);
  const now = Date.now();
  const cached = tenantOAuthCache.get(cKey);
  if (cached && cached.expiresAtMs > now + 120_000) {
    return cached.accessToken;
  }

  const creds = utf8ToB64(`${params.consumerKey.trim()}:${params.consumerSecret.trim()}`);
  const resp = await fetch(
    `${darajaBaseUrl(params.env)}/oauth/v1/generate?grant_type=client_credentials`,
    {
      method: 'GET',
      headers: {
        Authorization: `Basic ${creds}`,
      },
    }
  );
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`Daraja OAuth failed (${resp.status}): ${text.slice(0, 140) || 'Check Consumer Key & Secret'}`);
  }
  const data = (await resp.json()) as { access_token?: string; expires_in?: string | number };
  if (!data.access_token) {
    throw new Error('Daraja OAuth did not return an access token');
  }
  const ttlSec = Math.max(300, Number(data.expires_in || 3599) || 3599);
  tenantOAuthCache.set(cKey, {
    accessToken: data.access_token,
    expiresAtMs: now + ttlSec * 1000,
  });
  return data.access_token;
}

export async function initiateTenantStkPush(params: {
  uid: string;
  env: DarajaEnv;
  shortcode: string;
  storeShortcode?: string;
  shortcodeType: DarajaShortcodeType;
  consumerKey: string;
  consumerSecret: string;
  passkey: string;
  phone: string;
  amount: number;
  callbackUrl: string;
  accountReference: string;
  transactionDesc: string;
}): Promise<{
  checkoutRequestId: string;
  merchantRequestId?: string;
  customerMessage?: string;
  responseCode?: string;
}> {
  const token = await getTenantDarajaOAuthToken({
    uid: params.uid,
    env: params.env,
    consumerKey: params.consumerKey,
    consumerSecret: params.consumerSecret,
  });
  const cleanShortcode = params.shortcode.trim();
  const cleanStoreShortcode = String(params.storeShortcode || '').trim();
  const isSandbox174379 = params.env === 'sandbox' && cleanShortcode === '174379';
  const primaryTxType: 'CustomerBuyGoodsOnline' | 'CustomerPayBillOnline' =
    isSandbox174379
      ? 'CustomerPayBillOnline'
      : params.shortcodeType === 'till'
        ? 'CustomerBuyGoodsOnline'
        : 'CustomerPayBillOnline';
  const amountInt = Math.max(1, Math.round(params.amount));

  const sendStk = async (txType: 'CustomerBuyGoodsOnline' | 'CustomerPayBillOnline') => {
    const businessShortCode =
      txType === 'CustomerBuyGoodsOnline' && cleanStoreShortcode
        ? cleanStoreShortcode
        : cleanShortcode;
    const timestamp = darajaTimestampNow();
    const password = buildDarajaPassword(businessShortCode, params.passkey, timestamp);
    const payload = {
      BusinessShortCode: businessShortCode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: txType,
      Amount: amountInt,
      PartyA: params.phone,
      PartyB: cleanShortcode,
      PhoneNumber: params.phone,
      CallBackURL: params.callbackUrl,
      AccountReference: params.accountReference.slice(0, 12) || 'MazePOS',
      TransactionDesc: params.transactionDesc.slice(0, 20) || 'POS Checkout',
    };

    const resp = await fetch(`${darajaBaseUrl(params.env)}/mpesa/stkpush/v1/processrequest`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      CheckoutRequestID?: string;
      MerchantRequestID?: string;
      ResponseCode?: string;
      CustomerMessage?: string;
      errorMessage?: string;
    };
    return { resp, data, businessShortCode, txType };
  };

  let attempt = await sendStk(primaryTxType);
  if (
    (!attempt.resp.ok || !attempt.data.CheckoutRequestID) &&
    params.env === 'sandbox' &&
    primaryTxType === 'CustomerBuyGoodsOnline' &&
    /invalid\s*transaction\s*type/i.test(attempt.data.errorMessage || '')
  ) {
    attempt = await sendStk('CustomerPayBillOnline');
  }

  if (!attempt.resp.ok || !attempt.data.CheckoutRequestID) {
    const rawMsg = attempt.data.errorMessage || attempt.data.CustomerMessage || '';
    if (/invalid\s*transaction\s*type/i.test(rawMsg)) {
      if (params.shortcodeType === 'pochi') {
        throw new Error(
          'Safaricom Daraja STK Push requires a Paybill or Buy Goods Store/Till shortcode. Use Scan-to-Pay QR for Pochi numbers.'
        );
      }
      throw new Error(
        `Safaricom rejected ${attempt.txType} for shortcode ${attempt.businessShortCode}. Check M-Pesa Daraja Setup: switch Channel Type between Paybill and Buy Goods (Till), or enter your Store / Head Office number if using a Buy Goods Till.`
      );
    }
    throw new Error(
      rawMsg || `Safaricom STK Push rejected (${attempt.resp.status})`
    );
  }
  return {
    checkoutRequestId: attempt.data.CheckoutRequestID,
    merchantRequestId: attempt.data.MerchantRequestID,
    customerMessage: attempt.data.CustomerMessage,
    responseCode: attempt.data.ResponseCode,
  };
}

export async function queryTenantStkStatus(params: {
  uid: string;
  env: DarajaEnv;
  shortcode: string;
  storeShortcode?: string;
  consumerKey: string;
  consumerSecret: string;
  passkey: string;
  checkoutRequestId: string;
}): Promise<{
  resultCode?: number;
  resultDesc?: string;
  pending: boolean;
}> {
  const token = await getTenantDarajaOAuthToken({
    uid: params.uid,
    env: params.env,
    consumerKey: params.consumerKey,
    consumerSecret: params.consumerSecret,
  });
  const businessShortCode =
    params.env === 'sandbox' && params.shortcode.trim() === '174379'
      ? '174379'
      : String(params.storeShortcode || '').trim() || params.shortcode.trim();
  const timestamp = darajaTimestampNow();
  const password = buildDarajaPassword(businessShortCode, params.passkey, timestamp);

  const resp = await fetch(`${darajaBaseUrl(params.env)}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: businessShortCode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: params.checkoutRequestId,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ResultCode?: string | number;
    ResultDesc?: string;
    errorCode?: string;
    errorMessage?: string;
  };
  if (data.ResultCode === undefined || data.ResultCode === null) {
    return { pending: true, resultDesc: data.errorMessage || 'Awaiting customer PIN' };
  }
  const code = Number(data.ResultCode);
  return {
    pending: false,
    resultCode: Number.isFinite(code) ? code : 1,
    resultDesc: data.ResultDesc,
  };
}

export async function generateTenantDynamicQr(params: {
  uid: string;
  env: DarajaEnv;
  shortcode: string;
  storeShortcode?: string;
  shortcodeType: DarajaShortcodeType;
  consumerKey?: string;
  consumerSecret?: string;
  shopName: string;
  amount: number;
  reference: string;
}): Promise<MerchantQrResult> {
  const fallback = buildStaticMpesaQrPayload({
    shortcode: params.shortcode,
    shortcodeType: params.shortcodeType,
    shopName: params.shopName,
    amount: params.amount,
    reference: params.reference,
  });
  if (!params.consumerKey || !params.consumerSecret || !params.shortcode) {
    return fallback;
  }

  try {
    const token = await getTenantDarajaOAuthToken({
      uid: params.uid,
      env: params.env,
      consumerKey: params.consumerKey,
      consumerSecret: params.consumerSecret,
    });
    const trxCode =
      params.shortcodeType === 'till' ? 'BG' : params.shortcodeType === 'paybill' ? 'PB' : 'SM';
    const cpi =
      params.shortcodeType === 'till' && String(params.storeShortcode || '').trim()
        ? String(params.storeShortcode).trim()
        : params.shortcode.trim();
    const resp = await fetch(`${darajaBaseUrl(params.env)}/mpesa/qrcode/v1/generate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        MerchantName: (params.shopName || 'Maze Shop').slice(0, 32),
        RefNo: (params.reference || 'POS').slice(0, 20),
        Amount: Math.max(1, Math.round(params.amount || 1)),
        TrxCode: trxCode,
        CPI: cpi,
        Size: '300',
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      QRCode?: string;
      ResponseCode?: string;
    };
    if (resp.ok && data.QRCode) {
      const cleanB64 = data.QRCode.replace(/^data:image\/[^;]+;base64,/, '');
      return {
        ...fallback,
        mode: 'dynamic',
        qr_code_base64: cleanB64,
        instructions: `Safaricom Dynamic M-Pesa QR (${trxCode} · ${cpi}): Pre-filled KES ${Math.max(1, Math.round(params.amount || 1)).toLocaleString()}`,
      };
    }
    return fallback;
  } catch {
    return fallback;
  }
}
