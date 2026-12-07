import type { PostingJournalInput, PostingLineInput } from '../accounting/posting.ts';
import { periodYmFromDate } from '../erpAccounting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type { TaxRateRow, TaxVerificationStatus } from '../tax/engine.ts';
import { TAX_COA_CODES } from '../tax/engine.ts';
import { buildKraItemCode, formatKraDateYyyymmdd, mapUnitToKraPkgUnitCd, mapUnitToKraQtyUnitCd } from '../etims.ts';
import type { KraTaxTypeCode, VendorSku } from '../types.ts';

export type EtimsSubmissionStatus =
  | 'queued'
  | 'sent'
  | 'accepted'
  | 'rejected'
  | 'retrying';

export type EtimsSubmissionDocKind =
  | 'POS_SALE'
  | 'CREDIT_NOTE'
  | 'BUYER_INITIATED'
  | 'REVERSE_INVOICE';

export type EtimsResolutionStatus = 'OPEN' | 'RESOLVED' | 'IGNORED';

export type ReverseInvoiceType = 'BUYER_INITIATED' | 'REVERSE_INVOICE';

export type SmallSupplierStatus =
  | 'UNREGISTERED_SMALL'
  | 'NON_VAT_PRESUMPTIVE'
  | 'TOT_REGISTERED'
  | 'NEEDS_VERIFICATION';

export type ReverseSettlementMode = 'AP_CREDIT' | 'CASH' | 'MPESA' | 'BANK';

/**
 * KRA eTIMS saveStockIO Stock In/Out movement type codes (sarTyCd).
 */
export type KraStockMovementCode =
  | '01' // Import Incoming
  | '02' // Purchase Incoming
  | '03' // Return Incoming
  | '04' // Stock Movement Incoming (Branch Transfer In)
  | '05' // Processing Incoming
  | '06' // Adjustment Incoming
  | '11' // Sale Outgoing
  | '12' // Return Outgoing (Supplier Return / Credit Note non-damaged)
  | '13' // Stock Movement Outgoing (Branch Transfer Out)
  | '14' // Processing Outgoing
  | '15' // Discarding / Damaged / Expired Write-off
  | '16'; // Adjustment Outgoing

export interface KraStockMovementSpec {
  code: KraStockMovementCode;
  direction: 'IN' | 'OUT';
  label: string;
  description: string;
}

export const KRA_STOCK_MOVEMENT_SPECS: ReadonlyArray<KraStockMovementSpec> = [
  { code: '01', direction: 'IN', label: '01 · Import Incoming', description: 'Imported goods receipt into bonded/branch stock' },
  { code: '02', direction: 'IN', label: '02 · Purchase Incoming', description: 'Local or buyer-initiated purchase receipt' },
  { code: '03', direction: 'IN', label: '03 · Customer Return In', description: 'Resalable customer return restocked' },
  { code: '04', direction: 'IN', label: '04 · Transfer Incoming', description: 'Inter-branch stock transfer received' },
  { code: '05', direction: 'IN', label: '05 · Processing Incoming', description: 'Manufactured / repacked output incoming' },
  { code: '06', direction: 'IN', label: '06 · Stocktake Gain (+)', description: 'Positive stock adjustment / count surplus' },
  { code: '11', direction: 'OUT', label: '11 · Sale Outgoing', description: 'POS / invoice sales stock deduction' },
  { code: '12', direction: 'OUT', label: '12 · Return to Supplier', description: 'Goods returned to supplier' },
  { code: '13', direction: 'OUT', label: '13 · Transfer Outgoing', description: 'Inter-branch stock transfer dispatched' },
  { code: '14', direction: 'OUT', label: '14 · Processing Outgoing', description: 'Raw materials issued to processing' },
  { code: '15', direction: 'OUT', label: '15 · Spoilage / Damage', description: 'Damaged, wasted or expired write-off' },
  { code: '16', direction: 'OUT', label: '16 · Stocktake Loss (-)', description: 'Negative stock adjustment / shrinkage' },
];

export function getKraStockMovementSpec(code: string): KraStockMovementSpec {
  const found = KRA_STOCK_MOVEMENT_SPECS.find((s) => s.code === String(code || '').trim());
  if (found) return found;
  throw new Error(`Unsupported KRA sarTyCd movement code '${code}'.`);
}

export function normalizeSubmissionStatus(raw: unknown): EtimsSubmissionStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'accepted' || s === 'fiscalized' || s === 'vscu_signed' || s === 'credit_note' || s === 'synced') {
    return 'accepted';
  }
  if (s === 'rejected' || s === 'failed') {
    return 'rejected';
  }
  if (s === 'retrying') {
    return 'retrying';
  }
  if (s === 'sent' || s === 'submitted') {
    return 'sent';
  }
  // pending, pending_oscu, vscu_queued, queued_offline, queued -> queued
  return 'queued';
}

const VALID_TRANSITIONS: Record<EtimsSubmissionStatus, ReadonlySet<EtimsSubmissionStatus>> = {
  queued: new Set(['queued', 'sent', 'accepted', 'rejected', 'retrying']),
  sent: new Set(['sent', 'accepted', 'rejected', 'retrying']),
  retrying: new Set(['retrying', 'sent', 'accepted', 'rejected']),
  rejected: new Set(['rejected', 'queued', 'retrying']),
  accepted: new Set(['accepted']), // Terminal compliance state
};

export function canTransitionSubmissionStatus(
  fromStatus: EtimsSubmissionStatus,
  toStatus: EtimsSubmissionStatus
): boolean {
  return VALID_TRANSITIONS[fromStatus]?.has(toStatus) ?? false;
}

export function assertValidSubmissionTransition(
  fromStatus: EtimsSubmissionStatus,
  toStatus: EtimsSubmissionStatus
): void {
  if (!canTransitionSubmissionStatus(fromStatus, toStatus)) {
    throw new Error(`Invalid eTIMS submission status transition: '${fromStatus}' -> '${toStatus}'.`);
  }
}

export function computeNextRetryIso(
  attempts: number,
  baseBackoffSeconds = 60,
  nowMs = Date.now()
): string {
  const safeBase = Math.max(10, Math.min(3600, Math.trunc(baseBackoffSeconds || 60)));
  const exp = Math.min(6, Math.max(0, Math.trunc(attempts || 1) - 1));
  const delaySec = Math.min(86_400, safeBase * (2 ** exp));
  return new Date(nowMs + delaySec * 1000).toISOString();
}

export interface EtimsComplianceBadgeResult {
  canonicalStatus: EtimsSubmissionStatus;
  isCompliantTaxInvoice: boolean;
  isProvisionalOffline: boolean;
  documentTitle: string;
  badgeText: string;
  bannerText: string;
}

/**
 * STRICT COMPLIANCE LABELLING GUARD:
 * An offline, queued, sent, retrying, or rejected receipt (or one missing a KRA CU Invoice No)
 * MUST NEVER be described as a "Tax Invoice" or "Compliant Tax Invoice".
 */
export function getEtimsComplianceBadge(input: {
  status?: string | null;
  mode?: string | null;
  cuInvcNo?: string | null;
  rcptTyCd?: string | null;
  queuedOffline?: boolean | null;
}): EtimsComplianceBadgeResult {
  const mode = String(input.mode || '').trim().toLowerCase();
  const isCreditNote = String(input.rcptTyCd || '').trim().toUpperCase() === 'R';
  const canonicalStatus = normalizeSubmissionStatus(input.status);
  const cuInvcNo = String(input.cuInvcNo || '').trim();
  const hasSignedCu = cuInvcNo.length > 0;

  // Compliant ONLY when KRA has accepted the submission AND issued a CU invoice/credit-note number
  const isCompliant =
    canonicalStatus === 'accepted' &&
    hasSignedCu &&
    input.queuedOffline !== true;

  if (isCompliant) {
    return {
      canonicalStatus: 'accepted',
      isCompliantTaxInvoice: true,
      isProvisionalOffline: false,
      documentTitle: isCreditNote ? 'KRA COMPLIANT CREDIT NOTE' : 'COMPLIANT KRA TAX INVOICE',
      badgeText: 'KRA ACCEPTED · TAX INVOICE',
      bannerText: `Accepted by KRA eTIMS (CU Invoice No: ${cuInvcNo}).`,
    };
  }

  if (!mode || mode === 'disabled') {
    return {
      canonicalStatus: 'queued',
      isCompliantTaxInvoice: false,
      isProvisionalOffline: true,
      documentTitle: isCreditNote
        ? 'PROVISIONAL CREDIT MEMO (NOT A KRA CREDIT NOTE)'
        : 'PROVISIONAL RECEIPT (NOT A TAX INVOICE)',
      badgeText: 'NOT A TAX INVOICE',
      bannerText: 'PROVISIONAL RECEIPT — eTIMS not enabled or not submitted. Not a compliant KRA tax invoice.',
    };
  }

  if (canonicalStatus === 'rejected') {
    return {
      canonicalStatus: 'rejected',
      isCompliantTaxInvoice: false,
      isProvisionalOffline: true,
      documentTitle: isCreditNote
        ? 'REJECTED CREDIT NOTE DRAFT (NOT A KRA TAX DOCUMENT)'
        : 'PROVISIONAL RECEIPT — eTIMS REJECTED (NOT A TAX INVOICE)',
      badgeText: 'REJECTED · NOT A TAX INVOICE',
      bannerText: 'REJECTED BY KRA eTIMS — Not a compliant tax invoice. Review rejection reason and resubmit.',
    };
  }

  const stateHint =
    canonicalStatus === 'sent'
      ? 'SENT / AWAITING KRA ACCEPTANCE'
      : canonicalStatus === 'retrying'
        ? 'RETRYING eTIMS SYNC'
        : canonicalStatus === 'accepted' && !hasSignedCu
          ? 'MISSING KRA CU INVOICE NO'
          : 'QUEUED OFFLINE';

  return {
    canonicalStatus,
    isCompliantTaxInvoice: false,
    isProvisionalOffline: true,
    documentTitle: isCreditNote
      ? 'PROVISIONAL CREDIT RECEIPT (NOT A COMPLIANT KRA CREDIT NOTE)'
      : 'PROVISIONAL OFFLINE RECEIPT (NOT A TAX INVOICE)',
    badgeText: `PROVISIONAL · ${stateHint}`,
    bannerText: `PROVISIONAL OFFLINE RECEIPT — NOT A COMPLIANT TAX INVOICE UNTIL ACCEPTED BY KRA (${stateHint}).`,
  };
}

export interface SubmissionReconcileRecord {
  id: string;
  receipt_id: string;
  receipt_no?: string | null;
  invc_no: number;
  doc_kind: EtimsSubmissionDocKind | string;
  rcpt_ty_cd: string;
  status: EtimsSubmissionStatus | string;
  cu_invc_no?: string | null;
  sales_date: string;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  journal_id?: string | null;
  kra_result_cd?: string | null;
  rejection_reason?: string | null;
}

export interface LedgerTaxRowForEtimsRecon {
  source_id: string;
  receipt_no?: string | null;
  tx_date: string;
  doc_type: string;
  direction?: 'OUTPUT' | 'INPUT' | string;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  journal_id?: string | null;
}

export interface EtimsReconciliationBucketRow {
  source_id: string;
  receipt_no: string;
  sales_date: string;
  submission_status: EtimsSubmissionStatus | 'MISSING';
  doc_kind: string;
  cu_invc_no: string | null;
  ledger_taxable_minor: number;
  ledger_tax_minor: number;
  ledger_total_minor: number;
  etims_taxable_minor: number;
  etims_tax_minor: number;
  etims_total_minor: number;
  variance_tax_minor: number;
  variance_total_minor: number;
  reconcile_status:
    | 'MATCHED_ACCEPTED'
    | 'PROVISIONAL_PENDING'
    | 'REJECTED'
    | 'AMOUNT_MISMATCH'
    | 'LEDGER_ONLY'
    | 'ETIMS_ONLY';
  rejection_reason: string | null;
}

export interface EtimsSubmissionLedgerReconciliation {
  period_ym: string;
  total_ledger_docs: number;
  total_submissions: number;
  accepted_count: number;
  queued_or_retrying_count: number;
  sent_count: number;
  rejected_count: number;
  matched_accepted_count: number;
  ledger_only_count: number;
  etims_only_count: number;
  mismatch_count: number;
  ledger_output_tax_minor: number;
  accepted_etims_tax_minor: number;
  provisional_pending_tax_minor: number;
  rejected_etims_tax_minor: number;
  accepted_vs_ledger_variance_minor: number;
  rows: EtimsReconciliationBucketRow[];
}

export function reconcileEtimsSubmissionsAgainstLedger(opts: {
  periodYm: string;
  submissions: readonly SubmissionReconcileRecord[];
  ledgerRows: readonly LedgerTaxRowForEtimsRecon[];
}): EtimsSubmissionLedgerReconciliation {
  const ledgerMap = new Map<string, LedgerTaxRowForEtimsRecon>();
  for (const row of opts.ledgerRows) {
    if (row.direction && row.direction !== 'OUTPUT' && row.doc_type !== 'REVERSE_INVOICE') {
      continue;
    }
    const existing = ledgerMap.get(row.source_id);
    if (existing) {
      ledgerMap.set(row.source_id, {
        ...existing,
        taxable_minor: existing.taxable_minor + Math.trunc(row.taxable_minor || 0),
        tax_minor: existing.tax_minor + Math.trunc(row.tax_minor || 0),
        total_minor: existing.total_minor + Math.trunc(row.total_minor || 0),
      });
    } else {
      ledgerMap.set(row.source_id, {
        ...row,
        taxable_minor: Math.trunc(row.taxable_minor || 0),
        tax_minor: Math.trunc(row.tax_minor || 0),
        total_minor: Math.trunc(row.total_minor || 0),
      });
    }
  }

  const subMap = new Map<string, SubmissionReconcileRecord>();
  for (const sub of opts.submissions) {
    subMap.set(sub.receipt_id, sub);
  }

  let acceptedCount = 0;
  let queuedOrRetryingCount = 0;
  let sentCount = 0;
  let rejectedCount = 0;
  let matchedAcceptedCount = 0;
  let ledgerOnlyCount = 0;
  let etimsOnlyCount = 0;
  let mismatchCount = 0;
  let ledgerOutputTaxMinor = 0;
  let acceptedEtimsTaxMinor = 0;
  let provisionalPendingTaxMinor = 0;
  let rejectedEtimsTaxMinor = 0;

  const rows: EtimsReconciliationBucketRow[] = [];
  const allKeys = new Set<string>([...ledgerMap.keys(), ...subMap.keys()]);

  for (const key of allKeys) {
    const l = ledgerMap.get(key);
    const s = subMap.get(key);
    const lTaxable = l ? Math.trunc(l.taxable_minor || 0) : 0;
    const lTax = l ? Math.trunc(l.tax_minor || 0) : 0;
    const lTotal = l ? Math.trunc(l.total_minor || 0) : 0;
    if (l && (!l.direction || l.direction === 'OUTPUT')) {
      ledgerOutputTaxMinor += lTax;
    }

    const sign = s?.rcpt_ty_cd === 'R' ? -1 : 1;
    const sStatus = s ? normalizeSubmissionStatus(s.status) : 'MISSING';
    const sTaxable = s ? Math.trunc(s.taxable_minor || 0) * sign : 0;
    const sTax = s ? Math.trunc(s.tax_minor || 0) * sign : 0;
    const sTotal = s ? Math.trunc(s.total_minor || 0) * sign : 0;

    if (s) {
      if (sStatus === 'accepted') {
        acceptedCount += 1;
        acceptedEtimsTaxMinor += sTax;
      } else if (sStatus === 'rejected') {
        rejectedCount += 1;
        rejectedEtimsTaxMinor += sTax;
      } else if (sStatus === 'sent') {
        sentCount += 1;
        provisionalPendingTaxMinor += sTax;
      } else {
        queuedOrRetryingCount += 1;
        provisionalPendingTaxMinor += sTax;
      }
    }

    const taxVar = lTax - sTax;
    const totalVar = lTotal - sTotal;

    let reconcileStatus: EtimsReconciliationBucketRow['reconcile_status'];
    if (l && !s) {
      reconcileStatus = 'LEDGER_ONLY';
      ledgerOnlyCount += 1;
    } else if (!l && s) {
      reconcileStatus = 'ETIMS_ONLY';
      etimsOnlyCount += 1;
    } else if (sStatus === 'rejected') {
      reconcileStatus = 'REJECTED';
    } else if (sStatus !== 'accepted') {
      reconcileStatus = 'PROVISIONAL_PENDING';
    } else if (Math.abs(taxVar) > 100 || Math.abs(totalVar) > 100) {
      reconcileStatus = 'AMOUNT_MISMATCH';
      mismatchCount += 1;
    } else {
      reconcileStatus = 'MATCHED_ACCEPTED';
      matchedAcceptedCount += 1;
    }

    rows.push({
      source_id: key,
      receipt_no: String(l?.receipt_no || s?.receipt_no || key),
      sales_date: String(l?.tx_date || s?.sales_date || '').slice(0, 10),
      submission_status: sStatus,
      doc_kind: String(s?.doc_kind || l?.doc_type || 'POS_SALE'),
      cu_invc_no: s?.cu_invc_no || null,
      ledger_taxable_minor: lTaxable,
      ledger_tax_minor: lTax,
      ledger_total_minor: lTotal,
      etims_taxable_minor: sTaxable,
      etims_tax_minor: sTax,
      etims_total_minor: sTotal,
      variance_tax_minor: taxVar,
      variance_total_minor: totalVar,
      reconcile_status: reconcileStatus,
      rejection_reason: s?.rejection_reason || null,
    });
  }

  rows.sort((a, b) => b.sales_date.localeCompare(a.sales_date));

  return {
    period_ym: opts.periodYm,
    total_ledger_docs: ledgerMap.size,
    total_submissions: subMap.size,
    accepted_count: acceptedCount,
    queued_or_retrying_count: queuedOrRetryingCount,
    sent_count: sentCount,
    rejected_count: rejectedCount,
    matched_accepted_count: matchedAcceptedCount,
    ledger_only_count: ledgerOnlyCount,
    etims_only_count: etimsOnlyCount,
    mismatch_count: mismatchCount,
    ledger_output_tax_minor: ledgerOutputTaxMinor,
    accepted_etims_tax_minor: acceptedEtimsTaxMinor,
    provisional_pending_tax_minor: provisionalPendingTaxMinor,
    rejected_etims_tax_minor: rejectedEtimsTaxMinor,
    accepted_vs_ledger_variance_minor: ledgerOutputTaxMinor - acceptedEtimsTaxMinor,
    rows,
  };
}

export interface ReverseInvoiceLineInput {
  sku_id?: string;
  item_cd?: string;
  item_nm: string;
  qty: number;
  unit_price_minor: number;
  pkg_unit_cd?: string;
  qty_unit_cd?: string;
  item_cls_cd?: string;
}

export interface ReverseInvoiceCalculatedLine {
  line_no: number;
  sku_id: string | null;
  item_cd: string;
  item_nm: string;
  qty: number;
  unit_price_minor: number;
  taxable_minor: number;
  tax_minor: number;
  wht_minor: number;
  total_minor: number;
  pkg_unit_cd: string;
  qty_unit_cd: string;
  item_cls_cd: string;
}

export interface ReverseInvoiceCalculationResult {
  invoice_type: ReverseInvoiceType;
  tx_date: string;
  rate_bps: number;
  wht_rate_bps: number;
  rule_version: string;
  tax_rate_id: string | null;
  verification_status: TaxVerificationStatus;
  tax_inclusive: boolean;
  taxable_minor: number;
  tax_minor: number;
  wht_minor: number;
  total_minor: number;
  net_payable_minor: number;
  lines: ReverseInvoiceCalculatedLine[];
}

export function calculateReverseInvoiceMinor(opts: {
  invoiceType: ReverseInvoiceType;
  txDate: string;
  vatRateRow: Pick<TaxRateRow, 'id' | 'rate_bps' | 'rule_version' | 'verification_status'> | null;
  whtRateRow?: Pick<TaxRateRow, 'id' | 'rate_bps' | 'rule_version' | 'verification_status'> | null;
  taxInclusive?: boolean;
  isVatClaimable?: boolean;
  lines: readonly ReverseInvoiceLineInput[];
}): ReverseInvoiceCalculationResult {
  if (!opts.lines || opts.lines.length === 0) {
    throw new Error('Reverse invoice requires at least one item line.');
  }
  const rateBps = Math.max(0, Math.trunc(Number(opts.vatRateRow?.rate_bps ?? 0)));
  const whtRateBps = Math.max(0, Math.trunc(Number(opts.whtRateRow?.rate_bps ?? 0)));
  const taxInclusive = opts.taxInclusive === true;
  const verificationStatus: TaxVerificationStatus =
    opts.vatRateRow?.verification_status === 'VERIFIED' &&
    (!opts.whtRateRow || opts.whtRateRow.verification_status === 'VERIFIED')
      ? 'VERIFIED'
      : 'NEEDS_VERIFICATION';

  let sumTaxable = 0;
  let sumTax = 0;
  let sumWht = 0;
  let sumTotal = 0;

  const calculatedLines: ReverseInvoiceCalculatedLine[] = opts.lines.map((line, idx) => {
    const qty = Math.max(0.001, Number(line.qty || 0));
    const unitMinor = Math.max(0, Math.trunc(Number(line.unit_price_minor || 0)));
    const rawLineMinor = Math.round(qty * unitMinor);

    let taxableMinor = rawLineMinor;
    let taxMinor = 0;
    let totalMinor = rawLineMinor;

    if (rateBps > 0) {
      if (taxInclusive) {
        taxableMinor = Math.round((rawLineMinor * 10_000) / (10_000 + rateBps));
        taxMinor = rawLineMinor - taxableMinor;
        totalMinor = rawLineMinor;
      } else {
        taxableMinor = rawLineMinor;
        taxMinor = Math.round((taxableMinor * rateBps) / 10_000);
        totalMinor = taxableMinor + taxMinor;
      }
    }

    const whtMinor = whtRateBps > 0 ? Math.round((taxableMinor * whtRateBps) / 10_000) : 0;

    sumTaxable += taxableMinor;
    sumTax += taxMinor;
    sumWht += whtMinor;
    sumTotal += totalMinor;

    const cleanCode = (line.item_cd || line.sku_id || `SMALLSUP${idx + 1}`)
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, 20);

    return {
      line_no: idx + 1,
      sku_id: line.sku_id || null,
      item_cd: cleanCode,
      item_nm: String(line.item_nm || 'Small Supplier Purchase').trim().slice(0, 140),
      qty,
      unit_price_minor: unitMinor,
      taxable_minor: taxableMinor,
      tax_minor: taxMinor,
      wht_minor: whtMinor,
      total_minor: totalMinor,
      pkg_unit_cd: (line.pkg_unit_cd || 'NT').slice(0, 5),
      qty_unit_cd: (line.qty_unit_cd || 'U').slice(0, 5),
      item_cls_cd: (line.item_cls_cd || '50192100').slice(0, 10),
    };
  });

  const netPayableMinor = Math.max(0, sumTotal - sumWht);

  return {
    invoice_type: opts.invoiceType,
    tx_date: opts.txDate.slice(0, 10),
    rate_bps: rateBps,
    wht_rate_bps: whtRateBps,
    rule_version: opts.vatRateRow?.rule_version || 'unverified-default',
    tax_rate_id: opts.vatRateRow?.id || null,
    verification_status: verificationStatus,
    tax_inclusive: taxInclusive,
    taxable_minor: sumTaxable,
    tax_minor: sumTax,
    wht_minor: sumWht,
    total_minor: sumTotal,
    net_payable_minor: netPayableMinor,
    lines: calculatedLines,
  };
}

function settlementCreditAccountCode(mode: ReverseSettlementMode): string {
  switch (mode) {
    case 'CASH':
      return '1010';
    case 'MPESA':
      return '1020';
    case 'BANK':
      return '1030';
    case 'AP_CREDIT':
    default:
      return '2010';
  }
}

/**
 * Posts balanced journal for Buyer-Initiated / Reverse Invoice purchase from small supplier:
 * - Debit 1300 Inventory (or 5010 if non-stock) for taxable cost
 * - Debit 1350 Input VAT Receivable (if claimable > 0; or 5296 if non-claimable & VAT > 0)
 * - Credit 2100 Output VAT Payable (for self-assessed REVERSE_INVOICE charge if applicable) OR Credit 2120 WHT Payable
 * - Credit 2010 AP / 1010 Cash / 1020 M-Pesa / 1030 Bank for net cash/payable to supplier
 */
export function buildReverseInvoiceJournalInput(opts: {
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  invoiceId: string;
  invoiceNo: string;
  supplierName: string;
  settlementMode: ReverseSettlementMode;
  calculation: ReverseInvoiceCalculationResult;
  isStockPurchase?: boolean;
  isVatClaimable?: boolean;
  actorUid?: string;
}): PostingJournalInput {
  const c = opts.calculation;
  const assetCode = opts.isStockPurchase !== false ? '1300' : '5010';
  const settleCode = settlementCreditAccountCode(opts.settlementMode);
  const lines: PostingLineInput[] = [];

  if (c.invoice_type === 'REVERSE_INVOICE') {
    // Reverse-charge mechanism: business purchases net from small supplier and self-assesses VAT
    lines.push({
      account_code: assetCode,
      debit_minor: c.taxable_minor,
      credit_minor: 0,
      line_memo: `Reverse invoice goods (${opts.invoiceNo})`,
    });
    if (c.tax_minor > 0) {
      lines.push({
        account_code: opts.isVatClaimable !== false ? TAX_COA_CODES.VAT_INPUT : TAX_COA_CODES.EXCISE_NON_RECOVERABLE_EXPENSE,
        debit_minor: c.tax_minor,
        credit_minor: 0,
        line_memo: opts.isVatClaimable !== false ? 'Reverse-charge Input VAT' : 'Non-claimable reverse VAT',
      });
      lines.push({
        account_code: TAX_COA_CODES.VAT_OUTPUT,
        debit_minor: 0,
        credit_minor: c.tax_minor,
        line_memo: 'Reverse-charge self-assessed Output VAT',
      });
    }
    if (c.wht_minor > 0) {
      lines.push({
        account_code: TAX_COA_CODES.WHT_PAYABLE,
        debit_minor: 0,
        credit_minor: c.wht_minor,
        line_memo: 'Withholding tax deducted from supplier',
      });
    }
    const netSupplierPayable = Math.max(0, c.taxable_minor - c.wht_minor);
    if (netSupplierPayable > 0) {
      lines.push({
        account_code: settleCode,
        debit_minor: 0,
        credit_minor: netSupplierPayable,
        line_memo: `Payable/Paid to ${opts.supplierName}`,
      });
    }
  } else {
    // BUYER_INITIATED invoice issued by buyer on behalf of small supplier
    lines.push({
      account_code: assetCode,
      debit_minor: c.taxable_minor,
      credit_minor: 0,
      line_memo: `Buyer-initiated purchase (${opts.invoiceNo})`,
    });
    if (c.tax_minor > 0) {
      lines.push({
        account_code: opts.isVatClaimable !== false ? TAX_COA_CODES.VAT_INPUT : TAX_COA_CODES.EXCISE_NON_RECOVERABLE_EXPENSE,
        debit_minor: c.tax_minor,
        credit_minor: 0,
        line_memo: 'Buyer-initiated eTIMS Input VAT',
      });
    }
    if (c.wht_minor > 0) {
      lines.push({
        account_code: TAX_COA_CODES.WHT_PAYABLE,
        debit_minor: 0,
        credit_minor: c.wht_minor,
        line_memo: 'WHT payable on small-supplier purchase',
      });
    }
    if (c.net_payable_minor > 0) {
      lines.push({
        account_code: settleCode,
        debit_minor: 0,
        credit_minor: c.net_payable_minor,
        line_memo: `Buyer-initiated settlement to ${opts.supplierName}`,
      });
    }
  }

  return {
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId || opts.businessId,
    branch_id: opts.branchId,
    entry_date: c.tx_date,
    source_type: 'AP_BILL',
    source_id: opts.invoiceId,
    memo: `${c.invoice_type === 'REVERSE_INVOICE' ? 'Reverse Invoice' : 'Buyer-Initiated Invoice'} ${opts.invoiceNo} — ${opts.supplierName} (${c.rule_version})`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actorUid || 'system',
    lines,
  };
}

export function buildBuyerInitiatedTrnsPurchasePayload(opts: {
  tin: string;
  bhfId: string;
  invcNo: number;
  supplierName: string;
  supplierPin?: string | null;
  supplierIdNo?: string | null;
  invoiceType: ReverseInvoiceType;
  taxTyCd: KraTaxTypeCode;
  calc: ReverseInvoiceCalculationResult;
  cashierName?: string;
}): Record<string, unknown> {
  const actor = (opts.cashierName || 'Procurement').slice(0, 60);
  const dt8 = formatKraDateYyyymmdd(opts.calc.tx_date);
  return {
    tin: String(opts.tin || '').trim().toUpperCase(),
    bhfId: String(opts.bhfId || '00').trim().padStart(2, '0'),
    invcNo: opts.invcNo,
    orgInvcNo: 0,
    spplrTin: opts.supplierPin ? opts.supplierPin.trim().toUpperCase() : null,
    spplrNm: opts.supplierName.trim().slice(0, 60),
    spplrIdNo: opts.supplierIdNo ? opts.supplierIdNo.trim().slice(0, 30) : null,
    spplrBhfId: '00',
    regTyCd: opts.invoiceType === 'REVERSE_INVOICE' ? 'R' : 'M',
    pchsTyCd: 'N',
    rcptTyCd: 'P',
    pmtTyCd: '01',
    pchsSttsCd: '02',
    pchsDt: dt8,
    totItemCnt: opts.calc.lines.length,
    taxblAmtA: opts.taxTyCd === 'A' ? minorToKes(opts.calc.taxable_minor) : 0,
    taxblAmtB: opts.taxTyCd === 'B' ? minorToKes(opts.calc.taxable_minor) : 0,
    taxblAmtC: opts.taxTyCd === 'C' ? minorToKes(opts.calc.taxable_minor) : 0,
    taxblAmtD: opts.taxTyCd === 'D' ? minorToKes(opts.calc.taxable_minor) : 0,
    taxblAmtE: opts.taxTyCd === 'E' ? minorToKes(opts.calc.taxable_minor) : 0,
    taxAmtA: opts.taxTyCd === 'A' ? minorToKes(opts.calc.tax_minor) : 0,
    taxAmtB: opts.taxTyCd === 'B' ? minorToKes(opts.calc.tax_minor) : 0,
    taxAmtC: opts.taxTyCd === 'C' ? minorToKes(opts.calc.tax_minor) : 0,
    taxAmtD: opts.taxTyCd === 'D' ? minorToKes(opts.calc.tax_minor) : 0,
    taxAmtE: opts.taxTyCd === 'E' ? minorToKes(opts.calc.tax_minor) : 0,
    totTaxblAmt: minorToKes(opts.calc.taxable_minor),
    totTaxAmt: minorToKes(opts.calc.tax_minor),
    totAmt: minorToKes(opts.calc.total_minor),
    regrId: actor,
    regrNm: actor,
    modrId: actor,
    modrNm: actor,
    itemList: opts.calc.lines.map((ln) => ({
      itemSeq: ln.line_no,
      itemCd: ln.item_cd,
      itemClsCd: ln.item_cls_cd,
      itemNm: ln.item_nm,
      pkgUnitCd: ln.pkg_unit_cd,
      pkg: 1,
      qtyUnitCd: ln.qty_unit_cd,
      qty: ln.qty,
      prc: minorToKes(ln.unit_price_minor),
      splyAmt: minorToKes(ln.taxable_minor),
      dcRt: 0,
      dcAmt: 0,
      taxTyCd: opts.taxTyCd,
      taxblAmt: minorToKes(ln.taxable_minor),
      taxAmt: minorToKes(ln.tax_minor),
      totAmt: minorToKes(ln.total_minor),
    })),
  };
}

export function buildKraStockMasterPayload(opts: {
  tin: string;
  bhfId: string;
  sku: Pick<VendorSku, 'sku_code' | 'name' | 'category' | 'unit' | 'tax_ty_cd' | 'item_cls_cd' | 'kra_item_cd' | 'pkg_unit_cd' | 'qty_unit_cd'>;
  currentQtyMilli: number;
  dftPrcMinor: number;
  registrantName?: string;
}): { saveItemPayload: Record<string, unknown>; saveStockMasterPayload: Record<string, unknown>; itemCd: string } {
  const tin = String(opts.tin || '').trim().toUpperCase();
  const bhfId = String(opts.bhfId || '00').trim().padStart(2, '0');
  const itemCd = buildKraItemCode(opts.sku);
  const actor = (opts.registrantName || 'InventoryManager').slice(0, 60);
  const rsdQty = Math.round(Number(opts.currentQtyMilli || 0)) / 1000;

  const saveItemPayload: Record<string, unknown> = {
    tin,
    bhfId,
    itemCd,
    itemClsCd: (opts.sku.item_cls_cd || '50192100').slice(0, 10),
    itemTyCd: '2',
    itemNm: opts.sku.name.slice(0, 200),
    orgnNatCd: 'KE',
    pkgUnitCd: opts.sku.pkg_unit_cd || mapUnitToKraPkgUnitCd(opts.sku.unit),
    qtyUnitCd: opts.sku.qty_unit_cd || mapUnitToKraQtyUnitCd(opts.sku.unit),
    taxTyCd: opts.sku.tax_ty_cd || 'B',
    dftPrc: minorToKes(opts.dftPrcMinor),
    isrcAplcbYn: 'N',
    useYn: 'Y',
    regrId: actor,
    regrNm: actor,
    modrId: actor,
    modrNm: actor,
  };

  const saveStockMasterPayload: Record<string, unknown> = {
    tin,
    bhfId,
    itemCd,
    rsdQty: Math.max(0, rsdQty),
    regrId: actor,
    regrNm: actor,
    modrId: actor,
    modrNm: actor,
  };

  return { saveItemPayload, saveStockMasterPayload, itemCd };
}

export function buildKraStockIoPayload(opts: {
  tin: string;
  bhfId: string;
  sarNo: number;
  orgSarNo?: number;
  regTyCd?: 'A' | 'M';
  sarTyCd: KraStockMovementCode;
  ocrnDt: string;
  itemCd: string;
  itemClsCd?: string;
  itemNm: string;
  pkgUnitCd?: string;
  qtyUnitCd?: string;
  taxTyCd?: KraTaxTypeCode;
  qtyMilli: number;
  unitCostMinor: number;
  taxblMinor: number;
  taxMinor: number;
  totMinor: number;
  totItemCnt?: number;
  remark?: string | null;
  actorName?: string;
}): Record<string, unknown> {
  const actor = (opts.actorName || 'InventoryClerk').slice(0, 60);
  const absQty = Math.abs(Math.trunc(opts.qtyMilli || 0)) / 1000;
  return {
    tin: String(opts.tin || '').trim().toUpperCase(),
    bhfId: String(opts.bhfId || '00').trim().padStart(2, '0'),
    sarNo: opts.sarNo,
    orgSarNo: opts.orgSarNo || 0,
    regTyCd: opts.regTyCd || 'M',
    custTin: null,
    custNm: null,
    custBhfId: null,
    sarTyCd: opts.sarTyCd,
    ocrnDt: formatKraDateYyyymmdd(opts.ocrnDt),
    totItemCnt: opts.totItemCnt || 1,
    totTaxblAmt: minorToKes(opts.taxblMinor),
    totTaxAmt: minorToKes(opts.taxMinor),
    totAmt: minorToKes(opts.totMinor),
    remark: opts.remark ? opts.remark.slice(0, 200) : null,
    regrId: actor,
    regrNm: actor,
    modrId: actor,
    modrNm: actor,
    itemList: [
      {
        itemSeq: 1,
        itemCd: opts.itemCd,
        itemClsCd: (opts.itemClsCd || '50192100').slice(0, 10),
        itemNm: opts.itemNm.slice(0, 200),
        pkgUnitCd: opts.pkgUnitCd || 'NT',
        pkg: 1,
        qtyUnitCd: opts.qtyUnitCd || 'U',
        qty: absQty,
        itemExprDt: null,
        prc: minorToKes(opts.unitCostMinor),
        splyAmt: minorToKes(opts.taxblMinor),
        totDcAmt: 0,
        taxblAmt: minorToKes(opts.taxblMinor),
        taxTyCd: opts.taxTyCd || 'B',
        taxAmt: minorToKes(opts.taxMinor),
        totAmt: minorToKes(opts.totMinor),
      },
    ],
  };
}

/**
 * Posts balanced journal for stocktake/spoilage/damage eTIMS stock movements (06, 15, 16)
 * directly through buildBalancedJournalEntry / PostingJournalInput.
 */
export function buildEtimsStockMovementJournalInput(opts: {
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  movementId: string;
  ocrnDt: string;
  sarTyCd: KraStockMovementCode;
  itemNm: string;
  costValueMinor: number;
  actorUid?: string;
}): PostingJournalInput | null {
  const valMinor = Math.abs(Math.trunc(opts.costValueMinor || 0));
  if (valMinor <= 0) return null;

  if (opts.sarTyCd === '15' || opts.sarTyCd === '16') {
    return {
      business_id: opts.businessId,
      legal_entity_id: opts.legalEntityId || opts.businessId,
      branch_id: opts.branchId,
      entry_date: opts.ocrnDt.slice(0, 10),
      source_type: 'INVENTORY_ADJUSTMENT',
      source_id: opts.movementId,
      memo: `eTIMS Stock ${opts.sarTyCd === '15' ? 'Spoilage/Damage' : 'Shrinkage Adjustment'} (${opts.itemNm})`,
      currency: 'KES',
      fx_rate: 1,
      created_by: opts.actorUid || 'system',
      lines: [
        { account_code: '5105', debit_minor: valMinor, credit_minor: 0, line_memo: `eTIMS sarTyCd ${opts.sarTyCd}: ${opts.itemNm}` },
        { account_code: '1300', debit_minor: 0, credit_minor: valMinor, line_memo: `Inventory reduction: ${opts.itemNm}` },
      ],
    };
  }

  if (opts.sarTyCd === '06') {
    return {
      business_id: opts.businessId,
      legal_entity_id: opts.legalEntityId || opts.businessId,
      branch_id: opts.branchId,
      entry_date: opts.ocrnDt.slice(0, 10),
      source_type: 'INVENTORY_ADJUSTMENT',
      source_id: opts.movementId,
      memo: `eTIMS Stocktake Surplus (${opts.itemNm})`,
      currency: 'KES',
      fx_rate: 1,
      created_by: opts.actorUid || 'system',
      lines: [
        { account_code: '1300', debit_minor: valMinor, credit_minor: 0, line_memo: `eTIMS sarTyCd 06 gain: ${opts.itemNm}` },
        { account_code: '5105', debit_minor: 0, credit_minor: valMinor, line_memo: `Stocktake gain recovery: ${opts.itemNm}` },
      ],
    };
  }

  return null;
}

export function computeMovementCostMinor(qtyMilli: number, unitCostMinor: number): number {
  const absQtyMilli = Math.abs(Math.trunc(qtyMilli || 0));
  const safeCost = Math.max(0, Math.trunc(unitCostMinor || 0));
  return Math.round((absQtyMilli * safeCost) / 1000);
}

export function periodYmSafe(isoDate?: string): string {
  return periodYmFromDate(isoDate);
}
