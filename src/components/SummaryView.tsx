import React, { useMemo, useState } from 'react';
import {
  CalendarRange,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileDown,
  Printer,
  Receipt,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { downloadStatementPdf, printStatementSheet } from '../lib/pdfGenerator.ts';
import {
  buildStatement,
  dailyActivityForDate,
  formatDisplayDate,
  formatMoney,
  summarizeHousehold,
  todayIsoDate,
} from '../shared/summaryCore.ts';
import type { HouseholdData, SponsoredAd } from '../shared/types.ts';

interface SummaryViewProps {
  data: HouseholdData;
  username: string;
  ads: SponsoredAd[];
  onNotify?: (msg: string) => void;
}

export const SummaryView: React.FC<SummaryViewProps> = ({ data, username, ads, onNotify }) => {
  const [startIso, setStartIso] = useState('');
  const [endIso, setEndIso] = useState('');
  const [activityDate, setActivityDate] = useState(todayIsoDate());

  const summary = useMemo(() => summarizeHousehold(data), [data]);
  const daily = useMemo(() => dailyActivityForDate(data, activityDate), [data, activityDate]);
  const previewStmt = useMemo(
    () => buildStatement(data, startIso || null, endIso || null),
    [data, startIso, endIso]
  );

  const monthEntries = useMemo(
    () => Object.entries(summary.by_month).sort(([a], [b]) => b.localeCompare(a)),
    [summary.by_month]
  );

  const topMax = summary.top_products[0]?.spent || 1;
  const activeAds = useMemo(() => ads.filter((a) => a.active), [ads]);
  const featuredAd = activeAds[0] || null;

  const handleExportPdf = () => {
    downloadStatementPdf(username, data, startIso || null, endIso || null);
    onNotify?.('A4 Expenditure Statement PDF downloaded');
  };

  const handlePrintPdf = () => {
    printStatementSheet(username, data, startIso || null, endIso || null);
  };

  return (
    <div className="space-y-6">
      {/* KPI Cards (including Subscriptions Paid) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Spent This Month</span>
            <Wallet className="w-4 h-4 text-[#1F5FCF]" />
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatMoney(summary.month_spent)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono">{summary.month}</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>All-Time Spend</span>
            <TrendingUp className="w-4 h-4 text-[#16A34A]" />
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatMoney(summary.total_spent)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {summary.first_purchase
              ? `Since ${formatDisplayDate(summary.first_purchase)}`
              : 'No dated purchases yet'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Purchases Logged</span>
            <Receipt className="w-4 h-4 text-[#1F5FCF]" />
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {summary.purchases}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {summary.last_purchase
              ? `Last: ${formatDisplayDate(summary.last_purchase)}`
              : 'Log purchases in ledger'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Subscriptions Paid</span>
            <CreditCard className="w-4 h-4 text-[#16A34A]" />
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatMoney(summary.subscriptions_spent)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.subscriptions_paid_count} paid renewals
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Shopping Trips</span>
            <ShoppingBag className="w-4 h-4 text-[#D97706]" />
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {summary.trips}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.shopping_items} active list · {summary.plans_done_count} plans done
          </p>
        </div>
      </div>

      {/* Daily Activity with Inline Date Picker */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">Daily Activity</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Purchases, subscriptions paid &amp; completed personal plans for{' '}
              {formatDisplayDate(activityDate)}
            </p>
          </div>
          <label className="text-xs font-semibold text-slate-600">
            Select Date:
            <input
              type="date"
              aria-label="Daily activity date"
              value={activityDate}
              onChange={(e) => setActivityDate(e.target.value)}
              className="ml-2 min-h-[38px] rounded-[3px] border border-slate-300 px-2.5 py-1 text-xs font-mono text-slate-800"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="rounded-xl bg-[#F5F7FA] border border-slate-200 p-3.5">
            <p className="font-bold text-slate-900 mb-2">
              Purchases ({daily.purchases.length})
            </p>
            {daily.purchases.length === 0 ? (
              <p className="text-slate-500">No purchases logged.</p>
            ) : (
              <ul className="space-y-1.5">
                {daily.purchases.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-slate-700">{p.product}</span>
                    <span className="font-mono font-semibold text-slate-900 shrink-0">
                      {formatMoney((p.qty || 0) * (p.unit_price || 0))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-3.5">
            <p className="font-bold text-emerald-900 mb-2">
              Subscriptions Paid ({daily.subscriptionsPaid.length})
            </p>
            {daily.subscriptionsPaid.length === 0 ? (
              <p className="text-emerald-700/80">No subscriptions paid.</p>
            ) : (
              <ul className="space-y-1.5">
                {daily.subscriptionsPaid.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-emerald-950">
                      {s.name} ({s.frequency})
                    </span>
                    <span className="font-mono font-semibold text-emerald-900 shrink-0">
                      {formatMoney(s.price)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl bg-blue-50/60 border border-blue-200 p-3.5">
            <p className="font-bold text-[#1F5FCF] mb-2">
              Plans Done ({daily.donePlans.length})
            </p>
            {daily.donePlans.length === 0 ? (
              <p className="text-slate-500">No completed plans on this date.</p>
            ) : (
              <ul className="space-y-1.5">
                {daily.donePlans.map((pl) => (
                  <li key={pl.id} className="flex items-start gap-1.5 text-slate-800">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] shrink-0 mt-0.5" />
                    <span className="truncate">{pl.title}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* A4 PDF Statement Card (Download + Native Android/Web Print) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <CalendarRange className="w-5 h-5 text-[#1F5FCF]" />
              A4 Expenditure Statement (PDF &amp; Print)
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Bank-style dated transaction &amp; subscription table with running total. Works across
              Web, Windows, and Android Print/PDF.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">From Date</label>
              <input
                type="date"
                value={startIso}
                onChange={(e) => setStartIso(e.target.value)}
                className="min-h-[42px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">To Date</label>
              <input
                type="date"
                value={endIso}
                onChange={(e) => setEndIso(e.target.value)}
                className="min-h-[42px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm font-mono"
              />
            </div>
            {(startIso || endIso) && (
              <button
                type="button"
                onClick={() => {
                  setStartIso('');
                  setEndIso('');
                }}
                className="min-h-[42px] px-3 rounded-[3px] border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                All Dates
              </button>
            )}
            <button
              type="button"
              onClick={handleExportPdf}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-[3px] bg-[#1F5FCF] text-white text-xs sm:text-sm font-semibold hover:bg-[#194EB0] whitespace-nowrap shrink-0"
            >
              <FileDown className="w-4 h-4" />
              Download A4 PDF
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-[3px] border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Printer className="w-4 h-4" />
              Print / Android PDF
            </button>
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-slate-600 tabular-nums">
          <span>
            Matching entries: <strong className="text-slate-900">{previewStmt.count}</strong>
          </span>
          <span>
            Period total: <strong className="text-slate-900">{formatMoney(previewStmt.total)}</strong>
          </span>
          {previewStmt.undated > 0 && (
            <span className="text-slate-500">
              {previewStmt.undated} undated entries omitted
            </span>
          )}
        </div>
      </div>

      {/* Top Products + Monthly Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
          <h3 className="text-base font-bold text-slate-900">Top 5 Household Products</h3>
          <p className="text-xs text-slate-500 mt-0.5">Highest cumulative expenditure</p>

          {summary.top_products.length === 0 ? (
            <p className="mt-6 text-sm text-slate-500">
              Log dated purchases to see your top household spending categories.
            </p>
          ) : (
            <div className="mt-5 space-y-4">
              {summary.top_products.map((item) => {
                const pct = Math.max(4, Math.round((item.spent / topMax) * 100));
                return (
                  <div key={item.product}>
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-semibold text-slate-800 truncate pr-3">
                        {item.product}
                      </span>
                      <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                        {formatMoney(item.spent)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#1F5FCF]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
          <h3 className="text-base font-bold text-slate-900">Monthly Spend Totals</h3>
          <p className="text-xs text-slate-500 mt-0.5">Chronological ledger summary</p>

          {monthEntries.length === 0 ? (
            <p className="mt-6 text-sm text-slate-500">No monthly spend data recorded yet.</p>
          ) : (
            <div className="mt-4 border-t border-slate-100 divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {monthEntries.map(([month, amount]) => (
                <div key={month} className="py-3 flex items-center justify-between text-sm">
                  <span className="font-mono font-medium text-slate-700">{month}</span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {formatMoney(amount)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Horizontal Sponsored Promotion */}
      {featuredAd && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            {featuredAd.image_url && (
              <img
                src={featuredAd.image_url}
                alt={featuredAd.title}
                className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0"
                referrerPolicy="no-referrer"
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold uppercase tracking-wide text-[#D97706]">
                  Sponsored
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-slate-700 truncate">{featuredAd.sponsor}</span>
              </div>
              <h4 className="mt-1 text-sm font-bold text-slate-900">{featuredAd.title}</h4>
              <p className="mt-0.5 text-xs text-slate-600 line-clamp-2">
                {featuredAd.description}
              </p>
            </div>
          </div>

          {featuredAd.link_url && (
            <a
              href={featuredAd.link_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[3px] border border-slate-300 text-xs font-semibold text-[#1F5FCF] hover:bg-blue-50 whitespace-nowrap shrink-0 min-h-[40px]"
            >
              Visit Offer
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      )}
    </div>
  );
};
