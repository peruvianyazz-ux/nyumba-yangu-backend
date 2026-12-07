import type { CoaAccountPostable, PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry, periodYmFromDate } from '../erpAccounting.ts';
import { isValidKraPin } from '../etims.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';

export type TaxVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';
export type TaxFamily = 'VAT' | 'WHT' | 'WHVAT' | 'TOT' | 'EXCISE' | 'CORP_TAX';
export type TaxSupplyType = 'STANDARD' | 'ZERO_RATED' | 'EXEMPT' | 'NON_VAT';
export type TaxCalculationMethod = 'PERCENTAGE' | 'SPECIFIC_PER_UNIT' | 'COMPOUND';
export type TaxExemptionType = 'CUSTOMER' | 'PRODUCT' | 'CERTIFICATE' | 'TRANSACTION';
export type TaxDirection = 'OUTPUT' | 'INPUT';
export type TaxAdjustmentKind = 'NONE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
export type TaxDocType =
  | 'POS_SALE'
  | 'INVOICE'
  | 'BILL'
  | 'CREDIT_NOTE'
  | 'DEBIT_NOTE'
  | 'RESTOCK'
  | 'WHT_WITHHOLDING'
  | 'TAX_ADJUSTMENT';

export const TAX_COA_CODES = {
  VAT_INPUT: '1350',
  WHVAT_CREDIT_RECEIVABLE: '1355',
  VAT_OUTPUT: '2100',
  VAT_SETTLEMENT_PAYABLE: '2110',
  WHT_PAYABLE: '2120',
  WHVAT_PAYABLE: '2125',
  EXCISE_TOT_PAYABLE: '2130',
  CORP_TAX_PAYABLE: '2140',
  TURNOVER_INCOME_TAX_EXPENSE: '5295',
  EXCISE_NON_RECOVERABLE_EXPENSE: '5296',
} as const;

export interface JurisdictionRow {
  id: string;
  business_id: string;
  code: string;
  name: string;
  country_code: string;
  currency: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: TaxVerificationStatus;
  active: number | boolean;
  note?: string | null;
}

export interface TaxCategoryRow {
  id: string;
  business_id: string;
  jurisdiction_id: string;
  code: string;
  name: string;
  tax_family: TaxFamily;
  supply_type: TaxSupplyType;
  kra_tax_ty_cd: 'A' | 'B' | 'C' | 'D' | 'E';
  is_input_claimable: number | boolean;
  verification_status: TaxVerificationStatus;
  active: number | boolean;
  note?: string | null;
}

export interface TaxRateRow {
  id: string;
  business_id: string;
  jurisdiction_id: string;
  tax_category_id: string;
  rule_version: string;
  rate_bps: number;
  specific_minor_per_unit: number;
  calculation_method: TaxCalculationMethod;
  compound_on_excise: number | boolean;
  effective_from: string;
  effective_to?: string | null;
  verification_status: TaxVerificationStatus;
  active: number | boolean;
  note?: string | null;
}

export interface ProductTaxClassificationRow {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  product_code?: string | null;
  product_name?: string | null;
  jurisdiction_id: string;
  tax_category_id: string;
  excise_category_id?: string | null;
  wht_category_id?: string | null;
  hs_code?: string | null;
  item_cls_cd?: string | null;
  tax_inclusive: number | boolean;
  effective_from: string;
  effective_to?: string | null;
  verification_status: TaxVerificationStatus;
  active: number | boolean;
  note?: string | null;
}

export interface TaxExemptionRow {
  id: string;
  business_id: string;
  branch_id: string;
  jurisdiction_id: string;
  exemption_type: TaxExemptionType;
  subject_id: string;
  tax_category_id?: string | null;
  certificate_ref?: string | null;
  exemption_rate_bps: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: TaxVerificationStatus;
  active: number | boolean;
  note?: string | null;
}

export interface TaxRegistryBundle {
  jurisdictions: readonly JurisdictionRow[];
  tax_categories: readonly TaxCategoryRow[];
  tax_rates: readonly TaxRateRow[];
  product_classifications: readonly ProductTaxClassificationRow[];
  exemptions: readonly TaxExemptionRow[];
}

export interface PinnedTaxRuleSnapshot {
  rule_version: string;
  as_of_date: string;
  jurisdiction_id: string;
  tax_category_id: string;
  tax_rate_id: string | null;
  classification_id: string | null;
  exemption_id: string | null;
  supply_type: TaxSupplyType;
  kra_tax_ty_cd: 'A' | 'B' | 'C' | 'D' | 'E';
  tax_inclusive: boolean;
  is_input_claimable: boolean;
  rate_bps: number;
  excise_rate_id: string | null;
  excise_rate_bps: number;
  excise_specific_minor_per_unit: number;
  excise_method: TaxCalculationMethod;
  compound_on_excise: boolean;
  wht_rate_id: string | null;
  wht_rate_bps: number;
  whvat_rate_id: string | null;
  whvat_rate_bps: number;
  verification_status: TaxVerificationStatus;
}

export type TaxResolutionIssue =
  | 'UNCLASSIFIED_PRODUCT'
  | 'MISSING_JURISDICTION'
  | 'MISSING_TAX_CATEGORY'
  | 'MISSING_TAX_RATE'
  | 'UNVERIFIED_TAX_RULE'
  | 'EXPIRED_EXEMPTION';

export interface ResolvedProductTaxRule {
  sku_id: string;
  branch_id: string;
  as_of_date: string;
  jurisdiction: JurisdictionRow | null;
  classification: ProductTaxClassificationRow | null;
  tax_category: TaxCategoryRow | null;
  tax_rate: TaxRateRow | null;
  excise_rate: TaxRateRow | null;
  wht_rate: TaxRateRow | null;
  whvat_rate: TaxRateRow | null;
  exemption: TaxExemptionRow | null;
  snapshot: PinnedTaxRuleSnapshot;
  issues: TaxResolutionIssue[];
}

export interface TaxLineInput {
  line_id?: string;
  sku_id: string;
  sku_name?: string;
  qty: number;
  unit_price_minor: number;
  discount_minor?: number;
  tax_inclusive?: boolean;
  direction?: TaxDirection;
  adjustment_kind?: TaxAdjustmentKind;
  customer_id?: string | null;
  certificate_ref?: string | null;
  apply_whvat?: boolean;
  apply_wht?: boolean;
  pinned_snapshot?: PinnedTaxRuleSnapshot | null;
}

export interface TaxLineCalculationResult {
  line_id: string;
  sku_id: string;
  sku_name: string;
  qty: number;
  unit_price_minor: number;
  gross_minor: number;
  discount_minor: number;
  net_before_tax_minor: number;
  excise_duty_minor: number;
  taxable_minor: number;
  vat_minor: number;
  claimable_input_vat_minor: number;
  non_claimable_input_vat_minor: number;
  wht_minor: number;
  whvat_minor: number;
  total_minor: number;
  net_payable_after_withholding_minor: number;
  signed_taxable_minor: number;
  signed_vat_minor: number;
  signed_excise_minor: number;
  signed_total_minor: number;
  supply_type: TaxSupplyType;
  direction: TaxDirection;
  adjustment_kind: TaxAdjustmentKind;
  rule_version: string;
  rate_bps: number;
  excise_rate_bps: number;
  verification_status: TaxVerificationStatus;
  snapshot: PinnedTaxRuleSnapshot;
  issues: TaxResolutionIssue[];
}

export interface TaxDocumentCalculationResult {
  as_of_date: string;
  direction: TaxDirection;
  adjustment_kind: TaxAdjustmentKind;
  lines: TaxLineCalculationResult[];
  gross_minor: number;
  discount_minor: number;
  net_before_tax_minor: number;
  excise_duty_minor: number;
  taxable_minor: number;
  vat_minor: number;
  claimable_input_vat_minor: number;
  non_claimable_input_vat_minor: number;
  wht_minor: number;
  whvat_minor: number;
  total_minor: number;
  net_payable_after_withholding_minor: number;
  signed_taxable_minor: number;
  signed_vat_minor: number;
  signed_total_minor: number;
  has_unverified_rules: boolean;
  issues: TaxResolutionIssue[];
}

export interface StoredTransactionTaxRecord {
  id: string;
  business_id: string;
  branch_id: string;
  tx_date: string;
  period_ym: string;
  direction: TaxDirection;
  doc_type: TaxDocType;
  source_type: string;
  source_id: string;
  line_id?: string | null;
  sku_id?: string | null;
  counterparty_id?: string | null;
  counterparty_pin?: string | null;
  etims_invc_no?: string | null;
  jurisdiction_id: string;
  tax_category_id: string;
  tax_rate_id?: string | null;
  classification_id?: string | null;
  exemption_id?: string | null;
  rule_version: string;
  supply_type: TaxSupplyType;
  tax_inclusive: number | boolean;
  rate_bps: number;
  excise_rate_bps: number;
  taxable_minor: number;
  tax_minor: number;
  claimable_input_vat_minor: number;
  non_claimable_input_vat_minor: number;
  excise_minor: number;
  wht_minor: number;
  whvat_minor: number;
  total_minor: number;
  verification_status: TaxVerificationStatus;
  snapshot_json: string;
  journal_id?: string | null;
  created_at: string;
}

export interface VatReturnBoxSummary {
  period_ym: string;
  start_date: string;
  end_date: string;
  jurisdiction_id: string;
  standard_output_taxable_minor: number;
  standard_output_vat_minor: number;
  zero_rated_sales_minor: number;
  exempt_sales_minor: number;
  non_vat_sales_minor: number;
  credit_note_taxable_adj_minor: number;
  credit_note_tax_adj_minor: number;
  debit_note_taxable_adj_minor: number;
  debit_note_tax_adj_minor: number;
  net_output_vat_minor: number;
  input_vat_taxable_minor: number;
  input_vat_claimable_minor: number;
  input_vat_non_claimable_minor: number;
  whvat_credit_minor: number;
  excise_total_minor: number;
  wht_total_minor: number;
  net_vat_payable_minor: number;
  net_vat_credit_carryforward_minor: number;
  transaction_count: number;
  unverified_rule_tx_count: number;
}

export interface LedgerTaxSourceRow {
  source_id: string;
  receipt_no?: string | null;
  tx_date: string;
  doc_type: string;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  rule_version?: string | null;
  etims_invc_no?: string | null;
  journal_id?: string | null;
}

export interface EtimsInvoiceReconcileRow {
  receipt_id: string;
  invc_no: number | string;
  rcpt_ty_cd: string;
  status: string;
  sales_date?: string | null;
  tot_taxbl_minor: number;
  tot_tax_minor: number;
  tot_amt_minor: number;
}

export type TaxReconMatchStatus =
  | 'MATCHED'
  | 'LEDGER_ONLY'
  | 'ETIMS_ONLY'
  | 'AMOUNT_MISMATCH'
  | 'STATUS_FAILED';

export interface TaxReconciliationItem {
  key: string;
  status: TaxReconMatchStatus;
  receipt_id: string | null;
  etims_invc_no: string | null;
  tx_date: string;
  ledger_taxable_minor: number;
  ledger_tax_minor: number;
  etims_taxable_minor: number;
  etims_tax_minor: number;
  tax_variance_minor: number;
  etims_status: string | null;
  note: string;
}

export interface TaxReconciliationReport {
  period_ym: string;
  matched_count: number;
  ledger_only_count: number;
  etims_only_count: number;
  mismatch_count: number;
  failed_etims_count: number;
  ledger_output_vat_minor: number;
  etims_output_vat_minor: number;
  variance_minor: number;
  items: TaxReconciliationItem[];
}

export type TaxExceptionCode =
  | 'UNCLASSIFIED_PRODUCT'
  | 'UNVERIFIED_RULE_USED'
  | 'MISSING_KRA_PIN'
  | 'MISSING_ETIMS_INVOICE'
  | 'EXPIRED_EXEMPTION_CERT'
  | 'TAX_CALC_VARIANCE';

export interface TaxExceptionItem {
  id: string;
  code: TaxExceptionCode;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  entity_type: 'SKU' | 'TRANSACTION' | 'EXEMPTION' | 'RATE';
  entity_id: string;
  label: string;
  detail: string;
  tx_date?: string;
  amount_minor?: number;
}

export interface TaxExceptionReport {
  period_ym: string;
  as_of_date: string;
  total_count: number;
  by_code: Record<TaxExceptionCode, number>;
  exceptions: TaxExceptionItem[];
}

function isFlagActive(val: number | boolean | undefined | null, fallback = true): boolean {
  if (val === undefined || val === null) return fallback;
  return typeof val === 'boolean' ? val : Number(val) !== 0;
}

function isValidDateStr(d: string | null | undefined): boolean {
  return Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d.slice(0, 10)));
}

function isEffectiveOn(
  effectiveFrom: string,
  effectiveTo: string | null | undefined,
  asOfDate: string
): boolean {
  const from = String(effectiveFrom || '').slice(0, 10);
  const to = effectiveTo ? String(effectiveTo).slice(0, 10) : null;
  if (!from || from > asOfDate) return false;
  if (to && asOfDate > to) return false;
  return true;
}

export function seedTaxCoaAccounts(businessId: string): CoaAccountPostable[] {
  const specs: Array<{
    code: string;
    name: string;
    type: 'ASSET' | 'LIABILITY' | 'EXPENSE';
    normal: 'DEBIT' | 'CREDIT';
    parent: string;
    subtype: string;
  }> = [
    { code: TAX_COA_CODES.WHVAT_CREDIT_RECEIVABLE, name: 'Input VAT & WHVAT Credit Receivable', type: 'ASSET', normal: 'DEBIT', parent: '1340', subtype: 'tax_asset' },
    { code: TAX_COA_CODES.VAT_SETTLEMENT_PAYABLE, name: 'Net VAT Settlement Payable', type: 'LIABILITY', normal: 'CREDIT', parent: '2095', subtype: 'tax_liability' },
    { code: TAX_COA_CODES.WHT_PAYABLE, name: 'Withholding Tax (WHT) Payable', type: 'LIABILITY', normal: 'CREDIT', parent: '2095', subtype: 'tax_liability' },
    { code: TAX_COA_CODES.WHVAT_PAYABLE, name: 'Withholding VAT (WHVAT) Payable', type: 'LIABILITY', normal: 'CREDIT', parent: '2095', subtype: 'tax_liability' },
    { code: TAX_COA_CODES.EXCISE_TOT_PAYABLE, name: 'Excise Duty & Turnover Tax Payable', type: 'LIABILITY', normal: 'CREDIT', parent: '2095', subtype: 'tax_liability' },
    { code: TAX_COA_CODES.CORP_TAX_PAYABLE, name: 'Corporation Tax Provision Payable', type: 'LIABILITY', normal: 'CREDIT', parent: '2095', subtype: 'tax_liability' },
    { code: TAX_COA_CODES.TURNOVER_INCOME_TAX_EXPENSE, name: 'Turnover & Income Tax Expense', type: 'EXPENSE', normal: 'DEBIT', parent: '5205', subtype: 'income_tax' },
    { code: TAX_COA_CODES.EXCISE_NON_RECOVERABLE_EXPENSE, name: 'Excise Duty & Non-Recoverable Tax Expense', type: 'EXPENSE', normal: 'DEBIT', parent: '5205', subtype: 'tax_expense' },
  ];
  return specs.map((s) => ({
    business_id: businessId,
    account_code: s.code,
    name: s.name,
    account_type: s.type,
    normal_side: s.normal,
    normal_balance: s.normal,
    parent_code: s.parent,
    level: 3,
    subtype: s.subtype,
    vertical_tag: 'core',
    tags: ['core', 'tax'],
    is_system: true,
    active: true,
    is_postable: true,
  }));
}

export function resolveEffectiveJurisdiction(
  jurisdictions: readonly JurisdictionRow[],
  opts: { businessId: string; jurisdictionId?: string | null; asOfDate: string }
): JurisdictionRow | null {
  const dateKey = String(opts.asOfDate || '').slice(0, 10);
  if (!isValidDateStr(dateKey)) return null;
  const eligible = jurisdictions
    .filter((j) => {
      if (j.business_id !== opts.businessId) return false;
      if (!isFlagActive(j.active, true)) return false;
      if (opts.jurisdictionId && j.id !== opts.jurisdictionId) return false;
      return isEffectiveOn(j.effective_from, j.effective_to, dateKey);
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return eligible[0] ?? null;
}

export function resolveEffectiveTaxRate(
  rates: readonly TaxRateRow[],
  opts: {
    businessId: string;
    jurisdictionId: string;
    taxCategoryId: string;
    asOfDate: string;
  }
): TaxRateRow | null {
  const dateKey = String(opts.asOfDate || '').slice(0, 10);
  if (!isValidDateStr(dateKey) || !opts.taxCategoryId) return null;
  const eligible = rates
    .filter((r) => {
      if (r.business_id !== opts.businessId) return false;
      if (r.jurisdiction_id !== opts.jurisdictionId) return false;
      if (r.tax_category_id !== opts.taxCategoryId) return false;
      if (!isFlagActive(r.active, true)) return false;
      return isEffectiveOn(r.effective_from, r.effective_to, dateKey);
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return eligible[0] ?? null;
}

export function resolveEffectiveProductClassification(
  classifications: readonly ProductTaxClassificationRow[],
  opts: {
    businessId: string;
    branchId?: string;
    skuId: string;
    jurisdictionId?: string | null;
    asOfDate: string;
  }
): ProductTaxClassificationRow | null {
  const dateKey = String(opts.asOfDate || '').slice(0, 10);
  const branchId = (opts.branchId || 'main').trim() || 'main';
  if (!isValidDateStr(dateKey) || !opts.skuId) return null;

  const eligible = classifications
    .filter((c) => {
      if (c.business_id !== opts.businessId) return false;
      if (c.sku_id !== opts.skuId) return false;
      if (c.branch_id !== branchId && c.branch_id !== 'main') return false;
      if (opts.jurisdictionId && c.jurisdiction_id !== opts.jurisdictionId) return false;
      if (!isFlagActive(c.active, true)) return false;
      return isEffectiveOn(c.effective_from, c.effective_to, dateKey);
    })
    .sort((a, b) => {
      const aBranchRank = a.branch_id === branchId ? 1 : 0;
      const bBranchRank = b.branch_id === branchId ? 1 : 0;
      if (aBranchRank !== bBranchRank) return bBranchRank - aBranchRank;
      return b.effective_from.localeCompare(a.effective_from);
    });

  return eligible[0] ?? null;
}

export function resolveActiveExemption(
  exemptions: readonly TaxExemptionRow[],
  opts: {
    businessId: string;
    branchId?: string;
    jurisdictionId: string;
    skuId: string;
    customerId?: string | null;
    certificateRef?: string | null;
    taxCategoryId?: string | null;
    asOfDate: string;
  }
): TaxExemptionRow | null {
  const dateKey = String(opts.asOfDate || '').slice(0, 10);
  const branchId = (opts.branchId || 'main').trim() || 'main';
  if (!isValidDateStr(dateKey)) return null;

  const eligible = exemptions
    .filter((ex) => {
      if (ex.business_id !== opts.businessId) return false;
      if (ex.jurisdiction_id !== opts.jurisdictionId) return false;
      if (ex.branch_id !== branchId && ex.branch_id !== 'main' && ex.branch_id !== '*') {
        return false;
      }
      if (!isFlagActive(ex.active, true)) return false;
      if (!isEffectiveOn(ex.effective_from, ex.effective_to, dateKey)) return false;
      if (ex.tax_category_id && opts.taxCategoryId && ex.tax_category_id !== opts.taxCategoryId) {
        return false;
      }
      if (ex.exemption_type === 'CERTIFICATE') {
        return Boolean(
          opts.certificateRef &&
            ex.certificate_ref &&
            ex.certificate_ref.trim().toUpperCase() === opts.certificateRef.trim().toUpperCase()
        );
      }
      if (ex.exemption_type === 'CUSTOMER') {
        return Boolean(opts.customerId && ex.subject_id === opts.customerId);
      }
      if (ex.exemption_type === 'PRODUCT') {
        return ex.subject_id === opts.skuId;
      }
      if (ex.exemption_type === 'TRANSACTION') {
        return ex.subject_id === '*' || ex.subject_id === opts.skuId;
      }
      return false;
    })
    .sort((a, b) => {
      const priority: Record<TaxExemptionType, number> = {
        CERTIFICATE: 4,
        CUSTOMER: 3,
        PRODUCT: 2,
        TRANSACTION: 1,
      };
      const pDiff = priority[b.exemption_type] - priority[a.exemption_type];
      if (pDiff !== 0) return pDiff;
      return b.effective_from.localeCompare(a.effective_from);
    });

  return eligible[0] ?? null;
}

function findCategoryRateByFamily(
  registry: TaxRegistryBundle,
  opts: {
    businessId: string;
    jurisdictionId: string;
    taxFamily: TaxFamily;
    asOfDate: string;
  }
): TaxRateRow | null {
  const cat = registry.tax_categories.find(
    (c) =>
      c.business_id === opts.businessId &&
      c.jurisdiction_id === opts.jurisdictionId &&
      c.tax_family === opts.taxFamily &&
      isFlagActive(c.active, true)
  );
  if (!cat) return null;
  return resolveEffectiveTaxRate(registry.tax_rates, {
    businessId: opts.businessId,
    jurisdictionId: opts.jurisdictionId,
    taxCategoryId: cat.id,
    asOfDate: opts.asOfDate,
  });
}

/**
 * Resolves effective tax rules strictly per product (sku_id), never by category string alone.
 * If pinnedSnapshot is supplied (historical transaction or credit/debit note against original invoice),
 * preserves the historical rule version verbatim.
 */
export function resolveProductTaxRule(
  registry: TaxRegistryBundle,
  opts: {
    businessId: string;
    branchId?: string;
    skuId: string;
    jurisdictionId?: string | null;
    customerId?: string | null;
    certificateRef?: string | null;
    asOfDate: string;
    pinnedSnapshot?: PinnedTaxRuleSnapshot | null;
  }
): ResolvedProductTaxRule {
  const branchId = (opts.branchId || 'main').trim() || 'main';
  const asOfDate = String(opts.asOfDate || '').slice(0, 10);

  if (opts.pinnedSnapshot) {
    const snap = opts.pinnedSnapshot;
    const issues: TaxResolutionIssue[] = [];
    if (snap.verification_status === 'NEEDS_VERIFICATION') {
      issues.push('UNVERIFIED_TAX_RULE');
    }
    return {
      sku_id: opts.skuId,
      branch_id: branchId,
      as_of_date: snap.as_of_date || asOfDate,
      jurisdiction: null,
      classification: null,
      tax_category: null,
      tax_rate: null,
      excise_rate: null,
      wht_rate: null,
      whvat_rate: null,
      exemption: null,
      snapshot: snap,
      issues,
    };
  }

  const issues: TaxResolutionIssue[] = [];
  const classification = resolveEffectiveProductClassification(registry.product_classifications, {
    businessId: opts.businessId,
    branchId,
    skuId: opts.skuId,
    jurisdictionId: opts.jurisdictionId,
    asOfDate,
  });

  if (!classification) {
    issues.push('UNCLASSIFIED_PRODUCT', 'UNVERIFIED_TAX_RULE');
    const fallbackJurisdiction = resolveEffectiveJurisdiction(registry.jurisdictions, {
      businessId: opts.businessId,
      jurisdictionId: opts.jurisdictionId,
      asOfDate,
    });
    return {
      sku_id: opts.skuId,
      branch_id: branchId,
      as_of_date: asOfDate,
      jurisdiction: fallbackJurisdiction,
      classification: null,
      tax_category: null,
      tax_rate: null,
      excise_rate: null,
      wht_rate: null,
      whvat_rate: null,
      exemption: null,
      snapshot: {
        rule_version: `unclassified:${opts.skuId}:${asOfDate}`,
        as_of_date: asOfDate,
        jurisdiction_id: fallbackJurisdiction?.id || opts.jurisdictionId || 'UNASSIGNED',
        tax_category_id: 'UNCLASSIFIED',
        tax_rate_id: null,
        classification_id: null,
        exemption_id: null,
        supply_type: 'NON_VAT',
        kra_tax_ty_cd: 'D',
        tax_inclusive: true,
        is_input_claimable: false,
        rate_bps: 0,
        excise_rate_id: null,
        excise_rate_bps: 0,
        excise_specific_minor_per_unit: 0,
        excise_method: 'PERCENTAGE',
        compound_on_excise: false,
        wht_rate_id: null,
        wht_rate_bps: 0,
        whvat_rate_id: null,
        whvat_rate_bps: 0,
        verification_status: 'NEEDS_VERIFICATION',
      },
      issues,
    };
  }

  const jurisdiction = resolveEffectiveJurisdiction(registry.jurisdictions, {
    businessId: opts.businessId,
    jurisdictionId: classification.jurisdiction_id,
    asOfDate,
  });
  if (!jurisdiction) {
    issues.push('MISSING_JURISDICTION');
  }

  const taxCategory =
    registry.tax_categories.find(
      (c) =>
        c.business_id === opts.businessId &&
        c.id === classification.tax_category_id &&
        isFlagActive(c.active, true)
    ) ?? null;
  if (!taxCategory) {
    issues.push('MISSING_TAX_CATEGORY');
  }

  const taxRate = taxCategory
    ? resolveEffectiveTaxRate(registry.tax_rates, {
        businessId: opts.businessId,
        jurisdictionId: classification.jurisdiction_id,
        taxCategoryId: taxCategory.id,
        asOfDate,
      })
    : null;
  if (!taxRate) {
    issues.push('MISSING_TAX_RATE');
  }

  const exciseRate = classification.excise_category_id
    ? resolveEffectiveTaxRate(registry.tax_rates, {
        businessId: opts.businessId,
        jurisdictionId: classification.jurisdiction_id,
        taxCategoryId: classification.excise_category_id,
        asOfDate,
      })
    : null;

  const whtRate = classification.wht_category_id
    ? resolveEffectiveTaxRate(registry.tax_rates, {
        businessId: opts.businessId,
        jurisdictionId: classification.jurisdiction_id,
        taxCategoryId: classification.wht_category_id,
        asOfDate,
      })
    : findCategoryRateByFamily(registry, {
        businessId: opts.businessId,
        jurisdictionId: classification.jurisdiction_id,
        taxFamily: 'WHT',
        asOfDate,
      });

  const whvatRate = findCategoryRateByFamily(registry, {
    businessId: opts.businessId,
    jurisdictionId: classification.jurisdiction_id,
    taxFamily: 'WHVAT',
    asOfDate,
  });

  const exemption = resolveActiveExemption(registry.exemptions, {
    businessId: opts.businessId,
    branchId,
    jurisdictionId: classification.jurisdiction_id,
    skuId: opts.skuId,
    customerId: opts.customerId,
    certificateRef: opts.certificateRef,
    taxCategoryId: taxCategory?.id,
    asOfDate,
  });

  let supplyType: TaxSupplyType = taxCategory?.supply_type || 'NON_VAT';
  let kraCode: 'A' | 'B' | 'C' | 'D' | 'E' = taxCategory?.kra_tax_ty_cd || 'D';
  let effectiveRateBps =
    supplyType === 'STANDARD' && taxRate ? Math.max(0, Math.trunc(taxRate.rate_bps)) : 0;
  let isInputClaimable = taxCategory ? isFlagActive(taxCategory.is_input_claimable, true) : false;

  if (exemption) {
    effectiveRateBps = Math.max(0, Math.trunc(exemption.exemption_rate_bps));
    if (effectiveRateBps === 0) {
      supplyType = 'EXEMPT';
      kraCode = 'A';
      isInputClaimable = false;
    }
  }

  const statuses: TaxVerificationStatus[] = [
    classification.verification_status,
    jurisdiction?.verification_status || 'NEEDS_VERIFICATION',
    taxCategory?.verification_status || 'NEEDS_VERIFICATION',
    taxRate?.verification_status || 'NEEDS_VERIFICATION',
    ...(exemption ? [exemption.verification_status] : []),
    ...(exciseRate ? [exciseRate.verification_status] : []),
  ];
  const verificationStatus: TaxVerificationStatus = statuses.includes('NEEDS_VERIFICATION')
    ? 'NEEDS_VERIFICATION'
    : 'VERIFIED';

  if (verificationStatus === 'NEEDS_VERIFICATION') {
    issues.push('UNVERIFIED_TAX_RULE');
  }

  const ruleVersion = [
    taxRate?.rule_version || 'no-rate',
    `cls:${classification.id}`,
    exciseRate ? `exc:${exciseRate.rule_version}` : 'exc:none',
    exemption ? `ex:${exemption.id}` : 'ex:none',
  ].join('|');

  const snapshot: PinnedTaxRuleSnapshot = {
    rule_version: ruleVersion,
    as_of_date: asOfDate,
    jurisdiction_id: classification.jurisdiction_id,
    tax_category_id: classification.tax_category_id,
    tax_rate_id: taxRate?.id || null,
    classification_id: classification.id,
    exemption_id: exemption?.id || null,
    supply_type: supplyType,
    kra_tax_ty_cd: kraCode,
    tax_inclusive: isFlagActive(classification.tax_inclusive, true),
    is_input_claimable: isInputClaimable,
    rate_bps: effectiveRateBps,
    excise_rate_id: exciseRate?.id || null,
    excise_rate_bps: exciseRate ? Math.max(0, Math.trunc(exciseRate.rate_bps)) : 0,
    excise_specific_minor_per_unit: exciseRate
      ? Math.max(0, Math.trunc(exciseRate.specific_minor_per_unit))
      : 0,
    excise_method: exciseRate?.calculation_method || 'PERCENTAGE',
    compound_on_excise: exciseRate ? isFlagActive(exciseRate.compound_on_excise, true) : false,
    wht_rate_id: whtRate?.id || null,
    wht_rate_bps: whtRate ? Math.max(0, Math.trunc(whtRate.rate_bps)) : 0,
    whvat_rate_id: whvatRate?.id || null,
    whvat_rate_bps: whvatRate ? Math.max(0, Math.trunc(whvatRate.rate_bps)) : 0,
    verification_status: verificationStatus,
  };

  return {
    sku_id: opts.skuId,
    branch_id: branchId,
    as_of_date: asOfDate,
    jurisdiction,
    classification,
    tax_category: taxCategory,
    tax_rate: taxRate,
    excise_rate: exciseRate,
    wht_rate: whtRate,
    whvat_rate: whvatRate,
    exemption,
    snapshot,
    issues: Array.from(new Set(issues)),
  };
}

function computeSpecificExciseMinor(
  qty: number,
  method: TaxCalculationMethod,
  specificMinorPerUnit: number
): number {
  if (method === 'PERCENTAGE' || specificMinorPerUnit <= 0) return 0;
  return Math.max(0, Math.round(qty * specificMinorPerUnit));
}

function computeAdValoremExciseBps(
  method: TaxCalculationMethod,
  exciseRateBps: number
): number {
  if (method === 'SPECIFIC_PER_UNIT' || exciseRateBps <= 0) return 0;
  return exciseRateBps;
}

/**
 * Pure integer minor-unit line tax calculator.
 * Supports tax-inclusive and tax-exclusive pricing, standard/zero-rated/exempt/non-VAT supplies,
 * input vs output VAT, credit/debit note signs, excise duty (ad-valorem, specific, compound),
 * withholding tax (WHT), and withholding VAT (WHVAT).
 */
export function calculateTaxLine(
  input: TaxLineInput,
  resolved: ResolvedProductTaxRule
): TaxLineCalculationResult {
  const snap = input.pinned_snapshot || resolved.snapshot;
  const qty = Math.max(0, Number(input.qty || 0));
  const unitPriceMinor = Math.max(0, Math.trunc(Number(input.unit_price_minor || 0)));
  const grossMinor = Math.round(qty * unitPriceMinor);
  const discountMinor = Math.min(grossMinor, Math.max(0, Math.trunc(Number(input.discount_minor || 0))));
  const afterDiscount = Math.max(0, grossMinor - discountMinor);

  const direction: TaxDirection = input.direction || 'OUTPUT';
  const adjustmentKind: TaxAdjustmentKind = input.adjustment_kind || 'NONE';
  const taxInclusive =
    input.tax_inclusive !== undefined ? Boolean(input.tax_inclusive) : snap.tax_inclusive;

  const vatRateBps = snap.supply_type === 'STANDARD' ? Math.max(0, snap.rate_bps) : 0;
  const specificExciseMinor = computeSpecificExciseMinor(
    qty,
    snap.excise_method,
    snap.excise_specific_minor_per_unit
  );
  const exciseBps = computeAdValoremExciseBps(snap.excise_method, snap.excise_rate_bps);

  let netBeforeTaxMinor = 0;
  let exciseMinor = 0;
  let taxableMinor = 0;
  let vatMinor = 0;
  let totalMinor = 0;

  if (afterDiscount > 0) {
    if (taxInclusive) {
      totalMinor = afterDiscount;
      if (exciseBps > 0 || specificExciseMinor > 0) {
        if (snap.compound_on_excise) {
          const vatBase = Math.round((totalMinor * 10_000) / (10_000 + vatRateBps));
          vatMinor = totalMinor - vatBase;
          const afterSpecific = Math.max(0, vatBase - specificExciseMinor);
          netBeforeTaxMinor = Math.round((afterSpecific * 10_000) / (10_000 + exciseBps));
          exciseMinor = vatBase - netBeforeTaxMinor;
          taxableMinor = vatBase;
        } else {
          const afterSpecific = Math.max(0, totalMinor - specificExciseMinor);
          netBeforeTaxMinor = Math.round(
            (afterSpecific * 10_000) / (10_000 + vatRateBps + exciseBps)
          );
          exciseMinor = specificExciseMinor + Math.round((netBeforeTaxMinor * exciseBps) / 10_000);
          vatMinor = totalMinor - netBeforeTaxMinor - exciseMinor;
          if (vatMinor < 0) {
            exciseMinor = Math.max(0, exciseMinor + vatMinor);
            vatMinor = 0;
          }
          taxableMinor = netBeforeTaxMinor;
        }
      } else {
        taxableMinor =
          vatRateBps > 0 ? Math.round((totalMinor * 10_000) / (10_000 + vatRateBps)) : totalMinor;
        vatMinor = totalMinor - taxableMinor;
        netBeforeTaxMinor = taxableMinor;
      }
    } else {
      netBeforeTaxMinor = afterDiscount;
      exciseMinor = specificExciseMinor + Math.round((netBeforeTaxMinor * exciseBps) / 10_000);
      taxableMinor = snap.compound_on_excise
        ? netBeforeTaxMinor + exciseMinor
        : netBeforeTaxMinor;
      vatMinor = vatRateBps > 0 ? Math.round((taxableMinor * vatRateBps) / 10_000) : 0;
      totalMinor = netBeforeTaxMinor + exciseMinor + vatMinor;
    }
  }

  let claimableInputVatMinor = 0;
  let nonClaimableInputVatMinor = 0;
  if (direction === 'INPUT' && vatMinor > 0) {
    if (snap.is_input_claimable && snap.supply_type !== 'EXEMPT' && snap.supply_type !== 'NON_VAT') {
      claimableInputVatMinor = vatMinor;
    } else {
      nonClaimableInputVatMinor = vatMinor;
    }
  }

  const whtMinor =
    input.apply_wht && snap.wht_rate_bps > 0
      ? Math.round((netBeforeTaxMinor * snap.wht_rate_bps) / 10_000)
      : 0;
  const whvatMinor =
    input.apply_whvat && snap.whvat_rate_bps > 0 && vatMinor > 0
      ? Math.min(vatMinor, Math.round((taxableMinor * snap.whvat_rate_bps) / 10_000))
      : 0;

  const netPayableAfterWithholdingMinor = Math.max(0, totalMinor - whtMinor - whvatMinor);
  const sign = adjustmentKind === 'CREDIT_NOTE' ? -1 : 1;

  return {
    line_id: input.line_id || `ln_${input.sku_id}`,
    sku_id: input.sku_id,
    sku_name: input.sku_name || resolved.classification?.product_name || input.sku_id,
    qty,
    unit_price_minor: unitPriceMinor,
    gross_minor: grossMinor,
    discount_minor: discountMinor,
    net_before_tax_minor: netBeforeTaxMinor,
    excise_duty_minor: exciseMinor,
    taxable_minor: taxableMinor,
    vat_minor: vatMinor,
    claimable_input_vat_minor: claimableInputVatMinor,
    non_claimable_input_vat_minor: nonClaimableInputVatMinor,
    wht_minor: whtMinor,
    whvat_minor: whvatMinor,
    total_minor: totalMinor,
    net_payable_after_withholding_minor: netPayableAfterWithholdingMinor,
    signed_taxable_minor: sign * taxableMinor,
    signed_vat_minor: sign * vatMinor,
    signed_excise_minor: sign * exciseMinor,
    signed_total_minor: sign * totalMinor,
    supply_type: snap.supply_type,
    direction,
    adjustment_kind: adjustmentKind,
    rule_version: snap.rule_version,
    rate_bps: vatRateBps,
    excise_rate_bps: exciseBps,
    verification_status: snap.verification_status,
    snapshot: snap,
    issues: resolved.issues,
  };
}

export function calculateTaxDocument(opts: {
  registry: TaxRegistryBundle;
  businessId: string;
  branchId?: string;
  asOfDate: string;
  jurisdictionId?: string | null;
  customerId?: string | null;
  certificateRef?: string | null;
  direction?: TaxDirection;
  adjustmentKind?: TaxAdjustmentKind;
  lines: TaxLineInput[];
}): TaxDocumentCalculationResult {
  const direction = opts.direction || 'OUTPUT';
  const adjustmentKind = opts.adjustmentKind || 'NONE';
  const results: TaxLineCalculationResult[] = [];
  const allIssues = new Set<TaxResolutionIssue>();

  let grossMinor = 0;
  let discountMinor = 0;
  let netBeforeTaxMinor = 0;
  let exciseDutyMinor = 0;
  let taxableMinor = 0;
  let vatMinor = 0;
  let claimableInputVatMinor = 0;
  let nonClaimableInputVatMinor = 0;
  let whtMinor = 0;
  let whvatMinor = 0;
  let totalMinor = 0;
  let netPayableMinor = 0;
  let signedTaxableMinor = 0;
  let signedVatMinor = 0;
  let signedTotalMinor = 0;
  let hasUnverified = false;

  for (let i = 0; i < opts.lines.length; i += 1) {
    const ln = opts.lines[i];
    const resolved = resolveProductTaxRule(opts.registry, {
      businessId: opts.businessId,
      branchId: opts.branchId,
      skuId: ln.sku_id,
      jurisdictionId: opts.jurisdictionId,
      customerId: ln.customer_id ?? opts.customerId,
      certificateRef: ln.certificate_ref ?? opts.certificateRef,
      asOfDate: opts.asOfDate,
      pinnedSnapshot: ln.pinned_snapshot,
    });
    const calc = calculateTaxLine(
      {
        ...ln,
        line_id: ln.line_id || `line_${i + 1}`,
        direction: ln.direction || direction,
        adjustment_kind: ln.adjustment_kind || adjustmentKind,
      },
      resolved
    );
    results.push(calc);
    grossMinor += calc.gross_minor;
    discountMinor += calc.discount_minor;
    netBeforeTaxMinor += calc.net_before_tax_minor;
    exciseDutyMinor += calc.excise_duty_minor;
    taxableMinor += calc.taxable_minor;
    vatMinor += calc.vat_minor;
    claimableInputVatMinor += calc.claimable_input_vat_minor;
    nonClaimableInputVatMinor += calc.non_claimable_input_vat_minor;
    whtMinor += calc.wht_minor;
    whvatMinor += calc.whvat_minor;
    totalMinor += calc.total_minor;
    netPayableMinor += calc.net_payable_after_withholding_minor;
    signedTaxableMinor += calc.signed_taxable_minor;
    signedVatMinor += calc.signed_vat_minor;
    signedTotalMinor += calc.signed_total_minor;
    if (calc.verification_status === 'NEEDS_VERIFICATION') hasUnverified = true;
    for (const iss of calc.issues) allIssues.add(iss);
  }

  return {
    as_of_date: opts.asOfDate,
    direction,
    adjustment_kind: adjustmentKind,
    lines: results,
    gross_minor: grossMinor,
    discount_minor: discountMinor,
    net_before_tax_minor: netBeforeTaxMinor,
    excise_duty_minor: exciseDutyMinor,
    taxable_minor: taxableMinor,
    vat_minor: vatMinor,
    claimable_input_vat_minor: claimableInputVatMinor,
    non_claimable_input_vat_minor: nonClaimableInputVatMinor,
    wht_minor: whtMinor,
    whvat_minor: whvatMinor,
    total_minor: totalMinor,
    net_payable_after_withholding_minor: netPayableMinor,
    signed_taxable_minor: signedTaxableMinor,
    signed_vat_minor: signedVatMinor,
    signed_total_minor: signedTotalMinor,
    has_unverified_rules: hasUnverified,
    issues: Array.from(allIssues),
  };
}

export function calculateTurnoverTaxEstimate(opts: {
  grossTurnoverMinor: number;
  exemptTurnoverMinor?: number;
  totRateRule: TaxRateRow | null;
}): {
  eligible_turnover_minor: number;
  rate_bps: number;
  turnover_tax_minor: number;
  rule_version: string;
  verification_status: TaxVerificationStatus;
} {
  const gross = Math.max(0, Math.trunc(Number(opts.grossTurnoverMinor || 0)));
  const exempt = Math.max(0, Math.trunc(Number(opts.exemptTurnoverMinor || 0)));
  const eligible = Math.max(0, gross - exempt);
  const rateBps = opts.totRateRule ? Math.max(0, Math.trunc(opts.totRateRule.rate_bps)) : 0;
  return {
    eligible_turnover_minor: eligible,
    rate_bps: rateBps,
    turnover_tax_minor: Math.round((eligible * rateBps) / 10_000),
    rule_version: opts.totRateRule?.rule_version || 'missing-tot-rate',
    verification_status: opts.totRateRule?.verification_status || 'NEEDS_VERIFICATION',
  };
}

export function calculateCorporationTaxEstimate(opts: {
  accountingProfitMinor: number;
  nonDeductibleExpensesMinor?: number;
  capitalAllowancesMinor?: number;
  taxLossBroughtForwardMinor?: number;
  installmentTaxPaidMinor?: number;
  corpTaxRateRule: TaxRateRow | null;
}): {
  accounting_profit_minor: number;
  taxable_profit_minor: number;
  rate_bps: number;
  gross_corp_tax_minor: number;
  installment_tax_paid_minor: number;
  net_corp_tax_payable_minor: number;
  rule_version: string;
  verification_status: TaxVerificationStatus;
} {
  const acctProfit = Math.trunc(Number(opts.accountingProfitMinor || 0));
  const addBacks = Math.max(0, Math.trunc(Number(opts.nonDeductibleExpensesMinor || 0)));
  const capAllow = Math.max(0, Math.trunc(Number(opts.capitalAllowancesMinor || 0)));
  const lossBf = Math.max(0, Math.trunc(Number(opts.taxLossBroughtForwardMinor || 0)));
  const instPaid = Math.max(0, Math.trunc(Number(opts.installmentTaxPaidMinor || 0)));
  const taxableProfit = Math.max(0, acctProfit + addBacks - capAllow - lossBf);
  const rateBps = opts.corpTaxRateRule ? Math.max(0, Math.trunc(opts.corpTaxRateRule.rate_bps)) : 0;
  const grossTax = Math.round((taxableProfit * rateBps) / 10_000);
  return {
    accounting_profit_minor: acctProfit,
    taxable_profit_minor: taxableProfit,
    rate_bps: rateBps,
    gross_corp_tax_minor: grossTax,
    installment_tax_paid_minor: instPaid,
    net_corp_tax_payable_minor: Math.max(0, grossTax - instPaid),
    rule_version: opts.corpTaxRateRule?.rule_version || 'missing-corp-tax-rate',
    verification_status: opts.corpTaxRateRule?.verification_status || 'NEEDS_VERIFICATION',
  };
}

export function prepareVatReturn(opts: {
  periodYm: string;
  jurisdictionId: string;
  records: readonly StoredTransactionTaxRecord[];
  priorCreditCarryforwardMinor?: number;
}): VatReturnBoxSummary {
  const [yStr, mStr] = opts.periodYm.split('-');
  const y = Number.parseInt(yStr || '2026', 10);
  const m = Number.parseInt(mStr || '1', 10);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const startDate = `${opts.periodYm}-01`;
  const endDate = `${opts.periodYm}-${String(lastDay).padStart(2, '0')}`;

  let standardOutputTaxable = 0;
  let standardOutputVat = 0;
  let zeroRatedSales = 0;
  let exemptSales = 0;
  let nonVatSales = 0;
  let cnTaxableAdj = 0;
  let cnTaxAdj = 0;
  let dnTaxableAdj = 0;
  let dnTaxAdj = 0;
  let inputTaxable = 0;
  let inputClaimable = 0;
  let inputNonClaimable = 0;
  let whvatCredit = 0;
  let exciseTotal = 0;
  let whtTotal = 0;
  let unverifiedCount = 0;
  let txCount = 0;

  for (const r of opts.records) {
    if (r.period_ym !== opts.periodYm) continue;
    if (opts.jurisdictionId && r.jurisdiction_id !== opts.jurisdictionId) continue;
    txCount += 1;
    if (r.verification_status === 'NEEDS_VERIFICATION') unverifiedCount += 1;

    const absTaxable = Math.abs(Math.trunc(Number(r.taxable_minor || 0)));
    const absTax = Math.abs(Math.trunc(Number(r.tax_minor || 0)));
    const absExcise = Math.abs(Math.trunc(Number(r.excise_minor || 0)));
    const absWht = Math.abs(Math.trunc(Number(r.wht_minor || 0)));
    const absWhvat = Math.abs(Math.trunc(Number(r.whvat_minor || 0)));

    exciseTotal += r.doc_type === 'CREDIT_NOTE' ? -absExcise : absExcise;
    whtTotal += absWht;

    if (r.direction === 'OUTPUT') {
      whvatCredit += absWhvat;
      if (r.doc_type === 'CREDIT_NOTE') {
        cnTaxableAdj += absTaxable;
        cnTaxAdj += absTax;
      } else if (r.doc_type === 'DEBIT_NOTE') {
        dnTaxableAdj += absTaxable;
        dnTaxAdj += absTax;
      } else if (r.supply_type === 'STANDARD') {
        standardOutputTaxable += absTaxable;
        standardOutputVat += absTax;
      } else if (r.supply_type === 'ZERO_RATED') {
        zeroRatedSales += absTaxable;
      } else if (r.supply_type === 'EXEMPT') {
        exemptSales += absTaxable;
      } else {
        nonVatSales += absTaxable;
      }
    } else {
      const claimable = Math.trunc(Number(r.claimable_input_vat_minor || 0));
      const nonClaimable = Math.trunc(Number(r.non_claimable_input_vat_minor || 0));
      if (r.doc_type === 'CREDIT_NOTE') {
        inputTaxable -= absTaxable;
        inputClaimable -= claimable > 0 ? claimable : absTax;
        inputNonClaimable -= nonClaimable;
      } else {
        inputTaxable += absTaxable;
        inputClaimable += claimable;
        inputNonClaimable += nonClaimable;
      }
    }
  }

  const netOutputVat = standardOutputVat + dnTaxAdj - cnTaxAdj;
  const carryIn = Math.max(0, Math.trunc(Number(opts.priorCreditCarryforwardMinor || 0)));
  const rawNet = netOutputVat - Math.max(0, inputClaimable) - whvatCredit - carryIn;

  return {
    period_ym: opts.periodYm,
    start_date: startDate,
    end_date: endDate,
    jurisdiction_id: opts.jurisdictionId,
    standard_output_taxable_minor: standardOutputTaxable,
    standard_output_vat_minor: standardOutputVat,
    zero_rated_sales_minor: zeroRatedSales,
    exempt_sales_minor: exemptSales,
    non_vat_sales_minor: nonVatSales,
    credit_note_taxable_adj_minor: cnTaxableAdj,
    credit_note_tax_adj_minor: cnTaxAdj,
    debit_note_taxable_adj_minor: dnTaxableAdj,
    debit_note_tax_adj_minor: dnTaxAdj,
    net_output_vat_minor: netOutputVat,
    input_vat_taxable_minor: Math.max(0, inputTaxable),
    input_vat_claimable_minor: Math.max(0, inputClaimable),
    input_vat_non_claimable_minor: Math.max(0, inputNonClaimable),
    whvat_credit_minor: whvatCredit,
    excise_total_minor: exciseTotal,
    wht_total_minor: whtTotal,
    net_vat_payable_minor: Math.max(0, rawNet),
    net_vat_credit_carryforward_minor: Math.max(0, -rawNet),
    transaction_count: txCount,
    unverified_rule_tx_count: unverifiedCount,
  };
}

export function reconcileTaxLedgerVsEtims(opts: {
  periodYm: string;
  ledgerRows: readonly LedgerTaxSourceRow[];
  etimsRows: readonly EtimsInvoiceReconcileRow[];
  toleranceMinor?: number;
}): TaxReconciliationReport {
  const tol = Math.max(0, Math.trunc(Number(opts.toleranceMinor ?? 100))); // default KES 1.00 rounding tolerance
  const etimsByReceipt = new Map<string, EtimsInvoiceReconcileRow>();
  for (const e of opts.etimsRows) {
    etimsByReceipt.set(e.receipt_id, e);
  }

  const matchedEtimsIds = new Set<string>();
  const items: TaxReconciliationItem[] = [];
  let matchedCount = 0;
  let ledgerOnlyCount = 0;
  let etimsOnlyCount = 0;
  let mismatchCount = 0;
  let failedEtimsCount = 0;
  let ledgerTotalTax = 0;
  let etimsTotalTax = 0;

  for (const l of opts.ledgerRows) {
    const sign = l.doc_type === 'CREDIT_NOTE' ? -1 : 1;
    const lTax = sign * Math.abs(Math.trunc(Number(l.tax_minor || 0)));
    const lTaxable = sign * Math.abs(Math.trunc(Number(l.taxable_minor || 0)));
    ledgerTotalTax += lTax;

    const e = etimsByReceipt.get(l.source_id);
    if (!e) {
      ledgerOnlyCount += 1;
      items.push({
        key: `ledger:${l.source_id}`,
        status: 'LEDGER_ONLY',
        receipt_id: l.source_id,
        etims_invc_no: l.etims_invc_no || null,
        tx_date: l.tx_date,
        ledger_taxable_minor: lTaxable,
        ledger_tax_minor: lTax,
        etims_taxable_minor: 0,
        etims_tax_minor: 0,
        tax_variance_minor: lTax,
        etims_status: null,
        note: 'Posted in ledger without matching eTIMS invoice submission.',
      });
      continue;
    }

    matchedEtimsIds.add(e.receipt_id);
    const eSign = e.rcpt_ty_cd === 'R' ? -1 : 1;
    const eTax = eSign * Math.abs(Math.trunc(Number(e.tot_tax_minor || 0)));
    const eTaxable = eSign * Math.abs(Math.trunc(Number(e.tot_taxbl_minor || 0)));
    etimsTotalTax += eTax;

    const variance = lTax - eTax;
    const upperStatus = String(e.status || '').toUpperCase();
    const isFailed =
      upperStatus === 'FAILED' ||
      upperStatus === 'ERROR' ||
      upperStatus === 'QUEUED_OFFLINE' ||
      upperStatus === 'PENDING';

    if (isFailed) {
      failedEtimsCount += 1;
      items.push({
        key: `etims_fail:${l.source_id}`,
        status: 'STATUS_FAILED',
        receipt_id: l.source_id,
        etims_invc_no: String(e.invc_no || ''),
        tx_date: l.tx_date,
        ledger_taxable_minor: lTaxable,
        ledger_tax_minor: lTax,
        etims_taxable_minor: eTaxable,
        etims_tax_minor: eTax,
        tax_variance_minor: variance,
        etims_status: e.status,
        note: `eTIMS status is '${e.status}' (not yet fiscalized/confirmed).`,
      });
    } else if (Math.abs(variance) > tol) {
      mismatchCount += 1;
      items.push({
        key: `mismatch:${l.source_id}`,
        status: 'AMOUNT_MISMATCH',
        receipt_id: l.source_id,
        etims_invc_no: String(e.invc_no || ''),
        tx_date: l.tx_date,
        ledger_taxable_minor: lTaxable,
        ledger_tax_minor: lTax,
        etims_taxable_minor: eTaxable,
        etims_tax_minor: eTax,
        tax_variance_minor: variance,
        etims_status: e.status,
        note: `Ledger tax (${lTax} minor) differs from eTIMS tax (${eTax} minor).`,
      });
    } else {
      matchedCount += 1;
      items.push({
        key: `matched:${l.source_id}`,
        status: 'MATCHED',
        receipt_id: l.source_id,
        etims_invc_no: String(e.invc_no || ''),
        tx_date: l.tx_date,
        ledger_taxable_minor: lTaxable,
        ledger_tax_minor: lTax,
        etims_taxable_minor: eTaxable,
        etims_tax_minor: eTax,
        tax_variance_minor: variance,
        etims_status: e.status,
        note: 'Ledger tax matches eTIMS fiscal invoice.',
      });
    }
  }

  for (const e of opts.etimsRows) {
    if (matchedEtimsIds.has(e.receipt_id)) continue;
    const eSign = e.rcpt_ty_cd === 'R' ? -1 : 1;
    const eTax = eSign * Math.abs(Math.trunc(Number(e.tot_tax_minor || 0)));
    const eTaxable = eSign * Math.abs(Math.trunc(Number(e.tot_taxbl_minor || 0)));
    etimsTotalTax += eTax;
    etimsOnlyCount += 1;
    items.push({
      key: `etims_only:${e.receipt_id}`,
      status: 'ETIMS_ONLY',
      receipt_id: e.receipt_id,
      etims_invc_no: String(e.invc_no || ''),
      tx_date: String(e.sales_date || opts.periodYm),
      ledger_taxable_minor: 0,
      ledger_tax_minor: 0,
      etims_taxable_minor: eTaxable,
      etims_tax_minor: eTax,
      tax_variance_minor: -eTax,
      etims_status: e.status,
      note: 'Present in eTIMS queue without matching ledger transaction.',
    });
  }

  return {
    period_ym: opts.periodYm,
    matched_count: matchedCount,
    ledger_only_count: ledgerOnlyCount,
    etims_only_count: etimsOnlyCount,
    mismatch_count: mismatchCount,
    failed_etims_count: failedEtimsCount,
    ledger_output_vat_minor: ledgerTotalTax,
    etims_output_vat_minor: etimsTotalTax,
    variance_minor: ledgerTotalTax - etimsTotalTax,
    items,
  };
}

export function buildTaxExceptionReport(opts: {
  periodYm: string;
  asOfDate: string;
  skus: ReadonlyArray<{ id: string; sku_code?: string | null; name: string }>;
  classifications: readonly ProductTaxClassificationRow[];
  exemptions: readonly TaxExemptionRow[];
  records: readonly StoredTransactionTaxRecord[];
}): TaxExceptionReport {
  const exceptions: TaxExceptionItem[] = [];
  const classifiedSkuIds = new Set(
    opts.classifications
      .filter(
        (c) =>
          isFlagActive(c.active, true) &&
          isEffectiveOn(c.effective_from, c.effective_to, opts.asOfDate)
      )
      .map((c) => c.sku_id)
  );

  for (const sku of opts.skus) {
    if (!classifiedSkuIds.has(sku.id)) {
      exceptions.push({
        id: `exc_uncls_${sku.id}`,
        code: 'UNCLASSIFIED_PRODUCT',
        severity: 'HIGH',
        entity_type: 'SKU',
        entity_id: sku.id,
        label: `Unclassified SKU: ${sku.name}`,
        detail: `SKU '${sku.sku_code || sku.id}' lacks an effective product_tax_classification row on ${opts.asOfDate}.`,
      });
    }
  }

  for (const ex of opts.exemptions) {
    if (ex.effective_to && ex.effective_to < opts.asOfDate) {
      exceptions.push({
        id: `exc_exp_${ex.id}`,
        code: 'EXPIRED_EXEMPTION_CERT',
        severity: 'MEDIUM',
        entity_type: 'EXEMPTION',
        entity_id: ex.id,
        label: `Expired Exemption (${ex.exemption_type})`,
        detail: `Subject '${ex.subject_id}'${ex.certificate_ref ? ` cert ${ex.certificate_ref}` : ''} expired on ${ex.effective_to}.`,
        tx_date: ex.effective_to,
      });
    }
  }

  for (const rec of opts.records) {
    if (rec.period_ym !== opts.periodYm) continue;
    if (rec.verification_status === 'NEEDS_VERIFICATION') {
      exceptions.push({
        id: `exc_unver_${rec.id}`,
        code: 'UNVERIFIED_RULE_USED',
        severity: 'HIGH',
        entity_type: 'TRANSACTION',
        entity_id: rec.source_id,
        label: `Unverified Rule on ${rec.doc_type} ${rec.source_id}`,
        detail: `Taxed under rule version '${rec.rule_version}' marked NEEDS_VERIFICATION.`,
        tx_date: rec.tx_date,
        amount_minor: rec.tax_minor,
      });
    }
    if (
      (rec.wht_minor > 0 || rec.whvat_minor > 0 || (rec.direction === 'INPUT' && rec.claimable_input_vat_minor > 0)) &&
      (!rec.counterparty_pin || !isValidKraPin(rec.counterparty_pin))
    ) {
      exceptions.push({
        id: `exc_pin_${rec.id}`,
        code: 'MISSING_KRA_PIN',
        severity: 'HIGH',
        entity_type: 'TRANSACTION',
        entity_id: rec.source_id,
        label: `Missing/Invalid KRA PIN on ${rec.doc_type} ${rec.source_id}`,
        detail: 'Input VAT claim or WHT/WHVAT transaction requires a valid counterparty KRA PIN.',
        tx_date: rec.tx_date,
        amount_minor: rec.tax_minor,
      });
    }
    if (
      rec.supply_type === 'STANDARD' &&
      rec.tax_minor > 0 &&
      !rec.etims_invc_no &&
      (rec.direction === 'INPUT' || rec.doc_type === 'INVOICE' || rec.doc_type === 'POS_SALE')
    ) {
      exceptions.push({
        id: `exc_etims_${rec.id}`,
        code: 'MISSING_ETIMS_INVOICE',
        severity: 'MEDIUM',
        entity_type: 'TRANSACTION',
        entity_id: rec.source_id,
        label: `Missing eTIMS Invoice No. on ${rec.doc_type} ${rec.source_id}`,
        detail: 'Standard-rated VAT transaction has no linked KRA eTIMS invoice number.',
        tx_date: rec.tx_date,
        amount_minor: rec.tax_minor,
      });
    }
    if (rec.supply_type === 'STANDARD' && rec.rate_bps > 0) {
      const expected = Math.round((Math.abs(rec.taxable_minor) * rec.rate_bps) / 10_000);
      const actual = Math.abs(rec.tax_minor);
      if (Math.abs(expected - actual) > 100) {
        exceptions.push({
          id: `exc_var_${rec.id}`,
          code: 'TAX_CALC_VARIANCE',
          severity: 'MEDIUM',
          entity_type: 'TRANSACTION',
          entity_id: rec.source_id,
          label: `Tax Variance on ${rec.doc_type} ${rec.source_id}`,
          detail: `Recorded tax (${actual} minor) differs from pinned rule rate (${expected} minor).`,
          tx_date: rec.tx_date,
          amount_minor: actual - expected,
        });
      }
    }
  }

  const byCode: Record<TaxExceptionCode, number> = {
    UNCLASSIFIED_PRODUCT: 0,
    UNVERIFIED_RULE_USED: 0,
    MISSING_KRA_PIN: 0,
    MISSING_ETIMS_INVOICE: 0,
    EXPIRED_EXEMPTION_CERT: 0,
    TAX_CALC_VARIANCE: 0,
  };
  for (const e of exceptions) {
    byCode[e.code] += 1;
  }

  return {
    period_ym: opts.periodYm,
    as_of_date: opts.asOfDate,
    total_count: exceptions.length,
    by_code: byCode,
    exceptions,
  };
}

/**
 * Builds a balanced journal entry via buildBalancedJournalEntry (src/shared/erpAccounting.ts)
 * to net Output VAT (2100), Input VAT (1350), and WHVAT credits (1355) into Net VAT Settlement Payable (2110)
 * or VAT Credit Carryforward (1355).
 */
export function buildTaxReturnNettingJournalInput(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  entryDate: string;
  vatReturnId: string;
  periodYm: string;
  netOutputVatMinor: number;
  claimableInputVatMinor: number;
  whvatCreditMinor?: number;
  createdBy?: string;
}): PostingJournalInput {
  const outVat = Math.max(0, Math.trunc(Number(opts.netOutputVatMinor || 0)));
  const inVat = Math.max(0, Math.trunc(Number(opts.claimableInputVatMinor || 0)));
  const whvat = Math.max(0, Math.trunc(Number(opts.whvatCreditMinor || 0)));
  const net = outVat - inVat - whvat;

  const lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  if (outVat > 0) {
    lines.push({
      account_code: TAX_COA_CODES.VAT_OUTPUT,
      debit_minor: outVat,
      credit_minor: 0,
      debit_kes: minorToKes(outVat),
      credit_kes: 0,
      line_memo: `Clear Output VAT (${opts.periodYm})`,
    });
  }
  if (inVat > 0) {
    lines.push({
      account_code: TAX_COA_CODES.VAT_INPUT,
      debit_minor: 0,
      credit_minor: inVat,
      debit_kes: 0,
      credit_kes: minorToKes(inVat),
      line_memo: `Claim Input VAT (${opts.periodYm})`,
    });
  }
  if (whvat > 0) {
    lines.push({
      account_code: TAX_COA_CODES.WHVAT_CREDIT_RECEIVABLE,
      debit_minor: 0,
      credit_minor: whvat,
      debit_kes: 0,
      credit_kes: minorToKes(whvat),
      line_memo: `Apply WHVAT Credit (${opts.periodYm})`,
    });
  }
  if (net > 0) {
    lines.push({
      account_code: TAX_COA_CODES.VAT_SETTLEMENT_PAYABLE,
      debit_minor: 0,
      credit_minor: net,
      debit_kes: 0,
      credit_kes: minorToKes(net),
      line_memo: `Net VAT Payable (${opts.periodYm})`,
    });
  } else if (net < 0) {
    const creditCarry = Math.abs(net);
    lines.push({
      account_code: TAX_COA_CODES.WHVAT_CREDIT_RECEIVABLE,
      debit_minor: creditCarry,
      credit_minor: 0,
      debit_kes: minorToKes(creditCarry),
      credit_kes: 0,
      line_memo: `Excess VAT Credit Carryforward (${opts.periodYm})`,
    });
  }

  // Validate balance through canonical engine in src/shared/erpAccounting.ts
  const balanced = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId || 'main',
    entry_date: opts.entryDate,
    source_type: 'TAX_SETTLEMENT',
    source_id: opts.vatReturnId,
    memo: `VAT Return Netting ${opts.periodYm}`,
    created_by: opts.createdBy,
    lines: lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: l.debit_kes,
      credit_kes: l.credit_kes,
      line_memo: l.line_memo,
    })),
  });

  return {
    id: balanced.id,
    business_id: balanced.business_id,
    legal_entity_id: balanced.legal_entity_id,
    branch_id: balanced.branch_id,
    entry_date: balanced.entry_date,
    source_type: balanced.source_type,
    source_id: opts.vatReturnId,
    memo: balanced.memo,
    created_by: opts.createdBy,
    created_at: balanced.created_at,
    lines,
  };
}

/**
 * Builds a balanced journal entry for Withholding Tax (WHT) and/or Withholding VAT (WHVAT)
 * withheld from a supplier payment (AP) or suffered on a customer invoice (AR).
 */
export function buildWithholdingTaxJournalInput(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  entryDate: string;
  sourceId: string;
  role: 'WITHHELD_FROM_SUPPLIER' | 'SUFFERED_FROM_CUSTOMER';
  whtMinor: number;
  whvatMinor?: number;
  counterpartAccountCode?: string;
  memo?: string;
  createdBy?: string;
}): PostingJournalInput {
  const wht = Math.max(0, Math.trunc(Number(opts.whtMinor || 0)));
  const whvat = Math.max(0, Math.trunc(Number(opts.whvatMinor || 0)));
  const total = wht + whvat;
  if (total <= 0) {
    throw new Error('Withholding journal requires positive WHT or WHVAT minor amount.');
  }

  const lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  if (opts.role === 'WITHHELD_FROM_SUPPLIER') {
    const apAcct = opts.counterpartAccountCode || '2010';
    lines.push({
      account_code: apAcct,
      debit_minor: total,
      credit_minor: 0,
      debit_kes: minorToKes(total),
      credit_kes: 0,
      line_memo: 'Reduce supplier payable by WHT/WHVAT withheld',
    });
    if (wht > 0) {
      lines.push({
        account_code: TAX_COA_CODES.WHT_PAYABLE,
        debit_minor: 0,
        credit_minor: wht,
        debit_kes: 0,
        credit_kes: minorToKes(wht),
        line_memo: 'Withholding Tax payable to KRA',
      });
    }
    if (whvat > 0) {
      lines.push({
        account_code: TAX_COA_CODES.WHVAT_PAYABLE,
        debit_minor: 0,
        credit_minor: whvat,
        debit_kes: 0,
        credit_kes: minorToKes(whvat),
        line_memo: 'Withholding VAT payable to KRA',
      });
    }
  } else {
    const arAcct = opts.counterpartAccountCode || '1100';
    if (wht > 0) {
      lines.push({
        account_code: TAX_COA_CODES.WHVAT_CREDIT_RECEIVABLE,
        debit_minor: wht,
        credit_minor: 0,
        debit_kes: minorToKes(wht),
        credit_kes: 0,
        line_memo: 'WHT credit certificate receivable',
      });
    }
    if (whvat > 0) {
      lines.push({
        account_code: TAX_COA_CODES.WHVAT_CREDIT_RECEIVABLE,
        debit_minor: whvat,
        credit_minor: 0,
        debit_kes: minorToKes(whvat),
        credit_kes: 0,
        line_memo: 'WHVAT credit withheld by appointed agent',
      });
    }
    lines.push({
      account_code: arAcct,
      debit_minor: 0,
      credit_minor: total,
      debit_kes: 0,
      credit_kes: minorToKes(total),
      line_memo: 'Reduce customer receivable by tax withheld',
    });
  }

  const balanced = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId || 'main',
    entry_date: opts.entryDate,
    source_type: 'WHT_RECOGNITION',
    source_id: opts.sourceId,
    memo: opts.memo || `WHT/WHVAT Recognition (${periodYmFromDate(opts.entryDate)})`,
    created_by: opts.createdBy,
    lines: lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: l.debit_kes,
      credit_kes: l.credit_kes,
      line_memo: l.line_memo,
    })),
  });

  return {
    id: balanced.id,
    business_id: balanced.business_id,
    legal_entity_id: balanced.legal_entity_id,
    branch_id: balanced.branch_id,
    entry_date: balanced.entry_date,
    source_type: balanced.source_type,
    source_id: opts.sourceId,
    memo: balanced.memo,
    created_by: opts.createdBy,
    created_at: balanced.created_at,
    lines,
  };
}

/**
 * Builds a balanced journal entry for Excise Duty, Turnover Tax, or Corporation Tax provisions,
 * or Tax Credit/Debit Note VAT adjustments.
 */
export function buildTaxAdjustmentOrProvisionJournalInput(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  entryDate: string;
  sourceId: string;
  kind: 'EXCISE_DUTY' | 'TURNOVER_TAX' | 'CORP_TAX' | 'TAX_CREDIT_NOTE' | 'TAX_DEBIT_NOTE';
  taxableMinor?: number;
  taxMinor: number;
  counterpartAccountCode?: string;
  memo?: string;
  createdBy?: string;
}): PostingJournalInput {
  const tax = Math.max(0, Math.trunc(Number(opts.taxMinor || 0)));
  const net = Math.max(0, Math.trunc(Number(opts.taxableMinor || 0)));

  const lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  let sourceType: PostingJournalInput['source_type'] = 'EXCISE_ADJUSTMENT';

  if (opts.kind === 'EXCISE_DUTY') {
    sourceType = 'EXCISE_ADJUSTMENT';
    lines.push(
      {
        account_code: opts.counterpartAccountCode || TAX_COA_CODES.EXCISE_NON_RECOVERABLE_EXPENSE,
        debit_minor: tax,
        credit_minor: 0,
        debit_kes: minorToKes(tax),
        credit_kes: 0,
        line_memo: 'Excise duty recognized',
      },
      {
        account_code: TAX_COA_CODES.EXCISE_TOT_PAYABLE,
        debit_minor: 0,
        credit_minor: tax,
        debit_kes: 0,
        credit_kes: minorToKes(tax),
        line_memo: 'Excise duty payable',
      }
    );
  } else if (opts.kind === 'TURNOVER_TAX') {
    sourceType = 'ADJUSTMENT';
    lines.push(
      {
        account_code: TAX_COA_CODES.TURNOVER_INCOME_TAX_EXPENSE,
        debit_minor: tax,
        credit_minor: 0,
        debit_kes: minorToKes(tax),
        credit_kes: 0,
        line_memo: 'Turnover tax provision',
      },
      {
        account_code: TAX_COA_CODES.EXCISE_TOT_PAYABLE,
        debit_minor: 0,
        credit_minor: tax,
        debit_kes: 0,
        credit_kes: minorToKes(tax),
        line_memo: 'Turnover tax payable',
      }
    );
  } else if (opts.kind === 'CORP_TAX') {
    sourceType = 'ADJUSTMENT';
    lines.push(
      {
        account_code: TAX_COA_CODES.TURNOVER_INCOME_TAX_EXPENSE,
        debit_minor: tax,
        credit_minor: 0,
        debit_kes: minorToKes(tax),
        credit_kes: 0,
        line_memo: 'Corporation tax estimate provision',
      },
      {
        account_code: TAX_COA_CODES.CORP_TAX_PAYABLE,
        debit_minor: 0,
        credit_minor: tax,
        debit_kes: 0,
        credit_kes: minorToKes(tax),
        line_memo: 'Corporation tax provision payable',
      }
    );
  } else if (opts.kind === 'TAX_CREDIT_NOTE') {
    sourceType = 'TAX_CREDIT_NOTE';
    const gross = net + tax;
    if (net > 0) {
      lines.push({
        account_code: '4030',
        debit_minor: net,
        credit_minor: 0,
        debit_kes: minorToKes(net),
        credit_kes: 0,
        line_memo: 'Credit note net sales reduction',
      });
    }
    if (tax > 0) {
      lines.push({
        account_code: TAX_COA_CODES.VAT_OUTPUT,
        debit_minor: tax,
        credit_minor: 0,
        debit_kes: minorToKes(tax),
        credit_kes: 0,
        line_memo: 'Credit note Output VAT reversal',
      });
    }
    lines.push({
      account_code: opts.counterpartAccountCode || '1100',
      debit_minor: 0,
      credit_minor: gross,
      debit_kes: 0,
      credit_kes: minorToKes(gross),
      line_memo: 'Credit note customer/cash adjustment',
    });
  } else {
    sourceType = 'TAX_DEBIT_NOTE';
    const gross = net + tax;
    lines.push({
      account_code: opts.counterpartAccountCode || '1100',
      debit_minor: gross,
      credit_minor: 0,
      debit_kes: minorToKes(gross),
      credit_kes: 0,
      line_memo: 'Debit note customer/receivable adjustment',
    });
    if (net > 0) {
      lines.push({
        account_code: '4010',
        debit_minor: 0,
        credit_minor: net,
        debit_kes: 0,
        credit_kes: minorToKes(net),
        line_memo: 'Debit note additional taxable charge',
      });
    }
    if (tax > 0) {
      lines.push({
        account_code: TAX_COA_CODES.VAT_OUTPUT,
        debit_minor: 0,
        credit_minor: tax,
        debit_kes: 0,
        credit_kes: minorToKes(tax),
        line_memo: 'Debit note additional Output VAT',
      });
    }
  }

  const balanced = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId || 'main',
    entry_date: opts.entryDate,
    source_type: sourceType,
    source_id: opts.sourceId,
    memo: opts.memo || `${opts.kind} (${periodYmFromDate(opts.entryDate)})`,
    created_by: opts.createdBy,
    lines: lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: l.debit_kes,
      credit_kes: l.credit_kes,
      line_memo: l.line_memo,
    })),
  });

  return {
    id: balanced.id,
    business_id: balanced.business_id,
    legal_entity_id: balanced.legal_entity_id,
    branch_id: balanced.branch_id,
    entry_date: balanced.entry_date,
    source_type: balanced.source_type,
    source_id: opts.sourceId,
    memo: balanced.memo,
    created_by: opts.createdBy,
    created_at: balanced.created_at,
    lines,
  };
}
