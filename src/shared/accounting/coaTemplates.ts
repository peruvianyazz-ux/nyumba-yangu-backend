import {
  BUSINESS_VERTICALS,
  normalizeBusinessVerticalId,
  type BusinessVerticalId,
} from '../businessVerticals.ts';
import type { CoaAccount, ErpAccountType, ErpNormalSide } from '../types.ts';

export type SystemRoleKey =
  | 'cash'
  | 'mpesa'
  | 'bank'
  | 'receivables'
  | 'installment_receivables'
  | 'ecl_allowance'
  | 'inter_branch_due_from'
  | 'inventory'
  | 'vat_input'
  | 'fixed_assets'
  | 'accumulated_depreciation'
  | 'payables'
  | 'vat_output'
  | 'inter_branch_due_to'
  | 'payroll_liability'
  | 'deferred_revenue'
  | 'security_deposits'
  | 'warranty_reserve'
  | 'suspense'
  | 'capital'
  | 'retained_earnings'
  | 'drawings'
  | 'sales'
  | 'service_revenue'
  | 'sales_returns'
  | 'fx_gain_loss'
  | 'cogs'
  | 'shrinkage'
  | 'payroll_expense'
  | 'commission_expense'
  | 'fleet_expense'
  | 'operating_expense'
  | 'depreciation_expense'
  | 'bad_debt_expense'
  | 'affiliate_expense';

export interface SystemRoleDefinition {
  key: SystemRoleKey;
  label: string;
  account_type: ErpAccountType;
  default_code: string;
  description: string;
}

export const SYSTEM_ROLE_DEFINITIONS: readonly SystemRoleDefinition[] = [
  { key: 'cash', label: 'Cash in Till', account_type: 'ASSET', default_code: '1010', description: 'Physical till, cash drawer, and cash refunds' },
  { key: 'mpesa', label: 'M-Pesa / Mobile Wallet', account_type: 'ASSET', default_code: '1020', description: 'M-Pesa Till, Paybill, and QR collections' },
  { key: 'bank', label: 'Bank & PDQ Settlement', account_type: 'ASSET', default_code: '1030', description: 'Bank accounts and card PDQ settlements' },
  { key: 'receivables', label: 'Accounts Receivable (Deni)', account_type: 'ASSET', default_code: '1100', description: 'Standard customer credit invoices' },
  { key: 'installment_receivables', label: 'Installment Receivables', account_type: 'ASSET', default_code: '1120', description: 'Hire-purchase / Lipa-Polepole receivables' },
  { key: 'ecl_allowance', label: 'ECL Allowance (Contra-AR)', account_type: 'ASSET', default_code: '1150', description: 'Expected credit loss provision' },
  { key: 'inter_branch_due_from', label: 'Inter-Branch Due-From', account_type: 'ASSET', default_code: '1190', description: 'Inter-branch transfer receivable' },
  { key: 'inventory', label: 'Inventory Asset (WAC)', account_type: 'ASSET', default_code: '1300', description: 'Stock on hand valued at weighted average cost' },
  { key: 'vat_input', label: 'Claimable Input VAT', account_type: 'ASSET', default_code: '1350', description: 'eTIMS input VAT receivable from suppliers' },
  { key: 'fixed_assets', label: 'Property, Plant & Equipment', account_type: 'ASSET', default_code: '1500', description: 'Capitalized fixed assets' },
  { key: 'accumulated_depreciation', label: 'Accumulated Depreciation', account_type: 'ASSET', default_code: '1510', description: 'Contra fixed asset depreciation' },
  { key: 'payables', label: 'Accounts Payable (Suppliers)', account_type: 'LIABILITY', default_code: '2010', description: 'Unpaid supplier bills and commissions' },
  { key: 'vat_output', label: 'KRA Output VAT Payable', account_type: 'LIABILITY', default_code: '2100', description: 'Output VAT collected on taxable sales' },
  { key: 'inter_branch_due_to', label: 'Inter-Branch Due-To', account_type: 'LIABILITY', default_code: '2190', description: 'Inter-branch transfer payable' },
  { key: 'payroll_liability', label: 'Wages & Commission Liability', account_type: 'LIABILITY', default_code: '2200', description: 'Accrued staff pay & commissions' },
  { key: 'deferred_revenue', label: 'Unearned / Deferred Revenue', account_type: 'LIABILITY', default_code: '2300', description: 'Prepaid subscriptions, rent & deposits' },
  { key: 'security_deposits', label: 'Customer Deposits Held', account_type: 'LIABILITY', default_code: '2310', description: 'Refundable tenant, cylinder & event deposits' },
  { key: 'warranty_reserve', label: 'Warranty & Service Reserve', account_type: 'LIABILITY', default_code: '2400', description: 'Product warranty provision liability' },
  { key: 'suspense', label: 'Suspense Clearing Account', account_type: 'LIABILITY', default_code: '2990', description: 'Temporary holding for unclassified entries' },
  { key: 'capital', label: 'Owner Capital', account_type: 'EQUITY', default_code: '3010', description: 'Owner equity and opening capital' },
  { key: 'retained_earnings', label: 'Retained Earnings', account_type: 'EQUITY', default_code: '3020', description: 'Accumulated prior-period profits' },
  { key: 'drawings', label: 'Owner Drawings', account_type: 'EQUITY', default_code: '3100', description: 'Owner withdrawals' },
  { key: 'sales', label: 'Merchandise Sales Revenue', account_type: 'REVENUE', default_code: '4010', description: 'Primary goods & POS sales revenue' },
  { key: 'service_revenue', label: 'Service & Route Revenue', account_type: 'REVENUE', default_code: '4020', description: 'Salon, transport, event & service fees' },
  { key: 'sales_returns', label: 'Sales Returns & Credit Notes', account_type: 'REVENUE', default_code: '4030', description: 'Contra-revenue for KRA credit notes' },
  { key: 'fx_gain_loss', label: 'FX Gain / (Loss)', account_type: 'REVENUE', default_code: '4100', description: 'Foreign currency revaluation gains/losses' },
  { key: 'cogs', label: 'Cost of Goods Sold (COGS)', account_type: 'EXPENSE', default_code: '5010', description: 'Direct cost of inventory sold' },
  { key: 'shrinkage', label: 'Spoilage, Expiry & Shrinkage', account_type: 'EXPENSE', default_code: '5105', description: 'Damaged, expired or lost inventory cost' },
  { key: 'payroll_expense', label: 'Payroll & Wages Expense', account_type: 'EXPENSE', default_code: '5210', description: 'Staff salaries and wages' },
  { key: 'commission_expense', label: 'Staff / Stylist Commission', account_type: 'EXPENSE', default_code: '5215', description: 'Service commission accrual expense' },
  { key: 'fleet_expense', label: 'Fuel, Fleet & Delivery', account_type: 'EXPENSE', default_code: '5220', description: 'Transport, fuel, and delivery logistics' },
  { key: 'operating_expense', label: 'Rent & Operating Expenses', account_type: 'EXPENSE', default_code: '5230', description: 'General overhead, utilities, warranty provision' },
  { key: 'depreciation_expense', label: 'Depreciation Expense', account_type: 'EXPENSE', default_code: '5240', description: 'Monthly fixed asset depreciation' },
  { key: 'bad_debt_expense', label: 'Bad Debt & ECL Expense', account_type: 'EXPENSE', default_code: '5250', description: 'Credit loss provision expense' },
  { key: 'affiliate_expense', label: 'Affiliate Commission Expense', account_type: 'EXPENSE', default_code: '5260', description: 'Maze affiliate marketing commissions' },
];

const SYSTEM_ROLE_SET = new Set<string>(SYSTEM_ROLE_DEFINITIONS.map((d) => d.key));

export const DEFAULT_SYSTEM_ROLES: Record<SystemRoleKey, string> = {
  cash: '1010',
  mpesa: '1020',
  bank: '1030',
  receivables: '1100',
  installment_receivables: '1100',
  ecl_allowance: '1150',
  inter_branch_due_from: '1190',
  inventory: '1300',
  vat_input: '1350',
  fixed_assets: '1500',
  accumulated_depreciation: '1510',
  payables: '2010',
  vat_output: '2100',
  inter_branch_due_to: '2190',
  payroll_liability: '2200',
  deferred_revenue: '2300',
  security_deposits: '2300',
  warranty_reserve: '2400',
  suspense: '2990',
  capital: '3010',
  retained_earnings: '3020',
  drawings: '3100',
  sales: '4010',
  service_revenue: '4020',
  sales_returns: '4030',
  fx_gain_loss: '4100',
  cogs: '5010',
  shrinkage: '5105',
  payroll_expense: '5210',
  commission_expense: '5210',
  fleet_expense: '5220',
  operating_expense: '5230',
  depreciation_expense: '5240',
  bad_debt_expense: '5250',
  affiliate_expense: '5260',
};

export interface CoaAccountSeedSpec {
  account_code: string;
  name: string;
  account_type: ErpAccountType;
  normal_side: ErpNormalSide;
  normal_balance: ErpNormalSide;
  parent_code: string | null;
  level: number;
  is_postable: boolean;
  subtype: string;
  tags: string[];
  system_role?: SystemRoleKey | null;
  vertical_tag?: string;
}

export interface VerticalCoaTemplate {
  vertical: BusinessVerticalId;
  title: string;
  description: string;
  accounts: CoaAccountSeedSpec[];
  system_roles: Record<SystemRoleKey, string>;
}

const HIERARCHICAL_GROUP_HEADERS: readonly CoaAccountSeedSpec[] = [
  // Level 1 classes
  { account_code: '1000', name: 'Assets', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: null, level: 1, is_postable: false, subtype: 'header', tags: ['header', 'balance_sheet'], vertical_tag: 'core' },
  { account_code: '2000', name: 'Liabilities', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: null, level: 1, is_postable: false, subtype: 'header', tags: ['header', 'balance_sheet'], vertical_tag: 'core' },
  { account_code: '3000', name: 'Equity', account_type: 'EQUITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: null, level: 1, is_postable: false, subtype: 'header', tags: ['header', 'balance_sheet'], vertical_tag: 'core' },
  { account_code: '4000', name: 'Revenue & Other Income', account_type: 'REVENUE', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: null, level: 1, is_postable: false, subtype: 'header', tags: ['header', 'pnl'], vertical_tag: 'core' },
  { account_code: '5000', name: 'Cost of Sales & Operating Expenses', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: null, level: 1, is_postable: false, subtype: 'header', tags: ['header', 'pnl'], vertical_tag: 'core' },
  // Level 2 groups
  { account_code: '1005', name: 'Cash & Bank Equivalents', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'cash'], vertical_tag: 'core' },
  { account_code: '1105', name: 'Trade & Installment Receivables', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'receivable'], vertical_tag: 'core' },
  { account_code: '1200', name: 'Inventory & Stock Assets', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'inventory'], vertical_tag: 'core' },
  { account_code: '1340', name: 'Tax Assets & Prepayments', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'tax'], vertical_tag: 'core' },
  { account_code: '1490', name: 'Property, Plant & Equipment', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'fixed_asset'], vertical_tag: 'core' },
  { account_code: '2005', name: 'Payables & Clearing Accounts', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'payable'], vertical_tag: 'core' },
  { account_code: '2095', name: 'Tax & Statutory Liabilities', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'tax'], vertical_tag: 'core' },
  { account_code: '2295', name: 'Deferred Revenue & Reserves', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'reserve'], vertical_tag: 'core' },
  { account_code: '3005', name: 'Capital & Retained Surplus', account_type: 'EQUITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '3000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'equity'], vertical_tag: 'core' },
  { account_code: '4005', name: 'Operating & Other Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '4000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'revenue'], vertical_tag: 'core' },
  { account_code: '5005', name: 'Direct Cost of Sales (COGS)', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'cogs'], vertical_tag: 'core' },
  { account_code: '5205', name: 'Operating & Administrative Expenses', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5000', level: 2, is_postable: false, subtype: 'header', tags: ['header', 'opex'], vertical_tag: 'core' },
];

// Preserves all 29 original IFRS-for-SME accounts with explicit parent_code, level=3, tags, and system_role.
export const CORE_IFRS_SME_ACCOUNTS: readonly CoaAccountSeedSpec[] = [
  { account_code: '1010', name: 'Cash in Till & Drawer', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1005', level: 3, is_postable: true, subtype: 'cash', tags: ['core', 'cash', 'pos'], system_role: 'cash', vertical_tag: 'core' },
  { account_code: '1020', name: 'M-Pesa Till / Paybill Wallet', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1005', level: 3, is_postable: true, subtype: 'cash', tags: ['core', 'cash', 'mpesa'], system_role: 'mpesa', vertical_tag: 'core' },
  { account_code: '1030', name: 'Bank & PDQ Settlement Account', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1005', level: 3, is_postable: true, subtype: 'cash', tags: ['core', 'cash', 'bank'], system_role: 'bank', vertical_tag: 'core' },
  { account_code: '1100', name: 'Accounts Receivable (Deni)', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1105', level: 3, is_postable: true, subtype: 'receivable', tags: ['core', 'receivable', 'deni'], system_role: 'receivables', vertical_tag: 'core' },
  { account_code: '1150', name: 'Allowance for Expected Credit Loss (ECL)', account_type: 'ASSET', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '1105', level: 3, is_postable: true, subtype: 'contra_receivable', tags: ['core', 'ecl', 'contra'], system_role: 'ecl_allowance', vertical_tag: 'core' },
  { account_code: '1300', name: 'Inventory Asset (WAC)', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1200', level: 3, is_postable: true, subtype: 'inventory', tags: ['core', 'inventory', 'wac'], system_role: 'inventory', vertical_tag: 'core' },
  { account_code: '1320', name: 'Goods in Transit', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1200', level: 3, is_postable: true, subtype: 'inventory_transit', tags: ['core', 'inventory'], vertical_tag: 'core' },
  { account_code: '1350', name: 'Input VAT Receivable & Prepayments', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1340', level: 3, is_postable: true, subtype: 'tax_asset', tags: ['core', 'vat', 'etims'], system_role: 'vat_input', vertical_tag: 'core' },
  { account_code: '1500', name: 'Property, Plant & Equipment', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1490', level: 3, is_postable: true, subtype: 'fixed_asset', tags: ['core', 'fixed_asset', 'ppe'], system_role: 'fixed_assets', vertical_tag: 'core' },
  { account_code: '1510', name: 'Accumulated Depreciation', account_type: 'ASSET', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '1490', level: 3, is_postable: true, subtype: 'contra_fixed_asset', tags: ['core', 'depreciation', 'contra'], system_role: 'accumulated_depreciation', vertical_tag: 'core' },
  { account_code: '2010', name: 'Accounts Payable (Suppliers)', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2005', level: 3, is_postable: true, subtype: 'payable', tags: ['core', 'payable', 'suppliers'], system_role: 'payables', vertical_tag: 'core' },
  { account_code: '2100', name: 'KRA Output VAT & Tax Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2095', level: 3, is_postable: true, subtype: 'tax_liability', tags: ['core', 'vat', 'kra'], system_role: 'vat_output', vertical_tag: 'core' },
  { account_code: '2200', name: 'Staff Wages & Commission Liability', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2095', level: 3, is_postable: true, subtype: 'payroll_liability', tags: ['core', 'payroll'], system_role: 'payroll_liability', vertical_tag: 'core' },
  { account_code: '2300', name: 'Unearned / Deferred Revenue', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2295', level: 3, is_postable: true, subtype: 'deferred_revenue', tags: ['core', 'deferred'], system_role: 'deferred_revenue', vertical_tag: 'core' },
  { account_code: '2400', name: 'Warranty & Service Reserves', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2295', level: 3, is_postable: true, subtype: 'reserve', tags: ['core', 'warranty'], system_role: 'warranty_reserve', vertical_tag: 'core' },
  { account_code: '3010', name: 'Owner Capital & Opening Equity', account_type: 'EQUITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '3005', level: 3, is_postable: true, subtype: 'capital', tags: ['core', 'equity', 'capital'], system_role: 'capital', vertical_tag: 'core' },
  { account_code: '3020', name: 'Retained Earnings', account_type: 'EQUITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '3005', level: 3, is_postable: true, subtype: 'retained', tags: ['core', 'equity'], system_role: 'retained_earnings', vertical_tag: 'core' },
  { account_code: '3100', name: 'Owner Drawings', account_type: 'EQUITY', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '3005', level: 3, is_postable: true, subtype: 'drawings', tags: ['core', 'equity', 'drawings'], system_role: 'drawings', vertical_tag: 'core' },
  { account_code: '4010', name: 'Sales & Merchandise Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '4005', level: 3, is_postable: true, subtype: 'operating_revenue', tags: ['core', 'revenue', 'pos'], system_role: 'sales', vertical_tag: 'core' },
  { account_code: '4020', name: 'Service, Route & Subscription Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '4005', level: 3, is_postable: true, subtype: 'operating_revenue', tags: ['core', 'revenue', 'services'], system_role: 'service_revenue', vertical_tag: 'core' },
  { account_code: '4030', name: 'Sales Returns & KRA Credit Notes', account_type: 'REVENUE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '4005', level: 3, is_postable: true, subtype: 'contra_revenue', tags: ['core', 'returns', 'etims'], system_role: 'sales_returns', vertical_tag: 'core' },
  { account_code: '4100', name: 'Foreign Exchange Gain / (Loss)', account_type: 'REVENUE', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '4005', level: 3, is_postable: true, subtype: 'other_income', tags: ['core', 'fx'], system_role: 'fx_gain_loss', vertical_tag: 'core' },
  { account_code: '5010', name: 'Cost of Goods Sold (COGS)', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5005', level: 3, is_postable: true, subtype: 'cogs', tags: ['core', 'cogs'], system_role: 'cogs', vertical_tag: 'core' },
  { account_code: '5105', name: 'Batch Expiry, Spoilage & Shrinkage', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5005', level: 3, is_postable: true, subtype: 'cogs', tags: ['core', 'cogs', 'shrinkage'], system_role: 'shrinkage', vertical_tag: 'core' },
  { account_code: '5210', name: 'Payroll & Staff Commissions Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5205', level: 3, is_postable: true, subtype: 'fixed_opex', tags: ['core', 'opex', 'payroll'], system_role: 'payroll_expense', vertical_tag: 'core' },
  { account_code: '5220', name: 'Fuel, Fleet & Delivery Logistics', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5205', level: 3, is_postable: true, subtype: 'operating_opex', tags: ['core', 'opex', 'fleet'], system_role: 'fleet_expense', vertical_tag: 'core' },
  { account_code: '5230', name: 'Rent, Utilities & Operating Expenses', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5205', level: 3, is_postable: true, subtype: 'fixed_opex', tags: ['core', 'opex'], system_role: 'operating_expense', vertical_tag: 'core' },
  { account_code: '5240', name: 'Depreciation & Amortization Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5205', level: 3, is_postable: true, subtype: 'non_cash_opex', tags: ['core', 'opex', 'depreciation'], system_role: 'depreciation_expense', vertical_tag: 'core' },
  { account_code: '5250', name: 'Bad Debt & ECL Provision Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5205', level: 3, is_postable: true, subtype: 'provision_opex', tags: ['core', 'opex', 'ecl'], system_role: 'bad_debt_expense', vertical_tag: 'core' },
  { account_code: '5260', name: 'Maze Affiliate Commission Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '5205', level: 3, is_postable: true, subtype: 'selling_opex', tags: ['core', 'opex', 'affiliate'], system_role: 'affiliate_expense', vertical_tag: 'core' },
];

export const EXTENDED_SYSTEM_ACCOUNTS: readonly CoaAccountSeedSpec[] = [
  { account_code: '1190', name: 'Inter-Branch Due-From (Receivable)', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1105', level: 3, is_postable: true, subtype: 'inter_branch', tags: ['core', 'inter_branch'], system_role: 'inter_branch_due_from', vertical_tag: 'core' },
  { account_code: '2190', name: 'Inter-Branch Due-To (Payable)', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2005', level: 3, is_postable: true, subtype: 'inter_branch', tags: ['core', 'inter_branch'], system_role: 'inter_branch_due_to', vertical_tag: 'core' },
  { account_code: '1195', name: 'Intercompany Due-From (Group Receivable)', account_type: 'ASSET', normal_side: 'DEBIT', normal_balance: 'DEBIT', parent_code: '1105', level: 3, is_postable: true, subtype: 'intercompany', tags: ['core', 'intercompany', 'consolidation'], system_role: null, vertical_tag: 'core' },
  { account_code: '2195', name: 'Intercompany Due-To (Group Payable)', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2005', level: 3, is_postable: true, subtype: 'intercompany', tags: ['core', 'intercompany', 'consolidation'], system_role: null, vertical_tag: 'core' },
  { account_code: '2990', name: 'Suspense & Unclassified Clearing', account_type: 'LIABILITY', normal_side: 'CREDIT', normal_balance: 'CREDIT', parent_code: '2005', level: 3, is_postable: true, subtype: 'suspense', tags: ['core', 'suspense'], system_role: 'suspense', vertical_tag: 'core' },
];

interface VerticalAddonSpec {
  account_code: string;
  name: string;
  account_type: ErpAccountType;
  normal_side: ErpNormalSide;
  parent_code: string;
  level?: number;
  subtype: string;
  tags: string[];
  system_role?: SystemRoleKey | null;
}

const VERTICAL_ADDONS_AND_ROLES: Record<
  BusinessVerticalId,
  {
    description: string;
    addons: VerticalAddonSpec[];
    roleOverrides?: Partial<Record<SystemRoleKey, string>>;
  }
> = {
  Shopping: {
    description: 'Supermarkets, minimarts, and packaged shelf retail POS',
    addons: [
      { account_code: '1210', name: 'Shelf Packaged Goods Inventory', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'retail', 'shelf'] },
      { account_code: '2310', name: 'Customer Loyalty & Gift Vouchers Liability', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deposit', tags: ['vertical', 'retail', 'vouchers'], system_role: 'security_deposits' },
      { account_code: '5106', name: 'Shelf Pilferage & Expiry Write-Off', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5105', subtype: 'cogs', tags: ['vertical', 'retail', 'shrinkage'] },
    ],
    roleOverrides: { security_deposits: '2310' },
  },
  Services: {
    description: 'Salons, barbershops, spas, and mobile service clinics',
    addons: [
      { account_code: '1210', name: 'Salon Consumables & Backbar Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'services', 'consumables'] },
      { account_code: '4025', name: 'Chair & Mobile Call-Out Service Fees', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'services', 'chair'] },
      { account_code: '5215', name: 'Stylist & Technician Commission Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5210', subtype: 'operating_opex', tags: ['vertical', 'services', 'commission'], system_role: 'commission_expense' },
    ],
    roleOverrides: { commission_expense: '5215' },
  },
  'Travelling & Transport': {
    description: 'SACCOs, PSV fleets, route shuttles, and parcel waybills',
    addons: [
      { account_code: '1520', name: 'PSV Fleet & Stage Equipment', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1500', subtype: 'fixed_asset', tags: ['vertical', 'transport', 'fleet'] },
      { account_code: '4025', name: 'Parcel & Waybill Freight Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'transport', 'parcel'] },
      { account_code: '5225', name: 'SACCO Stage Levies & Route Tolls', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5220', subtype: 'operating_opex', tags: ['vertical', 'transport', 'sacco'] },
    ],
  },
  Food: {
    description: 'Restaurants, cafes, butcheries, bakeries, and fast food kitchens',
    addons: [
      { account_code: '1210', name: 'Kitchen Fresh Produce & Cold-Room Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'food', 'kitchen'] },
      { account_code: '4015', name: 'Takeaway, Delivery & Catering Sales', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4010', subtype: 'operating_revenue', tags: ['vertical', 'food', 'catering'] },
      { account_code: '5015', name: 'Kitchen Gas, Charcoal & Packaging', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5010', subtype: 'cogs', tags: ['vertical', 'food', 'packaging'] },
    ],
  },
  Groceries: {
    description: 'Fresh mama mboga, greengrocers, and perishable produce markets',
    addons: [
      { account_code: '1210', name: 'Fresh Produce & Perishable Crate Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'groceries', 'produce'] },
      { account_code: '5015', name: 'Cold-Storage & Crate Packaging', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5010', subtype: 'cogs', tags: ['vertical', 'groceries', 'packaging'] },
      { account_code: '5106', name: 'Perishable Spoilage & Moisture Loss', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5105', subtype: 'cogs', tags: ['vertical', 'groceries', 'spoilage'] },
    ],
  },
  'Building & Construction': {
    description: 'Hardware yards, cement depots, steel, timber, and aggregates',
    addons: [
      { account_code: '1210', name: 'Heavy Hardware, Cement & Timber Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'hardware', 'timber'] },
      { account_code: '2310', name: 'Contractor Proforma Deposits Held', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deposit', tags: ['vertical', 'hardware', 'deposits'], system_role: 'security_deposits' },
      { account_code: '5225', name: 'Yard Offloading & Hardware Delivery', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5220', subtype: 'operating_opex', tags: ['vertical', 'hardware', 'logistics'] },
    ],
    roleOverrides: { security_deposits: '2310' },
  },
  Electronics: {
    description: 'Phones, laptops, home appliances, and Lipa-Polepole dealers',
    addons: [
      { account_code: '1120', name: 'Device Lipa-Polepole Installment Receivables', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1100', subtype: 'receivable', tags: ['vertical', 'electronics', 'installment'], system_role: 'installment_receivables' },
      { account_code: '1210', name: 'Serialized Phones & Appliance Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'electronics', 'serialized'] },
      { account_code: '5235', name: 'Repair Bench & Warranty Parts Cost', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5230', subtype: 'operating_opex', tags: ['vertical', 'electronics', 'warranty'] },
    ],
    roleOverrides: { installment_receivables: '1120' },
  },
  'Clothes & Shoes': {
    description: 'Apparel stores, footwear outlets, and uniform stockists',
    addons: [
      { account_code: '1210', name: 'Apparel & Footwear Size-Run Inventory', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'apparel', 'sizes'] },
      { account_code: '4035', name: 'Size Exchange & Seasonal Clearance Contra', account_type: 'REVENUE', normal_side: 'DEBIT', parent_code: '4030', subtype: 'contra_revenue', tags: ['vertical', 'apparel', 'returns'] },
      { account_code: '5106', name: 'Season-End Markdown & Deadstock Loss', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5105', subtype: 'cogs', tags: ['vertical', 'apparel', 'deadstock'] },
    ],
  },
  Fashion: {
    description: 'Boutiques, designer wear, tailoring studios, and accessories',
    addons: [
      { account_code: '1210', name: 'Boutique Garments, Fabrics & Accessories Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'fashion', 'boutique'] },
      { account_code: '2310', name: 'Bespoke Tailoring Deposits Held', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deposit', tags: ['vertical', 'fashion', 'deposits'], system_role: 'security_deposits' },
      { account_code: '5215', name: 'Tailoring & Alterations Piece-Rate Cost', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5210', subtype: 'operating_opex', tags: ['vertical', 'fashion', 'tailoring'], system_role: 'commission_expense' },
    ],
    roleOverrides: { security_deposits: '2310', commission_expense: '5215' },
  },
  Furniture: {
    description: 'Showrooms, carpentry workshops, and hire-purchase furniture',
    addons: [
      { account_code: '1120', name: 'Hire-Purchase Furniture Receivables', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1100', subtype: 'receivable', tags: ['vertical', 'furniture', 'installment'], system_role: 'installment_receivables' },
      { account_code: '1210', name: 'Showroom Furniture & Timber WIP Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'furniture', 'wip'] },
      { account_code: '5015', name: 'Carpentry Workshop Varnish & Fittings', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5010', subtype: 'cogs', tags: ['vertical', 'furniture', 'workshop'] },
    ],
    roleOverrides: { installment_receivables: '1120' },
  },
  'Home Accessories': {
    description: 'Bedding, curtains, lighting, decor, and fragile homeware',
    addons: [
      { account_code: '1210', name: 'Decor, Bedding & Fragile Homeware Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'home_accessories', 'decor'] },
      { account_code: '5015', name: 'Bubble-Wrap & Fragile Dispatch Packaging', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5010', subtype: 'cogs', tags: ['vertical', 'home_accessories', 'packaging'] },
      { account_code: '5106', name: 'Breakage & Transit Damage Loss', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5105', subtype: 'cogs', tags: ['vertical', 'home_accessories', 'breakage'] },
    ],
  },
  Kitchen: {
    description: 'Cookware, tableware, commercial catering gear, and utensils',
    addons: [
      { account_code: '1210', name: 'Cookware, Tableware & Appliance Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'kitchen', 'cookware'] },
      { account_code: '5015', name: 'Showroom Demo & Box Packaging Costs', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5010', subtype: 'cogs', tags: ['vertical', 'kitchen', 'packaging'] },
      { account_code: '5235', name: 'Appliance Warranty & Servicing Costs', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5230', subtype: 'operating_opex', tags: ['vertical', 'kitchen', 'warranty'] },
    ],
  },
  School: {
    description: 'Bookshops, school uniforms, stationery, and CBC term suppliers',
    addons: [
      { account_code: '1210', name: 'Textbooks, Uniforms & Stationery Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'school', 'bookshop'] },
      { account_code: '2310', name: 'School Term Book-List Deposits Held', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deposit', tags: ['vertical', 'school', 'deposits'], system_role: 'security_deposits' },
      { account_code: '4025', name: 'Bulk Institutional & Term Supply Sales', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'school', 'institutional'] },
    ],
    roleOverrides: { security_deposits: '2310' },
  },
  'Events & Planners': {
    description: 'Event planners, tents & PA hire, ticketing, and decor packages',
    addons: [
      { account_code: '1520', name: 'Tents, Sound & Event Hire Gear', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1500', subtype: 'fixed_asset', tags: ['vertical', 'events', 'hire_gear'] },
      { account_code: '2310', name: 'Advance Event Deposits & Tickets Held', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deferred_revenue', tags: ['vertical', 'events', 'deposits'], system_role: 'security_deposits' },
      { account_code: '5225', name: 'Venue Hire, Sound & Production Costs', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5220', subtype: 'operating_opex', tags: ['vertical', 'events', 'production'] },
    ],
    roleOverrides: { security_deposits: '2310' },
  },
  'Utilities & Tools': {
    description: 'Power tools, equipment rentals, water pumps, generators, electrical & plumbing gear',
    addons: [
      { account_code: '1120', name: 'Contractor Tool Installment Receivables', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1100', subtype: 'receivable', tags: ['vertical', 'tools', 'installment'], system_role: 'installment_receivables' },
      { account_code: '1210', name: 'Industrial Tools, Pumps & Spare Parts', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'tools', 'spares'] },
      { account_code: '2310', name: 'Tool & Equipment Rental Deposits Held', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deposit', tags: ['vertical', 'tools', 'deposits'], system_role: 'security_deposits' },
      { account_code: '4025', name: 'Tool & Equipment Hire Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'tools', 'hire'] },
      { account_code: '4027', name: 'Rental Damage, Cleaning & Late Fee Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'tools', 'damage_fees'] },
      { account_code: '5235', name: 'Equipment Maintenance & Repairs Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5230', subtype: 'fixed_opex', tags: ['vertical', 'tools', 'maintenance'] },
    ],
    roleOverrides: { installment_receivables: '1120', security_deposits: '2310' },
  },
  'Real Estate': {
    description: 'Landlords, estate agencies, serviced apartments, and property managers',
    addons: [
      { account_code: '1520', name: 'Managed Properties & Fit-Out Assets', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1500', subtype: 'fixed_asset', tags: ['vertical', 'real_estate', 'property'] },
      { account_code: '2130', name: 'Rental Income Tax Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2100', subtype: 'tax_liability', tags: ['vertical', 'real_estate', 'tax'] },
      { account_code: '2210', name: 'Landlord Remittances Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2200', subtype: 'payable', tags: ['vertical', 'real_estate', 'landlord'] },
      { account_code: '2310', name: 'Tenant Security Deposits Held', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deposit', tags: ['vertical', 'real_estate', 'deposits'], system_role: 'security_deposits' },
      { account_code: '4025', name: 'Rental Income Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'real_estate', 'rent'] },
      { account_code: '4026', name: 'Service Charge & Utility Recovery Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'real_estate', 'service_charge'] },
      { account_code: '4028', name: 'Property Management Commission Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'real_estate', 'commission'] },
      { account_code: '5235', name: 'Property Maintenance & Caretaker Fees', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5230', subtype: 'fixed_opex', tags: ['vertical', 'real_estate', 'maintenance'] },
      { account_code: '5245', name: 'Rental Income Tax Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5230', subtype: 'fixed_opex', tags: ['vertical', 'real_estate', 'tax'] },
    ],
    roleOverrides: { security_deposits: '2310' },
  },
  ISPs: {
    description: 'WISP & fiber internet providers, hotspots, and CPE equipment billing',
    addons: [
      { account_code: '1215', name: 'Router, ONT & CPE Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'isp', 'cpe'] },
      { account_code: '1520', name: 'Fiber, CPE & Router Network Assets', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1500', subtype: 'fixed_asset', tags: ['vertical', 'isp', 'network'] },
      { account_code: '2310', name: 'Router & CPE Customer Deposits Held', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deposit', tags: ['vertical', 'isp', 'deposits'], system_role: 'security_deposits' },
      { account_code: '4035', name: 'Fiber & Broadband Recurring Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'isp', 'recurring'] },
      { account_code: '4036', name: 'Installation & Activation Fee Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'isp', 'installation'] },
      { account_code: '4037', name: 'Hotspot Voucher Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'isp', 'hotspot'] },
      { account_code: '4038', name: 'SLA & Outage Customer Credits', account_type: 'REVENUE', normal_side: 'DEBIT', parent_code: '4030', subtype: 'contra_revenue', tags: ['vertical', 'isp', 'credits'] },
      { account_code: '5025', name: 'CPE Hardware COGS', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5010', subtype: 'cogs', tags: ['vertical', 'isp', 'cpe_cogs'] },
      { account_code: '5235', name: 'Upstream Bandwidth & Backhaul Transit', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5230', subtype: 'fixed_opex', tags: ['vertical', 'isp', 'bandwidth'] },
    ],
    roleOverrides: { security_deposits: '2310' },
  },
  Energy: {
    description: 'LPG gas stations, petrol forecourts, and PAYG solar home systems',
    addons: [
      { account_code: '1120', name: 'PAYG Solar Installment Receivables', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1100', subtype: 'receivable', tags: ['vertical', 'energy', 'payg'], system_role: 'installment_receivables' },
      { account_code: '1210', name: 'LPG Cylinders, Fuel & Solar Kit Stock', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'energy', 'lpg'] },
      { account_code: '2310', name: 'LPG Cylinder Deposit Liability', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deposit', tags: ['vertical', 'energy', 'deposits'], system_role: 'security_deposits' },
    ],
    roleOverrides: { installment_receivables: '1120', security_deposits: '2310' },
  },
  'Wholesalers & Distributors': {
    description: 'B2B depots, carton distributors, van sales, and sub-wholesale hubs',
    addons: [
      { account_code: '1210', name: 'Depot Bulk Cartons & Pallet Inventory', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'wholesale', 'depot'] },
      { account_code: '2310', name: 'Distributor Trade Rebates & Crate Deposits', account_type: 'LIABILITY', normal_side: 'CREDIT', parent_code: '2300', subtype: 'deposit', tags: ['vertical', 'wholesale', 'rebates'], system_role: 'security_deposits' },
      { account_code: '5225', name: 'Van Sales & Depot Freight Logistics', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5220', subtype: 'operating_opex', tags: ['vertical', 'wholesale', 'freight'] },
    ],
    roleOverrides: { security_deposits: '2310' },
  },
  'Agrovet & Farm': {
    description: 'Agrovets, veterinary drugs, animal feeds, seeds, and farm inputs',
    addons: [
      { account_code: '1210', name: 'Agro-Chemicals & Seed Batch Inventory', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'agrovet', 'batch'] },
      { account_code: '4025', name: 'Veterinary Advisory & Spraying Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'agrovet', 'vet'] },
      { account_code: '5106', name: 'Cold-Chain & Agro Batch Shrinkage', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5105', subtype: 'cogs', tags: ['vertical', 'agrovet', 'shrinkage'] },
    ],
  },
  'Pharmacy & Chemists': {
    description: 'Licensed pharmacies, chemists, OTC counters, and batch-tracked dispensing',
    addons: [
      { account_code: '1210', name: 'Controlled & Batch-Tracked Drugs Inventory', account_type: 'ASSET', normal_side: 'DEBIT', parent_code: '1300', subtype: 'inventory', tags: ['vertical', 'pharmacy', 'batch'] },
      { account_code: '4025', name: 'Dispensing, Consultation & Clinic Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', parent_code: '4020', subtype: 'operating_revenue', tags: ['vertical', 'pharmacy', 'dispensing'] },
      { account_code: '5106', name: 'Near-Expiry Write-Off Reserve', account_type: 'EXPENSE', normal_side: 'DEBIT', parent_code: '5105', subtype: 'cogs', tags: ['vertical', 'pharmacy', 'expiry'] },
    ],
  },
};

function buildVerticalTemplate(vertical: BusinessVerticalId): VerticalCoaTemplate {
  const cfg = VERTICAL_ADDONS_AND_ROLES[vertical];
  const meta = BUSINESS_VERTICALS.find((v) => v.id === vertical);
  const byCode = new Map<string, CoaAccountSeedSpec>();

  for (const h of HIERARCHICAL_GROUP_HEADERS) {
    byCode.set(h.account_code, { ...h, tags: [...h.tags] });
  }
  for (const core of CORE_IFRS_SME_ACCOUNTS) {
    byCode.set(core.account_code, { ...core, tags: [...core.tags] });
  }
  for (const ext of EXTENDED_SYSTEM_ACCOUNTS) {
    byCode.set(ext.account_code, { ...ext, tags: [...ext.tags] });
  }
  for (const add of cfg.addons) {
    byCode.set(add.account_code, {
      account_code: add.account_code,
      name: add.name,
      account_type: add.account_type,
      normal_side: add.normal_side,
      normal_balance: add.normal_side,
      parent_code: add.parent_code,
      level: add.level ?? 4,
      is_postable: true,
      subtype: add.subtype,
      tags: [...add.tags],
      system_role: add.system_role ?? null,
      vertical_tag: vertical,
    });
  }

  const system_roles: Record<SystemRoleKey, string> = {
    ...DEFAULT_SYSTEM_ROLES,
    ...(cfg.roleOverrides || {}),
  };

  const accounts = computeCoaHierarchyDepthOrder(Array.from(byCode.values()));
  return {
    vertical,
    title: meta?.shortLabel || vertical,
    description: cfg.description,
    accounts,
    system_roles,
  };
}

export const VERTICAL_COA_TEMPLATES: Record<BusinessVerticalId, VerticalCoaTemplate> =
  Object.fromEntries(
    BUSINESS_VERTICALS.map((v) => [v.id, buildVerticalTemplate(v.id)])
  ) as Record<BusinessVerticalId, VerticalCoaTemplate>;

export function getCoaTemplateForVertical(
  businessType?: string | null
): VerticalCoaTemplate {
  const vertical = normalizeBusinessVerticalId(businessType);
  return VERTICAL_COA_TEMPLATES[vertical] || VERTICAL_COA_TEMPLATES.Shopping;
}

export function buildCoaFromTemplate(
  businessId: string,
  businessType?: string | null
): {
  vertical: BusinessVerticalId;
  coa: CoaAccount[];
  system_roles: Record<SystemRoleKey, string>;
} {
  const tpl = getCoaTemplateForVertical(businessType);
  const coa: CoaAccount[] = tpl.accounts.map((a) => ({
    business_id: businessId,
    account_code: a.account_code,
    name: a.name,
    account_type: a.account_type,
    normal_side: a.normal_side,
    normal_balance: a.normal_balance,
    parent_code: a.parent_code,
    level: a.level,
    subtype: a.subtype,
    vertical_tag: a.vertical_tag || 'core',
    tags: [...a.tags],
    system_role: a.system_role ?? null,
    is_system: true,
    active: true,
    is_postable: a.is_postable,
  }));
  return {
    vertical: tpl.vertical,
    coa,
    system_roles: { ...tpl.system_roles },
  };
}

export type CoaAccountLike = {
  account_code: string;
  name?: string;
  account_type?: ErpAccountType;
  normal_side?: ErpNormalSide;
  normal_balance?: ErpNormalSide;
  parent_code?: string | null;
  level?: number;
  subtype?: string;
  vertical_tag?: string;
  tags?: string[] | string;
  system_role?: string | null;
  is_system?: boolean | number;
  active?: boolean | number;
  is_postable?: boolean | number;
};

function isFlagTrue(val: boolean | number | undefined | null, fallback: boolean): boolean {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'boolean') return val;
  return Number(val) !== 0;
}

export function isValidSystemRoleKey(val: unknown): val is SystemRoleKey {
  return typeof val === 'string' && SYSTEM_ROLE_SET.has(val.trim());
}

export function resolveSystemRolesMap(opts?: {
  businessType?: string | null;
  coa?: readonly CoaAccountLike[];
  explicitRoles?: Partial<Record<string, string>> | null;
}): Record<SystemRoleKey, string> {
  const tpl = opts?.businessType
    ? getCoaTemplateForVertical(opts.businessType)
    : null;
  const resolved: Record<SystemRoleKey, string> = {
    ...DEFAULT_SYSTEM_ROLES,
    ...(tpl ? tpl.system_roles : {}),
  };

  if (opts?.coa) {
    for (const acct of opts.coa) {
      if (!isFlagTrue(acct.active, true)) continue;
      if (!isFlagTrue(acct.is_postable, true)) continue;
      const role = acct.system_role ? String(acct.system_role).trim() : '';
      if (isValidSystemRoleKey(role) && acct.account_code) {
        resolved[role] = String(acct.account_code).trim();
      }
    }
  }

  if (opts?.explicitRoles) {
    for (const [k, v] of Object.entries(opts.explicitRoles)) {
      if (isValidSystemRoleKey(k) && typeof v === 'string' && v.trim()) {
        resolved[k] = v.trim();
      }
    }
  }

  return resolved;
}

export function resolveAccountCodeByRole(
  roles: Partial<Record<string, string>> | undefined | null,
  roleKey: SystemRoleKey,
  coa?: readonly CoaAccountLike[]
): string {
  const direct = roles?.[roleKey];
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  if (coa) {
    for (const acct of coa) {
      if (
        isFlagTrue(acct.active, true) &&
        isFlagTrue(acct.is_postable, true) &&
        acct.system_role === roleKey &&
        acct.account_code
      ) {
        return String(acct.account_code).trim();
      }
    }
  }
  return DEFAULT_SYSTEM_ROLES[roleKey];
}

export function normalizeTagsList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .map((t) => String(t || '').trim().toLowerCase())
          .filter(Boolean)
          .slice(0, 12)
      )
    );
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) return normalizeTagsList(parsed);
      } catch {
        // fallback to delimiter split
      }
    }
    return Array.from(
      new Set(
        trimmed
          .split(/[|,]/)
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, 12)
      )
    );
  }
  return [];
}

/**
 * Orders accounts in hierarchical pre-order (root -> children sorted by account_code)
 * so UI trees, statement listings, and CSV exports render predictably.
 */
export function computeCoaHierarchyDepthOrder<T extends { account_code: string; parent_code?: string | null }>(
  accounts: readonly T[]
): T[] {
  const byCode = new Map<string, T>();
  const childrenMap = new Map<string, T[]>();
  const roots: T[] = [];

  for (const acct of accounts) {
    byCode.set(acct.account_code, acct);
  }
  for (const acct of accounts) {
    const pCode = acct.parent_code ? acct.parent_code.trim() : '';
    if (pCode && pCode !== acct.account_code && byCode.has(pCode)) {
      const list = childrenMap.get(pCode) || [];
      list.push(acct);
      childrenMap.set(pCode, list);
    } else {
      roots.push(acct);
    }
  }

  roots.sort((a, b) => a.account_code.localeCompare(b.account_code));
  for (const list of childrenMap.values()) {
    list.sort((a, b) => a.account_code.localeCompare(b.account_code));
  }

  const ordered: T[] = [];
  const visited = new Set<string>();
  const visit = (node: T) => {
    if (visited.has(node.account_code)) return;
    visited.add(node.account_code);
    ordered.push(node);
    const kids = childrenMap.get(node.account_code) || [];
    for (const kid of kids) {
      visit(kid);
    }
  };
  for (const root of roots) {
    visit(root);
  }
  for (const acct of accounts) {
    if (!visited.has(acct.account_code)) {
      visit(acct);
    }
  }
  return ordered;
}

export class CoaValidationError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'CoaValidationError';
    this.code = code;
    this.status = status;
  }
}

export interface NewCoaAccountInput {
  business_id: string;
  account_code: string;
  name: string;
  account_type: ErpAccountType;
  normal_side?: ErpNormalSide;
  normal_balance?: ErpNormalSide;
  parent_code?: string | null;
  level?: number;
  is_postable?: boolean;
  active?: boolean;
  subtype?: string;
  vertical_tag?: string;
  tags?: string[] | string;
  system_role?: string | null;
}

function defaultNormalForAccountType(accountType: ErpAccountType): ErpNormalSide {
  return accountType === 'ASSET' || accountType === 'EXPENSE' ? 'DEBIT' : 'CREDIT';
}

export function validateNewCoaAccount(
  input: NewCoaAccountInput,
  existingAccounts: readonly CoaAccountLike[]
): CoaAccount {
  const accountCode = String(input.account_code || '').trim();
  if (!/^[A-Za-z0-9._-]{2,16}$/.test(accountCode)) {
    throw new CoaValidationError(
      'INVALID_ACCOUNT_CODE',
      'account_code must be 2–16 alphanumeric characters (._- allowed).'
    );
  }
  const byCode = new Map(existingAccounts.map((a) => [a.account_code, a]));
  if (byCode.has(accountCode)) {
    throw new CoaValidationError(
      'DUPLICATE_ACCOUNT_CODE',
      `Account '${accountCode}' already exists.`,
      409
    );
  }

  const name = String(input.name || '').trim().slice(0, 120);
  if (name.length < 2) {
    throw new CoaValidationError('INVALID_ACCOUNT_NAME', 'Account name must be at least 2 characters.');
  }

  const accountType = String(input.account_type || '').trim().toUpperCase() as ErpAccountType;
  if (!['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'].includes(accountType)) {
    throw new CoaValidationError('INVALID_ACCOUNT_TYPE', 'Invalid account_type.');
  }

  const rawSide = input.normal_side ? String(input.normal_side).trim().toUpperCase() : '';
  const rawBal = input.normal_balance ? String(input.normal_balance).trim().toUpperCase() : '';
  if (rawSide && rawBal && rawSide !== rawBal) {
    throw new CoaValidationError(
      'NORMAL_BALANCE_MISMATCH',
      'normal_side and normal_balance must match.'
    );
  }
  const normalBalance = ((rawBal || rawSide || defaultNormalForAccountType(accountType)) as ErpNormalSide);
  if (normalBalance !== 'DEBIT' && normalBalance !== 'CREDIT') {
    throw new CoaValidationError('INVALID_NORMAL_BALANCE', 'normal_balance must be DEBIT or CREDIT.');
  }

  const parentCode = input.parent_code ? String(input.parent_code).trim() : null;
  let computedLevel = typeof input.level === 'number' && Number.isFinite(input.level)
    ? Math.max(1, Math.min(5, Math.trunc(input.level)))
    : parentCode
      ? 3
      : 1;

  if (parentCode) {
    if (parentCode === accountCode) {
      throw new CoaValidationError('INVALID_PARENT', 'An account cannot be its own parent.');
    }
    const parent = byCode.get(parentCode);
    if (!parent) {
      throw new CoaValidationError(
        'PARENT_NOT_FOUND',
        `Parent account '${parentCode}' does not exist in this Chart of Accounts.`
      );
    }
    if (parent.account_type && parent.account_type !== accountType) {
      throw new CoaValidationError(
        'PARENT_TYPE_MISMATCH',
        `Child account type (${accountType}) must match parent '${parentCode}' (${parent.account_type}).`
      );
    }
    const parentLevel = Math.max(1, Math.trunc(Number(parent.level || 2)));
    computedLevel = parentLevel + 1;
    if (computedLevel > 5) {
      throw new CoaValidationError('MAX_HIERARCHY_DEPTH', 'COA hierarchy cannot exceed 5 levels.');
    }
  }

  const isPostable = input.is_postable === undefined ? computedLevel >= 3 : Boolean(input.is_postable);
  const active = input.active === undefined ? true : Boolean(input.active);
  const rawRole = input.system_role ? String(input.system_role).trim() : '';
  if (rawRole) {
    if (!isValidSystemRoleKey(rawRole)) {
      throw new CoaValidationError('INVALID_SYSTEM_ROLE', `Unknown system_role '${rawRole}'.`);
    }
    if (!isPostable) {
      throw new CoaValidationError(
        'ROLE_ON_HEADER_FORBIDDEN',
        'Header (non-postable) accounts cannot be assigned a posting system_role.'
      );
    }
  }

  return {
    business_id: input.business_id,
    account_code: accountCode,
    name,
    account_type: accountType,
    normal_side: normalBalance,
    normal_balance: normalBalance,
    parent_code: parentCode,
    level: computedLevel,
    subtype: input.subtype ? String(input.subtype).trim().slice(0, 48) : undefined,
    vertical_tag: input.vertical_tag ? String(input.vertical_tag).trim().slice(0, 48) : 'custom',
    tags: normalizeTagsList(input.tags),
    system_role: rawRole || null,
    is_system: false,
    active,
    is_postable: isPostable,
  };
}

export function validateCoaAccountUpdate(
  existing: CoaAccountLike,
  patch: {
    name?: string;
    parent_code?: string | null;
    is_postable?: boolean;
    active?: boolean;
    subtype?: string;
    tags?: string[] | string;
    system_role?: string | null;
  },
  allAccounts: readonly CoaAccountLike[],
  currentRoles?: Partial<Record<string, string>>
): {
  name: string;
  parent_code: string | null;
  level: number;
  is_postable: boolean;
  active: boolean;
  subtype?: string;
  tags: string[];
  system_role: string | null;
} {
  const byCode = new Map(allAccounts.map((a) => [a.account_code, a]));
  const nextName =
    patch.name !== undefined
      ? String(patch.name).trim().slice(0, 120)
      : String(existing.name || '').trim();
  if (nextName.length < 2) {
    throw new CoaValidationError('INVALID_ACCOUNT_NAME', 'Account name must be at least 2 characters.');
  }

  const nextParentCode =
    patch.parent_code !== undefined
      ? patch.parent_code
        ? String(patch.parent_code).trim()
        : null
      : existing.parent_code
        ? String(existing.parent_code).trim()
        : null;

  let nextLevel = Math.max(1, Math.trunc(Number(existing.level || 3)));
  if (nextParentCode) {
    if (nextParentCode === existing.account_code) {
      throw new CoaValidationError('INVALID_PARENT', 'An account cannot be its own parent.');
    }
    const parent = byCode.get(nextParentCode);
    if (!parent) {
      throw new CoaValidationError('PARENT_NOT_FOUND', `Parent account '${nextParentCode}' does not exist.`);
    }
    if (parent.account_type && existing.account_type && parent.account_type !== existing.account_type) {
      throw new CoaValidationError(
        'PARENT_TYPE_MISMATCH',
        `Parent '${nextParentCode}' must share account type ${existing.account_type}.`
      );
    }
    // Cycle detection walking upward from nextParentCode
    const seen = new Set<string>([existing.account_code]);
    let cursor: CoaAccountLike | undefined = parent;
    let depthSteps = 0;
    while (cursor && depthSteps < 10) {
      if (seen.has(cursor.account_code)) {
        throw new CoaValidationError('HIERARCHY_CYCLE', 'Parent assignment would create a hierarchy cycle.');
      }
      seen.add(cursor.account_code);
      const up: string = cursor.parent_code ? String(cursor.parent_code).trim() : '';
      cursor = up ? byCode.get(up) : undefined;
      depthSteps += 1;
    }
    nextLevel = Math.max(1, Math.trunc(Number(parent.level || 2))) + 1;
    if (nextLevel > 5) {
      throw new CoaValidationError('MAX_HIERARCHY_DEPTH', 'COA hierarchy cannot exceed 5 levels.');
    }
  } else if (patch.parent_code === null) {
    nextLevel = 1;
  }

  const nextPostable =
    patch.is_postable !== undefined
      ? Boolean(patch.is_postable)
      : isFlagTrue(existing.is_postable, true);
  const nextActive =
    patch.active !== undefined ? Boolean(patch.active) : isFlagTrue(existing.active, true);

  if (!nextActive && currentRoles) {
    const boundRoles = Object.entries(currentRoles)
      .filter(([, code]) => code === existing.account_code)
      .map(([role]) => role);
    if (boundRoles.length > 0) {
      throw new CoaValidationError(
        'ACCOUNT_BOUND_TO_SYSTEM_ROLE',
        `Reassign system role(s) (${boundRoles.join(', ')}) to another account before deactivating ${existing.account_code}.`,
        409
      );
    }
  }

  if (!nextActive) {
    const activeChildren = allAccounts.filter(
      (a) => a.parent_code === existing.account_code && isFlagTrue(a.active, true)
    );
    if (activeChildren.length > 0) {
      throw new CoaValidationError(
        'HAS_ACTIVE_CHILDREN',
        `Deactivate child account(s) under ${existing.account_code} first.`,
        409
      );
    }
  }

  const nextRoleRaw =
    patch.system_role !== undefined
      ? patch.system_role
        ? String(patch.system_role).trim()
        : null
      : existing.system_role || null;

  if (nextRoleRaw) {
    if (!isValidSystemRoleKey(nextRoleRaw)) {
      throw new CoaValidationError('INVALID_SYSTEM_ROLE', `Unknown system_role '${nextRoleRaw}'.`);
    }
    if (!nextPostable || !nextActive) {
      throw new CoaValidationError(
        'ROLE_REQUIRES_ACTIVE_POSTABLE',
        'A system_role can only be attached to an active, postable account.'
      );
    }
  }

  const nextTags =
    patch.tags !== undefined ? normalizeTagsList(patch.tags) : normalizeTagsList(existing.tags);

  return {
    name: nextName,
    parent_code: nextParentCode,
    level: nextLevel,
    is_postable: nextPostable,
    active: nextActive,
    subtype: patch.subtype !== undefined ? String(patch.subtype).trim().slice(0, 48) : existing.subtype,
    tags: nextTags,
    system_role: nextRoleRaw,
  };
}

export function assertAccountCanBeDeleted(
  accountCode: string,
  context: {
    accounts: readonly CoaAccountLike[];
    usedInJournalsCount: number;
    usedInBalancesCount: number;
    systemRoles?: Partial<Record<string, string>>;
  }
): void {
  const code = String(accountCode || '').trim();
  const target = context.accounts.find((a) => a.account_code === code);
  if (!target) {
    throw new CoaValidationError('ACCOUNT_NOT_FOUND', `Account '${code}' not found.`, 404);
  }
  if (context.usedInJournalsCount > 0 || context.usedInBalancesCount > 0) {
    throw new CoaValidationError(
      'ACCOUNT_IN_USE',
      `Account '${code}' has already been used in ledger postings or balances and can never be deleted; deactivate it instead.`,
      409
    );
  }
  const hasChildren = context.accounts.some((a) => a.parent_code === code);
  if (hasChildren) {
    throw new CoaValidationError(
      'HAS_CHILD_ACCOUNTS',
      `Account '${code}' has child accounts and cannot be deleted while children exist.`,
      409
    );
  }
  if (context.systemRoles) {
    const bound = Object.entries(context.systemRoles)
      .filter(([, mappedCode]) => mappedCode === code)
      .map(([role]) => role);
    if (bound.length > 0) {
      throw new CoaValidationError(
        'ACCOUNT_BOUND_TO_SYSTEM_ROLE',
        `Account '${code}' is mapped to system role(s): ${bound.join(', ')}. Reassign those roles before deleting.`,
        409
      );
    }
  }
}

export const COA_CSV_HEADERS = [
  'account_code',
  'name',
  'account_type',
  'normal_balance',
  'parent_code',
  'level',
  'is_postable',
  'active',
  'subtype',
  'system_role',
  'tags',
] as const;

export const MAX_COA_CSV_ROWS = 500;

function escapeCsvCell(raw: string): string {
  const str = String(raw ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function splitCsvRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function exportCoaToCsv(
  accounts: readonly CoaAccountLike[],
  systemRoles?: Partial<Record<string, string>>
): string {
  const ordered = computeCoaHierarchyDepthOrder(accounts);
  const codeToRole = new Map<string, string>();
  if (systemRoles) {
    for (const [role, code] of Object.entries(systemRoles)) {
      if (code && !codeToRole.has(code)) {
        codeToRole.set(code, role);
      }
    }
  }

  const rows: string[] = [COA_CSV_HEADERS.join(',')];
  for (const acct of ordered) {
    const norm = acct.normal_balance || acct.normal_side || defaultNormalForAccountType(acct.account_type || 'ASSET');
    const level = Math.max(1, Math.trunc(Number(acct.level || (acct.parent_code ? 3 : 1))));
    const postable = isFlagTrue(acct.is_postable, true);
    const active = isFlagTrue(acct.active, true);
    const role = acct.system_role || codeToRole.get(acct.account_code) || '';
    const tags = normalizeTagsList(acct.tags).join('|');
    rows.push(
      [
        acct.account_code,
        acct.name || '',
        acct.account_type || 'ASSET',
        norm,
        acct.parent_code || '',
        String(level),
        postable ? 'true' : 'false',
        active ? 'true' : 'false',
        acct.subtype || '',
        role,
        tags,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return rows.join('\n');
}

function parseCsvBool(raw: string, fallback: boolean): boolean {
  const clean = raw.trim().toLowerCase();
  if (!clean) return fallback;
  if (clean === '1' || clean === 'true' || clean === 'yes' || clean === 'y') return true;
  if (clean === '0' || clean === 'false' || clean === 'no' || clean === 'n') return false;
  return fallback;
}

export function parseCoaCsv(
  csvText: string,
  businessId: string,
  existingAccounts: readonly CoaAccountLike[] = []
): {
  accounts: CoaAccount[];
  system_roles: Partial<Record<SystemRoleKey, string>>;
  errors: string[];
} {
  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return {
      accounts: [],
      system_roles: {},
      errors: ['CSV must include a header row and at least one account row.'],
    };
  }
  if (lines.length - 1 > MAX_COA_CSV_ROWS) {
    return {
      accounts: [],
      system_roles: {},
      errors: [`CSV import is limited to ${MAX_COA_CSV_ROWS} accounts per batch.`],
    };
  }

  const headers = splitCsvRow(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, '_'));
  const colIdx = (aliases: string[]) => headers.findIndex((h) => aliases.includes(h));

  const codeCol = colIdx(['account_code', 'code']);
  const nameCol = colIdx(['name', 'account_name']);
  const typeCol = colIdx(['account_type', 'type']);
  const normCol = colIdx(['normal_balance', 'normal_side']);
  const parentCol = colIdx(['parent_code', 'parent']);
  const levelCol = colIdx(['level']);
  const postableCol = colIdx(['is_postable', 'postable']);
  const activeCol = colIdx(['active']);
  const subtypeCol = colIdx(['subtype']);
  const roleCol = colIdx(['system_role', 'role']);
  const tagsCol = colIdx(['tags']);

  if (codeCol < 0 || nameCol < 0 || typeCol < 0) {
    return {
      accounts: [],
      system_roles: {},
      errors: ['CSV header must include account_code, name, and account_type columns.'],
    };
  }

  const errors: string[] = [];
  const parsed: CoaAccount[] = [];
  const seenCodes = new Set<string>();
  const systemRoles: Partial<Record<SystemRoleKey, string>> = {};
  const existingMap = new Map(existingAccounts.map((a) => [a.account_code, a]));

  for (let i = 1; i < lines.length; i += 1) {
    const rowNum = i + 1;
    const cols = splitCsvRow(lines[i]);
    const accountCode = String(cols[codeCol] || '').trim();
    const name = String(cols[nameCol] || '').trim().slice(0, 120);
    const accountType = String(cols[typeCol] || '').trim().toUpperCase() as ErpAccountType;

    if (!/^[A-Za-z0-9._-]{2,16}$/.test(accountCode)) {
      errors.push(`Row ${rowNum}: invalid account_code '${accountCode}'.`);
      continue;
    }
    if (seenCodes.has(accountCode)) {
      errors.push(`Row ${rowNum}: duplicate account_code '${accountCode}' in CSV.`);
      continue;
    }
    seenCodes.add(accountCode);

    if (name.length < 2) {
      errors.push(`Row ${rowNum}: missing name for '${accountCode}'.`);
      continue;
    }
    if (!['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'].includes(accountType)) {
      errors.push(`Row ${rowNum}: invalid account_type '${accountType}'.`);
      continue;
    }

    const rawNorm = normCol >= 0 ? String(cols[normCol] || '').trim().toUpperCase() : '';
    const normalBalance: ErpNormalSide =
      rawNorm === 'DEBIT' || rawNorm === 'CREDIT'
        ? rawNorm
        : defaultNormalForAccountType(accountType);

    const parentCode = parentCol >= 0 ? String(cols[parentCol] || '').trim() || null : null;
    if (parentCode === accountCode) {
      errors.push(`Row ${rowNum}: '${accountCode}' cannot reference itself as parent_code.`);
      continue;
    }

    const rawLevel = levelCol >= 0 ? Number.parseInt(String(cols[levelCol] || ''), 10) : NaN;
    const level = Number.isFinite(rawLevel)
      ? Math.max(1, Math.min(5, rawLevel))
      : parentCode
        ? 3
        : 1;
    const isPostable = postableCol >= 0 ? parseCsvBool(cols[postableCol] || '', level >= 3) : level >= 3;
    const active = activeCol >= 0 ? parseCsvBool(cols[activeCol] || '', true) : true;
    const subtype = subtypeCol >= 0 ? String(cols[subtypeCol] || '').trim().slice(0, 48) || undefined : undefined;
    const rawRole = roleCol >= 0 ? String(cols[roleCol] || '').trim() : '';
    const tags = tagsCol >= 0 ? normalizeTagsList(cols[tagsCol] || '') : [];

    let systemRole: SystemRoleKey | null = null;
    if (rawRole) {
      if (!isValidSystemRoleKey(rawRole)) {
        errors.push(`Row ${rowNum}: unknown system_role '${rawRole}'.`);
        continue;
      }
      if (!isPostable) {
        errors.push(`Row ${rowNum}: header account '${accountCode}' cannot carry system_role '${rawRole}'.`);
        continue;
      }
      systemRole = rawRole;
      systemRoles[rawRole] = accountCode;
    }

    const prev = existingMap.get(accountCode);
    parsed.push({
      business_id: businessId,
      account_code: accountCode,
      name,
      account_type: accountType,
      normal_side: normalBalance,
      normal_balance: normalBalance,
      parent_code: parentCode,
      level,
      subtype,
      vertical_tag: prev?.vertical_tag || 'csv_import',
      tags,
      system_role: systemRole,
      is_system: prev ? Boolean(prev.is_system) : false,
      active,
      is_postable: isPostable,
    });
  }

  // Validate parent existence against CSV + existing accounts and compute exact levels
  const merged = new Map<string, CoaAccountLike>();
  for (const a of existingAccounts) merged.set(a.account_code, a);
  for (const a of parsed) merged.set(a.account_code, a);

  for (const acct of parsed) {
    if (acct.parent_code && !merged.has(acct.parent_code)) {
      errors.push(`Account '${acct.account_code}' references missing parent_code '${acct.parent_code}'.`);
    }
  }

  return {
    accounts: errors.length === 0 ? computeCoaHierarchyDepthOrder(parsed) : [],
    system_roles: systemRoles,
    errors,
  };
}
