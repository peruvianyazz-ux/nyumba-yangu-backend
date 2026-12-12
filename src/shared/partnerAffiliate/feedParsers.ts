import type {
  ParsedConversionReportRow,
  ParsedPartnerFeedItem,
  PartnerFeedParseResult,
  PartnerListingType,
  PartnerStockFreshnessAssessment,
} from './types.ts';

export const MAX_FEED_PAYLOAD_BYTES = 512 * 1024;
export const DEFAULT_FEED_MAX_ROWS = 150;

export class PartnerFeedValidationError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'PartnerFeedValidationError';
    this.status = status;
    this.code = code;
  }
}

function isBlockedPrivateHostname(hostnameRaw: string): boolean {
  const host = hostnameRaw.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }
  if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

/**
 * SSRF-safe external HTTP(S) URL validator for partner feeds, images, and deep-link bases.
 */
export function validateSafeExternalUrl(
  raw: string | null | undefined,
  opts?: { requireHttps?: boolean; maxLen?: number }
): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const maxLen = opts?.maxLen ?? 512;
  try {
    const url = new URL(trimmed);
    if (url.username || url.password) return null;
    const proto = url.protocol.toLowerCase();
    if (opts?.requireHttps) {
      if (proto !== 'https:') return null;
    } else if (proto !== 'https:' && proto !== 'http:') {
      return null;
    }
    if (isBlockedPrivateHostname(url.hostname)) return null;
    const normalized = url.toString();
    return normalized.length <= maxLen ? normalized : null;
  } catch {
    return null;
  }
}

export function parseKesToMinor(raw: unknown): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0;
    return Math.max(0, Math.round(raw * 100));
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[^0-9.-]/g, '').trim();
    if (!cleaned) return 0;
    const num = Number(cleaned);
    if (!Number.isFinite(num)) return 0;
    return Math.max(0, Math.round(num * 100));
  }
  return 0;
}

export function parseExplicitMinor(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(String(raw).replace(/[^0-9.-]/g, '').trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function parseNullableNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(String(raw).replace(/[^0-9.-]/g, '').trim());
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.round(num * 1000) / 1000);
}

function normalizeHeaderKey(key: string): string {
  return String(key || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function pickField(row: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') {
      return row[k];
    }
  }
  return undefined;
}

function normalizeFeedItemRecord(
  rawObj: Record<string, unknown>,
  idx: number
): { item: ParsedPartnerFeedItem | null; error?: string } {
  const rec: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    rec[normalizeHeaderKey(k)] = v;
  }

  const externalItemId = String(
    pickField(rec, ['external_item_id', 'sku', 'sku_id', 'item_id', 'product_id', 'id']) ?? ''
  )
    .trim()
    .slice(0, 96);
  const title = String(
    pickField(rec, ['title', 'name', 'product_name', 'description', 'product']) ?? ''
  )
    .trim()
    .slice(0, 200);
  if (!externalItemId || !title) {
    return {
      item: null,
      error: `Row ${idx + 1}: missing required external_item_id/sku or title/name.`,
    };
  }

  const rawUrl = String(
    pickField(rec, ['external_url', 'url', 'link', 'product_url', 'offer_url']) ?? ''
  ).trim();
  const cleanExternalUrl = validateSafeExternalUrl(rawUrl);
  if (!cleanExternalUrl) {
    return {
      item: null,
      error: `Row ${idx + 1} (${externalItemId}): invalid or blocked external_url.`,
    };
  }

  const explicitPriceMinor = parseExplicitMinor(pickField(rec, ['price_minor', 'unit_price_minor']));
  const priceMinor =
    explicitPriceMinor !== null
      ? explicitPriceMinor
      : parseKesToMinor(pickField(rec, ['price', 'price_kes', 'unit_price', 'amount']));

  const explicitPromoMinor = parseExplicitMinor(pickField(rec, ['promo_price_minor', 'sale_price_minor']));
  let promoMinor =
    explicitPromoMinor !== null
      ? explicitPromoMinor
      : rec.promo_price !== undefined || rec.sale_price !== undefined || rec.promo_price_kes !== undefined
        ? parseKesToMinor(pickField(rec, ['promo_price', 'sale_price', 'promo_price_kes']))
        : null;
  if (promoMinor !== null && (promoMinor <= 0 || promoMinor >= priceMinor)) {
    promoMinor = null;
  }

  const rawImg = pickField(rec, ['image_source_url', 'image_url', 'image', 'img', 'thumbnail']);
  const cleanImageUrl = rawImg ? validateSafeExternalUrl(String(rawImg)) : null;

  const stockRaw = pickField(rec, ['reported_stock_qty', 'stock_qty', 'stock', 'qty', 'quantity', 'available_qty']);
  let reportedStockQty = parseNullableNumber(stockRaw);
  const availStr = String(pickField(rec, ['availability', 'status', 'stock_status']) ?? '')
    .trim()
    .toUpperCase();
  if (reportedStockQty === null && availStr) {
    if (availStr === 'OUT_OF_STOCK' || availStr === 'OOS' || availStr === 'UNAVAILABLE') {
      reportedStockQty = 0;
    }
  }

  let status: ParsedPartnerFeedItem['status'] = 'ACTIVE';
  if (availStr === 'PAUSED' || availStr === 'INACTIVE') {
    status = 'PAUSED';
  } else if (availStr === 'OUT_OF_STOCK' || availStr === 'OOS' || (reportedStockQty !== null && reportedStockQty <= 0)) {
    status = 'OUT_OF_STOCK';
  }

  const gtinRaw = pickField(rec, ['gtin', 'barcode', 'ean', 'upc']);
  const brandRaw = pickField(rec, ['brand', 'manufacturer']);
  const categoryRaw = pickField(rec, ['category', 'department', 'product_type']);
  const unitRaw = pickField(rec, ['unit', 'uom', 'pack_size']);
  const currencyRaw = pickField(rec, ['currency', 'currency_code']);

  return {
    item: {
      external_item_id: externalItemId,
      gtin: gtinRaw ? String(gtinRaw).trim().slice(0, 32) : null,
      title,
      brand: brandRaw ? String(brandRaw).trim().slice(0, 80) : null,
      category: categoryRaw ? String(categoryRaw).trim().slice(0, 80) : 'General',
      unit: unitRaw ? String(unitRaw).trim().slice(0, 32) : 'unit',
      price_minor: priceMinor,
      promo_price_minor: promoMinor,
      currency: currencyRaw ? String(currencyRaw).trim().toUpperCase().slice(0, 8) : 'KES',
      reported_stock_qty: reportedStockQty,
      external_url: cleanExternalUrl,
      image_source_url: cleanImageUrl,
      status,
    },
  };
}

export function parseCsvRows(rawCsv: string, maxRows = DEFAULT_FEED_MAX_ROWS): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const text = String(rawCsv || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows + 1) break;
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= maxRows + 1) break;
    } else {
      cell += ch;
    }
  }

  if (rows.length < maxRows + 1 && (cell.length > 0 || row.length > 0)) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function parseXmlObjectsBounded(rawXml: string, maxRows = DEFAULT_FEED_MAX_ROWS): Record<string, unknown>[] {
  const xml = String(rawXml || '');
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(xml)) {
    throw new PartnerFeedValidationError(
      400,
      'UNSAFE_XML_FEED',
      'XML feeds containing DOCTYPE or ENTITY declarations are rejected.'
    );
  }

  const itemBlockRegex = /<(item|product|offer|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  const tagRegex = /<([a-zA-Z0-9_:-]+)(?:\s+[^>]*)?>([\s\S]*?)<\/\1>/g;
  const objects: Record<string, unknown>[] = [];

  let match: RegExpExecArray | null;
  while ((match = itemBlockRegex.exec(xml)) !== null) {
    if (objects.length >= maxRows) break;
    const inner = match[2];
    const obj: Record<string, unknown> = {};
    let tagMatch: RegExpExecArray | null;
    tagRegex.lastIndex = 0;
    while ((tagMatch = tagRegex.exec(inner)) !== null) {
      const rawTag = tagMatch[1].includes(':') ? tagMatch[1].split(':').pop()! : tagMatch[1];
      const val = decodeXmlEntities(tagMatch[2]);
      if (rawTag && !(rawTag in obj)) {
        obj[rawTag] = val;
      }
    }
    if (Object.keys(obj).length > 0) {
      objects.push(obj);
    }
  }
  return objects;
}

export function parsePartnerCatalogFeed(
  format: 'CSV' | 'JSON' | 'XML',
  rawText: string,
  opts?: { maxRows?: number }
): PartnerFeedParseResult {
  const payload = String(rawText || '').trim();
  if (!payload) {
    throw new PartnerFeedValidationError(400, 'EMPTY_FEED', 'Feed payload is empty.');
  }
  if (new TextEncoder().encode(payload).byteLength > MAX_FEED_PAYLOAD_BYTES) {
    throw new PartnerFeedValidationError(
      413,
      'FEED_TOO_LARGE',
      `Feed exceeds maximum allowed ${MAX_FEED_PAYLOAD_BYTES / 1024}KB per bounded batch.`
    );
  }

  const maxRows = Math.max(1, Math.min(200, Math.trunc(opts?.maxRows ?? DEFAULT_FEED_MAX_ROWS)));
  let rawObjects: Record<string, unknown>[] = [];

  if (format === 'CSV') {
    const grid = parseCsvRows(payload, maxRows);
    if (grid.length < 2) {
      throw new PartnerFeedValidationError(400, 'INVALID_CSV_FEED', 'CSV feed must include headers and at least 1 row.');
    }
    const headers = grid[0].map(normalizeHeaderKey);
    for (let r = 1; r < grid.length && rawObjects.length < maxRows; r += 1) {
      const cells = grid[r];
      const obj: Record<string, unknown> = {};
      for (let c = 0; c < headers.length; c += 1) {
        if (headers[c]) obj[headers[c]] = cells[c] ?? '';
      }
      rawObjects.push(obj);
    }
  } else if (format === 'JSON') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      throw new PartnerFeedValidationError(400, 'INVALID_JSON_FEED', 'JSON catalogue feed is malformed.');
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? ((parsed as Record<string, unknown>).items ||
            (parsed as Record<string, unknown>).products ||
            (parsed as Record<string, unknown>).offers ||
            (parsed as Record<string, unknown>).data)
        : null;
    if (!Array.isArray(list)) {
      throw new PartnerFeedValidationError(
        400,
        'INVALID_JSON_FEED',
        'JSON feed must be an array or object containing items/products/offers/data array.'
      );
    }
    rawObjects = list
      .slice(0, maxRows)
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && !Array.isArray(x)));
  } else if (format === 'XML') {
    rawObjects = parseXmlObjectsBounded(payload, maxRows);
    if (rawObjects.length === 0) {
      throw new PartnerFeedValidationError(
        400,
        'INVALID_XML_FEED',
        'XML feed must contain <item>, <product>, <offer>, or <entry> elements.'
      );
    }
  } else {
    throw new PartnerFeedValidationError(400, 'UNSUPPORTED_FEED_FORMAT', `Unsupported feed format: ${format}`);
  }

  const items: ParsedPartnerFeedItem[] = [];
  const errors: string[] = [];
  let skipped = 0;

  for (let i = 0; i < rawObjects.length; i += 1) {
    const res = normalizeFeedItemRecord(rawObjects[i], i);
    if (res.item) {
      items.push(res.item);
    } else {
      skipped += 1;
      if (res.error && errors.length < 20) errors.push(res.error);
    }
  }

  return {
    format,
    items,
    total_parsed: rawObjects.length,
    skipped_rows: skipped,
    errors,
  };
}

function normalizeConversionReportStatus(raw: unknown): ParsedConversionReportRow['status'] {
  const s = String(raw || 'APPROVED').trim().toUpperCase();
  if (s === 'CANCELLED' || s === 'CANCELED' || s === 'VOID') return 'CANCELLED';
  if (s === 'RETURNED' || s === 'REFUNDED' || s === 'REVERSED') return 'RETURNED';
  if (s === 'PENDING') return 'PENDING';
  return 'APPROVED';
}

export function parsePartnerConversionReport(
  format: 'CSV' | 'JSON',
  rawText: string,
  opts?: { maxRows?: number }
): { rows: ParsedConversionReportRow[]; skipped: number; errors: string[] } {
  const payload = String(rawText || '').trim();
  if (!payload) {
    throw new PartnerFeedValidationError(400, 'EMPTY_REPORT', 'Report payload is empty.');
  }
  if (new TextEncoder().encode(payload).byteLength > MAX_FEED_PAYLOAD_BYTES) {
    throw new PartnerFeedValidationError(413, 'REPORT_TOO_LARGE', 'Report payload exceeds 512KB limit.');
  }

  const maxRows = Math.max(1, Math.min(200, Math.trunc(opts?.maxRows ?? 100)));
  let rawObjects: Record<string, unknown>[] = [];

  if (format === 'CSV') {
    const grid = parseCsvRows(payload, maxRows);
    if (grid.length < 2) {
      throw new PartnerFeedValidationError(400, 'INVALID_CSV_REPORT', 'CSV report requires headers and at least 1 row.');
    }
    const headers = grid[0].map(normalizeHeaderKey);
    for (let r = 1; r < grid.length && rawObjects.length < maxRows; r += 1) {
      const obj: Record<string, unknown> = {};
      for (let c = 0; c < headers.length; c += 1) {
        if (headers[c]) obj[headers[c]] = grid[r][c] ?? '';
      }
      rawObjects.push(obj);
    }
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      throw new PartnerFeedValidationError(400, 'INVALID_JSON_REPORT', 'JSON report is malformed.');
    }
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? ((parsed as Record<string, unknown>).conversions ||
            (parsed as Record<string, unknown>).lines ||
            (parsed as Record<string, unknown>).rows ||
            (parsed as Record<string, unknown>).data)
        : null;
    if (!Array.isArray(list)) {
      throw new PartnerFeedValidationError(400, 'INVALID_JSON_REPORT', 'JSON report must be an array or { conversions/lines/rows/data: [...] }.');
    }
    rawObjects = list
      .slice(0, maxRows)
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && !Array.isArray(x)));
  }

  const rows: ParsedConversionReportRow[] = [];
  const errors: string[] = [];
  let skipped = 0;

  for (let i = 0; i < rawObjects.length; i += 1) {
    const rec: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawObjects[i])) {
      rec[normalizeHeaderKey(k)] = v;
    }

    const orderId = String(
      pickField(rec, ['external_order_id', 'order_id', 'order_ref', 'transaction_id', 'reference']) ?? ''
    )
      .trim()
      .slice(0, 96);
    if (!orderId) {
      skipped += 1;
      if (errors.length < 20) errors.push(`Row ${i + 1}: missing external_order_id.`);
      continue;
    }

    const explicitTotalMinor = parseExplicitMinor(pickField(rec, ['order_total_minor', 'gmv_minor', 'amount_minor']));
    const orderTotalMinor =
      explicitTotalMinor !== null
        ? explicitTotalMinor
        : parseKesToMinor(pickField(rec, ['order_total', 'order_total_kes', 'gmv', 'amount', 'order_amount']));

    const explicitCommMinor = parseExplicitMinor(pickField(rec, ['commission_minor', 'net_commission_minor', 'payout_minor']));
    const rawCommKes = pickField(rec, ['commission', 'commission_kes', 'payout', 'affiliate_commission']);
    const commissionMinor =
      explicitCommMinor !== null
        ? explicitCommMinor
        : rawCommKes !== undefined
          ? parseKesToMinor(rawCommKes)
          : null;

    const explicitTaxMinor = parseExplicitMinor(pickField(rec, ['tax_minor', 'vat_minor']));
    const taxMinor =
      explicitTaxMinor !== null
        ? explicitTaxMinor
        : parseKesToMinor(pickField(rec, ['tax', 'tax_kes', 'vat']));

    const convertedAtRaw = String(pickField(rec, ['converted_at', 'order_date', 'date', 'created_at']) ?? '').trim();
    const convertedAt = convertedAtRaw || new Date().toISOString();

    rows.push({
      external_order_id: orderId,
      category: String(pickField(rec, ['category', 'department']) ?? '*').trim() || '*',
      order_total_minor: orderTotalMinor,
      commission_minor: commissionMinor,
      tax_minor: taxMinor,
      status: normalizeConversionReportStatus(pickField(rec, ['status', 'order_status', 'state'])),
      converted_at: convertedAt,
      click_token: pickField(rec, ['click_token', 'token', 'subid'])
        ? String(pickField(rec, ['click_token', 'token', 'subid'])).trim().slice(0, 256)
        : null,
      referral_tag: pickField(rec, ['referral_tag', 'ref', 'tag'])
        ? String(pickField(rec, ['referral_tag', 'ref', 'tag'])).trim().slice(0, 96)
        : null,
      shopper_hash: pickField(rec, ['shopper_hash', 'customer_hash'])
        ? String(pickField(rec, ['shopper_hash', 'customer_hash'])).trim().slice(0, 128)
        : null,
      notes: pickField(rec, ['notes', 'reason', 'memo'])
        ? String(pickField(rec, ['notes', 'reason', 'memo'])).trim().slice(0, 200)
        : null,
    });
  }

  return { rows, skipped, errors };
}

/**
 * Evaluates partner stock freshness strictly against feed sync timestamp and partner TTL.
 * Partner stock is shown as live ONLY when listingType === 'partner' and the feed is fresh.
 */
export function evaluatePartnerStockFreshness(params: {
  syncedAtIso?: string | null;
  nowIso: string;
  freshnessTtlMinutes: number;
  reportedStockQty?: number | null;
  listingType?: PartnerListingType;
}): PartnerStockFreshnessAssessment {
  const ttlMinutes = Math.max(1, Math.round(Number(params.freshnessTtlMinutes || 180)));
  if (params.listingType === 'affiliate') {
    return {
      stock_is_live: false,
      freshness_status: 'AFFILIATE_UNTRACKED',
      age_minutes: null,
      ttl_minutes: ttlMinutes,
      display_label: 'External affiliate link · stock checked on merchant site',
    };
  }

  const syncedMs = params.syncedAtIso ? Date.parse(params.syncedAtIso) : NaN;
  const nowMs = Date.parse(params.nowIso);
  if (!Number.isFinite(syncedMs) || !Number.isFinite(nowMs)) {
    return {
      stock_is_live: false,
      freshness_status: 'UNKNOWN',
      age_minutes: null,
      ttl_minutes: ttlMinutes,
      display_label: 'Partner stock unverified (awaiting feed sync)',
    };
  }

  const rawAgeMin = (nowMs - syncedMs) / 60_000;
  if (rawAgeMin < -5) {
    return {
      stock_is_live: false,
      freshness_status: 'UNKNOWN',
      age_minutes: null,
      ttl_minutes: ttlMinutes,
      display_label: 'Partner stock timestamp invalid',
    };
  }

  const ageMinutes = Math.max(0, Math.round(rawAgeMin));
  const isLive = ageMinutes <= ttlMinutes;
  const qtyText =
    params.reportedStockQty !== undefined && params.reportedStockQty !== null
      ? params.reportedStockQty <= 0
        ? '0 reported (out of stock)'
        : `${params.reportedStockQty} est.`
      : 'reported available';

  if (isLive) {
    return {
      stock_is_live: true,
      freshness_status: 'LIVE',
      age_minutes: ageMinutes,
      ttl_minutes: ttlMinutes,
      display_label: `Live partner stock · ${qtyText} (synced ${ageMinutes}m ago)`,
    };
  }

  return {
    stock_is_live: false,
    freshness_status: 'STALE',
    age_minutes: ageMinutes,
    ttl_minutes: ttlMinutes,
    display_label: `Stale feed (${ageMinutes}m old > ${ttlMinutes}m TTL) · stock not live`,
  };
}
