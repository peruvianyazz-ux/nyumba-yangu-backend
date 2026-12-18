import { jsPDF } from 'jspdf';
import { t } from './i18n';
import * as XLSX from 'xlsx';
import type {
  AdminSaasErpResponse,
  BusinessErpSummaryResponse,
  ErpCurrencyCode,
  ErpStatementAccountLine,
} from '../shared/types.ts';
import { DEFAULT_FX_RATES_TO_KES } from '../shared/erpAccounting.ts';
import { COPYRIGHT_NOTICE } from '../shared/syncCore.ts';

function cleanPdfText(text: unknown): string {
  return String(text ?? '')
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201c|\u201d/g, '"')
    .replace(/\u00b7/g, ' | ')
    .replace(/\u2192/g, '->');
}

function fmtCur(amountKes: number, currency: ErpCurrencyCode = 'KES'): string {
  const rate = DEFAULT_FX_RATES_TO_KES[currency] || 1;
  const converted = rate > 0 ? amountKes / rate : amountKes;
  return `${currency} ${converted.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function exportErpPdfStatement(opts: {
  shopName: string;
  kraPin?: string;
  businessType?: string;
  statementType: 'pnl' | 'balance_sheet' | 'cash_flow' | 'trial_balance';
  erp: BusinessErpSummaryResponse;
  currency?: ErpCurrencyCode;
}): void {
  const cur = opts.currency || 'KES';
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 44;

  const ensureSpace = (needed = 24) => {
    if (y + needed > 790) {
      doc.addPage();
      y = 44;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(cleanPdfText(opts.shopName || 'Maze Business'), 40, y);
  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const titleMap = {
    pnl: 'Statement of Profit & Loss (IFRS for SMEs)',
    balance_sheet: 'Statement of Financial Position (Balance Sheet)',
    cash_flow: 'Statement of Cash Flows',
    trial_balance: 'General Ledger Trial Balance',
  };
  doc.text(
    cleanPdfText(
      `${titleMap[opts.statementType]} | Period: ${opts.erp.period_ym} | Currency: ${cur}${
        opts.kraPin ? ` | KRA PIN: ${opts.kraPin}` : ''
      }`
    ),
    40,
    y
  );
  y += 12;
  doc.setDrawColor(180);
  doc.line(40, y, 555, y);
  y += 20;

  const writeSection = (heading: string, rows: ErpStatementAccountLine[]) => {
    ensureSpace(36);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(cleanPdfText(heading), 40, y);
    y += 16;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    if (!rows.length) {
      doc.text('  No posted activity in period.', 44, y);
      y += 14;
      return;
    }
    for (const r of rows) {
      ensureSpace(16);
      doc.text(cleanPdfText(`${r.account_code}  ${r.name}`), 44, y);
      doc.text(fmtCur(r.balance, cur), 550, y, { align: 'right' });
      y += 14;
    }
    y += 6;
  };

  const writeTotal = (label: string, amountKes: number) => {
    ensureSpace(22);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(cleanPdfText(label), 40, y);
    doc.text(fmtCur(amountKes, cur), 550, y, { align: 'right' });
    y += 18;
  };

  const st = opts.erp.statements;
  if (opts.statementType === 'pnl') {
    writeSection('Revenue', st.profit_and_loss.revenue_lines);
    writeTotal('Total Revenue', st.profit_and_loss.total_revenue_kes);
    writeSection('Cost of Goods Sold & Shrinkage', st.profit_and_loss.cogs_lines);
    writeTotal('Gross Profit', st.profit_and_loss.gross_profit_kes);
    writeSection('Operating Expenses', st.profit_and_loss.expense_lines);
    writeTotal('Net Profit / (Loss)', st.profit_and_loss.net_profit_kes);
  } else if (opts.statementType === 'balance_sheet') {
    writeSection('Assets', st.balance_sheet.asset_lines);
    writeTotal('Total Assets', st.balance_sheet.total_assets_kes);
    writeSection('Liabilities', st.balance_sheet.liability_lines);
    writeTotal('Total Liabilities', st.balance_sheet.total_liabilities_kes);
    writeSection('Equity & Current Period Earnings', [
      ...st.balance_sheet.equity_lines,
      {
        account_code: '3099',
        name: 'Current & Retained Earnings',
        account_type: 'EQUITY',
        normal_side: 'CREDIT',
        debit_total: 0,
        credit_total: 0,
        balance: st.balance_sheet.retained_current_earnings_kes,
      },
    ]);
    writeTotal('Total Equity', st.balance_sheet.total_equity_kes);
    writeTotal(
      `Check (Assets - [Liabilities + Equity]) [${st.balance_sheet.balanced ? 'BALANCED' : 'CHECK'}]`,
      st.balance_sheet.imbalance_kes
    );
  } else if (opts.statementType === 'cash_flow') {
    writeTotal('Operating Cash Inflows', st.cash_flow.operating_inflows_kes);
    writeTotal('Operating Cash Outflows', -st.cash_flow.operating_outflows_kes);
    writeTotal('Net Operating Cash Flow', st.cash_flow.net_operating_cash_kes);
    writeTotal('Investing Cash Flow (PPE / Assets)', st.cash_flow.investing_cash_kes);
    writeTotal('Financing Cash Flow (Capital / Drawings)', st.cash_flow.financing_cash_kes);
    writeTotal('Closing Cash & M-Pesa Balance', st.cash_flow.closing_cash_and_mpesa_kes);
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('Code & Account', 40, y);
    doc.text('Debit', 390, y, { align: 'right' });
    doc.text('Credit', 470, y, { align: 'right' });
    doc.text('Net Balance', 550, y, { align: 'right' });
    y += 14;
    doc.setFont('helvetica', 'normal');
    for (const r of st.trial_balance.lines) {
      ensureSpace(15);
      doc.text(cleanPdfText(`${r.account_code} ${r.name}`).slice(0, 44), 40, y);
      doc.text(fmtCur(r.debit_total, cur), 390, y, { align: 'right' });
      doc.text(fmtCur(r.credit_total, cur), 470, y, { align: 'right' });
      doc.text(fmtCur(r.balance, cur), 550, y, { align: 'right' });
      y += 14;
    }
    y += 8;
    writeTotal('Total Debits', st.trial_balance.total_debits_kes);
    writeTotal('Total Credits', st.trial_balance.total_credits_kes);
  }

  ensureSpace(30);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(110);
  doc.text(cleanPdfText(`${COPYRIGHT_NOTICE} | Generated ${new Date().toISOString().slice(0, 16)}`), 40, 815);
  doc.save(`maze-${opts.statementType}-${opts.erp.period_ym}.pdf`);
}

/**
 * 1-click Bank / SACCO Loan Readiness PDF Dossier (Enterprise / Business Tier).
 */
export function exportBankLoanReadinessDossierPdf(opts: {
  shopName: string;
  kraPin?: string;
  county?: string;
  town?: string;
  businessType?: string;
  erp: BusinessErpSummaryResponse;
}): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const st = opts.erp.statements;
  const ecl = opts.erp.ecl_aging;
  const runway = opts.erp.runway_90d;

  let y = 44;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('KENYA BANK & SACCO CREDIT READINESS DOSSIER', 40, y);
  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(
    cleanPdfText(
      `Applicant: ${opts.shopName} | Vertical: ${opts.businessType || 'Retail'} | Location: ${
        [opts.town, opts.county].filter(Boolean).join(', ') || 'Kenya'
      }`
    ),
    40,
    y
  );
  y += 14;
  doc.text(
    cleanPdfText(
      `Period: ${opts.erp.period_ym} | KRA PIN: ${opts.kraPin || 'On File'} | Accounting Basis: IFRS for SMEs (Double-Entry)`
    ),
    40,
    y
  );
  y += 10;
  doc.line(40, y, 555, y);
  y += 22;

  const block = (heading: string, pairs: Array<[string, string]>) => {
    if (y > 720) {
      doc.addPage();
      y = 44;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text(cleanPdfText(heading), 40, y);
    y += 15;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    for (const [k, v] of pairs) {
      doc.text(cleanPdfText(k), 48, y);
      doc.text(cleanPdfText(v), 548, y, { align: 'right' });
      y += 15;
    }
    y += 10;
  };

  const marginPct =
    st.profit_and_loss.total_revenue_kes > 0
      ? ((st.profit_and_loss.net_profit_kes / st.profit_and_loss.total_revenue_kes) * 100).toFixed(1)
      : '0.0';

  block('1. Executive Performance & Liquidity Summary', [
    ['Period Revenue (Ex-VAT)', fmtCur(st.profit_and_loss.total_revenue_kes)],
    ['Period Gross Profit', fmtCur(st.profit_and_loss.gross_profit_kes)],
    ['Period Net Profit (Margin)', `${fmtCur(st.profit_and_loss.net_profit_kes)} (${marginPct}%)`],
    ['Closing Cash & M-Pesa Float', fmtCur(st.cash_flow.closing_cash_and_mpesa_kes)],
    ['Projected Avg Daily Inflow (90D Model)', fmtCur(runway.avg_daily_inflow_kes)],
    [
      'Projected Cash Runway',
      runway.runway_days === null ? 'Cash-Flow Positive' : `${runway.runway_days} days`,
    ],
  ]);

  block('2. Balance Sheet Solvency Snapshot', [
    ['Total Assets', fmtCur(st.balance_sheet.total_assets_kes)],
    ['Total Liabilities', fmtCur(st.balance_sheet.total_liabilities_kes)],
    ['Owner Net Worth / Equity', fmtCur(st.balance_sheet.total_equity_kes)],
    ['Trial Balance Verification', st.trial_balance.balanced ? 'PASS (Debits == Credits)' : 'Check Required'],
  ]);

  block('3. Receivables Quality & Expected Credit Loss (IFRS 9 Aging)', [
    [t('vocab.grossCreditBook'), fmtCur(ecl.total_gross_kes)],
    ['Expected Credit Loss Provision', fmtCur(ecl.total_ecl_kes)],
    ['Net Realizable Receivables', fmtCur(ecl.total_net_kes)],
    ...ecl.buckets.map((b) => [
      `  Bucket ${b.bucket} days (${b.invoice_count} invoices @ ${b.ecl_rate_pct}% ECL)`,
      fmtCur(b.net_realizable_kes),
    ] as [string, string]),
  ]);

  block('4. KRA Tax Compliance & Fixed Asset Collateral', [
    ['Tax Regime', st.kra_tax_jar.tax_regime],
    ['Net VAT Payable (Due 20th)', fmtCur(st.kra_tax_jar.net_vat_payable_kes)],
    ['TOT 1.5% Estimate', fmtCur(st.kra_tax_jar.tot_15_pct_payable_kes)],
    ['Registered Fixed Assets Count', `${opts.erp.fixed_assets.length} asset(s)`],
    [
      'Fixed Assets Net Book Value',
      fmtCur(
        opts.erp.fixed_assets.reduce((sum, a) => sum + Math.max(0, a.cost_kes - a.accumulated_dep_kes), 0)
      ),
    ],
  ]);

  doc.setFontSize(8.5);
  doc.setTextColor(110);
  doc.text(
    cleanPdfText(`${COPYRIGHT_NOTICE} | Bank/SACCO Dossier prepared automatically from double-entry ledger.`),
    40,
    815
  );
  doc.save(`maze-loan-dossier-${opts.erp.period_ym}.pdf`);
}

export function exportErpExcelWorkbook(opts: {
  shopName: string;
  erp: BusinessErpSummaryResponse;
}): void {
  const wb = XLSX.utils.book_new();
  const st = opts.erp.statements;

  const pnlRows = [
    ...st.profit_and_loss.revenue_lines.map((l) => ({ Section: 'REVENUE', Code: l.account_code, Account: l.name, Amount_KES: l.balance })),
    { Section: 'SUBTOTAL', Code: '', Account: 'Total Revenue', Amount_KES: st.profit_and_loss.total_revenue_kes },
    ...st.profit_and_loss.cogs_lines.map((l) => ({ Section: 'COGS', Code: l.account_code, Account: l.name, Amount_KES: l.balance })),
    { Section: 'SUBTOTAL', Code: '', Account: 'Gross Profit', Amount_KES: st.profit_and_loss.gross_profit_kes },
    ...st.profit_and_loss.expense_lines.map((l) => ({ Section: 'OPEX', Code: l.account_code, Account: l.name, Amount_KES: l.balance })),
    { Section: 'TOTAL', Code: '', Account: 'Net Profit', Amount_KES: st.profit_and_loss.net_profit_kes },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pnlRows), 'Profit_and_Loss');

  const bsRows = [
    ...st.balance_sheet.asset_lines.map((l) => ({ Section: 'ASSET', Code: l.account_code, Account: l.name, Balance_KES: l.balance })),
    { Section: 'TOTAL', Code: '', Account: 'Total Assets', Balance_KES: st.balance_sheet.total_assets_kes },
    ...st.balance_sheet.liability_lines.map((l) => ({ Section: 'LIABILITY', Code: l.account_code, Account: l.name, Balance_KES: l.balance })),
    { Section: 'TOTAL', Code: '', Account: 'Total Liabilities', Balance_KES: st.balance_sheet.total_liabilities_kes },
    ...st.balance_sheet.equity_lines.map((l) => ({ Section: 'EQUITY', Code: l.account_code, Account: l.name, Balance_KES: l.balance })),
    { Section: 'EQUITY', Code: '3099', Account: 'Retained & Current Earnings', Balance_KES: st.balance_sheet.retained_current_earnings_kes },
    { Section: 'TOTAL', Code: '', Account: 'Total Equity', Balance_KES: st.balance_sheet.total_equity_kes },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bsRows), 'Balance_Sheet');

  const cfRows = [
    { Line: 'Operating Cash Inflows', Amount_KES: st.cash_flow.operating_inflows_kes },
    { Line: 'Operating Cash Outflows', Amount_KES: -st.cash_flow.operating_outflows_kes },
    { Line: 'Net Operating Cash Flow', Amount_KES: st.cash_flow.net_operating_cash_kes },
    { Line: 'Investing Cash Flow', Amount_KES: st.cash_flow.investing_cash_kes },
    { Line: 'Financing Cash Flow', Amount_KES: st.cash_flow.financing_cash_kes },
    { Line: 'Closing Cash & M-Pesa', Amount_KES: st.cash_flow.closing_cash_and_mpesa_kes },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cfRows), 'Cash_Flow');

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      st.trial_balance.lines.map((l) => ({
        Code: l.account_code,
        Account: l.name,
        Type: l.account_type,
        Debit_KES: l.debit_total,
        Credit_KES: l.credit_total,
        Net_Balance_KES: l.balance,
      }))
    ),
    'Trial_Balance'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      opts.erp.ecl_aging.buckets.map((b) => ({
        Bucket_Days: b.bucket,
        ECL_Rate_Pct: b.ecl_rate_pct,
        Invoices: b.invoice_count,
        Gross_Receivable_KES: b.gross_receivable_kes,
        ECL_Allowance_KES: b.ecl_allowance_kes,
        Net_Realizable_KES: b.net_realizable_kes,
      }))
    ),
    'Deni_ECL_Aging'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      opts.erp.fixed_assets.map((a) => ({
        Asset: a.name,
        Category: a.asset_category,
        Purchase_Date: a.purchase_date,
        Cost_KES: a.cost_kes,
        Salvage_KES: a.salvage_value_kes,
        Life_Months: a.useful_life_months,
        Accumulated_Dep_KES: a.accumulated_dep_kes,
        Net_Book_Value_KES: Math.max(0, a.cost_kes - a.accumulated_dep_kes),
        Status: a.status,
      }))
    ),
    'Fixed_Assets'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      opts.erp.recent_journals.map((j) => ({
        Date: j.entry_date,
        Source: j.source_type,
        Memo: j.memo,
        Debit_KES: j.total_debit_kes,
        Credit_KES: j.total_credit_kes,
        Currency: j.currency,
      }))
    ),
    'Journal_Entries'
  );

  const safeSlug = String(opts.shopName || 'maze-erp')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  XLSX.writeFile(wb, `${safeSlug || 'maze-erp'}-statements-${opts.erp.period_ym}.xlsx`);
}

export function exportAdminSaasErpExcel(erp: AdminSaasErpResponse): void {
  const wb = XLSX.utils.book_new();
  const st = erp.statements;

  const revRows = [
    { Code: '4010', Stream: 'POS Subscription MRR', Amount_KES: erp.revenue_streams.pos_subscription_mrr_kes },
    { Code: '4020', Stream: 'Marketplace Sync Revenue', Amount_KES: erp.revenue_streams.marketplace_sync_revenue_kes },
    { Code: '4030', Stream: 'KRA eTIMS Add-On Revenue', Amount_KES: erp.revenue_streams.etims_addon_revenue_kes },
    { Code: '4040', Stream: 'Ad & Event Promo Revenue', Amount_KES: erp.revenue_streams.ad_event_promo_revenue_kes },
    { Code: '4045', Stream: 'Affiliate Commission Revenue', Amount_KES: erp.revenue_streams.affiliate_commission_revenue_4045_kes },
    { Code: '2310', Stream: 'Deferred Subscription Liability', Amount_KES: erp.revenue_streams.deferred_subscription_liability_kes },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(revRows), 'SaaS_Streams');

  const pnlRows = [
    ...st.profit_and_loss.revenue_lines.map((l) => ({ Section: 'REVENUE', Code: l.account_code, Account: l.name, Amount_KES: l.balance })),
    { Section: 'TOTAL', Code: '', Account: 'Total SaaS Revenue', Amount_KES: st.profit_and_loss.total_revenue_kes },
    ...st.profit_and_loss.expense_lines.map((l) => ({ Section: 'OPEX', Code: l.account_code, Account: l.name, Amount_KES: l.balance })),
    { Section: 'TOTAL', Code: '', Account: 'Net SaaS Profit', Amount_KES: st.profit_and_loss.net_profit_kes },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pnlRows), 'SaaS_PnL');

  const bsRows = [
    ...st.balance_sheet.asset_lines.map((l) => ({ Section: 'ASSET', Code: l.account_code, Account: l.name, Balance_KES: l.balance })),
    { Section: 'TOTAL', Code: '', Account: 'Total Assets', Balance_KES: st.balance_sheet.total_assets_kes },
    ...st.balance_sheet.liability_lines.map((l) => ({ Section: 'LIABILITY', Code: l.account_code, Account: l.name, Balance_KES: l.balance })),
    { Section: 'TOTAL', Code: '', Account: 'Total Liabilities', Balance_KES: st.balance_sheet.total_liabilities_kes },
    ...st.balance_sheet.equity_lines.map((l) => ({ Section: 'EQUITY', Code: l.account_code, Account: l.name, Balance_KES: l.balance })),
    { Section: 'EQUITY', Code: '3099', Account: 'Retained & Current Earnings', Balance_KES: st.balance_sheet.retained_current_earnings_kes },
    { Section: 'TOTAL', Code: '', Account: 'Total Equity', Balance_KES: st.balance_sheet.total_equity_kes },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bsRows), 'SaaS_Balance_Sheet');

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      erp.expenses.map((e) => ({
        Date: e.expense_date,
        Code: e.category_code,
        Title: e.title,
        Vendor: e.vendor_name || '',
        Amount_KES: e.amount_kes,
        Method: e.payment_method,
        Reference: e.reference || '',
      }))
    ),
    'Platform_Expenses'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      erp.saas_unit_economics.churn_by_business_type.map((c) => ({
        Business_Type: c.business_type,
        Total_Vendors: c.total_vendors,
        Active_Paid: c.active_paid,
        Churned_Or_Downgraded: c.churned_or_downgraded,
        Churn_Pct: c.churn_pct,
        Avg_LTV_KES: c.ltv_kes,
      }))
    ),
    'Vertical_Unit_Economics'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      st.trial_balance.lines.map((l) => ({
        Code: l.account_code,
        Account: l.name,
        Type: l.account_type,
        Debit_KES: l.debit_total,
        Credit_KES: l.credit_total,
        Net_Balance_KES: l.balance,
      }))
    ),
    'Trial_Balance'
  );

  XLSX.writeFile(wb, `maze-admin-saas-erp-${erp.period_ym}.xlsx`);
}
