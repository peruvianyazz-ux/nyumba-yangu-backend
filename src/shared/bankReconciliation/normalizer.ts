import { periodYmFromDate } from '../erpAccounting.ts';
import type {
  NormalizedStatementBatch,
  NormalizedStatementLineInput,
  ReconAccountCode,
  StatementDirection,
  StatementFormat,
} from './types.ts';

export class StatementNormalizeError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'StatementNormalizeError';
    this.code = code;
    this.status = status;
  }
}

export function parseCsvMatrix(csvText: string): string[][] {
  const clean = String(csvText || '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === '"') {
      if (inQuotes && clean[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (ch === ',' && !inQuotes) {
      row.push(cell.trim());
      cell = '';
      continue;
    }
    if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
      continue;
    }
    cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

export function parseDecimalToMinor(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return Math.round(raw * 100);
  }
  const str = String(raw).trim();
  if (!str) return null;
  let negative = false;
  let cleaned = str.replace(/KES|KSH|UGX|TZS|USD|\s|,/gi, '');
  if (/^\(.*\)$/.test(cleaned)) {
    negative = true;
    cleaned = cleaned.slice(1, -1);
  }
  if (cleaned.startsWith('-')) {
    negative = true;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    const numeric = Number(str.replace(/[^0-9.-]/g, ''));
    if (!Number.isFinite(numeric)) return null;
    const minor = Math.round(numeric * 100);
    return negative ? -Math.abs(minor) : minor;
  }
  const [wholePart, fracPart = ''] = cleaned.split('.');
  const paddedFrac = (fracPart + '000').slice(0, 3);
  const cents = Number.parseInt(paddedFrac.slice(0, 2), 10);
  const thirdDigit = Number.parseInt(paddedFrac[2] || '0', 10);
  let totalMinor = Number.parseInt(wholePart || '0', 10) * 100 + cents;
  if (thirdDigit >= 5) totalMinor += 1;
  return negative ? -totalMinor : totalMinor;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

export function normalizeStatementDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 90000) {
    // Excel serial date (days since 1899-12-30)
    const utcMs = Math.round((raw - 25569) * 86_400_000);
    const dt = new Date(utcMs);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
  }
  const s = String(raw).trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD (with optional time)
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    if (isValidCalendarDate(y, m, d)) return `${y}-${m}-${d}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY (Kenyan standard date format, with optional time)
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const p1 = Number.parseInt(dmyMatch[1], 10);
    const p2 = Number.parseInt(dmyMatch[2], 10);
    const y = dmyMatch[3];
    // Prefer DD/MM/YYYY unless second segment > 12 (MM/DD/YYYY)
    const day = p2 > 12 ? p2 : p1;
    const month = p2 > 12 ? p1 : p2;
    const m = String(month).padStart(2, '0');
    const d = String(day).padStart(2, '0');
    if (isValidCalendarDate(y, m, d)) return `${y}-${m}-${d}`;
  }

  // DD MMM YYYY or DD-MMM-YYYY (e.g. 05 Dec 2026 or 05-Dec-2026)
  const textMonthMatch = s.match(/^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s-]+(\d{2,4})/);
  if (textMonthMatch) {
    const d = textMonthMatch[1].padStart(2, '0');
    const m = MONTH_MAP[textMonthMatch[2].slice(0, 3).toLowerCase()];
    const yRaw = textMonthMatch[3];
    const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
    if (m && isValidCalendarDate(y, m, d)) return `${y}-${m}-${d}`;
  }

  return null;
}

function isValidCalendarDate(yStr: string, mStr: string, dStr: string): boolean {
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const d = Number.parseInt(dStr, 10);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function normalizeExternalRef(raw: unknown): string | null {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9/_-]/g, '');
  return cleaned.length >= 2 ? cleaned.slice(0, 64) : null;
}

function extractMpesaOtherParty(details: string, otherPartyCell?: string): string | null {
  const explicit = String(otherPartyCell || '').trim();
  if (explicit && !/^-+$/.test(explicit)) {
    return explicit.slice(0, 120);
  }
  // Common Safaricom patterns: "Customer Transfer from 2547... - JOHN DOE" or "Pay Bill from 07... - JANE"
  const dashSplit = details.split(/\s+-\s+/);
  if (dashSplit.length >= 2) {
    const tail = dashSplit.slice(1).join(' - ').trim();
    if (tail.length >= 2) return tail.slice(0, 120);
  }
  const byMatch = details.match(/(?:from|to)\s+(?:\d+\s*-\s*)?([A-Za-z][A-Za-z\s.'-]{2,60})$/i);
  if (byMatch) {
    return byMatch[1].trim().slice(0, 120);
  }
  return null;
}

function buildLineFingerprint(parts: {
  accountCode: ReconAccountCode;
  txDate: string;
  direction: StatementDirection;
  amountMinor: number;
  externalRef: string | null;
  description: string;
  runningBalanceMinor: number | null;
  lineNo: number;
}): string {
  const descNorm = parts.description
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  const refPart = parts.externalRef || `bal:${parts.runningBalanceMinor ?? 'na'}:${parts.lineNo}`;
  const raw = `${parts.accountCode}|${parts.txDate}|${parts.direction}|${parts.amountMinor}|${refPart}|${descNorm}`;
  // Deterministic FNV-1a 64-bit hex + length suffix (synchronous, 0 crypto overhead)
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fp_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}_${raw.length}`;
}

function findHeaderRowIndex(rows: string[][]): number {
  const limit = Math.min(rows.length, 25);
  for (let i = 0; i < limit; i += 1) {
    const joined = rows[i].map((c) => c.toLowerCase().trim()).join(' | ');
    const looksLikeMpesa =
      /receipt\s*no|receipt\s*number/.test(joined) &&
      (/paid\s*in/.test(joined) || /withdrawn/.test(joined) || /completion\s*time/.test(joined));
    const looksLikeBank =
      /(date|posting\s*date|trans\s*date|value\s*date)/.test(joined) &&
      /(debit|credit|withdrawal|deposit|money\s*in|money\s*out|amount)/.test(joined);
    if (looksLikeMpesa || looksLikeBank) {
      return i;
    }
  }
  return 0;
}

export function detectStatementFormat(
  headers: readonly string[],
  accountCode: ReconAccountCode,
  fileName?: string
): StatementFormat {
  const lower = headers.map((h) => String(h || '').toLowerCase().trim());
  const joined = lower.join(' | ');
  const isXlsx = Boolean(fileName && /\.xlsx?$/i.test(fileName));

  if (/receipt\s*no|receipt\s*number/.test(joined) && (/paid\s*in/.test(joined) || /withdrawn/.test(joined))) {
    if (/a\/c\s*no|account\s*no|bill\s*ref|org\s*account/.test(joined)) {
      return 'MPESA_PAYBILL_CSV';
    }
    return 'MPESA_TILL_CSV';
  }
  if (accountCode === '1020' && /mpesa|safaricom|till|paybill/.test(joined)) {
    return /paybill|account\s*no/.test(joined) ? 'MPESA_PAYBILL_CSV' : 'MPESA_TILL_CSV';
  }
  if (/(value\s*date|narration|particulars|money\s*in|money\s*out|withdrawal|deposit|debit|credit)/.test(joined)) {
    return isXlsx ? 'KENYA_BANK_XLSX' : 'KENYA_BANK_CSV';
  }
  return isXlsx ? 'KENYA_BANK_XLSX' : 'GENERIC_CSV';
}

function findColIndex(headers: readonly string[], patterns: RegExp[]): number {
  return headers.findIndex((h) => patterns.some((rx) => rx.test(h)));
}

function normalizeMpesaRows(
  rows: string[][],
  headerIdx: number,
  format: Extract<StatementFormat, 'MPESA_TILL_CSV' | 'MPESA_PAYBILL_CSV'>,
  accountCode: ReconAccountCode
): { lines: NormalizedStatementLineInput[]; skipped: number } {
  const headers = rows[headerIdx].map((h) => h.toLowerCase().trim());
  const receiptCol = findColIndex(headers, [/receipt\s*no/, /receipt\s*number/, /trans.*id/, /^ref/]);
  const timeCol = findColIndex(headers, [/completion\s*time/, /initiation\s*time/, /date/, /time/]);
  const detailsCol = findColIndex(headers, [/details/, /description/, /narrative/, /particulars/]);
  const statusCol = findColIndex(headers, [/transaction\s*status/, /^status$/]);
  const paidInCol = findColIndex(headers, [/paid\s*in/, /^credit$/, /money\s*in/, /deposit/]);
  const withdrawnCol = findColIndex(headers, [/withdrawn/, /^debit$/, /money\s*out/, /paid\s*out/]);
  const balanceCol = findColIndex(headers, [/balance/]);
  const otherPartyCol = findColIndex(headers, [/other\s*party/, /customer/, /counterparty/, /name/]);
  const acctCol = findColIndex(headers, [/a\/c\s*no/, /account\s*no/, /bill\s*ref/]);

  if (receiptCol < 0 && timeCol < 0) {
    throw new StatementNormalizeError(
      'INVALID_MPESA_HEADER',
      'Could not detect M-Pesa statement columns (Receipt No., Completion Time, Paid In / Withdrawn).'
    );
  }

  const lines: NormalizedStatementLineInput[] = [];
  let skipped = 0;

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cols = rows[i];
    const receiptRaw = receiptCol >= 0 ? cols[receiptCol] : '';
    const externalRef = normalizeExternalRef(receiptRaw);
    if (externalRef && /RECEIPT/i.test(externalRef)) {
      skipped += 1;
      continue;
    }

    const statusText = statusCol >= 0 ? String(cols[statusCol] || '').trim().toLowerCase() : 'completed';
    if (statusText && /(failed|cancelled|declined|reversed)/.test(statusText)) {
      skipped += 1;
      continue;
    }

    const txDate = timeCol >= 0 ? normalizeStatementDate(cols[timeCol]) : null;
    if (!txDate) {
      skipped += 1;
      continue;
    }

    const paidInMinor = paidInCol >= 0 ? Math.max(0, parseDecimalToMinor(cols[paidInCol]) || 0) : 0;
    const withdrawnMinor = withdrawnCol >= 0 ? Math.max(0, parseDecimalToMinor(cols[withdrawnCol]) || 0) : 0;

    if (paidInMinor === 0 && withdrawnMinor === 0) {
      skipped += 1;
      continue;
    }

    const direction: StatementDirection = paidInMinor > 0 ? 'CREDIT' : 'DEBIT';
    const amountMinor = direction === 'CREDIT' ? paidInMinor : withdrawnMinor;
    const detailsBase = detailsCol >= 0 ? String(cols[detailsCol] || '').trim() : '';
    const acctRef = acctCol >= 0 ? String(cols[acctCol] || '').trim() : '';
    const description =
      [detailsBase || (direction === 'CREDIT' ? 'M-Pesa Paid In' : 'M-Pesa Withdrawal / Charge'), acctRef ? `A/C ${acctRef}` : '']
        .filter(Boolean)
        .join(' | ')
        .slice(0, 220);
    const counterparty = extractMpesaOtherParty(
      detailsBase,
      otherPartyCol >= 0 ? cols[otherPartyCol] : undefined
    );
    const runningBalanceMinor =
      balanceCol >= 0 ? parseDecimalToMinor(cols[balanceCol]) : null;
    const lineNo = lines.length + 1;

    lines.push({
      line_no: lineNo,
      tx_date: txDate,
      period_ym: periodYmFromDate(txDate),
      value_date: txDate,
      external_ref: externalRef,
      counterparty_name: counterparty,
      description,
      direction,
      amount_minor: amountMinor,
      running_balance_minor: runningBalanceMinor,
      line_fingerprint: buildLineFingerprint({
        accountCode,
        txDate,
        direction,
        amountMinor,
        externalRef,
        description,
        runningBalanceMinor,
        lineNo,
      }),
      raw_json: JSON.stringify(cols).slice(0, 500),
    });
  }

  return { lines, skipped };
}

function normalizeKenyaBankRows(
  rows: string[][],
  headerIdx: number,
  accountCode: ReconAccountCode
): { lines: NormalizedStatementLineInput[]; skipped: number } {
  const headers = rows[headerIdx].map((h) => h.toLowerCase().trim());
  const dateCol = findColIndex(headers, [/trans.*date/, /posting\s*date/, /booking\s*date/, /^date$/, /tx.*date/]);
  const valueDateCol = findColIndex(headers, [/value\s*date/]);
  const refCol = findColIndex(headers, [/ref/, /cheque/, /chq/, /receipt/, /doc.*no/, /trans.*id/]);
  const descCol = findColIndex(headers, [/desc/, /narration/, /narrative/, /particulars/, /details/, /memo/]);
  const partyCol = findColIndex(headers, [/counterparty/, /beneficiary/, /payer/, /payee/, /customer/, /name/]);
  const debitCol = findColIndex(headers, [/^debit/, /money\s*out/, /withdrawal/, /dr\b/, /paid\s*out/]);
  const creditCol = findColIndex(headers, [/^credit/, /money\s*in/, /deposit/, /cr\b/, /paid\s*in/]);
  const amountCol = findColIndex(headers, [/^amount/, /trans.*amount/, /value/]);
  const drCrCol = findColIndex(headers, [/dr\/cr/, /type/, /indicator/, /side/]);
  const balanceCol = findColIndex(headers, [/balance/]);

  if (dateCol < 0 && valueDateCol < 0) {
    throw new StatementNormalizeError(
      'INVALID_BANK_HEADER',
      'Could not detect transaction date column in bank statement.'
    );
  }
  if (debitCol < 0 && creditCol < 0 && amountCol < 0) {
    throw new StatementNormalizeError(
      'INVALID_BANK_AMOUNT_COLS',
      'Could not detect Debit/Credit or Amount columns in bank statement.'
    );
  }

  const lines: NormalizedStatementLineInput[] = [];
  let skipped = 0;

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const cols = rows[i];
    const txDate =
      (dateCol >= 0 ? normalizeStatementDate(cols[dateCol]) : null) ||
      (valueDateCol >= 0 ? normalizeStatementDate(cols[valueDateCol]) : null);
    if (!txDate) {
      skipped += 1;
      continue;
    }

    const valueDate =
      (valueDateCol >= 0 ? normalizeStatementDate(cols[valueDateCol]) : null) || txDate;

    let direction: StatementDirection | null = null;
    let amountMinor = 0;

    const drMinor = debitCol >= 0 ? Math.abs(parseDecimalToMinor(cols[debitCol]) || 0) : 0;
    const crMinor = creditCol >= 0 ? Math.abs(parseDecimalToMinor(cols[creditCol]) || 0) : 0;

    if (crMinor > 0 && drMinor === 0) {
      direction = 'CREDIT';
      amountMinor = crMinor;
    } else if (drMinor > 0 && crMinor === 0) {
      direction = 'DEBIT';
      amountMinor = drMinor;
    } else if (amountCol >= 0) {
      const signedMinor = parseDecimalToMinor(cols[amountCol]);
      if (signedMinor !== null && signedMinor !== 0) {
        const indicator = drCrCol >= 0 ? String(cols[drCrCol] || '').trim().toUpperCase() : '';
        if (indicator === 'DR' || indicator === 'DEBIT' || indicator === 'D') {
          direction = 'DEBIT';
        } else if (indicator === 'CR' || indicator === 'CREDIT' || indicator === 'C') {
          direction = 'CREDIT';
        } else {
          direction = signedMinor < 0 ? 'DEBIT' : 'CREDIT';
        }
        amountMinor = Math.abs(signedMinor);
      }
    }

    if (!direction || amountMinor <= 0) {
      skipped += 1;
      continue;
    }

    const descRaw = descCol >= 0 ? String(cols[descCol] || '').trim() : '';
    if (/^(opening|closing|brought\s*forward|carried\s*forward)\s*balance/i.test(descRaw)) {
      skipped += 1;
      continue;
    }

    const refFromCol = refCol >= 0 ? normalizeExternalRef(cols[refCol]) : null;
    const inlineRefMatch = !refFromCol
      ? descRaw.match(/\b([A-Z]{2,4}[0-9A-Z]{6,14}|FT[0-9A-Z]{6,14}|MPS[0-9A-Z]{5,14})\b/i)
      : null;
    const externalRef = refFromCol || (inlineRefMatch ? normalizeExternalRef(inlineRefMatch[1]) : null);
    const counterparty =
      (partyCol >= 0 ? String(cols[partyCol] || '').trim().slice(0, 120) : '') ||
      extractMpesaOtherParty(descRaw);
    const description = (descRaw || (direction === 'CREDIT' ? 'Bank Deposit' : 'Bank Debit')).slice(0, 220);
    const runningBalanceMinor = balanceCol >= 0 ? parseDecimalToMinor(cols[balanceCol]) : null;
    const lineNo = lines.length + 1;

    lines.push({
      line_no: lineNo,
      tx_date: txDate,
      period_ym: periodYmFromDate(txDate),
      value_date: valueDate,
      external_ref: externalRef,
      counterparty_name: counterparty || null,
      description,
      direction,
      amount_minor: amountMinor,
      running_balance_minor: runningBalanceMinor,
      line_fingerprint: buildLineFingerprint({
        accountCode,
        txDate,
        direction,
        amountMinor,
        externalRef,
        description,
        runningBalanceMinor,
        lineNo,
      }),
      raw_json: JSON.stringify(cols).slice(0, 500),
    });
  }

  return { lines, skipped };
}

export function normalizeStatementMatrix(opts: {
  rows: string[][];
  accountCode: ReconAccountCode;
  formatOverride?: StatementFormat | 'AUTO';
  fileName?: string;
}): NormalizedStatementBatch {
  const nonEmptyRows = opts.rows.filter(
    (r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim().length > 0)
  );
  if (nonEmptyRows.length < 2) {
    throw new StatementNormalizeError(
      'EMPTY_STATEMENT',
      'Statement file must contain a header row and at least one transaction row.'
    );
  }

  const headerIdx = findHeaderRowIndex(nonEmptyRows);
  const headers = nonEmptyRows[headerIdx];
  const detectedFormat =
    opts.formatOverride && opts.formatOverride !== 'AUTO'
      ? opts.formatOverride
      : detectStatementFormat(headers, opts.accountCode, opts.fileName);

  const normalized =
    detectedFormat === 'MPESA_TILL_CSV' || detectedFormat === 'MPESA_PAYBILL_CSV'
      ? normalizeMpesaRows(nonEmptyRows, headerIdx, detectedFormat, opts.accountCode)
      : normalizeKenyaBankRows(nonEmptyRows, headerIdx, opts.accountCode);

  if (normalized.lines.length === 0) {
    throw new StatementNormalizeError(
      'NO_VALID_LINES',
      'No valid credit or debit statement rows could be normalised from this file.'
    );
  }

  let totalCreditMinor = 0;
  let totalDebitMinor = 0;
  for (const ln of normalized.lines) {
    if (ln.direction === 'CREDIT') totalCreditMinor += ln.amount_minor;
    else totalDebitMinor += ln.amount_minor;
  }

  return {
    format: detectedFormat,
    account_code: opts.accountCode,
    row_count: normalized.lines.length,
    skipped_rows: normalized.skipped,
    total_credit_minor: totalCreditMinor,
    total_debit_minor: totalDebitMinor,
    lines: normalized.lines,
  };
}

export function normalizeStatementCsv(opts: {
  csvText: string;
  accountCode: ReconAccountCode;
  formatOverride?: StatementFormat | 'AUTO';
  fileName?: string;
}): NormalizedStatementBatch {
  return normalizeStatementMatrix({
    rows: parseCsvMatrix(opts.csvText),
    accountCode: opts.accountCode,
    formatOverride: opts.formatOverride,
    fileName: opts.fileName,
  });
}
