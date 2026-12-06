import { normalizeBusinessVerticalId, type BusinessVerticalId } from './businessVerticals.ts';
import type {
  AccountBalanceRollup,
  CoaAccount,
  DeniEclAgingBucket,
  ErpAccountType,
  ErpCurrencyCode,
  ErpFullStatements,
  ErpJournalSourceType,
  ErpNormalSide,
  ErpRunwayForecastDay,
  ErpStarterTasteSummary,
  ErpStatementAccountLine,
  ErpVerticalKpiCard,
  FixedAssetRecord,
  JournalEntryRecord,
  JournalLineInput,
  MpesaCsvRow,
  TransportDispatchRecord,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from './types.ts';

function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

export function computeWeightedAverageCost(
  existingUnits: number,
  existingUnitCost: number,
  incomingUnits: number,
  incomingUnitCost: number
): number {
  const prevQty = Math.max(0, Number(existingUnits || 0));
  const prevCost = Math.max(0, Number(existingUnitCost || 0));
  const addQty = Math.max(0, Number(incomingUnits || 0));
  const addCost = Math.max(0, Number(incomingUnitCost || 0));
  if (addQty <= 0) return round2(prevCost);
  if (prevQty <= 0) return round2(addCost);
  const totalQty = prevQty + addQty;
  const totalValue = prevQty * prevCost + addQty * addCost;
  return round2(totalValue / totalQty);
}

export const DEFAULT_FX_RATES_TO_KES: Record<ErpCurrencyCode, number> = {
  KES: 1,
  USD: 129.5,
  EUR: 140.2,
  UGX: 0.035,
  TZS: 0.049,
};

export function periodYmFromDate(isoDate?: string): string {
  const clean = String(isoDate || '').trim();
  if (/^\d{4}-\d{2}/.test(clean)) return clean.slice(0, 7);
  return new Date().toISOString().slice(0, 7);
}

const CORE_IFRS_SME_ACCOUNTS: Array<{
  account_code: string;
  name: string;
  account_type: ErpAccountType;
  normal_side: ErpNormalSide;
  subtype: string;
}> = [
  { account_code: '1010', name: 'Cash in Till & Drawer', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash' },
  { account_code: '1020', name: 'M-Pesa Till / Paybill Wallet', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash' },
  { account_code: '1030', name: 'Bank & PDQ Settlement Account', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash' },
  { account_code: '1100', name: 'Accounts Receivable (Deni)', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'receivable' },
  { account_code: '1150', name: 'Allowance for Expected Credit Loss (ECL)', account_type: 'ASSET', normal_side: 'CREDIT', subtype: 'contra_receivable' },
  { account_code: '1300', name: 'Inventory Asset (WAC)', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'inventory' },
  { account_code: '1350', name: 'Input VAT Receivable & Prepayments', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'tax_asset' },
  { account_code: '1500', name: 'Property, Plant & Equipment', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'fixed_asset' },
  { account_code: '1510', name: 'Accumulated Depreciation', account_type: 'ASSET', normal_side: 'CREDIT', subtype: 'contra_fixed_asset' },
  { account_code: '2010', name: 'Accounts Payable (Suppliers)', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'payable' },
  { account_code: '2100', name: 'KRA Output VAT & Tax Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'tax_liability' },
  { account_code: '2200', name: 'Staff Wages & Commission Liability', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'payroll_liability' },
  { account_code: '2300', name: 'Unearned / Deferred Revenue', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'deferred_revenue' },
  { account_code: '2400', name: 'Warranty & Service Reserves', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'reserve' },
  { account_code: '3010', name: 'Owner Capital & Opening Equity', account_type: 'EQUITY', normal_side: 'CREDIT', subtype: 'capital' },
  { account_code: '3020', name: 'Retained Earnings', account_type: 'EQUITY', normal_side: 'CREDIT', subtype: 'retained' },
  { account_code: '3100', name: 'Owner Drawings', account_type: 'EQUITY', normal_side: 'DEBIT', subtype: 'drawings' },
  { account_code: '4010', name: 'Sales & Merchandise Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'operating_revenue' },
  { account_code: '4020', name: 'Service, Route & Subscription Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'operating_revenue' },
  { account_code: '4030', name: 'Sales Returns & KRA Credit Notes', account_type: 'REVENUE', normal_side: 'DEBIT', subtype: 'contra_revenue' },
  { account_code: '4100', name: 'Foreign Exchange Gain / (Loss)', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'other_income' },
  { account_code: '5010', name: 'Cost of Goods Sold (COGS)', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'cogs' },
  { account_code: '5105', name: 'Batch Expiry, Spoilage & Shrinkage', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'cogs' },
  { account_code: '5210', name: 'Payroll & Staff Commissions Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'fixed_opex' },
  { account_code: '5220', name: 'Fuel, Fleet & Delivery Logistics', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'operating_opex' },
  { account_code: '5230', name: 'Rent, Utilities & Operating Expenses', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'fixed_opex' },
  { account_code: '5240', name: 'Depreciation & Amortization Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'non_cash_opex' },
  { account_code: '5250', name: 'Bad Debt & ECL Provision Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'provision_opex' },
  { account_code: '5260', name: 'Maze Affiliate Commission Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'selling_opex' },
];

const VERTICAL_SUBACCOUNT_ADDONS: Partial<
  Record<
    BusinessVerticalId,
    Array<{
      account_code: string;
      name: string;
      account_type: ErpAccountType;
      normal_side: ErpNormalSide;
      subtype: string;
    }>
  >
> = {
  'Pharmacy & Chemists': [
    { account_code: '1210', name: 'Controlled & Batch-Tracked Drugs Inventory', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'inventory' },
    { account_code: '5106', name: 'Near-Expiry Write-Off Reserve', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'cogs' },
  ],
  'Agrovet & Farm': [
    { account_code: '1210', name: 'Agro-Chemicals & Seed Batch Inventory', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'inventory' },
    { account_code: '5106', name: 'Cold-Chain & Agro Batch Shrinkage', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'cogs' },
  ],
  ISPs: [
    { account_code: '1520', name: 'Fiber, CPE & Router Network Assets', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'fixed_asset' },
    { account_code: '5235', name: 'Upstream Bandwidth & Backhaul Transit', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'fixed_opex' },
  ],
  'Real Estate': [
    { account_code: '2310', name: 'Tenant Security Deposits Held', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'deposit' },
    { account_code: '5235', name: 'Property Maintenance & Caretaker Fees', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'fixed_opex' },
  ],
  'Travelling & Transport': [
    { account_code: '1520', name: 'PSV Fleet & Stage Equipment', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'fixed_asset' },
    { account_code: '5225', name: 'SACCO Stage Levies & Route Tolls', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'operating_opex' },
  ],
  'Events & Planners': [
    { account_code: '2310', name: 'Advance Event Deposits & Tickets Held', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'deferred_revenue' },
    { account_code: '5225', name: 'Venue Hire, Sound & Production Costs', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'operating_opex' },
  ],
  Services: [
    { account_code: '1210', name: 'Salon Consumables & Backbar Stock', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'inventory' },
    { account_code: '5215', name: 'Stylist & Technician Commission Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'operating_opex' },
  ],
  Food: [
    { account_code: '1210', name: 'Kitchen Fresh Produce & Cold-Room Stock', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'inventory' },
    { account_code: '5015', name: 'Kitchen Gas, Charcoal & Packaging', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'cogs' },
  ],
  Energy: [
    { account_code: '1120', name: 'PAYG Solar Installment Receivables', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'receivable' },
  ],
  Furniture: [
    { account_code: '1120', name: 'Hire-Purchase Furniture Receivables', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'receivable' },
  ],
  Electronics: [
    { account_code: '1120', name: 'Device Lipa-Polepole Installment Receivables', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'receivable' },
  ],
  'Utilities & Tools': [
    { account_code: '1120', name: 'Contractor Tool Installment Receivables', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'receivable' },
  ],
};

export function seedChartOfAccountsForBusiness(
  businessId: string,
  businessType?: string | null
): CoaAccount[] {
  const vertical = normalizeBusinessVerticalId(businessType);
  const byCode = new Map<string, CoaAccount>();
  for (const row of CORE_IFRS_SME_ACCOUNTS) {
    byCode.set(row.account_code, {
      business_id: businessId,
      account_code: row.account_code,
      name: row.name,
      account_type: row.account_type,
      normal_side: row.normal_side,
      subtype: row.subtype,
      vertical_tag: 'core',
      is_system: true,
      active: true,
    });
  }
  const addons = VERTICAL_SUBACCOUNT_ADDONS[vertical] || [];
  for (const add of addons) {
    byCode.set(add.account_code, {
      business_id: businessId,
      account_code: add.account_code,
      name: add.name,
      account_type: add.account_type,
      normal_side: add.normal_side,
      subtype: add.subtype,
      vertical_tag: vertical,
      is_system: true,
      active: true,
    });
  }
  return Array.from(byCode.values()).sort((a, b) => a.account_code.localeCompare(b.account_code));
}

export function seedAdminSaasChartOfAccounts(businessId = '__platform_admin__'): CoaAccount[] {
  const rows: Array<{
    account_code: string;
    name: string;
    account_type: ErpAccountType;
    normal_side: ErpNormalSide;
    subtype: string;
  }> = [
    { account_code: '1010', name: 'Platform M-Pesa Paybill Clearing', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash' },
    { account_code: '1020', name: 'Platform Bank Operating Account', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash' },
    { account_code: '1100', name: 'Affiliate Commission Receivables (Vendors)', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'receivable' },
    { account_code: '1500', name: 'Platform Equipment & Hardware', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'fixed_asset' },
    { account_code: '2100', name: 'KRA Output VAT Payable (16%)', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'tax_liability' },
    { account_code: '2200', name: 'Sales Agent Commissions Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'payable' },
    { account_code: '2310', name: 'Deferred Subscription Liability', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'deferred_revenue' },
    { account_code: '3010', name: 'Platform Share Capital & Retained Surplus', account_type: 'EQUITY', normal_side: 'CREDIT', subtype: 'capital' },
    { account_code: '4010', name: 'POS Subscription MRR Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'saas_revenue' },
    { account_code: '4020', name: 'Marketplace Sync Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'saas_revenue' },
    { account_code: '4030', name: 'eTIMS Add-On Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'saas_revenue' },
    { account_code: '4040', name: 'Ad & Event Promo Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'saas_revenue' },
    { account_code: '4045', name: 'Affiliate Commission Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'affiliate_revenue' },
    { account_code: '5210', name: 'Infra, Cloudflare, D1 & SMS API Costs', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'infra_cost' },
    { account_code: '5220', name: 'Field Agent Commissions Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'selling_opex' },
    { account_code: '5230', name: 'Admin Operating Expenses', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'fixed_opex' },
  ];
  return rows.map((r) => ({
    business_id: businessId,
    account_code: r.account_code,
    name: r.name,
    account_type: r.account_type,
    normal_side: r.normal_side,
    subtype: r.subtype,
    vertical_tag: 'admin_saas',
    is_system: true,
    active: true,
  }));
}

export function assertBalancedJournalLines(lines: JournalLineInput[]): {
  totalDebit: number;
  totalCredit: number;
  cleanLines: JournalLineInput[];
} {
  const cleanLines = lines
    .map((l) => ({
      account_code: String(l.account_code || '').trim(),
      debit_kes: Math.max(0, round2(l.debit_kes)),
      credit_kes: Math.max(0, round2(l.credit_kes)),
      ...(l.line_memo ? { line_memo: String(l.line_memo).slice(0, 140) } : {}),
      ...(l.dimension_tag ? { dimension_tag: String(l.dimension_tag).slice(0, 80) } : {}),
    }))
    .filter((l) => l.account_code && (l.debit_kes > 0.001 || l.credit_kes > 0.001));

  if (cleanLines.length < 2) {
    throw new Error('Double-entry journal requires at least two non-zero lines.');
  }
  const totalDebit = round2(cleanLines.reduce((sum, l) => sum + l.debit_kes, 0));
  const totalCredit = round2(cleanLines.reduce((sum, l) => sum + l.credit_kes, 0));
  const diff = round2(totalDebit - totalCredit);
  if (Math.abs(diff) > 0.05) {
    throw new Error(`Unbalanced journal entry: debits (${totalDebit}) != credits (${totalCredit}).`);
  }
  if (Math.abs(diff) > 0 && Math.abs(diff) <= 0.05) {
    // Eliminate 1-2 cent rounding drift on the final line
    const last = cleanLines[cleanLines.length - 1];
    if (diff > 0 && last.credit_kes > 0) {
      last.credit_kes = round2(last.credit_kes + diff);
    } else if (diff < 0 && last.debit_kes > 0) {
      last.debit_kes = round2(last.debit_kes - diff);
    }
  }
  const finalDebit = round2(cleanLines.reduce((sum, l) => sum + l.debit_kes, 0));
  const finalCredit = round2(cleanLines.reduce((sum, l) => sum + l.credit_kes, 0));
  return { totalDebit: finalDebit, totalCredit: finalCredit, cleanLines };
}

export function buildBalancedJournalEntry(opts: {
  id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  source_type: ErpJournalSourceType;
  source_id?: string;
  memo: string;
  currency?: ErpCurrencyCode;
  fx_rate?: number;
  created_by?: string;
  created_at?: string;
  lines: JournalLineInput[];
}): JournalEntryRecord {
  const { totalDebit, totalCredit, cleanLines } = assertBalancedJournalLines(opts.lines);
  return {
    id: opts.id,
    business_id: opts.business_id,
    ...(opts.legal_entity_id ? { legal_entity_id: opts.legal_entity_id } : {}),
    ...(opts.branch_id ? { branch_id: opts.branch_id } : {}),
    entry_date: opts.entry_date.slice(0, 10),
    period_ym: periodYmFromDate(opts.entry_date),
    source_type: opts.source_type,
    ...(opts.source_id ? { source_id: opts.source_id } : {}),
    memo: opts.memo.slice(0, 200),
    currency: opts.currency || 'KES',
    fx_rate: Number(opts.fx_rate || 1) > 0 ? Number(opts.fx_rate || 1) : 1,
    total_debit_kes: totalDebit,
    total_credit_kes: totalCredit,
    ...(opts.created_by ? { created_by: opts.created_by } : {}),
    created_at: opts.created_at || new Date().toISOString(),
    lines: cleanLines,
  };
}

/**
 * Updates incremental O(1) account_balances rollups in memory (mirrors atomic SQL ON CONFLICT DO UPDATE).
 */
export function applyJournalToBalances(
  balances: AccountBalanceRollup[],
  entry: JournalEntryRecord,
  coa: CoaAccount[]
): AccountBalanceRollup[] {
  const coaByCode = new Map(coa.map((c) => [c.account_code, c]));
  const map = new Map<string, AccountBalanceRollup>();
  for (const row of balances) {
    map.set(`${row.business_id}::${row.account_code}::${row.period_ym}`, { ...row });
  }
  for (const line of entry.lines || []) {
    const key = `${entry.business_id}::${line.account_code}::${entry.period_ym}`;
    const existing = map.get(key) || {
      business_id: entry.business_id,
      account_code: line.account_code,
      period_ym: entry.period_ym,
      debit_total: 0,
      credit_total: 0,
      net_balance: 0,
      updated_at: entry.created_at,
    };
    existing.debit_total = round2(existing.debit_total + line.debit_kes);
    existing.credit_total = round2(existing.credit_total + line.credit_kes);
    const acct = coaByCode.get(line.account_code);
    const isDebitNormal = acct ? acct.normal_side === 'DEBIT' : true;
    existing.net_balance = round2(
      isDebitNormal
        ? existing.debit_total - existing.credit_total
        : existing.credit_total - existing.debit_total
    );
    existing.updated_at = entry.created_at;
    map.set(key, existing);
  }
  return Array.from(map.values());
}

/**
 * Generates balanced double-entry journal lines for a POS receipt batch (or backfilled sale).
 */
export function buildJournalForPosSalesBatch(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  businessType?: string | null;
  entryDate: string;
  receiptId: string;
  receiptNo: string;
  sales: VendorSale[];
  createdBy?: string;
}): JournalEntryRecord | null {
  const activeLines = opts.sales.filter((s) => s.rcpt_ty_cd !== 'R');
  if (activeLines.length === 0) return null;

  const vertical = normalizeBusinessVerticalId(opts.businessType);
  const lines: JournalLineInput[] = [];

  let cashDebit = 0;
  let mpesaDebit = 0;
  let bankDebit = 0;
  let receivableDebit = 0;
  let grossTotal = 0;
  let vatTotal = 0;
  let cogsTotal = 0;

  for (const s of activeLines) {
    const total = round2(Number(s.total || 0));
    const vat = Math.max(0, round2(Number(s.tax_amount || 0)));
    const cogs = Math.max(0, round2(Number(s.cost_price || 0) * Number(s.qty || 0)));
    grossTotal = round2(grossTotal + total);
    vatTotal = round2(vatTotal + vat);
    cogsTotal = round2(cogsTotal + cogs);

    const pm = s.payment_method || 'cash';
    if (pm === 'credit') {
      const paidAmt = s.paid
        ? total
        : Math.min(total, Math.max(0, round2(Number(s.credit_paid_amount || 0))));
      receivableDebit = round2(receivableDebit + Math.max(0, total - paidAmt));
      cashDebit = round2(cashDebit + paidAmt);
    } else if (pm === 'split') {
      const c = Math.max(0, round2(Number(s.cash_amount || 0)));
      const m = Math.max(0, round2(Number(s.mpesa_amount || 0) + Number(s.wallet_amount || 0)));
      const b = Math.max(0, round2(Number(s.card_amount || 0) + Number(s.bank_amount || 0)));
      const accounted = round2(c + m + b);
      const rem = round2(total - accounted);
      cashDebit = round2(cashDebit + c + (rem > 0 ? rem : 0));
      mpesaDebit = round2(mpesaDebit + m);
      bankDebit = round2(bankDebit + b);
    } else if (pm === 'mpesa' || pm === 'wallet_qr') {
      mpesaDebit = round2(mpesaDebit + total);
    } else if (pm === 'card' || pm === 'bank_transfer') {
      bankDebit = round2(bankDebit + total);
    } else {
      cashDebit = round2(cashDebit + total);
    }
  }

  if (grossTotal <= 0) return null;

  const installmentReceivableCode =
    vertical === 'Energy' ||
    vertical === 'Furniture' ||
    vertical === 'Electronics' ||
    vertical === 'Utilities & Tools'
      ? '1120'
      : '1100';

  if (cashDebit > 0) lines.push({ account_code: '1010', debit_kes: cashDebit, credit_kes: 0, line_memo: 'POS Cash tender' });
  if (mpesaDebit > 0) lines.push({ account_code: '1020', debit_kes: mpesaDebit, credit_kes: 0, line_memo: 'M-Pesa / QR tender' });
  if (bankDebit > 0) lines.push({ account_code: '1030', debit_kes: bankDebit, credit_kes: 0, line_memo: 'Card PDQ / Bank tender' });
  if (receivableDebit > 0) {
    lines.push({
      account_code: installmentReceivableCode,
      debit_kes: receivableDebit,
      credit_kes: 0,
      line_memo: 'Customer credit receivable (Deni)',
    });
  }

  const netRevenue = Math.max(0, round2(grossTotal - vatTotal));
  const revenueCode =
    vertical === 'Services' || vertical === 'Travelling & Transport' || vertical === 'Events & Planners'
      ? '4020'
      : vertical === 'ISPs' || vertical === 'Real Estate'
        ? '2300' // Unearned revenue recognized on subscription/lease billing; recognizable monthly
        : '4010';

  if (netRevenue > 0) {
    lines.push({
      account_code: revenueCode,
      debit_kes: 0,
      credit_kes: netRevenue,
      line_memo: `Receipt ${opts.receiptNo}`,
    });
  }
  if (vatTotal > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: vatTotal,
      line_memo: 'Output VAT (KRA eTIMS)',
    });
  }

  // Industry-specific automatic cost/reserve postings
  if (cogsTotal > 0) {
    lines.push({ account_code: '5010', debit_kes: cogsTotal, credit_kes: 0, line_memo: 'COGS recognized' });
    lines.push({ account_code: '1300', debit_kes: 0, credit_kes: cogsTotal, line_memo: 'Inventory relieved (WAC)' });
  }
  if (vertical === 'Services' && netRevenue > 0) {
    const commissionReserve = round2(netRevenue * 0.25);
    if (commissionReserve > 0) {
      lines.push({ account_code: '5215', debit_kes: commissionReserve, credit_kes: 0, line_memo: 'Stylist commission accrual (25%)' });
      lines.push({ account_code: '2200', debit_kes: 0, credit_kes: commissionReserve, line_memo: 'Staff commission liability' });
    }
  } else if (
    (vertical === 'Energy' || vertical === 'Furniture' || vertical === 'Electronics' || vertical === 'Utilities & Tools') &&
    netRevenue > 0
  ) {
    const warrantyReserve = round2(netRevenue * 0.02);
    if (warrantyReserve > 0) {
      lines.push({ account_code: '5230', debit_kes: warrantyReserve, credit_kes: 0, line_memo: 'Warranty provision (2%)' });
      lines.push({ account_code: '2400', debit_kes: 0, credit_kes: warrantyReserve, line_memo: 'Warranty reserve liability' });
    }
  }

  return buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'POS_SALE',
    source_id: opts.receiptId,
    memo: `POS Sale ${opts.receiptNo} (${activeLines.length} item${activeLines.length === 1 ? '' : 's'})`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildJournalForCreditNote(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  entryDate: string;
  cnReceiptId: string;
  cnReceiptNo: string;
  cnSales: VendorSale[];
  restockInventory: boolean;
  createdBy?: string;
}): JournalEntryRecord | null {
  if (!opts.cnSales.length) return null;
  let grossRefund = 0;
  let vatRefund = 0;
  let cogsRefund = 0;
  let cashOut = 0;
  let mpesaOut = 0;
  let bankOut = 0;
  let creditCancel = 0;

  for (const line of opts.cnSales) {
    const tot = Math.abs(Number(line.total || 0));
    const vat = Math.abs(Number(line.tax_amount || 0));
    const cogs = Math.abs(Number(line.cost_price || 0) * Math.abs(Number(line.qty || 0)));
    grossRefund = round2(grossRefund + tot);
    vatRefund = round2(vatRefund + vat);
    cogsRefund = round2(cogsRefund + cogs);
    const pm = line.payment_method || 'cash';
    if (pm === 'credit') creditCancel = round2(creditCancel + tot);
    else if (pm === 'mpesa' || pm === 'wallet_qr') mpesaOut = round2(mpesaOut + tot);
    else if (pm === 'card' || pm === 'bank_transfer') bankOut = round2(bankOut + tot);
    else cashOut = round2(cashOut + tot);
  }
  if (grossRefund <= 0) return null;

  const netReturn = Math.max(0, round2(grossRefund - vatRefund));
  const lines: JournalLineInput[] = [];
  if (netReturn > 0) lines.push({ account_code: '4030', debit_kes: netReturn, credit_kes: 0, line_memo: `KRA Credit Note ${opts.cnReceiptNo}` });
  if (vatRefund > 0) lines.push({ account_code: '2100', debit_kes: vatRefund, credit_kes: 0, line_memo: 'Output VAT reversed' });
  if (cashOut > 0) lines.push({ account_code: '1010', debit_kes: 0, credit_kes: cashOut, line_memo: 'Cash refund' });
  if (mpesaOut > 0) lines.push({ account_code: '1020', debit_kes: 0, credit_kes: mpesaOut, line_memo: 'M-Pesa refund' });
  if (bankOut > 0) lines.push({ account_code: '1030', debit_kes: 0, credit_kes: bankOut, line_memo: 'Card/Bank refund' });
  if (creditCancel > 0) lines.push({ account_code: '1100', debit_kes: 0, credit_kes: creditCancel, line_memo: 'Credit receivable reversed' });

  if (cogsRefund > 0) {
    if (opts.restockInventory) {
      lines.push({ account_code: '1300', debit_kes: cogsRefund, credit_kes: 0, line_memo: 'Goods returned to inventory' });
      lines.push({ account_code: '5010', debit_kes: 0, credit_kes: cogsRefund, line_memo: 'COGS reversed' });
    } else {
      lines.push({ account_code: '5105', debit_kes: cogsRefund, credit_kes: 0, line_memo: 'Damaged/expired return shrinkage' });
      lines.push({ account_code: '5010', debit_kes: 0, credit_kes: cogsRefund, line_memo: 'Reclassify COGS to shrinkage' });
    }
  }

  return buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'CREDIT_NOTE',
    source_id: opts.cnReceiptId,
    memo: `KRA Credit Note ${opts.cnReceiptNo}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildJournalForDeniPayment(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  entryDate: string;
  saleId: string;
  amountKes: number;
  method: 'cash' | 'mpesa' | 'bank_transfer' | 'card' | 'wallet_qr';
  customerName?: string;
  createdBy?: string;
}): JournalEntryRecord | null {
  const amt = round2(opts.amountKes);
  if (amt <= 0) return null;
  const cashAcct =
    opts.method === 'mpesa' || opts.method === 'wallet_qr'
      ? '1020'
      : opts.method === 'bank_transfer' || opts.method === 'card'
        ? '1030'
        : '1010';
  return buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'DENI_PAYMENT',
    source_id: opts.saleId,
    memo: `Deni Repayment${opts.customerName ? ` · ${opts.customerName}` : ''}`,
    created_by: opts.createdBy,
    lines: [
      { account_code: cashAcct, debit_kes: amt, credit_kes: 0, line_memo: `Deni received via ${opts.method}` },
      { account_code: '1100', debit_kes: 0, credit_kes: amt, line_memo: 'Reduce Accounts Receivable' },
    ],
  });
}

export function buildJournalForRestocksAndExpenses(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  entryDate: string;
  restocks: VendorRestockPurchase[];
  createdBy?: string;
}): JournalEntryRecord | null {
  if (!opts.restocks.length) return null;
  const lines: JournalLineInput[] = [];
  let invDebit = 0;
  let fleetDebit = 0;
  let opexDebit = 0;
  let inputVatDebit = 0;
  let cashCredit = 0;
  let apCredit = 0;

  for (const r of opts.restocks) {
    const gross = round2(Number(r.total_cost || 0));
    if (gross <= 0) continue;
    const vat = r.vat_eligible ? Math.max(0, round2(Number(r.input_vat_amount || 0))) : 0;
    const net = Math.max(0, round2(gross - vat));
    inputVatDebit = round2(inputVatDebit + vat);

    if (r.expense_mode === 'fleet_expense') {
      fleetDebit = round2(fleetDebit + net);
    } else if (
      r.expense_mode === 'event_expense' ||
      r.expense_mode === 'service_consumable'
    ) {
      opexDebit = round2(opexDebit + net);
    } else {
      invDebit = round2(invDebit + net);
    }

    if (r.payment_status === 'credit' && r.paid === false) {
      apCredit = round2(apCredit + gross);
    } else {
      cashCredit = round2(cashCredit + gross);
    }
  }

  if (invDebit > 0) lines.push({ account_code: '1300', debit_kes: invDebit, credit_kes: 0, line_memo: 'Inventory Asset (WAC Stock-In)' });
  if (fleetDebit > 0) lines.push({ account_code: '5220', debit_kes: fleetDebit, credit_kes: 0, line_memo: 'Fuel & fleet expense' });
  if (opexDebit > 0) lines.push({ account_code: '5230', debit_kes: opexDebit, credit_kes: 0, line_memo: 'Service / event operating cost' });
  if (inputVatDebit > 0) lines.push({ account_code: '1350', debit_kes: inputVatDebit, credit_kes: 0, line_memo: 'Claimable eTIMS Input VAT' });
  if (cashCredit > 0) lines.push({ account_code: '1010', debit_kes: 0, credit_kes: cashCredit, line_memo: 'Paid from cash / till' });
  if (apCredit > 0) lines.push({ account_code: '2010', debit_kes: 0, credit_kes: apCredit, line_memo: 'Accounts Payable (Supplier Credit)' });
  if (lines.length < 2) return null;

  const hasVerifiedB2b = opts.restocks.some((r) => Boolean(r.b2b_order_id || r.po_number));
  return buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: invDebit > 0 ? 'RESTOCK' : 'EXPENSE',
    source_id: opts.restocks[0]?.id,
    memo: hasVerifiedB2b
      ? `B2B Stock-In Verification (${opts.restocks[0]?.po_number || opts.restocks.length + ' line(s)'})`
      : `Restock & Expense Batch (${opts.restocks.length} line${opts.restocks.length === 1 ? '' : 's'})`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildJournalForDepreciation(opts: {
  journalId: string;
  businessId: string;
  entryDate: string;
  asset: FixedAssetRecord;
  createdBy?: string;
}): { entry: JournalEntryRecord | null; monthlyDepKes: number } {
  const depreciableBase = Math.max(0, round2(opts.asset.cost_kes - opts.asset.salvage_value_kes));
  const remainingDep = Math.max(0, round2(depreciableBase - opts.asset.accumulated_dep_kes));
  if (remainingDep <= 0.01 || opts.asset.useful_life_months <= 0) {
    return { entry: null, monthlyDepKes: 0 };
  }
  const monthlyRaw = round2(depreciableBase / opts.asset.useful_life_months);
  const dep = Math.min(remainingDep, monthlyRaw);
  if (dep <= 0.01) return { entry: null, monthlyDepKes: 0 };

  const entry = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    entry_date: opts.entryDate,
    source_type: 'DEPRECIATION',
    source_id: opts.asset.id,
    memo: `Straight-line depreciation · ${opts.asset.name}`,
    created_by: opts.createdBy,
    lines: [
      { account_code: '5240', debit_kes: dep, credit_kes: 0, line_memo: `Monthly depreciation (${opts.asset.name})` },
      { account_code: '1510', debit_kes: 0, credit_kes: dep, line_memo: 'Accumulated depreciation' },
    ],
  });
  return { entry, monthlyDepKes: dep };
}

/**
 * Generates O(1) financial statements from pre-aggregated `account_balances` rollups.
 */
export function buildStatementsFromBalances(opts: {
  coa: CoaAccount[];
  balances: AccountBalanceRollup[];
  periodYm: string;
  taxRegime?: string;
}): ErpFullStatements {
  const periodBalances = opts.balances.filter((b) => b.period_ym === opts.periodYm);
  const cumulativeBalances = opts.balances.filter((b) => b.period_ym <= opts.periodYm);

  const periodAgg = new Map<string, { debit: number; credit: number }>();
  for (const b of periodBalances) {
    const cur = periodAgg.get(b.account_code) || { debit: 0, credit: 0 };
    cur.debit = round2(cur.debit + b.debit_total);
    cur.credit = round2(cur.credit + b.credit_total);
    periodAgg.set(b.account_code, cur);
  }

  const cumAgg = new Map<string, { debit: number; credit: number }>();
  for (const b of cumulativeBalances) {
    const cur = cumAgg.get(b.account_code) || { debit: 0, credit: 0 };
    cur.debit = round2(cur.debit + b.debit_total);
    cur.credit = round2(cur.credit + b.credit_total);
    cumAgg.set(b.account_code, cur);
  }

  const revenueLines: ErpStatementAccountLine[] = [];
  const cogsLines: ErpStatementAccountLine[] = [];
  const expenseLines: ErpStatementAccountLine[] = [];
  const assetLines: ErpStatementAccountLine[] = [];
  const liabilityLines: ErpStatementAccountLine[] = [];
  const equityLines: ErpStatementAccountLine[] = [];
  const trialLines: ErpStatementAccountLine[] = [];

  let totalRevenue = 0;
  let totalCogs = 0;
  let totalOpex = 0;
  let totalAssets = 0;
  let totalLiabilities = 0;
  let totalEquityAccounts = 0;
  let totalCumRev = 0;
  let totalCumExp = 0;
  let tbDebits = 0;
  let tbCredits = 0;

  let cashPeriodIn = 0;
  let cashPeriodOut = 0;
  let investingCash = 0;
  let financingCash = 0;
  let closingCash = 0;

  for (const acct of opts.coa) {
    const pAgg = periodAgg.get(acct.account_code) || { debit: 0, credit: 0 };
    const cAgg = cumAgg.get(acct.account_code) || { debit: 0, credit: 0 };
    const pSigned = round2(
      acct.normal_side === 'DEBIT' ? pAgg.debit - pAgg.credit : pAgg.credit - pAgg.debit
    );
    const cSigned = round2(
      acct.normal_side === 'DEBIT' ? cAgg.debit - cAgg.credit : cAgg.credit - cAgg.debit
    );

    if (cAgg.debit > 0 || cAgg.credit > 0) {
      tbDebits = round2(tbDebits + cAgg.debit);
      tbCredits = round2(tbCredits + cAgg.credit);
      trialLines.push({
        account_code: acct.account_code,
        name: acct.name,
        account_type: acct.account_type,
        normal_side: acct.normal_side,
        subtype: acct.subtype,
        debit_total: cAgg.debit,
        credit_total: cAgg.credit,
        balance: cSigned,
      });
    }

    if (acct.subtype === 'cash') {
      cashPeriodIn = round2(cashPeriodIn + pAgg.debit);
      cashPeriodOut = round2(cashPeriodOut + pAgg.credit);
      closingCash = round2(closingCash + cSigned);
    }
    if (acct.subtype === 'fixed_asset') {
      investingCash = round2(investingCash - (pAgg.debit - pAgg.credit));
    }
    if (acct.account_type === 'EQUITY') {
      financingCash = round2(
        financingCash + (acct.normal_side === 'CREDIT' ? pAgg.credit - pAgg.debit : -(pAgg.debit - pAgg.credit))
      );
    }

    if (acct.account_type === 'REVENUE') {
      const revEffect = round2(pAgg.credit - pAgg.debit);
      const cumRevEffect = round2(cAgg.credit - cAgg.debit);
      totalRevenue = round2(totalRevenue + revEffect);
      totalCumRev = round2(totalCumRev + cumRevEffect);
      if (Math.abs(pAgg.debit) > 0 || Math.abs(pAgg.credit) > 0) {
        revenueLines.push({
          account_code: acct.account_code,
          name: acct.name,
          account_type: acct.account_type,
          normal_side: acct.normal_side,
          subtype: acct.subtype,
          debit_total: pAgg.debit,
          credit_total: pAgg.credit,
          balance: revEffect,
        });
      }
    } else if (acct.account_type === 'EXPENSE') {
      const expEffect = round2(pAgg.debit - pAgg.credit);
      const cumExpEffect = round2(cAgg.debit - cAgg.credit);
      totalCumExp = round2(totalCumExp + cumExpEffect);
      const row: ErpStatementAccountLine = {
        account_code: acct.account_code,
        name: acct.name,
        account_type: acct.account_type,
        normal_side: acct.normal_side,
        subtype: acct.subtype,
        debit_total: pAgg.debit,
        credit_total: pAgg.credit,
        balance: expEffect,
      };
      if (acct.subtype === 'cogs') {
        totalCogs = round2(totalCogs + expEffect);
        if (Math.abs(expEffect) > 0.001) cogsLines.push(row);
      } else {
        totalOpex = round2(totalOpex + expEffect);
        if (Math.abs(expEffect) > 0.001) expenseLines.push(row);
      }
    } else if (acct.account_type === 'ASSET') {
      const assetNetEffect = round2(cAgg.debit - cAgg.credit);
      totalAssets = round2(totalAssets + assetNetEffect);
      if (Math.abs(assetNetEffect) > 0.001 || acct.subtype === 'cash') {
        assetLines.push({
          account_code: acct.account_code,
          name: acct.name,
          account_type: acct.account_type,
          normal_side: acct.normal_side,
          subtype: acct.subtype,
          debit_total: cAgg.debit,
          credit_total: cAgg.credit,
          balance: assetNetEffect,
        });
      }
    } else if (acct.account_type === 'LIABILITY') {
      const liabNetEffect = round2(cAgg.credit - cAgg.debit);
      totalLiabilities = round2(totalLiabilities + liabNetEffect);
      if (Math.abs(liabNetEffect) > 0.001) {
        liabilityLines.push({
          account_code: acct.account_code,
          name: acct.name,
          account_type: acct.account_type,
          normal_side: acct.normal_side,
          subtype: acct.subtype,
          debit_total: cAgg.debit,
          credit_total: cAgg.credit,
          balance: liabNetEffect,
        });
      }
    } else if (acct.account_type === 'EQUITY') {
      const eqNetEffect = round2(cAgg.credit - cAgg.debit);
      totalEquityAccounts = round2(totalEquityAccounts + eqNetEffect);
      if (Math.abs(eqNetEffect) > 0.001) {
        equityLines.push({
          account_code: acct.account_code,
          name: acct.name,
          account_type: acct.account_type,
          normal_side: acct.normal_side,
          subtype: acct.subtype,
          debit_total: cAgg.debit,
          credit_total: cAgg.credit,
          balance: eqNetEffect,
        });
      }
    }
  }

  const retainedCurrentEarnings = round2(totalCumRev - totalCumExp);
  const totalEquity = round2(totalEquityAccounts + retainedCurrentEarnings);
  const imbalance = round2(totalAssets - (totalLiabilities + totalEquity));
  const grossProfit = round2(totalRevenue - totalCogs);
  const netProfit = round2(grossProfit - totalOpex);

  const outputVatRow = cumAgg.get('2100') || { debit: 0, credit: 0 };
  const inputVatRow = cumAgg.get('1350') || { debit: 0, credit: 0 };
  const outputVatKes = Math.max(0, round2(outputVatRow.credit - outputVatRow.debit));
  const inputVatKes = Math.max(0, round2(inputVatRow.debit - inputVatRow.credit));
  const netVatPayable = Math.max(0, round2(outputVatKes - inputVatKes));
  const regime = opts.taxRegime || 'vat_registered';
  const tot15Pct = regime === 'turnover_tax' ? round2(Math.max(0, totalRevenue) * 0.015) : 0;

  const [yStr, mStr] = opts.periodYm.split('-');
  const nextMonth = Number(mStr) === 12 ? 1 : Number(mStr) + 1;
  const nextYear = Number(mStr) === 12 ? Number(yStr) + 1 : Number(yStr);
  const dueDateLabel = `${nextYear}-${String(nextMonth).padStart(2, '0')}-20`;

  const netOperatingCash = round2(cashPeriodIn - cashPeriodOut - financingCash - investingCash);

  return {
    period_ym: opts.periodYm,
    profit_and_loss: {
      revenue_lines: revenueLines,
      cogs_lines: cogsLines,
      expense_lines: expenseLines,
      total_revenue_kes: totalRevenue,
      total_cogs_kes: totalCogs,
      gross_profit_kes: grossProfit,
      total_operating_expenses_kes: totalOpex,
      net_profit_kes: netProfit,
    },
    balance_sheet: {
      asset_lines: assetLines,
      liability_lines: liabilityLines,
      equity_lines: equityLines,
      total_assets_kes: totalAssets,
      total_liabilities_kes: totalLiabilities,
      total_equity_kes: totalEquity,
      retained_current_earnings_kes: retainedCurrentEarnings,
      balanced: Math.abs(imbalance) <= 0.1,
      imbalance_kes: imbalance,
    },
    cash_flow: {
      operating_inflows_kes: cashPeriodIn,
      operating_outflows_kes: cashPeriodOut,
      net_operating_cash_kes: netOperatingCash,
      investing_cash_kes: investingCash,
      financing_cash_kes: financingCash,
      net_cash_change_kes: round2(cashPeriodIn - cashPeriodOut),
      closing_cash_and_mpesa_kes: closingCash,
    },
    trial_balance: {
      lines: trialLines,
      total_debits_kes: tbDebits,
      total_credits_kes: tbCredits,
      balanced: Math.abs(round2(tbDebits - tbCredits)) <= 0.1,
    },
    kra_tax_jar: {
      tax_regime: regime,
      output_vat_kes: outputVatKes,
      input_vat_kes: inputVatKes,
      net_vat_payable_kes: netVatPayable,
      tot_15_pct_payable_kes: tot15Pct,
      due_date_label: dueDateLabel,
    },
  };
}

/**
 * Computes Deni Expected Credit Loss (ECL) aging buckets (0-30, 31-60, 61-90, 90+ days).
 */
export function computeDeniEclAging(sales: VendorSale[], asOfIso?: string): {
  buckets: DeniEclAgingBucket[];
  total_gross_kes: number;
  total_ecl_kes: number;
  total_net_kes: number;
} {
  const asOfMs = asOfIso ? Date.parse(asOfIso) : Date.now();
  const bucketSpecs: Array<{ bucket: DeniEclAgingBucket['bucket']; rate: number }> = [
    { bucket: '0-30', rate: 2 },
    { bucket: '31-60', rate: 10 },
    { bucket: '61-90', rate: 30 },
    { bucket: '90+', rate: 65 },
  ];
  const map = new Map<DeniEclAgingBucket['bucket'], { count: number; gross: number }>(
    bucketSpecs.map((b) => [b.bucket, { count: 0, gross: 0 }])
  );

  for (const s of sales) {
    if (s.payment_method !== 'credit' || s.rcpt_ty_cd === 'R' || s.paid === true) continue;
    const paidAmt = Math.max(0, Number(s.credit_paid_amount || 0));
    const due = Math.max(0, round2(Number(s.total || 0) - paidAmt));
    if (due <= 0.01) continue;
    const refDate = s.credit_due_date || s.date;
    const refMs = Date.parse(refDate);
    const daysPast = Number.isFinite(refMs) ? Math.max(0, Math.floor((asOfMs - refMs) / 86_400_000)) : 0;
    const bucketKey: DeniEclAgingBucket['bucket'] =
      daysPast <= 30 ? '0-30' : daysPast <= 60 ? '31-60' : daysPast <= 90 ? '61-90' : '90+';
    const cur = map.get(bucketKey)!;
    cur.count += 1;
    cur.gross = round2(cur.gross + due);
  }

  let totalGross = 0;
  let totalEcl = 0;
  const buckets: DeniEclAgingBucket[] = bucketSpecs.map((spec) => {
    const entry = map.get(spec.bucket)!;
    const ecl = round2((entry.gross * spec.rate) / 100);
    const net = round2(entry.gross - ecl);
    totalGross = round2(totalGross + entry.gross);
    totalEcl = round2(totalEcl + ecl);
    return {
      bucket: spec.bucket,
      ecl_rate_pct: spec.rate,
      invoice_count: entry.count,
      gross_receivable_kes: entry.gross,
      ecl_allowance_kes: ecl,
      net_realizable_kes: net,
    };
  });

  return {
    buckets,
    total_gross_kes: totalGross,
    total_ecl_kes: totalEcl,
    total_net_kes: round2(totalGross - totalEcl),
  };
}

/**
 * Computes client/server 90-day Cash Runway & Break-Even Forecast series.
 */
export function computeCashRunwayForecast(opts: {
  startingCashKes: number;
  avgDailyRevenueKes: number;
  avgDailyOutflowKes: number;
  monthlyBreakEvenTargetKes: number;
  startDateIso?: string;
}): {
  starting_cash_kes: number;
  avg_daily_inflow_kes: number;
  avg_daily_outflow_kes: number;
  runway_days: number | null;
  break_even_days_to_target: number | null;
  series: ErpRunwayForecastDay[];
} {
  const startMs = opts.startDateIso ? Date.parse(opts.startDateIso) : Date.now();
  const baseMs = Number.isFinite(startMs) ? startMs : Date.now();
  const dailyIn = Math.max(0, round2(opts.avgDailyRevenueKes));
  const dailyOut = Math.max(0, round2(opts.avgDailyOutflowKes));
  const dailyNet = round2(dailyIn - dailyOut);
  const runwayDays =
    dailyNet < -0.5 && opts.startingCashKes > 0
      ? Math.max(1, Math.round(opts.startingCashKes / Math.abs(dailyNet)))
      : null;
  const breakEvenDays =
    dailyIn > 0 && opts.monthlyBreakEvenTargetKes > 0
      ? Math.ceil(opts.monthlyBreakEvenTargetKes / dailyIn)
      : null;

  const series: ErpRunwayForecastDay[] = [];
  for (let d = 1; d <= 90; d += 1) {
    const dt = new Date(baseMs + d * 86_400_000).toISOString().slice(0, 10);
    series.push({
      day: d,
      date: dt,
      projected_cash_kes: round2(opts.startingCashKes + dailyNet * d),
      projected_cum_revenue_kes: round2(dailyIn * d),
      projected_cum_cost_kes: round2(dailyOut * d),
    });
  }

  return {
    starting_cash_kes: round2(opts.startingCashKes),
    avg_daily_inflow_kes: dailyIn,
    avg_daily_outflow_kes: dailyOut,
    runway_days: runwayDays,
    break_even_days_to_target: breakEvenDays,
    series,
  };
}

export function computeStarterTasteSummary(opts: {
  sales: VendorSale[];
  restocks: VendorRestockPurchase[];
  statements: ErpFullStatements;
  nowIso?: string;
}): ErpStarterTasteSummary {
  const nowMs = opts.nowIso ? Date.parse(opts.nowIso) : Date.now();
  const sevenDaysAgoMs = nowMs - 7 * 86_400_000;
  const monthPrefix = periodYmFromDate(opts.nowIso || new Date().toISOString().slice(0, 10));

  let rev7 = 0;
  let cogs7 = 0;
  let cashIn7 = 0;
  let revMonth = 0;
  let cogsMonth = 0;

  for (const s of opts.sales) {
    const tMs = Date.parse(s.date);
    const rev = Number(s.total || 0);
    const cogs = Number(s.cost_price || 0) * Number(s.qty || 0);
    if (Number.isFinite(tMs) && tMs >= sevenDaysAgoMs) {
      rev7 = round2(rev7 + rev);
      cogs7 = round2(cogs7 + cogs);
      if (s.payment_method !== 'credit' || s.paid) {
        cashIn7 = round2(cashIn7 + rev);
      }
    }
    if (String(s.date || '').startsWith(monthPrefix)) {
      revMonth = round2(revMonth + rev);
      cogsMonth = round2(cogsMonth + cogs);
    }
  }

  let exp7 = 0;
  let cashOut7 = 0;
  let fixedMonth = 0;

  for (const r of opts.restocks) {
    const tMs = Date.parse(r.date);
    const cost = Number(r.total_cost || 0);
    if (Number.isFinite(tMs) && tMs >= sevenDaysAgoMs) {
      exp7 = round2(exp7 + cost);
      if (r.paid !== false && r.payment_status !== 'credit') {
        cashOut7 = round2(cashOut7 + cost);
      }
    }
    if (
      String(r.date || '').startsWith(monthPrefix) &&
      r.expense_mode !== 'resale_stock'
    ) {
      fixedMonth = round2(fixedMonth + cost);
    }
  }

  const fixedOverhead = Math.max(fixedMonth, opts.statements.profit_and_loss.total_operating_expenses_kes, 5000);
  const effectiveMarginRatio =
    revMonth > 0 ? Math.max(0.15, Math.min(0.9, (revMonth - cogsMonth) / revMonth)) : 0.25;
  const breakEvenRev = round2(fixedOverhead / effectiveMarginRatio);
  const progressPct =
    breakEvenRev > 0 ? Math.min(200, Math.round((Math.max(revMonth, opts.statements.profit_and_loss.total_revenue_kes) / breakEvenRev) * 100)) : 0;

  return {
    rolling_7d_revenue_kes: rev7,
    rolling_7d_cogs_and_expenses_kes: round2(cogs7 + exp7),
    rolling_7d_net_profit_kes: round2(rev7 - cogs7 - exp7),
    rolling_7d_cash_in_kes: cashIn7,
    rolling_7d_cash_out_kes: cashOut7,
    rolling_7d_net_cash_flow_kes: round2(cashIn7 - cashOut7),
    live_net_worth_kes: opts.statements.balance_sheet.total_equity_kes,
    monthly_fixed_overhead_kes: fixedOverhead,
    monthly_gross_margin_pct: round2(effectiveMarginRatio * 100),
    monthly_break_even_revenue_kes: breakEvenRev,
    monthly_current_revenue_kes: Math.max(revMonth, opts.statements.profit_and_loss.total_revenue_kes),
    monthly_break_even_progress_pct: progressPct,
  };
}

export function computeVerticalSpecificKpis(opts: {
  businessType?: string | null;
  skus: VendorSku[];
  sales: VendorSale[];
  restocks: VendorRestockPurchase[];
  dispatches?: TransportDispatchRecord[];
  statements: ErpFullStatements;
}): ErpVerticalKpiCard[] {
  const vertical = normalizeBusinessVerticalId(opts.businessType);
  const wacInventoryValue = round2(
    opts.skus.reduce((s, k) => s + Math.max(0, Number(k.units_remaining || 0)) * Math.max(0, Number(k.cost_price || 0)), 0)
  );
  const periodRev = Math.max(1, opts.statements.profit_and_loss.total_revenue_kes);
  const periodCogs = Math.max(0, opts.statements.profit_and_loss.total_cogs_kes);

  if (vertical === 'Pharmacy & Chemists' || vertical === 'Agrovet & Farm') {
    const nearExpiryRisk = round2(
      opts.skus
        .filter((k) => Boolean(k.custom_fields?.expiry || k.custom_fields?.batch_no))
        .reduce((s, k) => s + k.units_remaining * k.cost_price, 0) * 0.08
    );
    const shrinkageBal =
      opts.statements.profit_and_loss.cogs_lines.find((l) => l.account_code === '5105')?.balance || 0;
    return [
      {
        id: 'shrinkage_5105',
        label: 'Batch Expiry Shrinkage (5105)',
        value: `KES ${shrinkageBal.toLocaleString()}`,
        subtitle: 'Damaged/expired write-offs booked to 5105',
        account_code: '5105',
        tone: shrinkageBal > 0 ? 'warn' : 'good',
      },
      {
        id: 'expiry_risk',
        label: 'Batch Expiry Loss Risk',
        value: `KES ${nearExpiryRisk.toLocaleString()}`,
        subtitle: 'Estimated at-risk batch inventory value',
        tone: nearExpiryRisk > 5000 ? 'warn' : 'neutral',
      },
      {
        id: 'wac_value',
        label: 'Batch Stock Valuation (1210)',
        value: `KES ${wacInventoryValue.toLocaleString()}`,
        subtitle: `${opts.skus.length} batch-tracked SKUs on hand`,
        account_code: '1300',
        tone: 'good',
      },
    ];
  }

  if (vertical === 'ISPs' || vertical === 'Real Estate') {
    const unearnedBal =
      opts.statements.balance_sheet.liability_lines.find((l) => l.account_code === '2300')?.balance || 0;
    const totalSalesCount = Math.max(1, opts.sales.filter((s) => s.rcpt_ty_cd !== 'R').length);
    const cnCount = opts.sales.filter((s) => s.rcpt_ty_cd === 'R').length;
    const churnRate = round2((cnCount / totalSalesCount) * 100);
    return [
      {
        id: 'unearned_2300',
        label: 'Unearned / Prepaid Revenue (2300)',
        value: `KES ${unearnedBal.toLocaleString()}`,
        subtitle: 'Advance ISP plans & rent billing liability',
        account_code: '2300',
        tone: 'neutral',
      },
      {
        id: 'churn_rate',
        label: 'Subscription / Tenant Churn Rate',
        value: `${churnRate}%`,
        subtitle: `${cnCount} cancellation/credit notes vs ${totalSalesCount} bills`,
        tone: churnRate > 5 ? 'warn' : 'good',
      },
    ];
  }

  if (vertical === 'Travelling & Transport' || vertical === 'Events & Planners') {
    const dispatchFuel = round2(
      (opts.dispatches || []).reduce((s, d) => s + Number(d.fuel_cost_kes || 0) + Number(d.maintenance_cost_kes || 0), 0)
    );
    const restockFuel = round2(
      opts.restocks.filter((r) => r.expense_mode === 'fleet_expense').reduce((s, r) => s + Number(r.total_cost || 0), 0)
    );
    const totalFuelCost = round2(dispatchFuel + restockFuel);
    const fuelRatio = round2((totalFuelCost / periodRev) * 100);
    return [
      {
        id: 'fuel_ratio',
        label: 'Fuel & Fleet Ratio (5220)',
        value: `${fuelRatio}%`,
        subtitle: `KES ${totalFuelCost.toLocaleString()} fuel/maintenance cost`,
        account_code: '5220',
        tone: fuelRatio > 45 ? 'warn' : 'good',
      },
      {
        id: 'per_unit_pnl',
        label: vertical === 'Travelling & Transport' ? 'Active Vehicles / Trips P&L' : 'Per-Event Net Contribution',
        value: `${(opts.dispatches || []).length || opts.skus.length} Active`,
        subtitle: `Gross margin KES ${(periodRev - totalFuelCost).toLocaleString()}`,
        tone: 'good',
      },
    ];
  }

  if (vertical === 'Services') {
    const commLiab =
      opts.statements.balance_sheet.liability_lines.find((l) => l.account_code === '2200')?.balance || 0;
    return [
      {
        id: 'service_rev',
        label: 'Service Chair Revenue (4020)',
        value: `KES ${periodRev.toLocaleString()}`,
        subtitle: 'Treatments & bookings recognized',
        account_code: '4020',
        tone: 'good',
      },
      {
        id: 'staff_comm_2200',
        label: 'Staff Commission Liability (2200)',
        value: `KES ${commLiab.toLocaleString()}`,
        subtitle: 'Owed to stylists / technicians pending payout',
        account_code: '2200',
        tone: commLiab > 0 ? 'warn' : 'good',
      },
    ];
  }

  if (vertical === 'Food') {
    const foodCostPct = round2((periodCogs / periodRev) * 100);
    const spoilage =
      opts.statements.profit_and_loss.cogs_lines.find((l) => l.account_code === '5105')?.balance || 0;
    return [
      {
        id: 'food_cost_pct',
        label: 'Kitchen Food Cost %',
        value: `${foodCostPct}%`,
        subtitle: 'Target benchmark <= 35% of menu sales',
        account_code: '5010',
        tone: foodCostPct > 38 ? 'warn' : 'good',
      },
      {
        id: 'spoilage_5105',
        label: 'Kitchen Spoilage (5105)',
        value: `KES ${spoilage.toLocaleString()}`,
        subtitle: 'Perishable write-offs & waste',
        account_code: '5105',
        tone: spoilage > 0 ? 'warn' : 'good',
      },
    ];
  }

  if (
    vertical === 'Energy' ||
    vertical === 'Furniture' ||
    vertical === 'Electronics' ||
    vertical === 'Utilities & Tools'
  ) {
    const warrantyBal =
      opts.statements.balance_sheet.liability_lines.find((l) => l.account_code === '2400')?.balance || 0;
    const installmentBal =
      opts.statements.balance_sheet.asset_lines.find((l) => l.account_code === '1120' || l.account_code === '1100')
        ?.balance || 0;
    return [
      {
        id: 'installment_rec',
        label: 'Installment Receivables (1120)',
        value: `KES ${installmentBal.toLocaleString()}`,
        subtitle: 'Active Lipa-Polepole & Hire Purchase balances',
        account_code: '1120',
        tone: 'neutral',
      },
      {
        id: 'warranty_2400',
        label: 'Warranty Reserve (2400)',
        value: `KES ${warrantyBal.toLocaleString()}`,
        subtitle: '2% product warranty liability reserve',
        account_code: '2400',
        tone: 'good',
      },
    ];
  }

  // Retail / Groceries / Hardware / Wholesalers / Apparel / Fashion / Home / Kitchen / School (Bookshop)
  const annualizedCogs = periodCogs * 12;
  const turnoverRatio = wacInventoryValue > 0 ? round2(annualizedCogs / wacInventoryValue) : 0;
  const dsi = turnoverRatio > 0 ? Math.round(365 / turnoverRatio) : 0;
  return [
    {
      id: 'wac_1300',
      label: 'WAC Inventory Valuation (1300)',
      value: `KES ${wacInventoryValue.toLocaleString()}`,
      subtitle: `Weighted average cost across ${opts.skus.length} SKUs`,
      account_code: '1300',
      tone: 'good',
    },
    {
      id: 'turnover_ratio',
      label: 'Inventory Turnover Ratio',
      value: `${turnoverRatio}x / yr`,
      subtitle: 'Annualized COGS divided by ending WAC stock',
      tone: turnoverRatio >= 4 ? 'good' : 'neutral',
    },
    {
      id: 'dsi_days',
      label: 'Days Sales Inventory (DSI)',
      value: `${dsi} days`,
      subtitle: 'Average days capital stays tied in shelf stock',
      tone: dsi > 90 ? 'warn' : 'good',
    },
  ];
}

/**
 * Client-side M-Pesa Till / Paybill CSV parser & auto-reconciler (0 Worker CPU).
 */
export function parseAndReconcileMpesaCsv(
  csvText: string,
  sales: VendorSale[]
): {
  rows: MpesaCsvRow[];
  matched_count: number;
  unmatched_count: number;
  discrepancy_count: number;
  total_paid_in_kes: number;
  total_withdrawn_kes: number;
} {
  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      rows: [],
      matched_count: 0,
      unmatched_count: 0,
      discrepancy_count: 0,
      total_paid_in_kes: 0,
      total_withdrawn_kes: 0,
    };
  }

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  let headerIdx = lines.findIndex(
    (l) => /receipt\s*no/i.test(l) && (/paid\s*in/i.test(l) || /credit|amount/i.test(l))
  );
  if (headerIdx < 0) headerIdx = 0;
  const headers = splitCsvLine(lines[headerIdx]).map((h) => h.toLowerCase());

  const findCol = (patterns: RegExp[]): number =>
    headers.findIndex((h) => patterns.some((rx) => rx.test(h)));

  const receiptCol = Math.max(0, findCol([/receipt/, /trans.*id/, /code/, /ref/]));
  const timeCol = findCol([/completion/, /date/, /time/]);
  const detailsCol = findCol([/detail/, /desc/, /narrative/, /other/]);
  const paidInCol = findCol([/paid\s*in/, /credit/, /amount/]);
  const withdrawnCol = findCol([/withdrawn/, /debit/]);
  const balanceCol = findCol([/balance/]);

  const saleByRef = new Map<string, VendorSale>();
  for (const s of sales) {
    if (s.rcpt_ty_cd === 'R') continue;
    if (s.payment_reference) {
      saleByRef.set(s.payment_reference.trim().toUpperCase(), s);
    }
    if (s.c2b_trans_id) {
      saleByRef.set(s.c2b_trans_id.trim().toUpperCase(), s);
    }
  }

  const receiptTotals = new Map<string, number>();
  for (const s of sales) {
    if (s.rcpt_ty_cd === 'R') continue;
    const ref = (s.payment_reference || s.c2b_trans_id || '').trim().toUpperCase();
    if (ref) {
      receiptTotals.set(ref, round2((receiptTotals.get(ref) || 0) + Number(s.total || 0)));
    }
  }

  const parsedRows: MpesaCsvRow[] = [];
  let matched = 0;
  let unmatched = 0;
  let discrepancy = 0;
  let totalPaidIn = 0;
  let totalWithdrawn = 0;

  for (let i = headerIdx + 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    const receiptNo = String(cols[receiptCol] || '').trim().toUpperCase();
    if (!receiptNo || /receipt\s*no/i.test(receiptNo)) continue;
    const paidIn = paidInCol >= 0 ? Math.max(0, Number(String(cols[paidInCol] || '0').replace(/[^0-9.-]/g, '')) || 0) : 0;
    const withdrawn =
      withdrawnCol >= 0 ? Math.max(0, Number(String(cols[withdrawnCol] || '0').replace(/[^0-9.-]/g, '')) || 0) : 0;
    const balance =
      balanceCol >= 0 ? Number(String(cols[balanceCol] || '0').replace(/[^0-9.-]/g, '')) : undefined;

    totalPaidIn = round2(totalPaidIn + paidIn);
    totalWithdrawn = round2(totalWithdrawn + withdrawn);

    if (withdrawn > 0 && paidIn === 0) {
      parsedRows.push({
        receipt_no: receiptNo,
        completion_time: timeCol >= 0 ? String(cols[timeCol] || '') : '',
        details: detailsCol >= 0 ? String(cols[detailsCol] || '') : 'Settlement / Withdrawal',
        paid_in: 0,
        withdrawn,
        balance: Number.isFinite(balance) ? balance : undefined,
        status: 'BANK_WITHDRAWAL',
      });
      continue;
    }

    const matchedSale = saleByRef.get(receiptNo);
    if (matchedSale) {
      const posAmt = receiptTotals.get(receiptNo) || Number(matchedSale.total || 0);
      const diff = round2(paidIn - posAmt);
      if (Math.abs(diff) > 1) {
        discrepancy += 1;
        parsedRows.push({
          receipt_no: receiptNo,
          completion_time: timeCol >= 0 ? String(cols[timeCol] || '') : '',
          details: detailsCol >= 0 ? String(cols[detailsCol] || '') : '',
          paid_in: paidIn,
          withdrawn,
          balance: Number.isFinite(balance) ? balance : undefined,
          matched_sale_id: matchedSale.id,
          matched_receipt_no: matchedSale.receipt_no || matchedSale.receipt_id,
          status: 'DISCREPANCY',
          discrepancy_kes: diff,
        });
      } else {
        matched += 1;
        parsedRows.push({
          receipt_no: receiptNo,
          completion_time: timeCol >= 0 ? String(cols[timeCol] || '') : '',
          details: detailsCol >= 0 ? String(cols[detailsCol] || '') : '',
          paid_in: paidIn,
          withdrawn,
          balance: Number.isFinite(balance) ? balance : undefined,
          matched_sale_id: matchedSale.id,
          matched_receipt_no: matchedSale.receipt_no || matchedSale.receipt_id,
          status: 'MATCHED',
        });
      }
    } else {
      unmatched += 1;
      parsedRows.push({
        receipt_no: receiptNo,
        completion_time: timeCol >= 0 ? String(cols[timeCol] || '') : '',
        details: detailsCol >= 0 ? String(cols[detailsCol] || '') : '',
        paid_in: paidIn,
        withdrawn,
        balance: Number.isFinite(balance) ? balance : undefined,
        status: 'UNMATCHED_POS',
      });
    }
  }

  return {
    rows: parsedRows,
    matched_count: matched,
    unmatched_count: unmatched,
    discrepancy_count: discrepancy,
    total_paid_in_kes: totalPaidIn,
    total_withdrawn_kes: totalWithdrawn,
  };
}
