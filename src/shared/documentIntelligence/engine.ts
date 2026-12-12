import {
  makeJournalId,
  type CoaAccountPostable,
  type PostingJournalInput,
  type PostingLineInput,
} from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  computeLineTaxMinor,
  kesToMinor,
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { ErpCurrencyCode } from '../types.ts';
import {
  DOC_INTEL_DOCUMENT_TYPES,
  VISION_PROVIDER_IDS,
  type DocIntelApprovalTargetChoice,
  type DocIntelApprovalTargetType,
  type DocIntelConfidenceStatRow,
  type DocIntelConfidenceSummary,
  type DocIntelDocumentType,
  type DocIntelDraftPayload,
  type DocIntelExtractedLineItem,
  type DocIntelFieldConfidence,
  type DocIntelFieldDiff,
  type DocIntelProposedJournal,
  type DocIntelQuotaRuleRow,
  type DocIntelStatementLine,
  type VisionModelOption,
  type VisionProviderId,
} from './types.ts';

export class DocumentIntelligenceError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'DocumentIntelligenceError';
    this.code = code;
    this.status = status;
  }
}

export const VISION_MODEL_CATALOG: readonly VisionModelOption[] = [
  {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    label: 'Google Gemini 2.5 Flash',
    description: 'Fast multimodal vision extraction for receipts, invoices & statements',
    env_key_hint: 'GEMINI_API_KEY',
  },
  {
    provider: 'gemini',
    model: 'gemini-2.5-pro',
    label: 'Google Gemini 2.5 Pro',
    description: 'Higher-accuracy vision reasoning for dense multi-page supplier bills & tables',
    env_key_hint: 'GEMINI_API_KEY',
  },
  {
    provider: 'openai',
    model: 'gpt-4o-mini',
    label: 'OpenAI GPT-4o Mini',
    description: 'Low-latency OpenAI vision model for standard receipts and invoices',
    env_key_hint: 'OPENAI_API_KEY',
  },
  {
    provider: 'openai',
    model: 'gpt-4o',
    label: 'OpenAI GPT-4o',
    description: 'High-detail OpenAI vision model for complex tabular statements',
    env_key_hint: 'OPENAI_API_KEY',
  },
  {
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-latest',
    label: 'Anthropic Claude 3.5 Sonnet',
    description: 'Structured Claude vision parsing for invoices, delivery notes & statements',
    env_key_hint: 'ANTHROPIC_API_KEY',
  },
  {
    provider: 'anthropic',
    model: 'claude-3-5-haiku-latest',
    label: 'Anthropic Claude 3.5 Haiku',
    description: 'Fast lightweight Claude vision extraction',
    env_key_hint: 'ANTHROPIC_API_KEY',
  },
  {
    provider: 'custom_openai_compatible',
    model: 'custom-vision',
    label: 'Custom OpenAI-Compatible Vision',
    description: 'Bring your own OpenAI-compatible vision endpoint URL & model ID',
    env_key_hint: 'CUSTOM_VISION_API_KEY',
    requires_endpoint: true,
  },
];

export const TRACKED_FIELDS_BY_DOCUMENT_TYPE: Record<DocIntelDocumentType, readonly string[]> = {
  supplier_invoice: [
    'supplier_name',
    'supplier_kra_pin',
    'document_no',
    'document_date',
    'due_date',
    'currency',
    'tax_ty_cd',
    'subtotal_minor',
    'tax_minor',
    'total_minor',
    'line_items_count',
  ],
  receipt: [
    'supplier_name',
    'supplier_kra_pin',
    'document_no',
    'document_date',
    'currency',
    'payment_method',
    'tax_ty_cd',
    'subtotal_minor',
    'tax_minor',
    'total_minor',
    'line_items_count',
  ],
  delivery_note: [
    'supplier_name',
    'document_no',
    'document_date',
    'currency',
    'subtotal_minor',
    'tax_minor',
    'total_minor',
    'line_items_count',
  ],
  bank_statement: [
    'supplier_name',
    'document_no',
    'document_date',
    'due_date',
    'currency',
    'bank_account_hint',
    'opening_balance_minor',
    'closing_balance_minor',
    'total_minor',
    'statement_lines_count',
  ],
};

function isIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function cleanIsoDate(val: unknown, fallbackDate: string): string {
  if (typeof val === 'string') {
    const trimmed = val.trim().slice(0, 10);
    if (isIsoDate(trimmed)) return trimmed;
  }
  return fallbackDate;
}

function cleanText(val: unknown, maxLen = 140): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function toMinorFromAny(minorCandidate: unknown, majorCandidate?: unknown): number {
  if (minorCandidate !== undefined && minorCandidate !== null && minorCandidate !== '') {
    const n = Number(minorCandidate);
    if (Number.isFinite(n)) return Math.max(0, Math.round(n));
  }
  if (majorCandidate !== undefined && majorCandidate !== null && majorCandidate !== '') {
    const m = Number(majorCandidate);
    if (Number.isFinite(m)) return Math.max(0, kesToMinor(m));
  }
  return 0;
}

function clampBps(val: unknown, fallback = 7000): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  // Accept 0..1 floats (e.g. 0.92) or 0..100 percentages or 0..10000 bps
  if (n > 0 && n <= 1) return Math.min(10_000, Math.max(0, Math.round(n * 10_000)));
  if (n > 1 && n <= 100) return Math.min(10_000, Math.max(0, Math.round(n * 100)));
  return Math.min(10_000, Math.max(0, Math.round(n)));
}

export function isDocIntelDocumentType(val: unknown): val is DocIntelDocumentType {
  return typeof val === 'string' && (DOC_INTEL_DOCUMENT_TYPES as readonly string[]).includes(val);
}

export function isVisionProviderId(val: unknown): val is VisionProviderId {
  return typeof val === 'string' && (VISION_PROVIDER_IDS as readonly string[]).includes(val);
}

export function defaultApprovalTargetForDocumentType(
  docType: DocIntelDocumentType
): DocIntelApprovalTargetChoice {
  if (docType === 'supplier_invoice' || docType === 'delivery_note') return 'bill';
  return 'expense';
}

export function defaultAccountsForDocumentType(docType: DocIntelDocumentType): {
  default_account_code: string;
  counterpart_account_code: string;
  payment_method: string;
} {
  switch (docType) {
    case 'supplier_invoice':
      return {
        default_account_code: '1300',
        counterpart_account_code: '2010',
        payment_method: 'credit',
      };
    case 'delivery_note':
      return {
        default_account_code: '1300',
        counterpart_account_code: '2015',
        payment_method: 'credit',
      };
    case 'bank_statement':
      return {
        default_account_code: '5270',
        counterpart_account_code: '1030',
        payment_method: 'bank_transfer',
      };
    case 'receipt':
    default:
      return {
        default_account_code: '5230',
        counterpart_account_code: '1020',
        payment_method: 'mpesa',
      };
  }
}

export function resolveEffectiveDocIntelQuotaRule(
  rules: readonly DocIntelQuotaRuleRow[],
  businessId: string,
  tierId: string,
  asOfDate: string
): DocIntelQuotaRuleRow | null {
  const date = isIsoDate(asOfDate) ? asOfDate : new Date().toISOString().slice(0, 10);
  const candidates = rules.filter(
    (r) =>
      Number(r.active ?? 1) !== 0 &&
      r.effective_from <= date &&
      (!r.effective_to || r.effective_to >= date) &&
      (r.business_id === businessId || r.business_id === '*') &&
      (r.tier_id === tierId || r.tier_id === '*')
  );
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const aBizScore = a.business_id === businessId ? 2 : 0;
    const bBizScore = b.business_id === businessId ? 2 : 0;
    const aTierScore = a.tier_id === tierId ? 1 : 0;
    const bTierScore = b.tier_id === tierId ? 1 : 0;
    const specDiff = bBizScore + bTierScore - (aBizScore + aTierScore);
    if (specDiff !== 0) return specDiff;
    return b.effective_from.localeCompare(a.effective_from);
  });

  return candidates[0];
}

export function buildVisionExtractionPrompt(documentType: DocIntelDocumentType): string {
  const baseSchema = `{
  "supplier_name": "string (supplier, merchant, or bank name)",
  "supplier_kra_pin": "string or null (e.g. P051234567A if shown)",
  "document_no": "string (invoice/receipt/delivery note/statement number)",
  "document_date": "YYYY-MM-DD",
  "due_date": "YYYY-MM-DD or null (statement end date for bank statements)",
  "currency": "KES | USD | EUR | UGX | TZS",
  "payment_method": "credit | cash | mpesa | bank_transfer | card",
  "tax_ty_cd": "B (16% VAT) | E (8%) | A (Exempt) | C (Zero-rated) | D (Non-VAT)",
  "tax_inclusive": true,
  "subtotal_major": number (major currency amount before tax),
  "tax_major": number (VAT/tax major amount),
  "total_major": number (total major currency amount),
  "opening_balance_major": number or null (bank statements only),
  "closing_balance_major": number or null (bank statements only),
  "bank_account_hint": "string or null (e.g. KCB ****4812)",
  "notes": "string or null",
  "line_items": [
    {
      "description": "string",
      "sku_code": "string or null",
      "qty": number,
      "unit_cost_major": number,
      "tax_ty_cd": "B | E | A | C | D",
      "tax_inclusive": true,
      "line_total_major": number
    }
  ],
  "statement_lines": [
    {
      "tx_date": "YYYY-MM-DD",
      "reference": "string",
      "description": "string",
      "debit_major": number,
      "credit_major": number,
      "suggested_account_code": "5270 | 2010 | 1020 | 2990 | 5230"
    }
  ],
  "field_confidences": {
    "supplier_name": 0.0-1.0,
    "supplier_kra_pin": 0.0-1.0,
    "document_no": 0.0-1.0,
    "document_date": 0.0-1.0,
    "due_date": 0.0-1.0,
    "currency": 0.0-1.0,
    "payment_method": 0.0-1.0,
    "tax_ty_cd": 0.0-1.0,
    "subtotal_minor": 0.0-1.0,
    "tax_minor": 0.0-1.0,
    "total_minor": 0.0-1.0,
    "line_items_count": 0.0-1.0,
    "opening_balance_minor": 0.0-1.0,
    "closing_balance_minor": 0.0-1.0,
    "bank_account_hint": 0.0-1.0,
    "statement_lines_count": 0.0-1.0
  }
}`;

  return [
    `You are an accounting OCR & document intelligence extractor for a Kenyan ERP system.`,
    `Document type: ${documentType}.`,
    `Return ONLY valid JSON (no markdown fences, no commentary) matching this schema:`,
    baseSchema,
    `Rules: Extract only what is clearly visible on the document. If a field is absent, use null or 0 and set a lower confidence score in field_confidences. Never invent KRA PINs or amounts.`,
  ].join('\n');
}

export function extractJsonObjectFromModelText(rawText: string): Record<string, unknown> {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new DocumentIntelligenceError('EMPTY_MODEL_RESPONSE', 'Vision model returned empty output.', 502);
  }
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(stripped);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Attempt brace extraction fallback
  }

  const firstBrace = stripped.indexOf('{');
  const lastBrace = stripped.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const candidate = JSON.parse(stripped.slice(firstBrace, lastBrace + 1));
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        return candidate as Record<string, unknown>;
      }
    } catch {
      // fall through
    }
  }

  throw new DocumentIntelligenceError(
    'INVALID_MODEL_JSON',
    'Vision model response could not be parsed as structured JSON.',
    502
  );
}

export function normalizeDraftPayload(opts: {
  raw: Record<string, unknown>;
  documentType: DocIntelDocumentType;
  fallbackDate?: string;
}): {
  draft: DocIntelDraftPayload;
  rawConfidencesBps: Record<string, number>;
} {
  const today = opts.fallbackDate && isIsoDate(opts.fallbackDate)
    ? opts.fallbackDate
    : new Date().toISOString().slice(0, 10);
  const raw = opts.raw;
  const defaults = defaultAccountsForDocumentType(opts.documentType);

  const rawCurrency = cleanText(raw.currency, 8).toUpperCase();
  const currency: ErpCurrencyCode =
    rawCurrency === 'USD' || rawCurrency === 'EUR' || rawCurrency === 'UGX' || rawCurrency === 'TZS'
      ? rawCurrency
      : 'KES';

  const taxTyCd = (cleanText(raw.tax_ty_cd, 4) || (opts.documentType === 'bank_statement' ? 'D' : 'B')).toUpperCase();
  const taxInclusive = raw.tax_inclusive !== false;

  const lineItemsRaw = Array.isArray(raw.line_items) ? raw.line_items : [];
  const lineItems: DocIntelExtractedLineItem[] = [];
  for (let i = 0; i < lineItemsRaw.length && i < 60; i += 1) {
    const item = lineItemsRaw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const desc = cleanText(obj.description, 160);
    if (!desc) continue;
    const qtyRaw = Number(obj.qty ?? 1);
    const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.round(qtyRaw * 1000) / 1000 : 1;
    let unitCostMinor = toMinorFromAny(obj.unit_cost_minor, obj.unit_cost_major ?? obj.unit_price);
    let lineTotalMinor = toMinorFromAny(obj.line_total_minor, obj.line_total_major ?? obj.total);
    if (unitCostMinor === 0 && lineTotalMinor > 0) {
      unitCostMinor = Math.max(1, Math.round(lineTotalMinor / qty));
    }
    if (lineTotalMinor === 0 && unitCostMinor > 0) {
      lineTotalMinor = Math.round(qty * unitCostMinor);
    }
    lineItems.push({
      line_no: lineItems.length + 1,
      description: desc,
      sku_code: cleanText(obj.sku_code, 64) || null,
      qty,
      unit_cost_minor: unitCostMinor,
      tax_ty_cd: (cleanText(obj.tax_ty_cd, 4) || taxTyCd).toUpperCase(),
      tax_inclusive: obj.tax_inclusive !== undefined ? Boolean(obj.tax_inclusive) : taxInclusive,
      account_code: cleanText(obj.account_code, 16) || defaults.default_account_code,
      line_total_minor: lineTotalMinor,
    });
  }

  const stmtRaw = Array.isArray(raw.statement_lines) ? raw.statement_lines : [];
  const statementLines: DocIntelStatementLine[] = [];
  for (let i = 0; i < stmtRaw.length && i < 100; i += 1) {
    const item = stmtRaw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const desc = cleanText(obj.description, 160);
    const debitMinor = toMinorFromAny(obj.debit_minor, obj.debit_major ?? obj.debit);
    const creditMinor = toMinorFromAny(obj.credit_minor, obj.credit_major ?? obj.credit);
    if (!desc && debitMinor === 0 && creditMinor === 0) continue;
    statementLines.push({
      line_no: statementLines.length + 1,
      tx_date: cleanIsoDate(obj.tx_date ?? obj.date, today),
      reference: cleanText(obj.reference, 64) || `STMT-${i + 1}`,
      description: desc || 'Bank statement transaction',
      debit_minor: debitMinor,
      credit_minor: creditMinor,
      suggested_account_code:
        cleanText(obj.suggested_account_code, 16) || (debitMinor > 0 ? '5270' : '2990'),
    });
  }

  let subtotalMinor = toMinorFromAny(raw.subtotal_minor, raw.subtotal_major ?? raw.subtotal);
  let taxMinor = toMinorFromAny(raw.tax_minor, raw.tax_major ?? raw.tax);
  let totalMinor = toMinorFromAny(raw.total_minor, raw.total_major ?? raw.total);

  if (totalMinor === 0 && lineItems.length > 0) {
    totalMinor = lineItems.reduce((sum, ln) => sum + ln.line_total_minor, 0);
  }
  if (totalMinor === 0 && statementLines.length > 0) {
    totalMinor = statementLines.reduce(
      (sum, ln) => sum + Math.max(0, ln.debit_minor) + Math.max(0, ln.credit_minor),
      0
    );
  }
  if (subtotalMinor === 0 && totalMinor > 0) {
    subtotalMinor = Math.max(0, totalMinor - taxMinor);
  }
  if (totalMinor > 0 && subtotalMinor + taxMinor !== totalMinor) {
    if (taxMinor <= totalMinor) {
      subtotalMinor = totalMinor - taxMinor;
    } else {
      taxMinor = 0;
      subtotalMinor = totalMinor;
    }
  }

  const openingBal =
    raw.opening_balance_minor !== undefined || raw.opening_balance_major !== undefined
      ? toMinorFromAny(raw.opening_balance_minor, raw.opening_balance_major)
      : null;
  const closingBal =
    raw.closing_balance_minor !== undefined || raw.closing_balance_major !== undefined
      ? toMinorFromAny(raw.closing_balance_minor, raw.closing_balance_major)
      : null;

  const draft: DocIntelDraftPayload = {
    document_type: opts.documentType,
    supplier_name: cleanText(raw.supplier_name, 120) || 'Unknown Supplier',
    supplier_kra_pin: cleanText(raw.supplier_kra_pin, 32) || null,
    supplier_id: cleanText(raw.supplier_id, 64) || null,
    document_no: cleanText(raw.document_no, 64) || `DOC-${today.replace(/-/g, '')}`,
    document_date: cleanIsoDate(raw.document_date, today),
    due_date: raw.due_date ? cleanIsoDate(raw.due_date, today) : null,
    currency,
    payment_method: (cleanText(raw.payment_method, 32) || defaults.payment_method).toLowerCase(),
    tax_ty_cd: taxTyCd,
    tax_inclusive: taxInclusive,
    default_account_code: cleanText(raw.default_account_code, 16) || defaults.default_account_code,
    counterpart_account_code:
      cleanText(raw.counterpart_account_code, 16) || defaults.counterpart_account_code,
    subtotal_minor: subtotalMinor,
    tax_minor: taxMinor,
    total_minor: totalMinor,
    opening_balance_minor: openingBal,
    closing_balance_minor: closingBal,
    bank_account_hint: cleanText(raw.bank_account_hint, 80) || null,
    notes: cleanText(raw.notes, 300) || null,
    line_items: lineItems,
    statement_lines: statementLines,
  };

  const trackedFields = TRACKED_FIELDS_BY_DOCUMENT_TYPE[opts.documentType];
  const confObj =
    raw.field_confidences && typeof raw.field_confidences === 'object' && !Array.isArray(raw.field_confidences)
      ? (raw.field_confidences as Record<string, unknown>)
      : raw.field_confidences_bps &&
          typeof raw.field_confidences_bps === 'object' &&
          !Array.isArray(raw.field_confidences_bps)
        ? (raw.field_confidences_bps as Record<string, unknown>)
        : {};

  const rawConfidencesBps: Record<string, number> = {};
  for (const field of trackedFields) {
    const fallbackConf =
      field === 'supplier_kra_pin' && !draft.supplier_kra_pin
        ? 4500
        : field === 'due_date' && !draft.due_date
          ? 5000
          : 7800;
    rawConfidencesBps[field] = clampBps(confObj[field], fallbackConf);
  }

  return { draft, rawConfidencesBps };
}

export function calibrateFieldConfidences(opts: {
  documentType: DocIntelDocumentType;
  rawConfidencesBps: Record<string, number>;
  statsRows: readonly DocIntelConfidenceStatRow[];
}): DocIntelConfidenceSummary {
  const tracked = TRACKED_FIELDS_BY_DOCUMENT_TYPE[opts.documentType];
  const statsByField = new Map<string, DocIntelConfidenceStatRow>();
  for (const row of opts.statsRows) {
    statsByField.set(row.field_name, row);
  }

  const PRIOR_WEIGHT = 4;
  const fields: Record<string, DocIntelFieldConfidence> = {};
  let sumRaw = 0;
  let sumCalibrated = 0;

  for (const fieldName of tracked) {
    const rawBps = clampBps(opts.rawConfidencesBps[fieldName], 7500);
    const stat = statsByField.get(fieldName);
    const samples = Math.max(0, Math.trunc(Number(stat?.sample_count || 0)));
    const exactMatches = Math.max(0, Math.trunc(Number(stat?.exact_match_count || 0)));
    const historicalAccuracyBps =
      samples > 0 ? Math.min(10_000, Math.max(0, Math.round((exactMatches * 10_000) / samples))) : null;

    let calibratedBps = rawBps;
    let note = 'Model prior confidence (no correction history yet)';
    let needsAttention = rawBps < 7500;

    if (historicalAccuracyBps !== null && samples > 0) {
      calibratedBps = Math.round(
        (rawBps * PRIOR_WEIGHT + historicalAccuracyBps * samples) / (PRIOR_WEIGHT + samples)
      );
      if (historicalAccuracyBps + 1500 <= rawBps && samples >= 2) {
        calibratedBps = Math.min(calibratedBps, Math.round((rawBps + historicalAccuracyBps) / 2));
        needsAttention = true;
        note = `Calibrated down from ${(rawBps / 100).toFixed(0)}% using ${(historicalAccuracyBps / 100).toFixed(0)}% field accuracy across ${samples} review(s)`;
      } else if (historicalAccuracyBps >= 8500 && samples >= 2) {
        needsAttention = calibratedBps < 7000;
        note = `Verified ${(historicalAccuracyBps / 100).toFixed(0)}% accuracy across ${samples} review(s)`;
      } else {
        needsAttention = calibratedBps < 7500;
        note = `Blended with ${(historicalAccuracyBps / 100).toFixed(0)}% accuracy over ${samples} review(s)`;
      }
    } else if (needsAttention) {
      note = 'Low model confidence — verify against document image';
    }

    fields[fieldName] = {
      field_name: fieldName,
      raw_confidence_bps: rawBps,
      calibrated_confidence_bps: calibratedBps,
      historical_samples: samples,
      historical_accuracy_bps: historicalAccuracyBps,
      needs_attention: needsAttention,
      calibration_note: note,
    };

    sumRaw += rawBps;
    sumCalibrated += calibratedBps;
  }

  const count = Math.max(1, tracked.length);
  return {
    overall_raw_bps: Math.round(sumRaw / count),
    overall_calibrated_bps: Math.round(sumCalibrated / count),
    fields,
  };
}

function readComparableFieldValue(draft: DocIntelDraftPayload, fieldName: string): string {
  switch (fieldName) {
    case 'supplier_name':
      return String(draft.supplier_name || '').trim();
    case 'supplier_kra_pin':
      return String(draft.supplier_kra_pin || '').trim().toUpperCase();
    case 'document_no':
      return String(draft.document_no || '').trim();
    case 'document_date':
      return String(draft.document_date || '').trim();
    case 'due_date':
      return String(draft.due_date || '').trim();
    case 'currency':
      return String(draft.currency || 'KES').trim().toUpperCase();
    case 'payment_method':
      return String(draft.payment_method || '').trim().toLowerCase();
    case 'tax_ty_cd':
      return String(draft.tax_ty_cd || '').trim().toUpperCase();
    case 'subtotal_minor':
      return String(Math.trunc(Number(draft.subtotal_minor || 0)));
    case 'tax_minor':
      return String(Math.trunc(Number(draft.tax_minor || 0)));
    case 'total_minor':
      return String(Math.trunc(Number(draft.total_minor || 0)));
    case 'line_items_count':
      return String(Array.isArray(draft.line_items) ? draft.line_items.length : 0);
    case 'opening_balance_minor':
      return draft.opening_balance_minor === null || draft.opening_balance_minor === undefined
        ? ''
        : String(Math.trunc(Number(draft.opening_balance_minor)));
    case 'closing_balance_minor':
      return draft.closing_balance_minor === null || draft.closing_balance_minor === undefined
        ? ''
        : String(Math.trunc(Number(draft.closing_balance_minor)));
    case 'bank_account_hint':
      return String(draft.bank_account_hint || '').trim();
    case 'statement_lines_count':
      return String(Array.isArray(draft.statement_lines) ? draft.statement_lines.length : 0);
    default:
      return '';
  }
}

export function diffExtractionFields(opts: {
  rawDraft: DocIntelDraftPayload;
  approvedDraft: DocIntelDraftPayload;
  confidenceSummary: DocIntelConfidenceSummary;
}): DocIntelFieldDiff[] {
  const tracked = TRACKED_FIELDS_BY_DOCUMENT_TYPE[opts.approvedDraft.document_type];
  const diffs: DocIntelFieldDiff[] = [];

  for (const fieldName of tracked) {
    const extractedValue = readComparableFieldValue(opts.rawDraft, fieldName);
    const approvedValue = readComparableFieldValue(opts.approvedDraft, fieldName);
    const wasCorrected = extractedValue !== approvedValue;
    const conf = opts.confidenceSummary.fields[fieldName];
    diffs.push({
      field_name: fieldName,
      extracted_value: extractedValue,
      approved_value: approvedValue,
      was_corrected: wasCorrected,
      raw_confidence_bps: conf?.raw_confidence_bps ?? 7500,
      calibrated_confidence_bps: conf?.calibrated_confidence_bps ?? 7500,
    });
  }

  return diffs;
}

export function recomputeDraftTotalsMinor(opts: {
  draft: DocIntelDraftPayload;
  taxRules: TaxRateRuleRow[];
}): DocIntelDraftPayload {
  const draft = { ...opts.draft };
  const asOfDate = isIsoDate(draft.document_date)
    ? draft.document_date
    : new Date().toISOString().slice(0, 10);

  if (Array.isArray(draft.line_items) && draft.line_items.length > 0) {
    let subtotalMinor = 0;
    let taxMinor = 0;
    let totalMinor = 0;
    const updatedLines = draft.line_items.map((ln, idx) => {
      const qty = Number(ln.qty) > 0 ? Number(ln.qty) : 1;
      const unitCostMinor = Math.max(0, Math.trunc(Number(ln.unit_cost_minor || 0)));
      const taxTyCd = (ln.tax_ty_cd || draft.tax_ty_cd || 'B').trim().toUpperCase();
      const rule = resolveEffectiveTaxRule(opts.taxRules, taxTyCd, asOfDate);
      const rateBps = rule ? Math.max(0, Math.trunc(Number(rule.rate_bps || 0))) : 0;
      const calc = computeLineTaxMinor({
        qty,
        unitPriceMinor: unitCostMinor,
        rateBps,
        taxInclusive: ln.tax_inclusive !== false,
      });
      subtotalMinor += calc.taxableMinor;
      taxMinor += calc.taxMinor;
      totalMinor += calc.totalMinor;
      return {
        ...ln,
        line_no: idx + 1,
        tax_ty_cd: taxTyCd,
        unit_cost_minor: unitCostMinor,
        line_total_minor: calc.totalMinor,
      };
    });
    if (totalMinor > 0) {
      return {
        ...draft,
        line_items: updatedLines,
        subtotal_minor: subtotalMinor,
        tax_minor: taxMinor,
        total_minor: totalMinor,
      };
    }
  }

  const totalMinor = Math.max(0, Math.trunc(Number(draft.total_minor || 0)));
  let subtotalMinor = Math.max(0, Math.trunc(Number(draft.subtotal_minor || 0)));
  let taxMinor = Math.max(0, Math.trunc(Number(draft.tax_minor || 0)));

  if (totalMinor > 0 && subtotalMinor === 0 && taxMinor === 0) {
    const rule = resolveEffectiveTaxRule(opts.taxRules, draft.tax_ty_cd || 'B', asOfDate);
    const rateBps = rule ? Math.max(0, Math.trunc(Number(rule.rate_bps || 0))) : 0;
    const calc = computeLineTaxMinor({
      qty: 1,
      unitPriceMinor: totalMinor,
      rateBps,
      taxInclusive: draft.tax_inclusive !== false,
    });
    subtotalMinor = calc.taxableMinor;
    taxMinor = calc.taxMinor;
  } else if (totalMinor > 0 && subtotalMinor + taxMinor !== totalMinor) {
    if (taxMinor <= totalMinor) {
      subtotalMinor = totalMinor - taxMinor;
    } else {
      taxMinor = 0;
      subtotalMinor = totalMinor;
    }
  }

  return {
    ...draft,
    subtotal_minor: subtotalMinor,
    tax_minor: taxMinor,
    total_minor: totalMinor,
  };
}

export function resolveAccountCodeOrFallback(
  coa: readonly CoaAccountPostable[],
  preferredCode: string | null | undefined,
  fallbackCode: string
): string {
  const isPostable = (a: CoaAccountPostable) =>
    (a.active === true || Number(a.active) !== 0) &&
    (a.is_postable === undefined || a.is_postable === true || Number(a.is_postable) !== 0);

  const pref = String(preferredCode || '').trim();
  if (pref && coa.some((a) => a.account_code === pref && isPostable(a))) {
    return pref;
  }
  const fb = String(fallbackCode || '').trim();
  if (fb && coa.some((a) => a.account_code === fb && isPostable(a))) {
    return fb;
  }
  const firstPostable = coa.find(isPostable);
  if (!firstPostable) {
    throw new DocumentIntelligenceError(
      'NO_POSTABLE_ACCOUNTS',
      'No active postable COA accounts found for business.',
      400
    );
  }
  return firstPostable.account_code;
}

export function buildProposedJournalForApprovedDocument(opts: {
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  extractionId: string;
  targetChoice: DocIntelApprovalTargetChoice;
  targetRecordId: string;
  draft: DocIntelDraftPayload;
  taxRules: TaxRateRuleRow[];
  coa: readonly CoaAccountPostable[];
  actorUid: string;
  createdAt?: string;
}): DocIntelProposedJournal {
  const nowIso = opts.createdAt || new Date().toISOString();
  const entryDate = isIsoDate(opts.draft.document_date)
    ? opts.draft.document_date
    : nowIso.slice(0, 10);

  const targetType: DocIntelApprovalTargetType =
    opts.targetChoice === 'bill' ? 'SUPPLIER_INVOICE_DRAFT' : 'BUSINESS_EXPENSE_DRAFT';
  const dimTag = opts.draft.supplier_id
    ? `supplier:${opts.draft.supplier_id}`
    : `docintel:${opts.extractionId}`;

  const lines: PostingLineInput[] = [];
  const docLabel = `${opts.draft.document_no} (${opts.draft.supplier_name})`.slice(0, 100);

  if (
    opts.draft.document_type === 'bank_statement' &&
    Array.isArray(opts.draft.statement_lines) &&
    opts.draft.statement_lines.length > 0
  ) {
    const bankCode = resolveAccountCodeOrFallback(
      opts.coa,
      opts.draft.counterpart_account_code,
      '1030'
    );
    let hasPositiveAmt = false;
    for (const stLine of opts.draft.statement_lines) {
      const dr = Math.max(0, Math.trunc(Number(stLine.debit_minor || 0)));
      const cr = Math.max(0, Math.trunc(Number(stLine.credit_minor || 0)));
      const offsetCode = resolveAccountCodeOrFallback(
        opts.coa,
        stLine.suggested_account_code,
        dr > 0 ? '5270' : '2990'
      );
      if (dr > 0) {
        hasPositiveAmt = true;
        lines.push({
          account_code: offsetCode,
          debit_minor: dr,
          credit_minor: 0,
          line_memo: `${stLine.reference}: ${stLine.description}`.slice(0, 140),
          dimension_tag: dimTag,
        });
        lines.push({
          account_code: bankCode,
          debit_minor: 0,
          credit_minor: dr,
          line_memo: `Bank outflow ${stLine.reference}`.slice(0, 140),
          dimension_tag: dimTag,
        });
      }
      if (cr > 0) {
        hasPositiveAmt = true;
        lines.push({
          account_code: bankCode,
          debit_minor: cr,
          credit_minor: 0,
          line_memo: `Bank inflow ${stLine.reference}`.slice(0, 140),
          dimension_tag: dimTag,
        });
        lines.push({
          account_code: offsetCode,
          debit_minor: 0,
          credit_minor: cr,
          line_memo: `${stLine.reference}: ${stLine.description}`.slice(0, 140),
          dimension_tag: dimTag,
        });
      }
    }
    if (!hasPositiveAmt) {
      throw new DocumentIntelligenceError(
        'ZERO_TOTAL',
        'Bank statement requires at least one non-zero transaction or positive total.',
        400
      );
    }
  } else {
    const normalizedDraft = recomputeDraftTotalsMinor({
      draft: opts.draft,
      taxRules: opts.taxRules,
    });
    const totalMinor = Math.max(0, Math.trunc(normalizedDraft.total_minor));
    if (totalMinor <= 0) {
      throw new DocumentIntelligenceError(
        'ZERO_TOTAL',
        'Approved draft total_minor must be greater than zero to propose a balanced journal.',
        400
      );
    }
    const taxMinor = Math.max(0, Math.trunc(normalizedDraft.tax_minor));
    const subtotalMinor = Math.max(0, totalMinor - taxMinor);

    const defaults = defaultAccountsForDocumentType(normalizedDraft.document_type);
    const defaultDebitCode = resolveAccountCodeOrFallback(
      opts.coa,
      normalizedDraft.default_account_code,
      defaults.default_account_code
    );
    const counterpartFallback =
      opts.targetChoice === 'bill'
        ? normalizedDraft.document_type === 'delivery_note'
          ? '2015'
          : '2010'
        : normalizedDraft.payment_method === 'cash'
          ? '1010'
          : normalizedDraft.payment_method === 'bank_transfer'
            ? '1030'
            : '1020';
    const creditCode = resolveAccountCodeOrFallback(
      opts.coa,
      normalizedDraft.counterpart_account_code,
      counterpartFallback
    );

    if (
      Array.isArray(normalizedDraft.line_items) &&
      normalizedDraft.line_items.length > 0 &&
      subtotalMinor > 0
    ) {
      const grouped = new Map<string, number>();
      let groupedSum = 0;
      for (const ln of normalizedDraft.line_items) {
        const rule = resolveEffectiveTaxRule(
          opts.taxRules,
          (ln.tax_ty_cd || normalizedDraft.tax_ty_cd || 'B').toUpperCase(),
          entryDate
        );
        const rateBps = rule ? Math.max(0, Math.trunc(Number(rule.rate_bps || 0))) : 0;
        const calc = computeLineTaxMinor({
          qty: ln.qty > 0 ? ln.qty : 1,
          unitPriceMinor: Math.max(0, Math.trunc(ln.unit_cost_minor)),
          rateBps,
          taxInclusive: ln.tax_inclusive !== false,
        });
        const code = resolveAccountCodeOrFallback(opts.coa, ln.account_code, defaultDebitCode);
        grouped.set(code, (grouped.get(code) || 0) + calc.taxableMinor);
        groupedSum += calc.taxableMinor;
      }
      // Reconcile any rounding delta onto defaultDebitCode so debits match subtotalMinor exactly
      if (groupedSum !== subtotalMinor) {
        const diff = subtotalMinor - groupedSum;
        const firstKey = Array.from(grouped.keys())[0] || defaultDebitCode;
        grouped.set(firstKey, Math.max(0, (grouped.get(firstKey) || 0) + diff));
      }
      for (const [acct, amt] of grouped.entries()) {
        if (amt > 0) {
          lines.push({
            account_code: acct,
            debit_minor: amt,
            credit_minor: 0,
            line_memo: `${docLabel}`.slice(0, 140),
            dimension_tag: dimTag,
          });
        }
      }
    } else if (subtotalMinor > 0) {
      lines.push({
        account_code: defaultDebitCode,
        debit_minor: subtotalMinor,
        credit_minor: 0,
        line_memo: `${docLabel}`.slice(0, 140),
        dimension_tag: dimTag,
      });
    }

    if (taxMinor > 0) {
      const vatCode = resolveAccountCodeOrFallback(opts.coa, '1350', defaultDebitCode);
      lines.push({
        account_code: vatCode,
        debit_minor: taxMinor,
        credit_minor: 0,
        line_memo: `Input VAT · ${docLabel}`.slice(0, 140),
        dimension_tag: dimTag,
      });
    }

    lines.push({
      account_code: creditCode,
      debit_minor: 0,
      credit_minor: totalMinor,
      line_memo:
        opts.targetChoice === 'bill'
          ? `Payable · ${docLabel}`.slice(0, 140)
          : `Paid (${normalizedDraft.payment_method}) · ${docLabel}`.slice(0, 140),
      dimension_tag: dimTag,
    });
  }

  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  for (const ln of lines) {
    totalDebitMinor += Math.max(0, Math.trunc(Number(ln.debit_minor || 0)));
    totalCreditMinor += Math.max(0, Math.trunc(Number(ln.credit_minor || 0)));
  }

  const journalId = makeJournalId('j_docint');
  const postingInput: PostingJournalInput = {
    id: journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId || 'main',
    entry_date: entryDate,
    source_type: 'EXPENSE',
    source_id: opts.targetRecordId,
    memo: `Doc Intelligence (${opts.draft.document_type}): ${docLabel}`.slice(0, 200),
    currency: opts.draft.currency || 'KES',
    fx_rate: 1,
    created_by: opts.actorUid,
    created_at: nowIso,
    lines,
  };

  const previewEntry = buildBalancedJournalEntry({
    id: journalId,
    business_id: postingInput.business_id,
    legal_entity_id: postingInput.legal_entity_id,
    branch_id: postingInput.branch_id,
    entry_date: postingInput.entry_date,
    source_type: postingInput.source_type,
    source_id: postingInput.source_id,
    memo: postingInput.memo,
    currency: postingInput.currency,
    fx_rate: postingInput.fx_rate,
    created_by: postingInput.created_by,
    created_at: postingInput.created_at,
    lines: lines.map((ln) => ({
      account_code: ln.account_code,
      debit_kes: minorToKes(ln.debit_minor || 0),
      credit_kes: minorToKes(ln.credit_minor || 0),
      line_memo: ln.line_memo,
      dimension_tag: ln.dimension_tag,
    })),
  });

  return {
    posting_input: postingInput,
    preview_entry: previewEntry,
    total_debit_minor: totalDebitMinor,
    total_credit_minor: totalCreditMinor,
    approval_target_type: targetType,
    target_record_id: opts.targetRecordId,
  };
}
