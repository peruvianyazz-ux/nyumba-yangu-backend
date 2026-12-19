import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToUtf8, managedNonce, randomBytes, utf8ToBytes } from '@noble/ciphers/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { isPrivateOrDisallowedHost } from './cardEcr.ts';
import {
  buildKraQrVerificationUrl,
  normalizeKraTaxType,
} from './etims.ts';
import type {
  BankSettlementStatus,
  BankTransferRail,
  CategoryTaxRule,
  EtimsReceiptMetadata,
  EtimsVendorConfig,
  SaleCaptureMode,
  SalePaymentMethod,
  ScheduledTaxRule,
  VendorSale,
} from './types.ts';
import { SecuritySecretError } from './runtimeEnv.ts';

export interface EtimsCryptoOptions {
  requireExplicitKek?: boolean;
}

const CIPHER = managedNonce(xchacha20poly1305);
let ephemeralProcessKek: Uint8Array | null = null;

function resolveKekBytes(secret?: string, opts?: EtimsCryptoOptions): Uint8Array {
  const clean = String(secret || '').trim();
  if (clean.length > 0) {
    return sha256(utf8ToBytes(`maze_etims_kek_v1:${clean}`));
  }
  if (opts?.requireExplicitKek) {
    throw new SecuritySecretError('ETIMS_KEK_SECRET');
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

export function encryptEtimsCmcKey(
  plainCmcKey: string,
  kekSecret?: string,
  opts?: EtimsCryptoOptions
): string {
  const clean = String(plainCmcKey || '').trim();
  if (!clean) return '';
  const kek = resolveKekBytes(kekSecret, opts);
  const sealed = CIPHER(kek).encrypt(utf8ToBytes(clean));
  return `etims_v1:${bytesToB64(sealed)}`;
}

export function decryptEtimsCmcKey(
  storedCiphertext?: string | null,
  kekSecret?: string,
  opts?: EtimsCryptoOptions
): string | null {
  const raw = String(storedCiphertext || '').trim();
  if (!raw || !raw.startsWith('etims_v1:')) return null;
  const kek = resolveKekBytes(kekSecret, opts);
  try {
    const bytes = b64ToBytes(raw.slice('etims_v1:'.length));
    const plain = CIPHER(kek).decrypt(bytes);
    return bytesToUtf8(plain);
  } catch {
    return null;
  }
}

export function maskEtimsCmcKey(plainOrMasked?: string | null): string | undefined {
  const clean = String(plainOrMasked || '').trim();
  if (!clean) return undefined;
  if (clean.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, Math.max(4, clean.length - 4)))}${clean.slice(-4)}`;
}

export function sanitizeSalePaymentMethod(raw: unknown, fallback: SalePaymentMethod = 'cash'): SalePaymentMethod {
  switch (raw) {
    case 'cash':
    case 'mpesa':
    case 'card':
    case 'wallet_qr':
    case 'bank_transfer':
    case 'credit':
    case 'split':
      return raw;
    default:
      return fallback;
  }
}

export function sanitizeCaptureMode(raw: unknown, fallback: SaleCaptureMode = 'MANUAL'): SaleCaptureMode {
  switch (raw) {
    case 'MANUAL':
    case 'DARAJA_AUTO':
    case 'ECR_CLOUD':
    case 'ECR_LOCAL':
    case 'OFFLINE_MANUAL':
      return raw;
    default:
      return fallback;
  }
}

export function sanitizeBankTransferRail(raw: unknown): BankTransferRail | undefined {
  switch (raw) {
    case 'PesaLink':
    case 'EFT':
    case 'RTGS':
    case 'Internal Transfer':
      return raw;
    default:
      return undefined;
  }
}

export function sanitizeBankSettlementStatus(raw: unknown): BankSettlementStatus | undefined {
  if (raw === 'verified' || raw === 'pending_clearance') return raw;
  return undefined;
}

export type PaymentReferenceIndex = Map<string, VendorSale[]>;

export function buildPaymentReferenceIndex(sales: VendorSale[]): PaymentReferenceIndex {
  const index: PaymentReferenceIndex = new Map();
  for (const sale of sales) {
    if (sale.rcpt_ty_cd === 'R') continue;
    const refs = new Set(
      [sale.payment_reference, sale.c2b_trans_id]
        .map((value) => String(value || '').trim().toUpperCase())
        .filter((value) => value.length >= 3)
    );
    for (const ref of refs) {
      const matches = index.get(ref) || [];
      matches.push(sale);
      index.set(ref, matches);
    }
  }
  return index;
}

export function findDuplicatePaymentReference(
  sales: VendorSale[],
  paymentReference: string | undefined,
  excludeReceiptId: string,
  paymentMethod?: SalePaymentMethod,
  paymentReferenceIndex?: ReadonlyMap<string, VendorSale[]>
): VendorSale | undefined {
  const norm = String(paymentReference || '').trim().toUpperCase();
  if (norm.length < 3) return undefined;
  const candidates = paymentReferenceIndex ? paymentReferenceIndex.get(norm) || [] : sales;
  return candidates.find((s) => {
    if (s.rcpt_ty_cd === 'R') return false;
    const rcptKey = s.receipt_id || s.id;
    if (rcptKey === excludeReceiptId) return false;
    const existingRef = String(s.payment_reference || '').trim().toUpperCase();
    const existingC2b = String(s.c2b_trans_id || '').trim().toUpperCase();
    const matched = existingRef === norm || (existingC2b.length >= 3 && existingC2b === norm);
    if (!matched) return false;
    if (!paymentMethod) return true;
    const existingPm = s.payment_method || 'cash';
    if (paymentMethod === 'split' || existingPm === 'split') return true;
    return existingPm === paymentMethod;
  });
}

export function sanitizeCategoryTaxRules(
  raw: unknown
): Record<string, CategoryTaxRule> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, CategoryTaxRule> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>).slice(0, 80)) {
    if (!val || typeof val !== 'object') continue;
    const rec = val as Record<string, unknown>;
    const cat = String(rec.category || key || '').trim().slice(0, 60);
    if (!cat) continue;
    const itemCls = String(rec.item_cls_cd || '').trim().slice(0, 12) || undefined;
    const note = String(rec.note || '').trim().slice(0, 140) || undefined;
    const updated = String(rec.updated || '').trim().slice(0, 32) || undefined;
    out[cat] = {
      category: cat,
      tax_ty_cd: normalizeKraTaxType(rec.tax_ty_cd, 'B'),
      ...(itemCls ? { item_cls_cd: itemCls } : {}),
      ...(note ? { note } : {}),
      ...(updated ? { updated } : {}),
    };
  }
  return out;
}

export function sanitizeScheduledTaxRules(raw: unknown): ScheduledTaxRule[] {
  if (!Array.isArray(raw)) return [];
  const out: ScheduledTaxRule[] = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, 40)) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const effective = String(rec.effective_from || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effective)) continue;
    const name = String(rec.name || '').trim().slice(0, 80);
    if (!name) continue;
    const id = String(rec.id || '').trim().slice(0, 48) || `sch_${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const category = String(rec.category || '').trim().slice(0, 60) || undefined;
    out.push({
      id,
      name,
      ...(category ? { category } : {}),
      tax_ty_cd: normalizeKraTaxType(rec.tax_ty_cd, 'B'),
      effective_from: effective,
      active: rec.active !== false,
    });
  }
  return out;
}

export function sanitizePublicEtimsConfig(
  stored: Partial<EtimsVendorConfig> | null | undefined,
  hasEncryptedCmc: boolean,
  maskedCmc?: string
): EtimsVendorConfig {
  const mode =
    stored?.mode === 'oscu' || stored?.mode === 'vscu' ? stored.mode : 'disabled';
  const taxRegime =
    stored?.tax_regime === 'turnover_tax' || stored?.tax_regime === 'non_vat'
      ? stored.tax_regime
      : 'vat_registered';
  const env = stored?.env === 'production' ? 'production' : 'sandbox';
  const categoryTaxRules = sanitizeCategoryTaxRules(stored?.category_tax_rules);
  const scheduledTaxRules = sanitizeScheduledTaxRules(stored?.scheduled_tax_rules);
  return {
    mode,
    tax_regime: taxRegime,
    tin: String(stored?.tin || '').trim().toUpperCase().slice(0, 20),
    bhf_id: String(stored?.bhf_id || '00').trim().padStart(2, '0').slice(0, 4),
    dvc_srl_no: String(stored?.dvc_srl_no || '').trim().slice(0, 60),
    env,
    has_cmc_key: Boolean(hasEncryptedCmc || stored?.has_cmc_key),
    ...(maskedCmc || stored?.cmc_key_masked
      ? { cmc_key_masked: maskedCmc || stored?.cmc_key_masked }
      : {}),
    vscu_endpoint_url:
      String(stored?.vscu_endpoint_url || 'http://127.0.0.1:8088').trim().slice(0, 160),
    default_tax_ty_cd: normalizeKraTaxType(stored?.default_tax_ty_cd, 'B'),
    prices_tax_inclusive: stored?.prices_tax_inclusive !== false,
    catering_or_levy_pct: Math.max(0, Math.min(25, Number(stored?.catering_or_levy_pct || 0) || 0)),
    auto_fiscalize_pos: stored?.auto_fiscalize_pos !== false,
    last_invc_no: Math.max(0, Math.round(Number(stored?.last_invc_no || 0) || 0)),
    last_synced_at: stored?.last_synced_at || null,
    category_tax_rules: categoryTaxRules,
    scheduled_tax_rules: scheduledTaxRules,
  };
}

export interface OscuTransmitResult {
  fiscalized: boolean;
  metadata: EtimsReceiptMetadata;
  errorMessage?: string;
}

export async function transmitOscuSalesReceipt(opts: {
  baseUrlOverride?: string;
  env: 'sandbox' | 'production';
  tin: string;
  bhfId: string;
  cmcKey: string | null;
  receiptId?: string;
  receiptNo?: string;
  invcNo: number;
  orgInvcNo?: number;
  rcptTyCd: 'S' | 'R';
  payload: Record<string, unknown>;
  nowIso: string;
}): Promise<OscuTransmitResult> {
  const baseMeta: EtimsReceiptMetadata = {
    ...(opts.receiptId ? { receipt_id: opts.receiptId } : {}),
    ...(opts.receiptNo ? { receipt_no: opts.receiptNo } : {}),
    mode: 'oscu',
    status: 'pending_oscu',
    queued_offline: true,
    tin: opts.tin,
    bhf_id: opts.bhfId,
    invc_no: opts.invcNo,
    ...(opts.orgInvcNo ? { org_invc_no: opts.orgInvcNo } : {}),
    rcpt_ty_cd: opts.rcptTyCd,
  };

  if (!opts.cmcKey) {
    const msg = 'KRA OSCU Communication Key (cmcKey) is not configured — queued locally.';
    return {
      fiscalized: false,
      metadata: {
        ...baseMeta,
        error_message: msg,
      },
      errorMessage: msg,
    };
  }

  const defaultBase =
    opts.env === 'production'
      ? 'https://etims-api.kra.go.ke/etims-api'
      : 'https://etims-api-sbx.kra.go.ke/etims-api';
  const rawBase = String(opts.baseUrlOverride || defaultBase).trim().replace(/\/+$/, '');

  // Security guard: allow only HTTPS KRA eTIMS endpoints or explicitly configured HTTPS base URLs
  let endpointUrl = `${rawBase}/saveTrnsSalesOsdc`;
  try {
    const parsed = new URL(endpointUrl);
    if (parsed.protocol !== 'https:') {
      return {
        fiscalized: false,
        metadata: {
          ...baseMeta,
          status: 'failed',
          error_message: 'OSCU endpoint must use HTTPS.',
        },
        errorMessage: 'OSCU endpoint must use HTTPS.',
      };
    }
    if (opts.baseUrlOverride && isPrivateOrDisallowedHost(parsed.hostname)) {
      return {
        fiscalized: false,
        metadata: {
          ...baseMeta,
          status: 'failed',
          error_message: 'OSCU endpoint cannot target private or loopback addresses.',
        },
        errorMessage: 'OSCU endpoint cannot target private or loopback addresses.',
      };
    }
    endpointUrl = parsed.toString();
  } catch {
    return {
      fiscalized: false,
      metadata: {
        ...baseMeta,
        status: 'failed',
        error_message: 'Invalid KRA OSCU endpoint URL.',
      },
      errorMessage: 'Invalid KRA OSCU endpoint URL.',
    };
  }

  try {
    const resp = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        tin: opts.tin,
        bhfId: opts.bhfId,
        cmcKey: opts.cmcKey,
      },
      body: JSON.stringify(opts.payload),
      signal: AbortSignal.timeout(8000),
    });

    const text = await resp.text();
    let parsed: {
      resultCd?: string;
      resultMsg?: string;
      data?: {
        curRcptNo?: number | string;
        totRcptNo?: number | string;
        intrlData?: string;
        rcptSign?: string;
        sdcDateTime?: string;
        sdcId?: string;
        mrcNo?: string;
      };
    } = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      const msg = `KRA OSCU HTTP ${resp.status} non-JSON response — queued for retry`;
      return {
        fiscalized: false,
        metadata: { ...baseMeta, error_message: msg },
        errorMessage: msg,
      };
    }

    if (resp.ok && parsed.resultCd === '000' && parsed.data) {
      const d = parsed.data;
      const rcptSign = String(d.rcptSign || '').trim();
      const sdcId = String(d.sdcId || '').trim();
      const cuInvcNo = sdcId && d.curRcptNo ? `${sdcId}/${d.curRcptNo}` : String(d.curRcptNo || opts.invcNo);
      const qrUrl = rcptSign
        ? buildKraQrVerificationUrl(opts.tin, opts.bhfId, rcptSign, opts.env)
        : undefined;
      return {
        fiscalized: true,
        metadata: {
          ...baseMeta,
          status: opts.rcptTyCd === 'R' ? 'credit_note' : 'fiscalized',
          queued_offline: false,
          cur_rcpt_no: d.curRcptNo !== undefined ? Number(d.curRcptNo) : undefined,
          tot_rcpt_no: d.totRcptNo !== undefined ? Number(d.totRcptNo) : undefined,
          cu_invc_no: cuInvcNo,
          ...(sdcId ? { sdc_id: sdcId } : {}),
          ...(d.mrcNo ? { mrc_no: String(d.mrcNo) } : {}),
          intrl_data: d.intrlData || undefined,
          rcpt_sign: rcptSign || undefined,
          sdc_date_time: d.sdcDateTime || undefined,
          qr_url: qrUrl,
          fiscalized_at: opts.nowIso,
          error_message: undefined,
        },
      };
    }

    const msg = parsed.resultMsg
      ? `KRA eTIMS (${parsed.resultCd || resp.status}): ${parsed.resultMsg}`
      : `KRA eTIMS HTTP ${resp.status}`;
    return {
      fiscalized: false,
      metadata: { ...baseMeta, status: 'failed', error_message: msg },
      errorMessage: msg,
    };
  } catch (err) {
    const msg = `KRA OSCU network unreachable (${err instanceof Error ? err.message : 'timeout'}) — queued offline`;
    return {
      fiscalized: false,
      metadata: { ...baseMeta, error_message: msg },
      errorMessage: msg,
    };
  }
}

export interface OscuInitDeviceResult {
  ok: boolean;
  cmcKey?: string;
  sdcId?: string;
  mrcNo?: string;
  dvcId?: string;
  resultCd?: string;
  message: string;
}

export async function initOscuDeviceInfo(opts: {
  baseUrlOverride?: string;
  env: 'sandbox' | 'production';
  tin: string;
  bhfId: string;
  dvcSrlNo: string;
}): Promise<OscuInitDeviceResult> {
  const tin = String(opts.tin || '').trim().toUpperCase();
  const bhfId = String(opts.bhfId || '00').trim().padStart(2, '0');
  const dvcSrlNo = String(opts.dvcSrlNo || '').trim();
  if (!tin || !dvcSrlNo) {
    return { ok: false, message: 'KRA PIN (TIN) and Device Serial Number are required to initialize OSCU.' };
  }

  const defaultBase =
    opts.env === 'production'
      ? 'https://etims-api.kra.go.ke/etims-api'
      : 'https://etims-api-sbx.kra.go.ke/etims-api';
  const rawBase = String(opts.baseUrlOverride || defaultBase).trim().replace(/\/+$/, '');
  const endpointUrl = `${rawBase}/selectInitOsdcInfo`;

  try {
    const parsedUrl = new URL(endpointUrl);
    if (parsedUrl.protocol !== 'https:') {
      return { ok: false, message: 'KRA OSCU endpoint must use HTTPS.' };
    }
    if (opts.baseUrlOverride && isPrivateOrDisallowedHost(parsedUrl.hostname)) {
      return { ok: false, message: 'OSCU endpoint cannot target private or loopback addresses.' };
    }
  } catch {
    return { ok: false, message: 'Invalid KRA OSCU endpoint URL.' };
  }

  try {
    const resp = await fetch(endpointUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tin, bhfId, dvcSrlNo }),
      signal: AbortSignal.timeout(10000),
    });
    const text = await resp.text();
    let parsed: {
      resultCd?: string;
      resultMsg?: string;
      data?: {
        info?: {
          cmcKey?: string;
          sdcId?: string;
          mrcNo?: string;
          dvcId?: string;
        };
        cmcKey?: string;
        sdcId?: string;
        mrcNo?: string;
        dvcId?: string;
      };
    } = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, message: `KRA OSCU returned HTTP ${resp.status} non-JSON response.` };
    }

    const info = parsed.data?.info || parsed.data;
    const cmcKey = String(info?.cmcKey || '').trim();
    if (resp.ok && parsed.resultCd === '000' && cmcKey) {
      return {
        ok: true,
        cmcKey,
        sdcId: info?.sdcId ? String(info.sdcId).trim() : undefined,
        mrcNo: info?.mrcNo ? String(info.mrcNo).trim() : undefined,
        dvcId: info?.dvcId ? String(info.dvcId).trim() : undefined,
        resultCd: parsed.resultCd,
        message: 'KRA OSCU Device initialized and encrypted cmcKey stored.',
      };
    }

    return {
      ok: false,
      resultCd: parsed.resultCd,
      message: parsed.resultMsg
        ? `KRA OSCU (${parsed.resultCd || resp.status}): ${parsed.resultMsg}`
        : `KRA OSCU initialization failed (HTTP ${resp.status}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `KRA OSCU initialization unreachable (${err instanceof Error ? err.message : 'network error'}).`,
    };
  }
}

export async function testOscuConnection(opts: {
  baseUrlOverride?: string;
  env: 'sandbox' | 'production';
  tin: string;
  bhfId: string;
  cmcKey: string | null;
}): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const started = Date.now();
  if (!opts.cmcKey) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: 'Device not initialized yet — click "Initialize Device & Fetch cmcKey" first.',
    };
  }
  const defaultBase =
    opts.env === 'production'
      ? 'https://etims-api.kra.go.ke/etims-api'
      : 'https://etims-api-sbx.kra.go.ke/etims-api';
  const rawBase = String(opts.baseUrlOverride || defaultBase).trim().replace(/\/+$/, '');
  const endpointUrl = `${rawBase}/selectCodeList`;
  try {
    const parsedUrl = new URL(endpointUrl);
    if (parsedUrl.protocol !== 'https:' || (opts.baseUrlOverride && isPrivateOrDisallowedHost(parsedUrl.hostname))) {
      return { ok: false, latencyMs: Date.now() - started, message: 'Invalid KRA OSCU endpoint URL.' };
    }
    const resp = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        tin: opts.tin,
        bhfId: opts.bhfId,
        cmcKey: opts.cmcKey,
      },
      body: JSON.stringify({ tin: opts.tin, bhfId: opts.bhfId, lastReqDt: '20240101000000' }),
      signal: AbortSignal.timeout(7000),
    });
    const latencyMs = Date.now() - started;
    const text = await resp.text();
    let body: { resultCd?: string; resultMsg?: string } = {};
    try {
      body = JSON.parse(text);
    } catch {
      return { ok: false, latencyMs, message: `KRA OSCU HTTP ${resp.status} non-JSON response.` };
    }
    if (resp.ok && (body.resultCd === '000' || body.resultCd === '001')) {
      return {
        ok: true,
        latencyMs,
        message: `Connected to KRA ${opts.env.toUpperCase()} OSCU (${latencyMs} ms · ${body.resultMsg || 'OK'}).`,
      };
    }
    return {
      ok: false,
      latencyMs,
      message: body.resultMsg
        ? `KRA OSCU (${body.resultCd || resp.status}): ${body.resultMsg}`
        : `KRA OSCU responded HTTP ${resp.status}.`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: `KRA OSCU unreachable (${err instanceof Error ? err.message : 'timeout'}).`,
    };
  }
}

