import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  AcademicLevel,
  BookshopPaymentMethod,
  BookshopPolicyRuleKey,
  BookshopPolicyRuleRecord,
  BookshopReport,
  ConsignmentBatchRecord,
  ConsignmentBatchStatus,
  ConsignmentSettlementRecord,
  EditionObsolescenceStatus,
  IsbnCatalogueRecord,
  IsbnImportParseError,
  IsbnImportParseResult,
  ParsedIsbnImportRow,
  SchoolOrderLineRecord,
  SchoolOrderRecord,
  StationeryItemRecord,
  TermDemandBreakdownRow,
  TermDemandMarker,
} from './types.ts';

export class BookshopDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'BookshopDomainError';
    this.code = code;
    this.status = status;
  }
}

export function minorIntToKes(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function paymentAccountCode(method?: BookshopPaymentMethod | null): string {
  if (method === 'cash') return '1010';
  if (method === 'bank') return '1030';
  if (method === 'credit') return '1100';
  return '1020';
}

function toPostingJournalInput(
  entry: JournalEntryRecord,
  sourceTypeOverride?: ErpJournalSourceType
): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id,
    entry_date: entry.entry_date,
    source_type: sourceTypeOverride || entry.source_type,
    source_id: entry.source_id || entry.id,
    memo: entry.memo,
    currency: entry.currency,
    fx_rate: entry.fx_rate,
    created_by: entry.created_by,
    lines: (entry.lines || []).map((l) => ({
      account_code: l.account_code,
      debit_minor: Math.round(l.debit_kes * 100),
      credit_minor: Math.round(l.credit_kes * 100),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  };
}

/**
 * Resolves effective-dated policy rule for business/branch without hardcoded constants.
 */
export function resolveEffectiveBookshopPolicy(
  rules: readonly BookshopPolicyRuleRecord[],
  opts: {
    branch_id: string;
    rule_key: BookshopPolicyRuleKey;
    as_of_date: string;
  }
): BookshopPolicyRuleRecord | null {
  const candidates = rules.filter((r) => {
    if (r.rule_key !== opts.rule_key) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== 'main' && r.branch_id !== '*') {
      return false;
    }
    if (r.effective_from > opts.as_of_date) return false;
    if (r.effective_to && r.effective_to < opts.as_of_date) return false;
    return true;
  });
  candidates.sort((a, b) => {
    const scoreA = a.branch_id === opts.branch_id ? 2 : a.branch_id === 'main' ? 1 : 0;
    const scoreB = b.branch_id === opts.branch_id ? 2 : b.branch_id === 'main' ? 1 : 0;
    if (scoreA !== scoreB) return scoreB - scoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0] || null;
}

// =============================================================================
// ISBN VALIDATION & FILE-ONLY IMPORT PARSER (CSV / TSV / JSON)
// =============================================================================

export function stripIsbnPunctuation(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^0-9X]/g, '');
}

export function isValidIsbn10(clean: string): boolean {
  if (!/^\d{9}[\dX]$/.test(clean)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    const ch = clean[i];
    const val = ch === 'X' ? 10 : Number(ch);
    sum += (10 - i) * val;
  }
  return sum % 11 === 0;
}

export function isValidIsbn13(clean: string): boolean {
  if (!/^\d{13}$/.test(clean)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const d = Number(clean[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(clean[12]);
}

export function isbn10To13(clean10: string): string | null {
  if (!isValidIsbn10(clean10)) return null;
  const body = `978${clean10.slice(0, 9)}`;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const d = Number(body[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${body}${check}`;
}

export function normalizeIsbnPair(rawIsbn: string, rawIsbn10?: string): {
  isbn_13: string;
  isbn_10: string | null;
} | null {
  const c1 = stripIsbnPunctuation(rawIsbn);
  const c2 = rawIsbn10 ? stripIsbnPunctuation(rawIsbn10) : '';

  if (isValidIsbn13(c1)) {
    return {
      isbn_13: c1,
      isbn_10: isValidIsbn10(c2) ? c2 : null,
    };
  }
  if (isValidIsbn10(c1)) {
    const converted = isbn10To13(c1);
    if (!converted) return null;
    return { isbn_13: converted, isbn_10: c1 };
  }
  if (c2 && isValidIsbn10(c2)) {
    const converted = isbn10To13(c2);
    if (!converted) return null;
    return { isbn_13: converted, isbn_10: c2 };
  }
  return null;
}

export function normalizeAcademicLevel(raw: unknown): AcademicLevel {
  const s = String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!s) return 'GENERAL_REFERENCE';
  if (s.includes('PP1') || s.includes('PP2') || s.includes('ECDE') || s.includes('PRE')) {
    return 'ECDE_PP1_PP2';
  }
  if (
    s === 'LOWER_PRIMARY_G1_G3' ||
    /GRADE[_\s]*(1|2|3)\b/.test(s) ||
    /\bG[123]\b/.test(s) ||
    s.includes('LOWER_PRIMARY')
  ) {
    return 'LOWER_PRIMARY_G1_G3';
  }
  if (
    s === 'UPPER_PRIMARY_G4_G6' ||
    /GRADE[_\s]*(4|5|6)\b/.test(s) ||
    /\bG[456]\b/.test(s) ||
    s.includes('UPPER_PRIMARY')
  ) {
    return 'UPPER_PRIMARY_G4_G6';
  }
  if (
    s === 'JUNIOR_SCHOOL_G7_G9' ||
    /GRADE[_\s]*(7|8|9)\b/.test(s) ||
    /\bG[789]\b/.test(s) ||
    s.includes('JUNIOR') ||
    s.includes('JSS')
  ) {
    return 'JUNIOR_SCHOOL_G7_G9';
  }
  if (
    s === 'SENIOR_SCHOOL_G10_G12' ||
    /GRADE[_\s]*(10|11|12)\b/.test(s) ||
    s.includes('SENIOR_SCHOOL')
  ) {
    return 'SENIOR_SCHOOL_G10_G12';
  }
  if (s.includes('KCSE') || s.includes('FORM') || s.includes('SECONDARY')) {
    return 'KCSE_SECONDARY';
  }
  if (s.includes('TERTIARY') || s.includes('COLLEGE') || s.includes('UNIVERSITY') || s.includes('TVET')) {
    return 'TERTIARY_COLLEGE';
  }
  return 'GENERAL_REFERENCE';
}

export function normalizeTermMarker(raw: unknown, fallback: TermDemandMarker = 'ALL_YEAR'): TermDemandMarker {
  const s = String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!s) return fallback;
  if (s === 'TERM_1' || s === 'TERM1' || s === 'T1' || s === '1') return 'TERM_1';
  if (s === 'TERM_2' || s === 'TERM2' || s === 'T2' || s === '2') return 'TERM_2';
  if (s === 'TERM_3' || s === 'TERM3' || s === 'T3' || s === '3') return 'TERM_3';
  if (s === 'NONE') return 'NONE';
  return 'ALL_YEAR';
}

export function normalizeObsolescenceStatus(raw: unknown): EditionObsolescenceStatus {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'OBSOLETE' || s === 'DISCONTINUED' || s === 'YES' || s === 'TRUE' || s === '1') {
    return 'OBSOLETE';
  }
  if (s === 'SUPERSEDED' || s === 'REPLACED') return 'SUPERSEDED';
  return 'CURRENT';
}

function parseDelimitedLine(line: string, delimiter: ',' | '\t'): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseBoolFlag(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1;
  const s = String(val || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'y';
}

function pickField(obj: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const k of keys) {
    if (k in obj && obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') {
      return obj[k];
    }
  }
  return undefined;
}

function parseMinorField(
  obj: Record<string, unknown>,
  minorKeys: readonly string[],
  kesKeys: readonly string[]
): number {
  const minorVal = pickField(obj, minorKeys);
  if (minorVal !== undefined) {
    const n = Number(minorVal);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
  }
  const kesVal = pickField(obj, kesKeys);
  if (kesVal !== undefined) {
    const clean = String(kesVal).replace(/[^0-9.-]/g, '');
    const n = Number(clean);
    return Number.isFinite(n) && n >= 0 ? kesToMinorInt(n) : 0;
  }
  return 0;
}

function validateAndNormalizeImportObject(
  rawObj: Record<string, unknown>,
  rowNum: number,
  defaultTerm: TermDemandMarker
): { row?: ParsedIsbnImportRow; error?: IsbnImportParseError } {
  const normalizedObj: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    normalizedObj[k.trim().toLowerCase().replace(/[\s-]+/g, '_')] = v;
  }

  const rawIsbn = String(
    pickField(normalizedObj, ['isbn_13', 'isbn13', 'isbn', 'book_isbn', 'barcode']) || ''
  );
  const rawIsbn10 = String(pickField(normalizedObj, ['isbn_10', 'isbn10']) || '');
  const pair = normalizeIsbnPair(rawIsbn, rawIsbn10);

  if (!pair) {
    return {
      error: {
        row_number: rowNum,
        raw_isbn: rawIsbn || rawIsbn10 || '(blank)',
        reason: 'Invalid or missing ISBN-13 / ISBN-10 checksum.',
      },
    };
  }

  const title = String(pickField(normalizedObj, ['title', 'book_title', 'name']) || '').trim();
  const publisher = String(
    pickField(normalizedObj, ['publisher', 'publisher_name', 'imprint']) || ''
  ).trim();
  const author = String(pickField(normalizedObj, ['author', 'authors', 'writer']) || '').trim();
  const edition = String(
    pickField(normalizedObj, ['edition', 'edition_label', 'edition_year']) || ''
  ).trim();

  if (!title || !publisher || !author || !edition) {
    return {
      error: {
        row_number: rowNum,
        raw_isbn: pair.isbn_13,
        reason: 'Missing required bibliographic field (title, publisher, author, or edition).',
      },
    };
  }

  const pubYearRaw = pickField(normalizedObj, ['publication_year', 'pub_year', 'year']);
  const pubYearNum = pubYearRaw !== undefined ? Number(pubYearRaw) : NaN;
  const pubYear =
    Number.isInteger(pubYearNum) && pubYearNum >= 1900 && pubYearNum <= 2100 ? pubYearNum : null;

  const cbcGrade = String(
    pickField(normalizedObj, ['cbc_grade', 'grade', 'class_level', 'grade_level']) || 'All Grades'
  ).trim();
  const levelRaw =
    pickField(normalizedObj, ['academic_level', 'level', 'stage']) ?? cbcGrade;

  const subject = String(
    pickField(normalizedObj, ['subject', 'learning_area', 'course']) || 'General'
  ).trim();
  const curriculum = String(
    pickField(normalizedObj, ['curriculum', 'syllabus']) || 'CBC'
  ).trim();

  const costMinor = parseMinorField(
    normalizedObj,
    ['unit_cost_minor', 'cost_minor'],
    ['unit_cost_kes', 'unit_cost', 'cost_price', 'cost']
  );
  const priceMinor = parseMinorField(
    normalizedObj,
    ['sell_price_minor', 'price_minor'],
    ['sell_price_kes', 'sell_price', 'unit_price', 'price', 'rrp']
  );

  const stockRaw = Number(pickField(normalizedObj, ['stock_qty', 'stock', 'qty', 'quantity']) ?? 0);
  const reorderRaw = Number(pickField(normalizedObj, ['reorder_level', 'min_stock']) ?? 5);

  const multRaw = pickField(normalizedObj, [
    'term_demand_multiplier_bps',
    'demand_multiplier_bps',
    'multiplier_bps',
  ]);
  const multFloat = pickField(normalizedObj, ['term_multiplier', 'demand_multiplier']);
  const multiplierBps =
    multRaw !== undefined && Number.isFinite(Number(multRaw))
      ? Math.max(0, Math.round(Number(multRaw)))
      : multFloat !== undefined && Number.isFinite(Number(multFloat))
        ? Math.max(0, Math.round(Number(multFloat) * 10_000))
        : 10_000;

  const supersededRaw = String(
    pickField(normalizedObj, ['superseded_by_isbn', 'replacement_isbn', 'new_isbn']) || ''
  ).trim();
  const supersededPair = supersededRaw ? normalizeIsbnPair(supersededRaw) : null;
  const obsStatus = supersededPair
    ? 'SUPERSEDED'
    : normalizeObsolescenceStatus(
        pickField(normalizedObj, ['obsolescence_status', 'obsolete', 'is_obsolete'])
      );

  return {
    row: {
      row_number: rowNum,
      isbn_13: pair.isbn_13,
      isbn_10: pair.isbn_10,
      title: title.slice(0, 200),
      publisher: publisher.slice(0, 140),
      author: author.slice(0, 140),
      edition: edition.slice(0, 80),
      publication_year: pubYear,
      academic_level: normalizeAcademicLevel(levelRaw),
      cbc_grade: cbcGrade.slice(0, 60),
      subject: subject.slice(0, 80),
      curriculum: curriculum.slice(0, 40),
      unit_cost_minor: costMinor,
      sell_price_minor: priceMinor,
      stock_qty: Number.isFinite(stockRaw) && stockRaw >= 0 ? stockRaw : 0,
      reorder_level: Number.isFinite(reorderRaw) && reorderRaw >= 0 ? reorderRaw : 5,
      is_consignment: parseBoolFlag(
        pickField(normalizedObj, ['is_consignment', 'consignment'])
      ),
      term_demand_marker: normalizeTermMarker(
        pickField(normalizedObj, ['term_demand_marker', 'term_demand', 'term']),
        defaultTerm
      ),
      term_demand_multiplier_bps: multiplierBps,
      obsolescence_status: obsStatus,
      superseded_by_isbn: supersededPair ? supersededPair.isbn_13 : null,
      obsolescence_reason:
        String(pickField(normalizedObj, ['obsolescence_reason', 'obs_reason']) || '').trim() ||
        null,
    },
  };
}

/**
 * Parses an ISBN import file strictly from user-provided CSV, TSV, or JSON contents.
 * Never scrapes external sources or fabricates missing book metadata.
 */
export function parseIsbnImportFile(opts: {
  filename: string;
  content: string;
  default_term_marker?: TermDemandMarker;
}): IsbnImportParseResult {
  const content = String(opts.content || '').replace(/^\uFEFF/, '').trim();
  const lowerName = String(opts.filename || '').trim().toLowerCase();
  const defaultTerm = opts.default_term_marker || 'ALL_YEAR';

  if (!content) {
    throw new BookshopDomainError('EMPTY_IMPORT_FILE', 'ISBN import file is empty.');
  }

  const validRows: ParsedIsbnImportRow[] = [];
  const errors: IsbnImportParseError[] = [];

  const looksJson = lowerName.endsWith('.json') || content.startsWith('[') || content.startsWith('{');
  if (looksJson) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new BookshopDomainError('INVALID_JSON_IMPORT', 'ISBN JSON import file is malformed.');
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { rows?: unknown[] }).rows)
        ? (parsed as { rows: unknown[] }).rows
        : null;
    if (!items) {
      throw new BookshopDomainError(
        'INVALID_JSON_IMPORT',
        'JSON import file must contain an array of book rows or { "rows": [...] }.'
      );
    }
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        errors.push({ row_number: i + 1, raw_isbn: '(invalid)', reason: 'Row must be a JSON object.' });
        continue;
      }
      const res = validateAndNormalizeImportObject(
        item as Record<string, unknown>,
        i + 1,
        defaultTerm
      );
      if (res.row) validRows.push(res.row);
      else if (res.error) errors.push(res.error);
    }
    return {
      file_format: 'JSON',
      total_rows: items.length,
      valid_rows: validRows,
      errors,
    };
  }

  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) {
    throw new BookshopDomainError(
      'INVALID_CSV_IMPORT',
      'ISBN import CSV/TSV file must include a header row and at least one data row.'
    );
  }

  const isTsv = lowerName.endsWith('.tsv') || (!lines[0].includes(',') && lines[0].includes('\t'));
  const delimiter: ',' | '\t' = isTsv ? '\t' : ',';
  const headers = parseDelimitedLine(lines[0], delimiter);

  for (let i = 1; i < lines.length; i += 1) {
    const cells = parseDelimitedLine(lines[i], delimiter);
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c += 1) {
      if (headers[c]) obj[headers[c]] = cells[c] ?? '';
    }
    const res = validateAndNormalizeImportObject(obj, i + 1, defaultTerm);
    if (res.row) validRows.push(res.row);
    else if (res.error) errors.push(res.error);
  }

  return {
    file_format: isTsv ? 'TSV' : 'CSV',
    total_rows: lines.length - 1,
    valid_rows: validRows,
    errors,
  };
}

// =============================================================================
// CONSIGNMENT & PUBLISHER SETTLEMENT MATH + GL JOURNALS
// =============================================================================

export function computeConsignmentBatchMetrics(
  batch: Pick<
    ConsignmentBatchRecord,
    'qty_received' | 'qty_sold' | 'qty_returned' | 'qty_settled' | 'publisher_unit_cost_minor' | 'retail_unit_price_minor'
  >
): {
  qty_on_hand: number;
  qty_sold_unsettled: number;
  publisher_payable_due_minor: number;
  total_settled_minor: number;
  bookshop_margin_per_copy_minor: number;
  next_status: ConsignmentBatchStatus;
} {
  const received = Math.max(0, Math.round(batch.qty_received));
  const sold = Math.max(0, Math.round(batch.qty_sold));
  const returned = Math.max(0, Math.round(batch.qty_returned));
  const settled = Math.max(0, Math.round(batch.qty_settled));

  const onHand = Math.max(0, received - sold - returned);
  const unsettledSold = Math.max(0, sold - settled);
  const pubUnit = Math.max(0, Math.round(batch.publisher_unit_cost_minor));
  const retailUnit = Math.max(0, Math.round(batch.retail_unit_price_minor));

  let nextStatus: ConsignmentBatchStatus = 'OPEN';
  if (onHand === 0 && unsettledSold === 0 && sold === 0 && returned > 0) {
    nextStatus = 'CLOSED_RETURNED';
  } else if (onHand === 0 && unsettledSold === 0 && sold > 0) {
    nextStatus = 'SETTLED';
  } else if (settled > 0) {
    nextStatus = 'PARTIALLY_SETTLED';
  }

  return {
    qty_on_hand: onHand,
    qty_sold_unsettled: unsettledSold,
    publisher_payable_due_minor: unsettledSold * pubUnit,
    total_settled_minor: settled * pubUnit,
    bookshop_margin_per_copy_minor: Math.max(0, retailUnit - pubUnit),
    next_status: nextStatus,
  };
}

/**
 * Balanced GL journal for recording consignment sales:
 * - Dr Cash/M-Pesa/Bank/AR -> Cr 4010 Merchandise Sales Revenue (at retail)
 * - Dr 5010 COGS -> Cr 2015 Publisher Consignment Payable (at publisher cost share)
 */
export function buildConsignmentSaleJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  event_id: string;
  batch_no: string;
  publisher_name: string;
  sale_revenue_minor: number;
  publisher_payable_minor: number;
  payment_method?: BookshopPaymentMethod | null;
  created_by?: string;
}): PostingJournalInput {
  const rev = Math.max(0, Math.round(opts.sale_revenue_minor));
  const pubCost = Math.max(0, Math.round(opts.publisher_payable_minor));
  if (rev <= 0 && pubCost <= 0) {
    throw new BookshopDomainError('INVALID_CONSIGNMENT_SALE', 'Consignment sale values must be positive.');
  }
  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  if (rev > 0) {
    lines.push(
      {
        account_code: paymentAccountCode(opts.payment_method || 'mpesa'),
        debit_kes: minorIntToKes(rev),
        credit_kes: 0,
        line_memo: `Consignment book sale (${opts.batch_no})`,
      },
      {
        account_code: '4010',
        debit_kes: 0,
        credit_kes: minorIntToKes(rev),
        line_memo: `Consignment retail sales (${opts.batch_no})`,
      }
    );
  }
  if (pubCost > 0) {
    lines.push(
      {
        account_code: '5010',
        debit_kes: minorIntToKes(pubCost),
        credit_kes: 0,
        line_memo: `Publisher consignment cost (${opts.publisher_name})`,
      },
      {
        account_code: '2015',
        debit_kes: 0,
        credit_kes: minorIntToKes(pubCost),
        line_memo: `Publisher consignment payable (${opts.publisher_name})`,
      }
    );
  }

  const entry = buildBalancedJournalEntry({
    id: `jrn_csale_${opts.event_id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'INVENTORY_CONSIGNMENT',
    source_id: opts.event_id,
    memo: `Consignment sale ${opts.batch_no} · ${opts.publisher_name}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'INVENTORY_CONSIGNMENT');
}

/**
 * Balanced GL journal for publisher consignment settlement:
 * Dr 2015 Publisher Consignment Payable / Cr Cash, M-Pesa, or Bank
 */
export function buildConsignmentSettlementJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  settlement_id: string;
  settlement_no: string;
  publisher_name: string;
  amount_minor: number;
  payment_method: BookshopPaymentMethod;
  created_by?: string;
}): PostingJournalInput {
  const amt = Math.max(0, Math.round(opts.amount_minor));
  if (amt <= 0) {
    throw new BookshopDomainError('INVALID_SETTLEMENT_AMOUNT', 'Settlement amount must be positive.');
  }
  if (opts.payment_method === 'credit') {
    throw new BookshopDomainError('INVALID_PAYMENT_METHOD', 'Publisher settlement must use cash, mpesa, or bank.');
  }
  const kes = minorIntToKes(amt);
  const entry = buildBalancedJournalEntry({
    id: `jrn_cset_${opts.settlement_id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'AP_PAYMENT',
    source_id: opts.settlement_id,
    memo: `Publisher consignment settlement ${opts.settlement_no} (${opts.publisher_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '2015',
        debit_kes: kes,
        credit_kes: 0,
        line_memo: `Clear consignment payable to ${opts.publisher_name}`,
      },
      {
        account_code: paymentAccountCode(opts.payment_method),
        debit_kes: 0,
        credit_kes: kes,
        line_memo: `Paid via ${opts.payment_method} (${opts.settlement_no})`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'AP_PAYMENT');
}

// =============================================================================
// BULK SCHOOL ORDERS & QUOTATIONS + OBSOLESCENCE WRITE-OFF JOURNALS
// =============================================================================

export function computeSchoolOrderTotals(opts: {
  lines: ReadonlyArray<{
    item_kind: 'ISBN_BOOK' | 'STATIONERY';
    qty_ordered: number;
    unit_price_minor: number;
    tax_rate_bps?: number;
    tax_exempt?: boolean;
  }>;
  discount_minor?: number;
  textbook_tax_rate_bps: number;
  stationery_tax_rate_bps: number;
}): {
  line_computations: Array<{
    tax_rate_bps: number;
    line_subtotal_minor: number;
    line_tax_minor: number;
    line_total_minor: number;
  }>;
  subtotal_minor: number;
  discount_minor: number;
  tax_minor: number;
  quoted_total_minor: number;
} {
  let subtotal = 0;
  let taxTotal = 0;
  const lineComputations: Array<{
    tax_rate_bps: number;
    line_subtotal_minor: number;
    line_tax_minor: number;
    line_total_minor: number;
  }> = [];

  for (const l of opts.lines) {
    const qty = Math.max(0, Number(l.qty_ordered || 0));
    const unitPrice = Math.max(0, Math.round(Number(l.unit_price_minor || 0)));
    const lineSub = Math.round(qty * unitPrice);
    const rateBps =
      l.tax_exempt === true
        ? 0
        : l.tax_rate_bps !== undefined
          ? Math.max(0, Math.round(l.tax_rate_bps))
          : l.item_kind === 'ISBN_BOOK'
            ? Math.max(0, Math.round(opts.textbook_tax_rate_bps))
            : Math.max(0, Math.round(opts.stationery_tax_rate_bps));
    const lineTax = Math.round((lineSub * rateBps) / 10_000);
    subtotal += lineSub;
    taxTotal += lineTax;
    lineComputations.push({
      tax_rate_bps: rateBps,
      line_subtotal_minor: lineSub,
      line_tax_minor: lineTax,
      line_total_minor: lineSub + lineTax,
    });
  }

  const discount = Math.min(subtotal, Math.max(0, Math.round(Number(opts.discount_minor || 0))));
  const quotedTotal = Math.max(0, subtotal - discount + taxTotal);

  return {
    line_computations: lineComputations,
    subtotal_minor: subtotal,
    discount_minor: discount,
    tax_minor: taxTotal,
    quoted_total_minor: quotedTotal,
  };
}

export function buildSchoolOrderDepositJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  deposit_event_id: string;
  order_id: string;
  order_no: string;
  school_name: string;
  deposit_minor: number;
  payment_method: BookshopPaymentMethod;
  created_by?: string;
}): PostingJournalInput {
  const amt = Math.max(0, Math.round(opts.deposit_minor));
  if (amt <= 0) {
    throw new BookshopDomainError('INVALID_DEPOSIT', 'School order deposit must be positive.');
  }
  const kes = minorIntToKes(amt);
  const entry = buildBalancedJournalEntry({
    id: `jrn_schdep_${opts.deposit_event_id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'DEFERRED_REVENUE',
    source_id: opts.order_id,
    memo: `School bulk order deposit ${opts.order_no} (${opts.school_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: paymentAccountCode(opts.payment_method),
        debit_kes: kes,
        credit_kes: 0,
        line_memo: `School deposit via ${opts.payment_method}`,
      },
      {
        account_code: '2310',
        debit_kes: 0,
        credit_kes: kes,
        line_memo: `School term book-list deposit held ${opts.order_no}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'DEFERRED_REVENUE');
}

export function buildSchoolOrderFulfillmentJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  order: Pick<
    SchoolOrderRecord,
    | 'id'
    | 'order_no'
    | 'school_name'
    | 'quoted_total_minor'
    | 'tax_minor'
    | 'deposit_paid_minor'
    | 'payment_method'
  >;
  owned_cogs_minor: number;
  consignment_payable_minor: number;
  final_payment_method?: BookshopPaymentMethod;
  created_by?: string;
}): PostingJournalInput {
  const grossMinor = Math.max(0, Math.round(opts.order.quoted_total_minor));
  const taxMinor = Math.max(0, Math.min(grossMinor, Math.round(opts.order.tax_minor || 0)));
  const netRevMinor = Math.max(0, grossMinor - taxMinor);
  const depositMinor = Math.max(0, Math.min(grossMinor, Math.round(opts.order.deposit_paid_minor || 0)));
  const balanceMinor = Math.max(0, grossMinor - depositMinor);
  const ownedCogsMinor = Math.max(0, Math.round(opts.owned_cogs_minor || 0));
  const consPayableMinor = Math.max(0, Math.round(opts.consignment_payable_minor || 0));

  if (grossMinor <= 0) {
    throw new BookshopDomainError('INVALID_ORDER_TOTAL', 'School order total must be positive.');
  }

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  if (depositMinor > 0) {
    lines.push({
      account_code: '2310',
      debit_kes: minorIntToKes(depositMinor),
      credit_kes: 0,
      line_memo: `Apply school term deposit ${opts.order.order_no}`,
    });
  }
  if (balanceMinor > 0) {
    const method = opts.final_payment_method || opts.order.payment_method || 'credit';
    lines.push({
      account_code: paymentAccountCode(method),
      debit_kes: minorIntToKes(balanceMinor),
      credit_kes: 0,
      line_memo: `Balance settled/invoiced via ${method} (${opts.order.order_no})`,
    });
  }
  if (netRevMinor > 0) {
    lines.push({
      account_code: '4025',
      debit_kes: 0,
      credit_kes: minorIntToKes(netRevMinor),
      line_memo: `Bulk institutional school supply sales ${opts.order.order_no}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorIntToKes(taxMinor),
      line_memo: `Output VAT ${opts.order.order_no}`,
    });
  }
  if (ownedCogsMinor > 0) {
    lines.push(
      {
        account_code: '5010',
        debit_kes: minorIntToKes(ownedCogsMinor),
        credit_kes: 0,
        line_memo: `Owned bookshop stock COGS ${opts.order.order_no}`,
      },
      {
        account_code: '1300',
        debit_kes: 0,
        credit_kes: minorIntToKes(ownedCogsMinor),
        line_memo: `Inventory relieved ${opts.order.order_no}`,
      }
    );
  }
  if (consPayableMinor > 0) {
    lines.push(
      {
        account_code: '5010',
        debit_kes: minorIntToKes(consPayableMinor),
        credit_kes: 0,
        line_memo: `Consignment book COGS ${opts.order.order_no}`,
      },
      {
        account_code: '2015',
        debit_kes: 0,
        credit_kes: minorIntToKes(consPayableMinor),
        line_memo: `Publisher consignment payable ${opts.order.order_no}`,
      }
    );
  }

  const entry = buildBalancedJournalEntry({
    id: `jrn_schful_${opts.order.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'AR_INVOICE',
    source_id: opts.order.id,
    memo: `Bulk school order fulfillment ${opts.order.order_no} (${opts.order.school_name})`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'AR_INVOICE');
}

export function buildObsolescenceWritedownJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  writedown_id: string;
  isbn_13: string;
  title: string;
  writedown_minor: number;
  created_by?: string;
}): PostingJournalInput {
  const amt = Math.max(0, Math.round(opts.writedown_minor));
  if (amt <= 0) {
    throw new BookshopDomainError(
      'INVALID_WRITEDOWN',
      'Obsolescence write-down value must be greater than zero.'
    );
  }
  const kes = minorIntToKes(amt);
  const entry = buildBalancedJournalEntry({
    id: `jrn_obs_${opts.writedown_id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'INVENTORY_WRITEDOWN',
    source_id: opts.writedown_id,
    memo: `Edition obsolescence write-down ${opts.isbn_13} (${opts.title})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '5105',
        debit_kes: kes,
        credit_kes: 0,
        line_memo: `Obsolete edition loss (${opts.isbn_13})`,
      },
      {
        account_code: '1300',
        debit_kes: 0,
        credit_kes: kes,
        line_memo: `Inventory relieved for obsolete edition (${opts.isbn_13})`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'INVENTORY_WRITEDOWN');
}

// =============================================================================
// O(N) BOOKSHOP & TERM READINESS REPORT
// =============================================================================

export function computeBookshopReport(opts: {
  as_of_date: string;
  isbn_entries: readonly IsbnCatalogueRecord[];
  stationery_items: readonly StationeryItemRecord[];
  consignment_batches: readonly ConsignmentBatchRecord[];
  settlements: readonly ConsignmentSettlementRecord[];
  school_orders: readonly SchoolOrderRecord[];
}): BookshopReport {
  let currentTitles = 0;
  let supersededTitles = 0;
  let obsoleteTitles = 0;
  let obsoleteStockValueMinor = 0;
  let totalCopiesOnHand = 0;
  let lowStockTitles = 0;
  let consignmentTitles = 0;

  const termBuckets = new Map<
    TermDemandMarker,
    {
      isbn_count: number;
      stationery_count: number;
      total_stock_units: number;
      projected_peak_units: number;
      low_stock_count: number;
      stock_value_minor: number;
    }
  >();
  const orderedMarkers: TermDemandMarker[] = ['TERM_1', 'TERM_2', 'TERM_3', 'ALL_YEAR', 'NONE'];
  for (const m of orderedMarkers) {
    termBuckets.set(m, {
      isbn_count: 0,
      stationery_count: 0,
      total_stock_units: 0,
      projected_peak_units: 0,
      low_stock_count: 0,
      stock_value_minor: 0,
    });
  }

  for (const b of opts.isbn_entries) {
    const qty = Math.max(0, Number(b.stock_qty || 0));
    const cost = Math.max(0, Number(b.unit_cost_minor || 0));
    const valMinor = Math.round(qty * cost);
    totalCopiesOnHand += qty;
    if (b.is_consignment) consignmentTitles += 1;

    if (b.obsolescence_status === 'OBSOLETE') {
      obsoleteTitles += 1;
      obsoleteStockValueMinor += valMinor;
    } else if (b.obsolescence_status === 'SUPERSEDED') {
      supersededTitles += 1;
      obsoleteStockValueMinor += valMinor;
    } else {
      currentTitles += 1;
      if (qty <= Number(b.reorder_level || 0)) {
        lowStockTitles += 1;
      }
    }

    const bucket = termBuckets.get(b.term_demand_marker || 'ALL_YEAR')!;
    bucket.isbn_count += 1;
    bucket.total_stock_units += qty;
    const baseNeed = Math.max(qty, Number(b.reorder_level || 0));
    const mult = Math.max(10_000, Number(b.term_demand_multiplier_bps || 10_000));
    bucket.projected_peak_units += Math.ceil((baseNeed * mult) / 10_000);
    if (b.obsolescence_status === 'CURRENT' && qty <= Number(b.reorder_level || 0)) {
      bucket.low_stock_count += 1;
    }
    bucket.stock_value_minor += valMinor;
  }

  let statUnits = 0;
  let statLow = 0;
  let statInvVal = 0;
  let statRetailVal = 0;

  for (const st of opts.stationery_items) {
    const qty = Math.max(0, Number(st.stock_qty || 0));
    const cost = Math.max(0, Number(st.unit_cost_minor || 0));
    const price = Math.max(0, Number(st.sell_price_minor || 0));
    statUnits += qty;
    if (qty <= Number(st.reorder_level || 0)) statLow += 1;
    const invVal = Math.round(qty * cost);
    statInvVal += invVal;
    statRetailVal += Math.round(qty * price);

    const bucket = termBuckets.get(st.term_demand_marker || 'ALL_YEAR')!;
    bucket.stationery_count += 1;
    bucket.total_stock_units += qty;
    const baseNeed = Math.max(qty, Number(st.reorder_level || 0));
    const mult = Math.max(10_000, Number(st.term_demand_multiplier_bps || 10_000));
    bucket.projected_peak_units += Math.ceil((baseNeed * mult) / 10_000);
    if (qty <= Number(st.reorder_level || 0)) bucket.low_stock_count += 1;
    bucket.stock_value_minor += invVal;
  }

  let activeBatches = 0;
  let consUnitsOnHand = 0;
  let consUnitsUnsettled = 0;
  let consPayableDueMinor = 0;
  for (const cb of opts.consignment_batches) {
    if (cb.status === 'OPEN' || cb.status === 'PARTIALLY_SETTLED') activeBatches += 1;
    const m = computeConsignmentBatchMetrics(cb);
    consUnitsOnHand += m.qty_on_hand;
    consUnitsUnsettled += m.qty_sold_unsettled;
    consPayableDueMinor += m.publisher_payable_due_minor;
  }

  const totalSettledMinor = opts.settlements.reduce(
    (s, st) => s + Math.max(0, Number(st.gross_publisher_amount_minor || 0)),
    0
  );

  let openQuotes = 0;
  let confirmedOrPartial = 0;
  let fulfilled = 0;
  let openPipelineMinor = 0;
  let depositsHeldMinor = 0;
  let balanceReceivableMinor = 0;

  for (const ord of opts.school_orders) {
    if (ord.status === 'CANCELLED') continue;
    if (ord.status === 'QUOTATION') {
      openQuotes += 1;
      openPipelineMinor += Math.max(0, Number(ord.quoted_total_minor || 0));
    } else if (ord.status === 'DEPOSIT_PAID' || ord.status === 'CONFIRMED' || ord.status === 'PARTIAL_DISPATCH') {
      confirmedOrPartial += 1;
      openPipelineMinor += Math.max(0, Number(ord.quoted_total_minor || 0));
      depositsHeldMinor += Math.max(0, Number(ord.deposit_paid_minor || 0));
      balanceReceivableMinor += Math.max(0, Number(ord.balance_due_minor || 0));
    } else if (ord.status === 'FULFILLED') {
      fulfilled += 1;
    }
  }

  const breakdown: TermDemandBreakdownRow[] = orderedMarkers.map((m) => {
    const b = termBuckets.get(m)!;
    return { term_marker: m, ...b };
  });

  return {
    as_of_date: opts.as_of_date,
    isbn_summary: {
      total_titles: opts.isbn_entries.length,
      current_titles: currentTitles,
      superseded_titles: supersededTitles,
      obsolete_titles: obsoleteTitles,
      obsolete_stock_value_minor: obsoleteStockValueMinor,
      total_copies_on_hand: totalCopiesOnHand,
      low_stock_titles: lowStockTitles,
      consignment_titles: consignmentTitles,
    },
    stationery_summary: {
      total_items: opts.stationery_items.length,
      total_units: statUnits,
      low_stock_items: statLow,
      inventory_value_minor: statInvVal,
      retail_value_minor: statRetailVal,
    },
    consignment_summary: {
      active_batches: activeBatches,
      units_on_hand: consUnitsOnHand,
      units_sold_unsettled: consUnitsUnsettled,
      publisher_payable_due_minor: consPayableDueMinor,
      total_settled_minor: totalSettledMinor,
    },
    school_orders_summary: {
      open_quotations_count: openQuotes,
      confirmed_or_partial_count: confirmedOrPartial,
      fulfilled_count: fulfilled,
      open_pipeline_minor: openPipelineMinor,
      deposits_held_minor: depositsHeldMinor,
      balance_receivable_minor: balanceReceivableMinor,
    },
    term_demand_breakdown: breakdown,
  };
}
