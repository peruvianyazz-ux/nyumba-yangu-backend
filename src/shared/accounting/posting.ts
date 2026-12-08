import {
  buildBalancedJournalEntry,
  periodYmFromDate,
  seedChartOfAccountsForBusiness,
} from '../erpAccounting.ts';
import {
  resolveAccountCodeByRole,
  resolveSystemRolesMap,
} from './coaTemplates.ts';
import { kesToMinor, minorToKes } from '../migration/normalizeVendorState.ts';
import type {
  CoaAccount,
  ErpCurrencyCode,
  ErpJournalSourceType,
  JournalEntryRecord,
  JournalLineInput,
} from '../types.ts';

export const INTER_BRANCH_DUE_FROM_CODE = '1190';
export const INTER_BRANCH_DUE_TO_CODE = '2190';
export const SUSPENSE_CLEARING_CODE = '2990';

export const GOODS_IN_TRANSIT_CODE = '1320';
export const CONSIGNMENT_OUT_ASSET_CODE = '1330';
export const PREPAID_EXPENSE_CODE = '1360';
export const ROU_LEASE_ASSET_CODE = '1530';
export const ROU_ACCUM_DEP_CODE = '1535';
export const PPE_ACCUM_IMPAIRMENT_CODE = '1540';
export const DEFERRED_TAX_ASSET_CODE = '1590';
export const CONSIGNOR_PAYABLE_CODE = '2020';
export const GRNI_CLEARING_CODE = '2015';
export const ACCRUED_EXPENSE_CODE = '2250';
export const LANDED_COST_CLEARING_CODE = '2260';
export const DEFERRED_REVENUE_CODE = '2300';
export const PROVISIONS_LIABILITY_CODE = '2450';
export const LEASE_LIABILITY_CODE = '2510';
export const DEFERRED_TAX_LIABILITY_CODE = '2590';
export const OWNER_CAPITAL_CODE = '3010';
export const RETAINED_EARNINGS_CODE = '3020';
export const CAPITAL_RESERVES_CODE = '3030';
export const REVALUATION_RESERVE_CODE = '3040';
export const OWNER_DRAWINGS_CODE = '3100';
export const PURCHASE_DISCOUNT_RECEIVED_CODE = '4110';
export const INVENTORY_GAIN_RECOVERY_CODE = '4130';
export const ASSET_DISPOSAL_GAIN_CODE = '4140';
export const PURCHASE_PRICE_VARIANCE_CODE = '5110';
export const INVENTORY_WRITEDOWN_EXPENSE_CODE = '5115';
export const INVENTORY_IMPAIRMENT_EXPENSE_CODE = '5116';
export const ASSET_IMPAIRMENT_LOSS_CODE = '5245';
export const ASSET_DISPOSAL_LOSS_CODE = '5246';
export const LEASE_INTEREST_EXPENSE_CODE = '5280';
export const DEFERRED_TAX_EXPENSE_CODE = '5290';

export type AccountingPeriodStatus = 'OPEN' | 'SOFT_LOCKED' | 'LOCKED';

export interface AccountingPeriodRecord {
  business_id: string;
  period_ym: string;
  status: AccountingPeriodStatus;
  locked_by?: string | null;
  locked_at?: string | null;
  lock_reason?: string | null;
  updated_at?: string;
}

export interface CoaAccountPostable extends Omit<CoaAccount, 'active' | 'is_system' | 'is_postable'> {
  is_system: boolean | number;
  active: boolean | number;
  is_postable?: boolean | number;
}

export type JournalEntryKind =
  | 'STANDARD'
  | 'ADJUSTING'
  | 'REVERSAL'
  | 'RECURRING'
  | 'INTER_BRANCH'
  | 'SUSPENSE'
  | 'SUSPENSE_CLEAR';

export type PostingErrorCode =
  | 'MISSING_IDEMPOTENCY_KEY'
  | 'DUPLICATE_IDEMPOTENCY_KEY'
  | 'MISSING_SOURCE_REFERENCE'
  | 'INVALID_DATE'
  | 'UNBALANCED_JOURNAL'
  | 'UNKNOWN_ACCOUNT'
  | 'INACTIVE_ACCOUNT'
  | 'NON_POSTABLE_ACCOUNT'
  | 'PERIOD_LOCKED'
  | 'ALREADY_REVERSED'
  | 'INVALID_REVERSAL'
  | 'INVALID_INTER_BRANCH'
  | 'INVALID_SUSPENSE_CLEAR'
  | 'INVALID_RECURRING_TEMPLATE';

export class JournalPostingError extends Error {
  readonly code: PostingErrorCode;
  readonly status: number;

  constructor(code: PostingErrorCode, message: string, status = 400) {
    super(message);
    this.name = 'JournalPostingError';
    this.code = code;
    this.status = status;
  }
}

export interface PostingLineInput {
  account_code: string;
  debit_minor?: number;
  credit_minor?: number;
  debit_kes?: number;
  credit_kes?: number;
  branch_id?: string;
  line_memo?: string;
  dimension_tag?: string;
}

export interface PostingJournalInput {
  id?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  source_type: ErpJournalSourceType;
  source_id: string;
  memo: string;
  currency?: ErpCurrencyCode;
  fx_rate?: number;
  entry_kind?: JournalEntryKind;
  is_suspense?: boolean;
  reversed_journal_id?: string;
  reversal_reason?: string;
  parent_journal_id?: string;
  template_id?: string;
  created_by?: string;
  created_at?: string;
  lines: PostingLineInput[];
}

export interface ValidatedPostingLine {
  line_id: string;
  account_code: string;
  branch_id: string;
  debit_minor: number;
  credit_minor: number;
  debit_kes: number;
  credit_kes: number;
  net_delta_minor: number;
  net_delta_kes: number;
  line_memo?: string;
  dimension_tag?: string;
}

export interface ValidatedJournalPosting {
  entry: JournalEntryRecord;
  idempotency_key: string;
  entry_kind: JournalEntryKind;
  total_debit_minor: number;
  total_credit_minor: number;
  lines: ValidatedPostingLine[];
  is_suspense: boolean;
  reversed_journal_id?: string;
  reversal_reason?: string;
  parent_journal_id?: string;
  template_id?: string;
}

export interface StoredJournalHeaderRow {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id?: string | null;
  entry_date: string;
  period_ym: string;
  source_type: ErpJournalSourceType;
  source_id?: string | null;
  memo: string;
  currency?: ErpCurrencyCode;
  fx_rate?: number;
  total_debit_kes?: number;
  total_credit_kes?: number;
  total_debit_minor?: number;
  total_credit_minor?: number;
  entry_kind?: string | null;
  reversed_journal_id?: string | null;
  reversed_by_journal_id?: string | null;
  reversal_reason?: string | null;
  is_suspense?: number | boolean | null;
  suspense_cleared_by_journal_id?: string | null;
  parent_journal_id?: string | null;
  template_id?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface StoredJournalLineRow {
  id: string;
  journal_id: string;
  business_id: string;
  period_ym: string;
  branch_id?: string | null;
  account_code: string;
  debit_kes?: number;
  credit_kes?: number;
  debit_minor?: number;
  credit_minor?: number;
  line_memo?: string | null;
  dimension_tag?: string | null;
}

export type RecurringCadence = 'daily' | 'weekly' | 'monthly' | 'quarterly';

export interface RecurringJournalTemplateRecord {
  id: string;
  business_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  name: string;
  source_type: ErpJournalSourceType;
  memo: string;
  currency: ErpCurrencyCode;
  fx_rate: number;
  lines_json: string;
  cadence: RecurringCadence;
  day_of_month: number;
  next_run_date: string;
  last_run_date?: string | null;
  active: number | boolean;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AggregatedLineBalanceRow {
  account_code: string;
  period_ym: string;
  line_debit_minor: number;
  line_credit_minor: number;
  line_count: number;
}

export interface StoredAccountBalanceRow {
  business_id: string;
  account_code: string;
  period_ym: string;
  debit_total?: number;
  credit_total?: number;
  net_balance?: number;
  debit_total_minor?: number;
  credit_total_minor?: number;
  net_balance_minor?: number;
}

export interface AccountBalanceDriftItem {
  account_code: string;
  period_ym: string;
  expected_debit_minor: number;
  expected_credit_minor: number;
  expected_net_minor: number;
  stored_debit_minor: number;
  stored_credit_minor: number;
  stored_net_minor: number;
  debit_drift_minor: number;
  credit_drift_minor: number;
  net_drift_minor: number;
  reason: 'MISSING_BALANCE_ROW' | 'ORPHAN_BALANCE_ROW' | 'BALANCE_MISMATCH';
}

export interface GlIntegrityReport {
  status: 'OK' | 'DRIFT_DETECTED';
  checked_accounts: number;
  drift_count: number;
  unbalanced_journals_count: number;
  unbalanced_journal_ids: string[];
  total_drift_minor: number;
  drifts: AccountBalanceDriftItem[];
}

export function seedExtendedAccountingCoa(
  businessId: string,
  businessType?: string | null
): CoaAccountPostable[] {
  const base = seedChartOfAccountsForBusiness(businessId, businessType);
  const byCode = new Map<string, CoaAccountPostable>();
  for (const acct of base) {
    byCode.set(acct.account_code, {
      ...acct,
      normal_balance: acct.normal_balance || acct.normal_side,
      level: acct.level ?? (acct.is_postable === false ? 2 : 3),
      tags: acct.tags || [],
      is_postable: acct.is_postable !== false,
    });
  }
  const extras: CoaAccountPostable[] = [
    {
      business_id: businessId,
      account_code: INTER_BRANCH_DUE_FROM_CODE,
      name: 'Inter-Branch Due-From (Receivable)',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '1105',
      level: 3,
      subtype: 'inter_branch',
      vertical_tag: 'core',
      tags: ['core', 'inter_branch'],
      system_role: 'inter_branch_due_from',
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: INTER_BRANCH_DUE_TO_CODE,
      name: 'Inter-Branch Due-To (Payable)',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2005',
      level: 3,
      subtype: 'inter_branch',
      vertical_tag: 'core',
      tags: ['core', 'inter_branch'],
      system_role: 'inter_branch_due_to',
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: SUSPENSE_CLEARING_CODE,
      name: 'Suspense & Unclassified Clearing',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2005',
      level: 3,
      subtype: 'suspense',
      vertical_tag: 'core',
      tags: ['core', 'suspense'],
      system_role: 'suspense',
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: GOODS_IN_TRANSIT_CODE,
      name: 'Goods in Transit',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '1200',
      level: 3,
      subtype: 'inventory_transit',
      vertical_tag: 'core',
      tags: ['core', 'inventory'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: CONSIGNMENT_OUT_ASSET_CODE,
      name: 'Consignment Stock Outbound',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '1200',
      level: 3,
      subtype: 'inventory_consignment',
      vertical_tag: 'core',
      tags: ['core', 'inventory'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PREPAID_EXPENSE_CODE,
      name: 'Prepaid Expenses Asset',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '1340',
      level: 3,
      subtype: 'prepayment',
      vertical_tag: 'core',
      tags: ['core', 'prepayment'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: ROU_LEASE_ASSET_CODE,
      name: 'Right-of-Use (ROU) Lease Assets',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '1490',
      level: 3,
      subtype: 'fixed_asset_rou',
      vertical_tag: 'core',
      tags: ['core', 'fixed_asset'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: ROU_ACCUM_DEP_CODE,
      name: 'Accumulated Depreciation - ROU Lease Assets',
      account_type: 'ASSET',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '1490',
      level: 3,
      subtype: 'contra_rou_asset',
      vertical_tag: 'core',
      tags: ['core', 'fixed_asset'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PPE_ACCUM_IMPAIRMENT_CODE,
      name: 'Accumulated Impairment Loss - PPE',
      account_type: 'ASSET',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '1490',
      level: 3,
      subtype: 'contra_fixed_asset',
      vertical_tag: 'core',
      tags: ['core', 'fixed_asset'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: DEFERRED_TAX_ASSET_CODE,
      name: 'Deferred Tax Asset (Placeholder)',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '1340',
      level: 3,
      subtype: 'deferred_tax_asset',
      vertical_tag: 'core',
      tags: ['core', 'tax'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: CONSIGNOR_PAYABLE_CODE,
      name: 'Consignor Payable (Consignment Sales)',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2005',
      level: 3,
      subtype: 'payable',
      vertical_tag: 'core',
      tags: ['core', 'payable'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: GRNI_CLEARING_CODE,
      name: 'Goods Received Not Invoiced (GRNI)',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2005',
      level: 3,
      subtype: 'accrual',
      vertical_tag: 'core',
      tags: ['core', 'procurement', 'grni'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: ACCRUED_EXPENSE_CODE,
      name: 'Accrued Expenses Payable',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2005',
      level: 3,
      subtype: 'accrual',
      vertical_tag: 'core',
      tags: ['core', 'accrual'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: LANDED_COST_CLEARING_CODE,
      name: 'Landed Cost & Freight Clearing',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2005',
      level: 3,
      subtype: 'accrual',
      vertical_tag: 'core',
      tags: ['core', 'inventory'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PROVISIONS_LIABILITY_CODE,
      name: 'Provisions & Contingencies Liability',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2295',
      level: 3,
      subtype: 'provision',
      vertical_tag: 'core',
      tags: ['core', 'provision'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: LEASE_LIABILITY_CODE,
      name: 'Lease Liability (IFRS 16)',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2005',
      level: 3,
      subtype: 'lease_liability',
      vertical_tag: 'core',
      tags: ['core', 'lease'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: DEFERRED_TAX_LIABILITY_CODE,
      name: 'Deferred Tax Liability (Placeholder)',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2095',
      level: 3,
      subtype: 'deferred_tax_liability',
      vertical_tag: 'core',
      tags: ['core', 'tax'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: CAPITAL_RESERVES_CODE,
      name: 'Capital & Statutory Reserves',
      account_type: 'EQUITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '3005',
      level: 3,
      subtype: 'reserve',
      vertical_tag: 'core',
      tags: ['core', 'equity'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: REVALUATION_RESERVE_CODE,
      name: 'Revaluation Surplus Reserve (OCI)',
      account_type: 'EQUITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '3005',
      level: 3,
      subtype: 'revaluation_reserve',
      vertical_tag: 'core',
      tags: ['core', 'equity'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PURCHASE_DISCOUNT_RECEIVED_CODE,
      name: 'Early-Payment Discounts Received',
      account_type: 'REVENUE',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '4005',
      level: 3,
      subtype: 'other_income',
      vertical_tag: 'core',
      tags: ['core', 'ap'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: '4120',
      name: 'Bank & M-Pesa Interest Income',
      account_type: 'REVENUE',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '4005',
      level: 3,
      subtype: 'interest_income',
      vertical_tag: 'core',
      tags: ['core', 'bank'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: INVENTORY_GAIN_RECOVERY_CODE,
      name: 'Inventory Count Gain & Valuation Recovery',
      account_type: 'REVENUE',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '4005',
      level: 3,
      subtype: 'other_income',
      vertical_tag: 'core',
      tags: ['core', 'inventory'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: ASSET_DISPOSAL_GAIN_CODE,
      name: 'Gain on Asset Disposal & Impairment Reversal',
      account_type: 'REVENUE',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '4005',
      level: 3,
      subtype: 'asset_disposal_gain',
      vertical_tag: 'core',
      tags: ['core', 'fixed_asset'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PURCHASE_PRICE_VARIANCE_CODE,
      name: 'Purchase Price Variance (PPV)',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '5005',
      level: 3,
      subtype: 'cogs',
      vertical_tag: 'core',
      tags: ['core', 'inventory'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: INVENTORY_WRITEDOWN_EXPENSE_CODE,
      name: 'Inventory Write-Down to NRV Expense',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '5005',
      level: 3,
      subtype: 'cogs',
      vertical_tag: 'core',
      tags: ['core', 'inventory'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: INVENTORY_IMPAIRMENT_EXPENSE_CODE,
      name: 'Inventory Impairment Loss',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '5005',
      level: 3,
      subtype: 'cogs',
      vertical_tag: 'core',
      tags: ['core', 'inventory'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: ASSET_IMPAIRMENT_LOSS_CODE,
      name: 'Asset Impairment & Revaluation Loss',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '5205',
      level: 3,
      subtype: 'non_cash_opex',
      vertical_tag: 'core',
      tags: ['core', 'fixed_asset'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: ASSET_DISPOSAL_LOSS_CODE,
      name: 'Loss on Fixed Asset Disposal',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '5205',
      level: 3,
      subtype: 'asset_disposal_loss',
      vertical_tag: 'core',
      tags: ['core', 'fixed_asset'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: '5270',
      name: 'Bank & M-Pesa Charges Expense',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '5205',
      level: 3,
      subtype: 'bank_fee',
      vertical_tag: 'core',
      tags: ['core', 'bank'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: LEASE_INTEREST_EXPENSE_CODE,
      name: 'Lease Finance Interest Expense',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '5205',
      level: 3,
      subtype: 'finance_cost',
      vertical_tag: 'core',
      tags: ['core', 'lease'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: DEFERRED_TAX_EXPENSE_CODE,
      name: 'Deferred Tax Expense / (Credit) Placeholder',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '5205',
      level: 3,
      subtype: 'income_tax',
      vertical_tag: 'core',
      tags: ['core', 'tax'],
      is_system: true,
      active: true,
      is_postable: true,
    },
  ];
  for (const extra of extras) {
    if (!byCode.has(extra.account_code)) {
      byCode.set(extra.account_code, extra);
    }
  }
  return Array.from(byCode.values()).sort((a, b) =>
    a.account_code.localeCompare(b.account_code)
  );
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function isFlagTrue(val: boolean | number | undefined | null, defaultVal: boolean): boolean {
  if (val === undefined || val === null) return defaultVal;
  if (typeof val === 'boolean') return val;
  return Number(val) !== 0;
}

function resolveLineMinorValue(
  minorVal: number | undefined,
  kesVal: number | undefined
): number {
  if (minorVal !== undefined && minorVal !== null) {
    const n = Number(minorVal);
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      throw new JournalPostingError(
        'UNBALANCED_JOURNAL',
        'Journal line minor-unit amounts must be finite integers.',
        400
      );
    }
    if (n < 0) {
      throw new JournalPostingError(
        'UNBALANCED_JOURNAL',
        'Journal line amounts cannot be negative.',
        400
      );
    }
    return n;
  }
  if (kesVal !== undefined && kesVal !== null) {
    const k = Number(kesVal);
    if (!Number.isFinite(k)) {
      throw new JournalPostingError(
        'UNBALANCED_JOURNAL',
        'Journal line amount must be finite.',
        400
      );
    }
    if (k < 0) {
      throw new JournalPostingError(
        'UNBALANCED_JOURNAL',
        'Journal line amounts cannot be negative.',
        400
      );
    }
    return kesToMinor(k);
  }
  return 0;
}

export function makeJournalId(prefix = 'j'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function prepareJournalPosting(opts: {
  input: PostingJournalInput;
  idempotencyKey: string;
  coa: readonly CoaAccountPostable[];
  period?: AccountingPeriodRecord | null;
  duplicateKeyExists?: boolean;
  allowAdjustingInSoftLock?: boolean;
}): ValidatedJournalPosting {
  const idempotencyKey = String(opts.idempotencyKey || '').trim().slice(0, 128);
  if (!idempotencyKey) {
    throw new JournalPostingError(
      'MISSING_IDEMPOTENCY_KEY',
      'Idempotency key is required to post a journal.',
      400
    );
  }
  if (opts.duplicateKeyExists) {
    throw new JournalPostingError(
      'DUPLICATE_IDEMPOTENCY_KEY',
      `Duplicate journal idempotency key '${idempotencyKey}'.`,
      409
    );
  }

  const businessId = String(opts.input.business_id || '').trim();
  if (!businessId) {
    throw new JournalPostingError(
      'MISSING_SOURCE_REFERENCE',
      'business_id is required on every journal.',
      400
    );
  }

  const entryDate = String(opts.input.entry_date || '').trim().slice(0, 10);
  if (!isValidIsoDate(entryDate)) {
    throw new JournalPostingError(
      'INVALID_DATE',
      `Invalid entry_date '${opts.input.entry_date}'. Expected YYYY-MM-DD.`,
      400
    );
  }

  const sourceType = opts.input.source_type;
  const sourceId = String(opts.input.source_id || '').trim().slice(0, 128);
  if (!sourceType || !sourceId) {
    throw new JournalPostingError(
      'MISSING_SOURCE_REFERENCE',
      'Every journal must include both source_type and source_id.',
      400
    );
  }

  const entryKind: JournalEntryKind = opts.input.entry_kind || 'STANDARD';
  const periodYm = periodYmFromDate(entryDate);

  if (opts.period && opts.period.period_ym === periodYm) {
    if (opts.period.status === 'LOCKED') {
      throw new JournalPostingError(
        'PERIOD_LOCKED',
        `Accounting period ${periodYm} is LOCKED and rejects new postings.`,
        423
      );
    }
    if (
      opts.period.status === 'SOFT_LOCKED' &&
      !(
        opts.allowAdjustingInSoftLock &&
        (entryKind === 'ADJUSTING' || entryKind === 'REVERSAL')
      )
    ) {
      throw new JournalPostingError(
        'PERIOD_LOCKED',
        `Accounting period ${periodYm} is SOFT_LOCKED; only authorized adjusting or reversal entries may post.`,
        423
      );
    }
  }

  const coaByCode = new Map<string, CoaAccountPostable>();
  for (const acct of opts.coa) {
    coaByCode.set(String(acct.account_code).trim(), acct);
  }

  const rawLines = Array.isArray(opts.input.lines) ? opts.input.lines : [];
  const defaultBranch = String(opts.input.branch_id || 'main').trim() || 'main';
  const journalId = String(opts.input.id || makeJournalId('j')).trim().slice(0, 96);

  const normalizedLines: Array<{
    account_code: string;
    acct: CoaAccountPostable;
    branch_id: string;
    debit_minor: number;
    credit_minor: number;
    line_memo?: string;
    dimension_tag?: string;
  }> = [];

  for (const raw of rawLines) {
    const accountCode = String(raw.account_code || '').trim();
    const debitMinor = resolveLineMinorValue(raw.debit_minor, raw.debit_kes);
    const creditMinor = resolveLineMinorValue(raw.credit_minor, raw.credit_kes);

    if (debitMinor === 0 && creditMinor === 0) {
      continue;
    }
    if (debitMinor > 0 && creditMinor > 0) {
      throw new JournalPostingError(
        'UNBALANCED_JOURNAL',
        `Line for account '${accountCode}' cannot have both non-zero debit and credit.`,
        400
      );
    }

    const acct = coaByCode.get(accountCode);
    if (!acct) {
      throw new JournalPostingError(
        'UNKNOWN_ACCOUNT',
        `Unknown chart of accounts code '${accountCode}'.`,
        400
      );
    }
    if (!isFlagTrue(acct.active, true)) {
      throw new JournalPostingError(
        'INACTIVE_ACCOUNT',
        `Account '${accountCode}' (${acct.name}) is inactive.`,
        400
      );
    }
    if (!isFlagTrue(acct.is_postable, true)) {
      throw new JournalPostingError(
        'NON_POSTABLE_ACCOUNT',
        `Account '${accountCode}' (${acct.name}) is a non-postable header/control account.`,
        400
      );
    }

    normalizedLines.push({
      account_code: accountCode,
      acct,
      branch_id: String(raw.branch_id || defaultBranch).trim() || defaultBranch,
      debit_minor: debitMinor,
      credit_minor: creditMinor,
      ...(raw.line_memo ? { line_memo: String(raw.line_memo).trim().slice(0, 140) } : {}),
      ...(raw.dimension_tag
        ? { dimension_tag: String(raw.dimension_tag).trim().slice(0, 80) }
        : {}),
    });
  }

  if (normalizedLines.length < 2) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Double-entry journal requires at least two non-zero lines.',
      400
    );
  }

  let totalDebitMinor = 0;
  let totalCreditMinor = 0;
  for (const ln of normalizedLines) {
    totalDebitMinor += ln.debit_minor;
    totalCreditMinor += ln.credit_minor;
  }

  if (totalDebitMinor <= 0 || totalDebitMinor !== totalCreditMinor) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      `Unbalanced journal entry: debits (${totalDebitMinor} minor) != credits (${totalCreditMinor} minor).`,
      400
    );
  }

  const erpLines: JournalLineInput[] = normalizedLines.map((ln) => ({
    account_code: ln.account_code,
    debit_kes: minorToKes(ln.debit_minor),
    credit_kes: minorToKes(ln.credit_minor),
    ...(ln.line_memo ? { line_memo: ln.line_memo } : {}),
    ...(ln.dimension_tag ? { dimension_tag: ln.dimension_tag } : {}),
  }));

  const createdAt = opts.input.created_at || new Date().toISOString();
  const entry = buildBalancedJournalEntry({
    id: journalId,
    business_id: businessId,
    legal_entity_id: opts.input.legal_entity_id,
    branch_id: defaultBranch,
    entry_date: entryDate,
    source_type: sourceType,
    source_id: sourceId,
    memo: String(opts.input.memo || `${sourceType} ${sourceId}`).trim().slice(0, 200),
    currency: opts.input.currency || 'KES',
    fx_rate: opts.input.fx_rate,
    created_by: opts.input.created_by,
    created_at: createdAt,
    lines: erpLines,
  });

  const validatedLines: ValidatedPostingLine[] = normalizedLines.map((ln, idx) => {
    const isDebitNormal = ln.acct.normal_side === 'DEBIT';
    const netDeltaMinor = isDebitNormal
      ? ln.debit_minor - ln.credit_minor
      : ln.credit_minor - ln.debit_minor;
    return {
      line_id: `${journalId}_l${idx + 1}`,
      account_code: ln.account_code,
      branch_id: ln.branch_id,
      debit_minor: ln.debit_minor,
      credit_minor: ln.credit_minor,
      debit_kes: minorToKes(ln.debit_minor),
      credit_kes: minorToKes(ln.credit_minor),
      net_delta_minor: netDeltaMinor,
      net_delta_kes: minorToKes(netDeltaMinor),
      ...(ln.line_memo ? { line_memo: ln.line_memo } : {}),
      ...(ln.dimension_tag ? { dimension_tag: ln.dimension_tag } : {}),
    };
  });

  const touchesSuspense = normalizedLines.some(
    (ln) =>
      ln.account_code === SUSPENSE_CLEARING_CODE ||
      ln.acct.subtype === 'suspense'
  );

  return {
    entry,
    idempotency_key: idempotencyKey,
    entry_kind: entryKind,
    total_debit_minor: totalDebitMinor,
    total_credit_minor: totalCreditMinor,
    lines: validatedLines,
    is_suspense: Boolean(opts.input.is_suspense || entryKind === 'SUSPENSE' || touchesSuspense),
    ...(opts.input.reversed_journal_id
      ? { reversed_journal_id: opts.input.reversed_journal_id }
      : {}),
    ...(opts.input.reversal_reason
      ? { reversal_reason: String(opts.input.reversal_reason).trim().slice(0, 200) }
      : {}),
    ...(opts.input.parent_journal_id ? { parent_journal_id: opts.input.parent_journal_id } : {}),
    ...(opts.input.template_id ? { template_id: opts.input.template_id } : {}),
  };
}

export function buildReversalPostingInput(opts: {
  original: StoredJournalHeaderRow;
  originalLines: readonly StoredJournalLineRow[];
  reason: string;
  reversalDate?: string;
  reversalJournalId?: string;
  createdBy?: string;
  createdAt?: string;
}): PostingJournalInput {
  const cleanReason = String(opts.reason || '').trim().slice(0, 200);
  if (!cleanReason) {
    throw new JournalPostingError(
      'INVALID_REVERSAL',
      'A reversal reason is required.',
      400
    );
  }
  if (opts.original.reversed_by_journal_id) {
    throw new JournalPostingError(
      'ALREADY_REVERSED',
      `Journal ${opts.original.id} has already been reversed by ${opts.original.reversed_by_journal_id}.`,
      409
    );
  }
  if (!opts.originalLines || opts.originalLines.length < 2) {
    throw new JournalPostingError(
      'INVALID_REVERSAL',
      `Journal ${opts.original.id} has fewer than 2 lines and cannot be reversed.`,
      400
    );
  }

  const reversalDate = String(opts.reversalDate || opts.original.entry_date).slice(0, 10);
  const mirrorLines: PostingLineInput[] = opts.originalLines.map((ln) => {
    const origDebitMinor =
      typeof ln.debit_minor === 'number' && ln.debit_minor > 0
        ? ln.debit_minor
        : kesToMinor(Number(ln.debit_kes || 0));
    const origCreditMinor =
      typeof ln.credit_minor === 'number' && ln.credit_minor > 0
        ? ln.credit_minor
        : kesToMinor(Number(ln.credit_kes || 0));

    return {
      account_code: ln.account_code,
      branch_id: ln.branch_id || opts.original.branch_id || 'main',
      debit_minor: origCreditMinor,
      credit_minor: origDebitMinor,
      line_memo: ln.line_memo
        ? `Reversal: ${ln.line_memo}`.slice(0, 140)
        : `Reversal of ${opts.original.id}`.slice(0, 140),
      ...(ln.dimension_tag ? { dimension_tag: ln.dimension_tag } : {}),
    };
  });

  return {
    id: opts.reversalJournalId || makeJournalId('j_rev'),
    business_id: opts.original.business_id,
    legal_entity_id: opts.original.legal_entity_id || undefined,
    branch_id: opts.original.branch_id || 'main',
    entry_date: reversalDate,
    source_type: 'REVERSAL',
    source_id: opts.original.id,
    memo: `Reversal of ${opts.original.id}: ${cleanReason}`.slice(0, 200),
    currency: opts.original.currency || 'KES',
    fx_rate: opts.original.fx_rate || 1,
    entry_kind: 'REVERSAL',
    reversed_journal_id: opts.original.id,
    reversal_reason: cleanReason,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
    lines: mirrorLines,
  };
}

export function buildAdjustingJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  adjustment_id: string;
  source_type?: Extract<ErpJournalSourceType, 'ADJUSTMENT' | 'DEPRECIATION' | 'FX_REVAL' | 'MANUAL'>;
  memo: string;
  currency?: ErpCurrencyCode;
  fx_rate?: number;
  created_by?: string;
  created_at?: string;
  lines: PostingLineInput[];
}): PostingJournalInput {
  return {
    id: opts.journalId || makeJournalId('j_adj'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: opts.source_type || 'ADJUSTMENT',
    source_id: opts.adjustment_id,
    memo: opts.memo,
    currency: opts.currency || 'KES',
    fx_rate: opts.fx_rate || 1,
    entry_kind: 'ADJUSTING',
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: opts.lines,
  };
}

export function buildSuspenseJournalInput(opts: {
  journalId?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  source_type?: ErpJournalSourceType;
  source_id: string;
  cash_or_counterpart_account: string;
  suspense_account_code?: string;
  direction: 'INFLOW' | 'OUTFLOW';
  amount_minor: number;
  memo: string;
  created_by?: string;
  created_at?: string;
  systemRoles?: Partial<Record<string, string>>;
  coa?: readonly CoaAccountPostable[];
}): PostingJournalInput {
  const amt = Math.trunc(Number(opts.amount_minor || 0));
  if (!Number.isInteger(amt) || amt <= 0) {
    throw new JournalPostingError(
      'UNBALANCED_JOURNAL',
      'Suspense journal amount_minor must be a positive integer.',
      400
    );
  }
  const roles = resolveSystemRolesMap({ coa: opts.coa, explicitRoles: opts.systemRoles });
  const suspenseCode = (
    opts.suspense_account_code ||
    resolveAccountCodeByRole(roles, 'suspense', opts.coa)
  ).trim();
  const counterpart = opts.cash_or_counterpart_account.trim();
  const lines: PostingLineInput[] =
    opts.direction === 'INFLOW'
      ? [
          {
            account_code: counterpart,
            debit_minor: amt,
            credit_minor: 0,
            line_memo: `Unclassified receipt parked to suspense`,
          },
          {
            account_code: suspenseCode,
            debit_minor: 0,
            credit_minor: amt,
            line_memo: opts.memo,
          },
        ]
      : [
          {
            account_code: suspenseCode,
            debit_minor: amt,
            credit_minor: 0,
            line_memo: opts.memo,
          },
          {
            account_code: counterpart,
            debit_minor: 0,
            credit_minor: amt,
            line_memo: `Unclassified payment parked to suspense`,
          },
        ];

  return {
    id: opts.journalId || makeJournalId('j_susp'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: opts.source_type || 'MANUAL',
    source_id: opts.source_id,
    memo: opts.memo,
    entry_kind: 'SUSPENSE',
    is_suspense: true,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
}

export function buildSuspenseClearJournalInput(opts: {
  suspenseEntry: StoredJournalHeaderRow;
  suspenseLines: readonly StoredJournalLineRow[];
  allocations: Array<{
    account_code: string;
    amount_minor: number;
    line_memo?: string;
    branch_id?: string;
  }>;
  clearDate: string;
  memo?: string;
  clearJournalId?: string;
  suspenseAccountCode?: string;
  createdBy?: string;
  createdAt?: string;
  systemRoles?: Partial<Record<string, string>>;
  coa?: readonly CoaAccountPostable[];
}): PostingJournalInput {
  if (opts.suspenseEntry.suspense_cleared_by_journal_id) {
    throw new JournalPostingError(
      'INVALID_SUSPENSE_CLEAR',
      `Suspense journal ${opts.suspenseEntry.id} was already cleared by ${opts.suspenseEntry.suspense_cleared_by_journal_id}.`,
      409
    );
  }
  const roles = resolveSystemRolesMap({ coa: opts.coa, explicitRoles: opts.systemRoles });
  const suspenseCode = (
    opts.suspenseAccountCode ||
    resolveAccountCodeByRole(roles, 'suspense', opts.coa)
  ).trim();
  const suspLines = opts.suspenseLines.filter((l) => l.account_code === suspenseCode);
  if (suspLines.length === 0) {
    throw new JournalPostingError(
      'INVALID_SUSPENSE_CLEAR',
      `Journal ${opts.suspenseEntry.id} does not hold a balance on suspense account ${suspenseCode}.`,
      400
    );
  }

  let netSuspenseCreditMinor = 0;
  for (const sl of suspLines) {
    const d = typeof sl.debit_minor === 'number' && sl.debit_minor > 0 ? sl.debit_minor : kesToMinor(Number(sl.debit_kes || 0));
    const c = typeof sl.credit_minor === 'number' && sl.credit_minor > 0 ? sl.credit_minor : kesToMinor(Number(sl.credit_kes || 0));
    netSuspenseCreditMinor += c - d;
  }

  if (netSuspenseCreditMinor === 0) {
    throw new JournalPostingError(
      'INVALID_SUSPENSE_CLEAR',
      `Suspense balance on journal ${opts.suspenseEntry.id} is already zero.`,
      400
    );
  }

  const targetMinor = Math.abs(netSuspenseCreditMinor);
  const allocSum = opts.allocations.reduce(
    (sum, a) => sum + Math.trunc(Number(a.amount_minor || 0)),
    0
  );
  if (allocSum !== targetMinor || opts.allocations.length === 0) {
    throw new JournalPostingError(
      'INVALID_SUSPENSE_CLEAR',
      `Suspense clearance allocations (${allocSum} minor) must match suspense balance (${targetMinor} minor).`,
      400
    );
  }

  const lines: PostingLineInput[] = [];
  if (netSuspenseCreditMinor > 0) {
    // Original credited suspense -> debit suspense to clear, credit target accounts
    lines.push({
      account_code: suspenseCode,
      debit_minor: targetMinor,
      credit_minor: 0,
      line_memo: `Clear suspense from ${opts.suspenseEntry.id}`,
    });
    for (const alloc of opts.allocations) {
      const amt = Math.trunc(Number(alloc.amount_minor || 0));
      if (amt <= 0) {
        throw new JournalPostingError('INVALID_SUSPENSE_CLEAR', 'Allocation amount_minor must be positive.', 400);
      }
      lines.push({
        account_code: alloc.account_code,
        branch_id: alloc.branch_id || opts.suspenseEntry.branch_id || 'main',
        debit_minor: 0,
        credit_minor: amt,
        line_memo: alloc.line_memo || `Classified from suspense ${opts.suspenseEntry.id}`,
      });
    }
  } else {
    // Original debited suspense -> credit suspense to clear, debit target accounts
    for (const alloc of opts.allocations) {
      const amt = Math.trunc(Number(alloc.amount_minor || 0));
      if (amt <= 0) {
        throw new JournalPostingError('INVALID_SUSPENSE_CLEAR', 'Allocation amount_minor must be positive.', 400);
      }
      lines.push({
        account_code: alloc.account_code,
        branch_id: alloc.branch_id || opts.suspenseEntry.branch_id || 'main',
        debit_minor: amt,
        credit_minor: 0,
        line_memo: alloc.line_memo || `Classified from suspense ${opts.suspenseEntry.id}`,
      });
    }
    lines.push({
      account_code: suspenseCode,
      debit_minor: 0,
      credit_minor: targetMinor,
      line_memo: `Clear suspense from ${opts.suspenseEntry.id}`,
    });
  }

  return {
    id: opts.clearJournalId || makeJournalId('j_sclr'),
    business_id: opts.suspenseEntry.business_id,
    legal_entity_id: opts.suspenseEntry.legal_entity_id || undefined,
    branch_id: opts.suspenseEntry.branch_id || 'main',
    entry_date: opts.clearDate,
    source_type: 'SUSPENSE_CLEAR',
    source_id: opts.suspenseEntry.id,
    memo: opts.memo || `Clear suspense ${opts.suspenseEntry.id}`,
    entry_kind: 'SUSPENSE_CLEAR',
    parent_journal_id: opts.suspenseEntry.id,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
    lines,
  };
}

export function buildInterBranchJournalInputs(opts: {
  business_id: string;
  legal_entity_id?: string;
  transfer_id: string;
  entry_date: string;
  from_branch_id: string;
  to_branch_id: string;
  from_account_code: string;
  to_account_code: string;
  amount_minor: number;
  due_from_account_code?: string;
  due_to_account_code?: string;
  memo?: string;
  created_by?: string;
  created_at?: string;
  systemRoles?: Partial<Record<string, string>>;
  coa?: readonly CoaAccountPostable[];
}): {
  fromBranchEntry: PostingJournalInput;
  toBranchEntry: PostingJournalInput;
} {
  const fromBranch = String(opts.from_branch_id || '').trim();
  const toBranch = String(opts.to_branch_id || '').trim();
  if (!fromBranch || !toBranch || fromBranch === toBranch) {
    throw new JournalPostingError(
      'INVALID_INTER_BRANCH',
      'Inter-branch journal requires two distinct branch IDs.',
      400
    );
  }
  const amountMinor = Math.trunc(Number(opts.amount_minor || 0));
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new JournalPostingError(
      'INVALID_INTER_BRANCH',
      'Inter-branch amount_minor must be a positive integer.',
      400
    );
  }
  const transferId = String(opts.transfer_id || '').trim();
  if (!transferId) {
    throw new JournalPostingError(
      'MISSING_SOURCE_REFERENCE',
      'transfer_id is required for inter-branch journals.',
      400
    );
  }

  const roles = resolveSystemRolesMap({ coa: opts.coa, explicitRoles: opts.systemRoles });
  const dueFromCode = (
    opts.due_from_account_code ||
    resolveAccountCodeByRole(roles, 'inter_branch_due_from', opts.coa)
  ).trim();
  const dueToCode = (
    opts.due_to_account_code ||
    resolveAccountCodeByRole(roles, 'inter_branch_due_to', opts.coa)
  ).trim();
  const fromJournalId = makeJournalId('j_ibf');
  const toJournalId = makeJournalId('j_ibt');
  const baseMemo = (opts.memo || `Inter-branch transfer ${fromBranch} -> ${toBranch}`).trim();

  const fromBranchEntry: PostingJournalInput = {
    id: fromJournalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: fromBranch,
    entry_date: opts.entry_date,
    source_type: 'INTER_BRANCH',
    source_id: transferId,
    memo: `${baseMemo} (Due-From ${toBranch})`.slice(0, 200),
    entry_kind: 'INTER_BRANCH',
    parent_journal_id: toJournalId,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: dueFromCode,
        branch_id: fromBranch,
        debit_minor: amountMinor,
        credit_minor: 0,
        line_memo: `Due from branch ${toBranch}`,
        dimension_tag: `branch:${fromBranch}->${toBranch}`,
      },
      {
        account_code: opts.from_account_code.trim(),
        branch_id: fromBranch,
        debit_minor: 0,
        credit_minor: amountMinor,
        line_memo: `Transferred out to ${toBranch}`,
        dimension_tag: `branch:${fromBranch}->${toBranch}`,
      },
    ],
  };

  const toBranchEntry: PostingJournalInput = {
    id: toJournalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: toBranch,
    entry_date: opts.entry_date,
    source_type: 'INTER_BRANCH',
    source_id: transferId,
    memo: `${baseMemo} (Due-To ${fromBranch})`.slice(0, 200),
    entry_kind: 'INTER_BRANCH',
    parent_journal_id: fromJournalId,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: opts.to_account_code.trim(),
        branch_id: toBranch,
        debit_minor: amountMinor,
        credit_minor: 0,
        line_memo: `Received from branch ${fromBranch}`,
        dimension_tag: `branch:${fromBranch}->${toBranch}`,
      },
      {
        account_code: dueToCode,
        branch_id: toBranch,
        debit_minor: 0,
        credit_minor: amountMinor,
        line_memo: `Due to branch ${fromBranch}`,
        dimension_tag: `branch:${fromBranch}->${toBranch}`,
      },
    ],
  };

  return { fromBranchEntry, toBranchEntry };
}

export function computeNextRecurringRunDate(
  currentRunDate: string,
  cadence: RecurringCadence,
  dayOfMonth = 1
): string {
  if (!isValidIsoDate(currentRunDate)) {
    throw new JournalPostingError(
      'INVALID_DATE',
      `Invalid recurring run date '${currentRunDate}'.`,
      400
    );
  }
  const [y, m, d] = currentRunDate.split('-').map((n) => Number.parseInt(n, 10));
  if (cadence === 'daily') {
    const dt = new Date(Date.UTC(y, m - 1, d + 1));
    return dt.toISOString().slice(0, 10);
  }
  if (cadence === 'weekly') {
    const dt = new Date(Date.UTC(y, m - 1, d + 7));
    return dt.toISOString().slice(0, 10);
  }
  const monthIncrement = cadence === 'quarterly' ? 3 : 1;
  const totalMonths = y * 12 + (m - 1) + monthIncrement;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12; // 0-11
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const safeDay = Math.max(1, Math.min(daysInTargetMonth, Math.trunc(dayOfMonth || d)));
  return new Date(Date.UTC(targetYear, targetMonthIndex, safeDay)).toISOString().slice(0, 10);
}

export function buildJournalFromRecurringTemplate(opts: {
  template: RecurringJournalTemplateRecord;
  runDate: string;
  journalId?: string;
  createdBy?: string;
  createdAt?: string;
}): PostingJournalInput {
  let parsedLines: PostingLineInput[];
  try {
    const raw = JSON.parse(opts.template.lines_json) as unknown;
    if (!Array.isArray(raw) || raw.length < 2) {
      throw new Error('lines_json must contain at least 2 lines');
    }
    parsedLines = raw as PostingLineInput[];
  } catch (err) {
    throw new JournalPostingError(
      'INVALID_RECURRING_TEMPLATE',
      err instanceof Error ? err.message : 'Invalid recurring template lines_json.',
      400
    );
  }

  return {
    id: opts.journalId || makeJournalId('j_rec'),
    business_id: opts.template.business_id,
    legal_entity_id: opts.template.legal_entity_id || undefined,
    branch_id: opts.template.branch_id || 'main',
    entry_date: opts.runDate,
    source_type: opts.template.source_type || 'RECURRING',
    source_id: `${opts.template.id}:${opts.runDate}`,
    memo: `${opts.template.memo} (${opts.runDate})`.slice(0, 200),
    currency: opts.template.currency || 'KES',
    fx_rate: opts.template.fx_rate || 1,
    entry_kind: 'RECURRING',
    template_id: opts.template.id,
    created_by: opts.createdBy || opts.template.created_by || 'job:recurring_journal',
    created_at: opts.createdAt,
    lines: parsedLines,
  };
}

export function computeAccountBalanceDrift(opts: {
  coa: readonly CoaAccountPostable[];
  lineTotals: readonly AggregatedLineBalanceRow[];
  storedBalances: readonly StoredAccountBalanceRow[];
  unbalancedJournalIds?: readonly string[];
}): GlIntegrityReport {
  const coaByCode = new Map<string, CoaAccountPostable>();
  for (const acct of opts.coa) {
    coaByCode.set(acct.account_code, acct);
  }

  const expectedByKey = new Map<
    string,
    { account_code: string; period_ym: string; debit_minor: number; credit_minor: number; net_minor: number }
  >();

  for (const row of opts.lineTotals) {
    const acct = coaByCode.get(row.account_code);
    const debitNormal = acct ? acct.normal_side === 'DEBIT' : true;
    const d = Math.trunc(Number(row.line_debit_minor || 0));
    const c = Math.trunc(Number(row.line_credit_minor || 0));
    const net = debitNormal ? d - c : c - d;
    expectedByKey.set(`${row.account_code}::${row.period_ym}`, {
      account_code: row.account_code,
      period_ym: row.period_ym,
      debit_minor: d,
      credit_minor: c,
      net_minor: net,
    });
  }

  const storedByKey = new Map<
    string,
    { account_code: string; period_ym: string; debit_minor: number; credit_minor: number; net_minor: number }
  >();

  for (const row of opts.storedBalances) {
    const d =
      typeof row.debit_total_minor === 'number' &&
      (row.debit_total_minor !== 0 || !row.debit_total)
        ? Math.trunc(row.debit_total_minor)
        : kesToMinor(Number(row.debit_total || 0));
    const c =
      typeof row.credit_total_minor === 'number' &&
      (row.credit_total_minor !== 0 || !row.credit_total)
        ? Math.trunc(row.credit_total_minor)
        : kesToMinor(Number(row.credit_total || 0));
    const n =
      typeof row.net_balance_minor === 'number' &&
      (row.net_balance_minor !== 0 || !row.net_balance)
        ? Math.trunc(row.net_balance_minor)
        : kesToMinor(Number(row.net_balance || 0));

    storedByKey.set(`${row.account_code}::${row.period_ym}`, {
      account_code: row.account_code,
      period_ym: row.period_ym,
      debit_minor: d,
      credit_minor: c,
      net_minor: n,
    });
  }

  const allKeys = new Set<string>([...expectedByKey.keys(), ...storedByKey.keys()]);
  const drifts: AccountBalanceDriftItem[] = [];
  let totalDriftMinor = 0;

  for (const key of Array.from(allKeys).sort()) {
    const exp = expectedByKey.get(key);
    const sto = storedByKey.get(key);

    if (exp && !sto) {
      if (exp.debit_minor !== 0 || exp.credit_minor !== 0) {
        const diff = Math.abs(exp.debit_minor) + Math.abs(exp.credit_minor);
        totalDriftMinor += diff;
        drifts.push({
          account_code: exp.account_code,
          period_ym: exp.period_ym,
          expected_debit_minor: exp.debit_minor,
          expected_credit_minor: exp.credit_minor,
          expected_net_minor: exp.net_minor,
          stored_debit_minor: 0,
          stored_credit_minor: 0,
          stored_net_minor: 0,
          debit_drift_minor: exp.debit_minor,
          credit_drift_minor: exp.credit_minor,
          net_drift_minor: exp.net_minor,
          reason: 'MISSING_BALANCE_ROW',
        });
      }
      continue;
    }

    if (!exp && sto) {
      if (sto.debit_minor !== 0 || sto.credit_minor !== 0 || sto.net_minor !== 0) {
        const diff = Math.abs(sto.debit_minor) + Math.abs(sto.credit_minor);
        totalDriftMinor += diff;
        drifts.push({
          account_code: sto.account_code,
          period_ym: sto.period_ym,
          expected_debit_minor: 0,
          expected_credit_minor: 0,
          expected_net_minor: 0,
          stored_debit_minor: sto.debit_minor,
          stored_credit_minor: sto.credit_minor,
          stored_net_minor: sto.net_minor,
          debit_drift_minor: -sto.debit_minor,
          credit_drift_minor: -sto.credit_minor,
          net_drift_minor: -sto.net_minor,
          reason: 'ORPHAN_BALANCE_ROW',
        });
      }
      continue;
    }

    if (exp && sto) {
      const dd = exp.debit_minor - sto.debit_minor;
      const cd = exp.credit_minor - sto.credit_minor;
      const nd = exp.net_minor - sto.net_minor;
      if (dd !== 0 || cd !== 0 || nd !== 0) {
        totalDriftMinor += Math.max(Math.abs(dd), Math.abs(cd), Math.abs(nd));
        drifts.push({
          account_code: exp.account_code,
          period_ym: exp.period_ym,
          expected_debit_minor: exp.debit_minor,
          expected_credit_minor: exp.credit_minor,
          expected_net_minor: exp.net_minor,
          stored_debit_minor: sto.debit_minor,
          stored_credit_minor: sto.credit_minor,
          stored_net_minor: sto.net_minor,
          debit_drift_minor: dd,
          credit_drift_minor: cd,
          net_drift_minor: nd,
          reason: 'BALANCE_MISMATCH',
        });
      }
    }
  }

  const unbalancedIds = [...(opts.unbalancedJournalIds || [])];
  const hasDrift = drifts.length > 0 || unbalancedIds.length > 0;
  return {
    status: hasDrift ? 'DRIFT_DETECTED' : 'OK',
    checked_accounts: allKeys.size,
    drift_count: drifts.length,
    unbalanced_journals_count: unbalancedIds.length,
    unbalanced_journal_ids: unbalancedIds,
    total_drift_minor: totalDriftMinor,
    drifts,
  };
}
