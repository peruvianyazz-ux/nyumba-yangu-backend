import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import { minorIntToKes } from '../shared/personalFinance/engine.ts';
import type {
  PersonalFinanceInsightsResult,
  PersonalFinanceWorkspaceSnapshot,
} from '../shared/personalFinance/types.ts';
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

function fmtKesMinor(minor: number, currency = 'KES'): string {
  const val = minorIntToKes(minor);
  return `${currency} ${val.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function exportPersonalFinancePdf(opts: {
  snapshot: PersonalFinanceWorkspaceSnapshot;
  insights: PersonalFinanceInsightsResult | null;
  username: string;
}): void {
  const { snapshot, insights, username } = opts;
  const currency = snapshot.household.currency || 'KES';
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 44;

  const ensureSpace = (needed = 24) => {
    if (y + needed > 780) {
      doc.addPage();
      y = 44;
    }
  };

  const sectionHeading = (title: string) => {
    ensureSpace(32);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(15, 23, 42);
    doc.text(cleanPdfText(title), 40, y);
    y += 5;
    doc.setDrawColor(210, 218, 228);
    doc.line(40, y, 555, y);
    y += 14;
  };

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(`${snapshot.household.name} - Personal Finance Report`), 40, y);
  y += 17;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    cleanPdfText(
      `Prepared for @${username} | Generated ${new Date().toISOString().slice(0, 10)} | Currency: ${currency}`
    ),
    40,
    y
  );
  y += 12;
  doc.setDrawColor(180);
  doc.line(40, y, 555, y);
  y += 20;

  // Net worth & cashflow summary
  const totalWalletMinor = snapshot.wallets.reduce((s, w) => s + w.current_balance_minor, 0);
  const totalGoalsMinor = snapshot.goals.reduce((s, g) => s + g.current_minor, 0);
  const totalDebtMinor = snapshot.debts
    .filter((d) => d.status === 'ACTIVE')
    .reduce((s, d) => s + d.balance_minor, 0);
  const netWorthMinor = totalWalletMinor + totalGoalsMinor - totalDebtMinor;

  sectionHeading('1. Balance Sheet & Monthly Forecast Summary');
  const summaryPairs: Array<[string, string]> = [
    ['Liquid Wallets Balance', fmtKesMinor(totalWalletMinor, currency)],
    ['Earmarked Savings Goals', fmtKesMinor(totalGoalsMinor, currency)],
    ['Active Debt Obligations', fmtKesMinor(totalDebtMinor, currency)],
    ['Household Net Worth', fmtKesMinor(netWorthMinor, currency)],
  ];
  if (insights) {
    summaryPairs.push(
      ['Month-to-Date Income', fmtKesMinor(insights.forecast.month_to_date_income_minor, currency)],
      ['Month-to-Date Spend', fmtKesMinor(insights.forecast.month_to_date_spend_minor, currency)],
      [
        'Projected Month-End Spend (P50)',
        `${fmtKesMinor(insights.forecast.projected_p50_minor, currency)} (P10-P90: ${fmtKesMinor(insights.forecast.projected_p10_minor, currency)} - ${fmtKesMinor(insights.forecast.projected_p90_minor, currency)})`,
      ],
      [
        'Overall Budget Overrun Risk',
        `${insights.forecast.overall_overrun_probability_pct.toFixed(1)}%`,
      ],
      [
        'Personal Inflation Rate (Basket)',
        `${insights.inflation.overall_inflation_pct >= 0 ? '+' : ''}${insights.inflation.overall_inflation_pct.toFixed(2)}% across ${insights.inflation.tracked_items_count} tracked item(s)`,
      ]
    );
  }

  doc.setFontSize(9.5);
  for (const [label, val] of summaryPairs) {
    ensureSpace(16);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(cleanPdfText(label), 44, y);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(cleanPdfText(val), 550, y, { align: 'right' });
    y += 14;
  }
  y += 6;

  // Wallets
  sectionHeading('2. Wallets & Accounts');
  doc.setFontSize(9.5);
  for (const w of snapshot.wallets) {
    ensureSpace(16);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    doc.text(
      cleanPdfText(`${w.name} (${w.wallet_type.toUpperCase()})${w.provider_name ? ` - ${w.provider_name}` : ''}`),
      44,
      y
    );
    doc.setFont('helvetica', 'bold');
    doc.text(fmtKesMinor(w.current_balance_minor, currency), 550, y, { align: 'right' });
    y += 14;
  }
  y += 6;

  // Shared Budgets
  sectionHeading('3. Shared Household Budgets & Overrun Probability');
  if (!insights || insights.forecast.budget_statuses.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.text('No shared budgets configured for current month.', 44, y);
    y += 16;
  } else {
    for (const b of insights.forecast.budget_statuses) {
      ensureSpace(16);
      doc.setFont('helvetica', 'normal');
      doc.text(
        cleanPdfText(
          `${b.category}: Spent ${fmtKesMinor(b.spent_minor, currency)} / Limit ${fmtKesMinor(b.limit_minor, currency)}`
        ),
        44,
        y
      );
      doc.setFont('helvetica', 'bold');
      doc.text(
        cleanPdfText(`${b.overrun_probability_pct.toFixed(1)}% overrun (${b.status})`),
        550,
        y,
        { align: 'right' }
      );
      y += 14;
    }
  }
  y += 6;

  // Debts & Goals
  sectionHeading('4. Savings Goals & Debt Payoff Projections');
  for (const g of snapshot.goals) {
    ensureSpace(16);
    const pct = g.target_minor > 0 ? Math.min(100, Math.round((g.current_minor / g.target_minor) * 100)) : 0;
    doc.setFont('helvetica', 'normal');
    doc.text(cleanPdfText(`Goal: ${g.title} (${pct}%)`), 44, y);
    doc.setFont('helvetica', 'bold');
    doc.text(
      cleanPdfText(`${fmtKesMinor(g.current_minor, currency)} / ${fmtKesMinor(g.target_minor, currency)}`),
      550,
      y,
      { align: 'right' }
    );
    y += 14;
  }
  if (insights && insights.debt_avalanche.per_debt.length > 0) {
    ensureSpace(18);
    doc.setFont('helvetica', 'bold');
    doc.text(
      cleanPdfText(
        `Avalanche Payoff: ${insights.debt_avalanche.months_to_debt_free} mo (Interest ${fmtKesMinor(insights.debt_avalanche.total_interest_minor, currency)}) | Snowball: ${insights.debt_snowball.months_to_debt_free} mo (Interest ${fmtKesMinor(insights.debt_snowball.total_interest_minor, currency)})`
      ),
      44,
      y
    );
    y += 16;
  }
  for (const d of snapshot.debts) {
    ensureSpace(16);
    doc.setFont('helvetica', 'normal');
    doc.text(
      cleanPdfText(`Debt: ${d.lender} - ${d.title} (${(d.apr_bps / 100).toFixed(2)}% APR)`),
      44,
      y
    );
    doc.setFont('helvetica', 'bold');
    doc.text(fmtKesMinor(d.balance_minor, currency), 550, y, { align: 'right' });
    y += 14;
  }
  y += 6;

  // Recent transactions
  sectionHeading('5. Recent Transactions (Latest 40)');
  const recentTx = snapshot.transactions.slice(0, 40);
  if (recentTx.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.text('No personal finance transactions recorded yet.', 44, y);
    y += 16;
  } else {
    for (const tx of recentTx) {
      ensureSpace(15);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      doc.text(
        cleanPdfText(`${tx.tx_date} | ${tx.kind.toUpperCase()} | ${tx.merchant_or_source} (${tx.category})`).slice(0, 72),
        44,
        y
      );
      doc.setFont('helvetica', 'bold');
      const sign = tx.kind === 'income' ? '+' : '-';
      doc.text(`${sign}${fmtKesMinor(tx.amount_minor, currency)}`, 550, y, { align: 'right' });
      y += 13;
    }
  }

  ensureSpace(26);
  y += 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(120);
  doc.text(cleanPdfText(COPYRIGHT_NOTICE), 40, y);

  const safeName = snapshot.household.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase();
  doc.save(`maze_personal_finance_${safeName}_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportPersonalFinanceExcel(opts: {
  snapshot: PersonalFinanceWorkspaceSnapshot;
  insights: PersonalFinanceInsightsResult | null;
  username: string;
}): void {
  const { snapshot, insights, username } = opts;
  const wb = XLSX.utils.book_new();

  const totalWalletKes = minorIntToKes(
    snapshot.wallets.reduce((s, w) => s + w.current_balance_minor, 0)
  );
  const totalGoalsKes = minorIntToKes(
    snapshot.goals.reduce((s, g) => s + g.current_minor, 0)
  );
  const totalDebtKes = minorIntToKes(
    snapshot.debts
      .filter((d) => d.status === 'ACTIVE')
      .reduce((s, d) => s + d.balance_minor, 0)
  );

  const summaryRows = [
    { Metric: 'Household', Value: snapshot.household.name },
    { Metric: 'Owner / Member', Value: username },
    { Metric: 'Currency', Value: snapshot.household.currency },
    { Metric: 'Liquid Wallets (KES)', Value: totalWalletKes },
    { Metric: 'Earmarked Savings Goals (KES)', Value: totalGoalsKes },
    { Metric: 'Active Debt Balances (KES)', Value: totalDebtKes },
    {
      Metric: 'Household Net Worth (KES)',
      Value: Math.round((totalWalletKes + totalGoalsKes - totalDebtKes) * 100) / 100,
    },
    ...(insights
      ? [
          {
            Metric: 'Month-to-Date Income (KES)',
            Value: minorIntToKes(insights.forecast.month_to_date_income_minor),
          },
          {
            Metric: 'Month-to-Date Spend (KES)',
            Value: minorIntToKes(insights.forecast.month_to_date_spend_minor),
          },
          {
            Metric: 'Projected Month-End Spend P50 (KES)',
            Value: minorIntToKes(insights.forecast.projected_p50_minor),
          },
          {
            Metric: 'Overall Budget Overrun Probability (%)',
            Value: insights.forecast.overall_overrun_probability_pct,
          },
          {
            Metric: 'Personal Inflation Basket Change (%)',
            Value: insights.inflation.overall_inflation_pct,
          },
        ]
      : []),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

  const walletRows = snapshot.wallets.map((w) => ({
    Wallet: w.name,
    Type: w.wallet_type,
    Provider: w.provider_name || '',
    Reference: w.account_ref || '',
    COA_Code: w.coa_account_code,
    Opening_Balance_KES: minorIntToKes(w.opening_balance_minor),
    Current_Balance_KES: minorIntToKes(w.current_balance_minor),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(walletRows.length ? walletRows : [{ Info: 'No wallets' }]),
    'Wallets'
  );

  const txRows = snapshot.transactions.map((t) => ({
    Date: t.tx_date,
    Period: t.period_ym,
    Kind: t.kind,
    Merchant_Or_Source: t.merchant_or_source,
    Category: t.category,
    Item: t.item_name || '',
    Qty: t.quantity,
    Unit: t.unit_of_measure || '',
    Amount_KES: minorIntToKes(t.amount_minor),
    Categorisation_Source: t.categorization_source,
    Journal_ID: t.journal_id || '',
    Created_By: t.created_by_username || t.created_by_uid,
    Notes: t.notes || '',
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(txRows.length ? txRows : [{ Info: 'No transactions' }]),
    'Transactions'
  );

  const budgetRows = (insights?.forecast.budget_statuses || []).map((b) => ({
    Period: b.period_ym,
    Category: b.category,
    Budget_Limit_KES: minorIntToKes(b.limit_minor),
    Spent_MTD_KES: minorIntToKes(b.spent_minor),
    Projected_Month_End_P50_KES: minorIntToKes(b.projected_month_end_minor),
    Projected_P90_KES: minorIntToKes(b.p90_minor),
    Utilization_Pct: b.utilization_pct,
    Overrun_Probability_Pct: b.overrun_probability_pct,
    Status: b.status,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(budgetRows.length ? budgetRows : [{ Info: 'No budgets' }]),
    'Budgets_Forecast'
  );

  const billRows = snapshot.bills.map((b) => ({
    Title: b.title,
    Kind: b.kind,
    Category: b.category,
    Merchant: b.merchant_or_source,
    Amount_KES: minorIntToKes(b.amount_minor),
    Cadence: b.cadence,
    Next_Due_Date: b.next_due_date,
    Last_Paid_Date: b.last_paid_date || '',
    Status: b.status,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(billRows.length ? billRows : [{ Info: 'No recurring bills' }]),
    'Bills'
  );

  const goalRows = snapshot.goals.map((g) => ({
    Title: g.title,
    Target_KES: minorIntToKes(g.target_minor),
    Saved_KES: minorIntToKes(g.current_minor),
    Monthly_Target_KES: minorIntToKes(g.monthly_target_minor),
    Target_Date: g.target_date || '',
    Status: g.status,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(goalRows.length ? goalRows : [{ Info: 'No savings goals' }]),
    'Goals'
  );

  const debtRows = snapshot.debts.map((d) => ({
    Lender: d.lender,
    Title: d.title,
    Type: d.debt_type,
    Original_Principal_KES: minorIntToKes(d.principal_minor),
    Current_Balance_KES: minorIntToKes(d.balance_minor),
    APR_Pct: d.apr_bps / 100,
    Min_Monthly_Payment_KES: minorIntToKes(d.min_payment_minor),
    Due_Day: d.due_day_of_month,
    Status: d.status,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(debtRows.length ? debtRows : [{ Info: 'No debts' }]),
    'Debts'
  );

  const inflationRows = (insights?.inflation.items || []).map((it) => ({
    Item: it.label,
    Unit: it.unit,
    Baseline_Date: it.baseline_date,
    Baseline_Unit_Price_KES: minorIntToKes(it.baseline_unit_price_minor),
    Latest_Date: it.latest_date,
    Latest_Unit_Price_KES: minorIntToKes(it.latest_unit_price_minor),
    Price_Change_Pct: it.price_change_pct,
    Observations: it.observations,
    Total_Spend_KES: minorIntToKes(it.total_spend_minor),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      inflationRows.length ? inflationRows : [{ Info: 'Insufficient longitudinal price points' }]
    ),
    'Personal_Inflation'
  );

  const ruleRows = snapshot.rules.map((r) => ({
    Pattern: r.pattern,
    Match_Type: r.match_type,
    Transaction_Kind: r.tx_kind,
    Category: r.category,
    Priority: r.priority,
    Confidence_Hits: r.confidence_hits,
    Learned_From_Corrections: r.learned_from_corrections,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(ruleRows.length ? ruleRows : [{ Info: 'No learned rules yet' }]),
    'Learned_Rules'
  );

  const safeName = snapshot.household.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase();
  XLSX.writeFile(
    wb,
    `maze_personal_finance_${safeName}_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}
