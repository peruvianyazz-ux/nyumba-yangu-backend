import React, { useMemo, useState } from 'react';
import {
  CalendarRange,
  CheckCircle2,
  CreditCard,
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
  isAdLive,
  summarizeHousehold,
  todayIsoDate,
} from '../shared/summaryCore.ts';
import type { HouseholdData, MarketPriceEntry, SponsoredAd, VendorListing } from '../shared/types.ts';
import { SponsoredAdBanner } from './SponsoredAdBanner.tsx';
import { ProductThumbnail, resolveProductThumbnailUrl } from './ProductThumbnail.tsx';
import { CONSUMER_GALLERY_BANNERS } from '../lib/visualAssets.ts';

interface SummaryViewProps {
  data: HouseholdData;
  username: string;
  ads: SponsoredAd[];
  vendorListings?: VendorListing[];
  marketPrices?: MarketPriceEntry[];
  onMessageUser?: (targetUid: string, targetUsername: string, topic?: string) => void;
  onNotify?: (msg: string) => void;
}

export const SummaryView: React.FC<SummaryViewProps> = ({
  data,
  username,
  ads,
  vendorListings = [],
  marketPrices = [],
  onMessageUser,
  onNotify,
}) => {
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
  const activeAds = useMemo(() => ads.filter((a) => isAdLive(a)), [ads]);

  const handleExportPdf = () => {
    downloadStatementPdf(username, data, startIso || null, endIso || null);
    onNotify?.('A4 Expenditure Statement PDF downloaded');
  };

  const handlePrintPdf = () => {
    printStatementSheet(username, data, startIso || null, endIso || null);
  };

  return (
    <div className="space-y-6">
      {/* Spend Analytics & Statements Studio Hero */}
      <div className="relative rounded-3xl overflow-hidden shadow-md min-h-[172px] flex items-center">
        <img
          src={CONSUMER_GALLERY_BANNERS.boutiqueBags}
          alt="Household spending insights and A4 statement studio"
          className="absolute inset-0 w-full h-full object-cover object-center"
          referrerPolicy="no-referrer"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0F172A]/95 via-[#152B56]/86 to-[#1E3A8A]/45"
        />
        <div className="relative z-10 w-full p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="max-w-xl">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-sky-300">
              Spend Analytics &amp; Statements Studio
            </p>
            <h2 className="mt-1 text-xl sm:text-2xl font-bold text-white tracking-tight">
              Monthly Spend: {formatMoney(summary.month_spent)}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-white/85 tabular-nums">
              All-time {formatMoney(summary.total_spent)} · {summary.purchases} purchases ·{' '}
              {summary.subscriptions_paid_count} paid renewals
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#1F5FCF] hover:bg-[#194EB0] text-white text-xs font-bold min-h-[42px] shadow-md transition-colors whitespace-nowrap"
            >
              <FileDown className="w-4 h-4" />
              Download A4 PDF
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white/95 hover:bg-white text-slate-900 text-xs font-bold min-h-[42px] shadow-sm transition-colors whitespace-nowrap"
            >
              <Printer className="w-4 h-4 text-[#1F5FCF]" />
              Print / Android PDF
            </button>
          </div>
        </div>
      </div>

      {/* KPI Cards (including Subscriptions Paid) */}
      <div className="maze-bento-grid-sm">
        <div className="bg-gradient-to-br from-[#0F172A] via-[#152B56] to-[#1B428A] text-white rounded-2xl p-4 sm:p-5 shadow-md shadow-[#1F5FCF]/15">
          <div className="flex items-center justify-between text-xs font-medium text-blue-200">
            <span>Spent This Month</span>
            <Wallet className="w-4 h-4 text-blue-300" />
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-bold text-white font-mono tabular-nums">
            {formatMoney(summary.month_spent)}
          </p>
          <p className="mt-1 text-xs text-blue-200/90 font-mono">{summary.month}</p>
        </div>

        <div className="bg-[#EEF4FC]/90 border border-[#C9DCF8] rounded-2xl p-4 sm:p-5 shadow-sm shadow-slate-900/[0.03]">
          <div className="flex items-center justify-between text-xs font-medium text-[#194EB0]">
            <span>All-Time Spend</span>
            <TrendingUp className="w-4 h-4 text-[#1F5FCF]" />
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatMoney(summary.total_spent)}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {summary.first_purchase
              ? `Since ${formatDisplayDate(summary.first_purchase)}`
              : 'No dated purchases yet'}
          </p>
        </div>

        <div className="bg-white/95 border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-sm shadow-slate-900/[0.04]">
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

        <div className="bg-[#ECF9F0]/90 border border-[#BCE6C6] rounded-2xl p-4 sm:p-5 shadow-sm shadow-slate-900/[0.03]">
          <div className="flex items-center justify-between text-xs font-medium text-[#248F3B]">
            <span>Subscriptions Paid</span>
            <CreditCard className="w-4 h-4 text-[#2EAB48]" />
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatMoney(summary.subscriptions_spent)}
          </p>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            {summary.subscriptions_paid_count} paid renewals
          </p>
        </div>

        <div className="bg-[#FEF8EC]/90 border border-amber-200/80 rounded-2xl p-4 sm:p-5 shadow-sm shadow-slate-900/[0.03]">
          <div className="flex items-center justify-between text-xs font-medium text-amber-800">
            <span>Shopping Trips</span>
            <ShoppingBag className="w-4 h-4 text-[#D97706]" />
          </div>
          <p className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {summary.trips}
          </p>
          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            {summary.shopping_items} active list · {summary.plans_done_count} plans done
          </p>
        </div>
      </div>

      {/* Daily Activity with Inline Date Picker */}
      <div className="bento-glass p-5 sm:p-6">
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
              className="ml-2 min-h-[38px] rounded-xl border border-slate-300 px-2.5 py-1 text-xs font-mono text-slate-800"
            />
          </label>
        </div>

        <div className="maze-bento-grid text-xs">
          <div className="rounded-xl bg-[#F5F7FA] border border-slate-200 p-3.5">
            <p className="font-bold text-slate-900 mb-2">
              Purchases ({daily.purchases.length})
            </p>
            {daily.purchases.length === 0 ? (
              <p className="text-slate-500">No purchases logged.</p>
            ) : (
              <ul className="space-y-1.5">
                {daily.purchases.map((p) => {
                  const matchedCat = data.products.find((pr) => pr.name === p.product)?.category;
                  const rowThumb = resolveProductThumbnailUrl({
                    product: p.product,
                    brand: p.brand,
                    unit: p.unit,
                    imageUrl: p.image_url,
                    products: data.products,
                    purchases: data.purchases,
                    vendorListings,
                    marketPrices,
                  });
                  return (
                    <li key={p.id} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <ProductThumbnail
                          title={p.product}
                          department={matchedCat}
                          imageUrl={rowThumb}
                          size="sm"
                        />
                        <span className="truncate text-slate-700">{p.product}</span>
                      </div>
                      <span className="font-mono font-semibold text-slate-900 shrink-0">
                        {formatMoney((p.qty || 0) * (p.unit_price || 0))}
                      </span>
                    </li>
                  );
                })}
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
      <div className="bento-glass p-5 sm:p-6">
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
                className="min-h-[42px] px-4 rounded-full border border-slate-300 bg-white/85 text-xs font-semibold text-slate-700 hover:bg-white"
              >
                All Dates
              </button>
            )}
            <button
              type="button"
              onClick={handleExportPdf}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#1F5FCF] text-white text-xs sm:text-sm font-semibold hover:bg-[#194EB0] whitespace-nowrap shrink-0 shadow-xs"
            >
              <FileDown className="w-4 h-4" />
              Download A4 PDF
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-full border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-semibold hover:bg-slate-50 whitespace-nowrap shrink-0 shadow-xs"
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
        <div className="bento-glass p-5 sm:p-6">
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
                const matchedCat = data.products.find((pr) => pr.name === item.product)?.category;
                const matchedThumb = resolveProductThumbnailUrl({
                  product: item.product,
                  products: data.products,
                  purchases: data.purchases,
                  vendorListings,
                  marketPrices,
                });
                return (
                  <div key={item.product} className="flex items-center gap-3">
                    <ProductThumbnail
                      title={item.product}
                      department={matchedCat}
                      imageUrl={matchedThumb}
                      size="sm"
                    />
                    <div className="flex-1 min-w-0">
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
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bento-glass p-5 sm:p-6">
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

      {/* Compact Expandable Sponsored Promotion */}
      {activeAds.length > 0 && (
        <SponsoredAdBanner
          ads={activeAds.slice(0, 1)}
          onMessageUser={onMessageUser}
          accent="blue"
        />
      )}
    </div>
  );
};
