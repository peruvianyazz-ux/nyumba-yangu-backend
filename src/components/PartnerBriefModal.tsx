import React from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  FileText,
  Lock,
  Printer,
  ShieldCheck,
  Store,
  X,
} from 'lucide-react';
import { applySubscriptionDiscount } from '../shared/subscriptionEntitlements.ts';
import {
  SUBSCRIPTION_TIER_ORDER,
  resolveSubscriptionTierSpec,
} from '../shared/syncCore.ts';
import type { PlatformPricingConfig, VendorProfile } from '../shared/types.ts';

interface PartnerBriefModalProps {
  open: boolean;
  shopName: string;
  profile: VendorProfile;
  pricing?: PlatformPricingConfig;
  discountPct?: number;
  isFoundingPartner?: boolean;
  lifetimeFounding?: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export const PartnerBriefModal: React.FC<PartnerBriefModalProps> = ({
  open,
  shopName,
  profile,
  pricing,
  discountPct = 0,
  isFoundingPartner = false,
  lifetimeFounding = false,
  onClose,
  onNotify,
}) => {
  if (!open) return null;

  const displayShop = shopName || 'Your Kenyan Store';
  const locText = [profile.exact_location, profile.town, profile.county ? `${profile.county} County` : '']
    .filter(Boolean)
    .join(', ');
  const cadenceMin = profile.batch_sync_interval_min || 30;
  const erpLabel =
    profile.erp_connector_type === 'odoo'
      ? 'Odoo ERP'
      : profile.erp_connector_type === 'erpnext'
      ? 'ERPNext'
      : profile.erp_connector_type === 'ms_dynamics'
      ? 'Microsoft Dynamics'
      : profile.erp_connector_type === 'ipay_pesapal'
      ? 'iPay / PesaPal POS'
      : 'Read-Only Batch REST / CSV';

  const effectiveDiscount = isFoundingPartner ? Math.max(0, Math.min(100, discountPct)) : 0;
  const partnerStatusLabel = isFoundingPartner
    ? lifetimeFounding
      ? `Admin-Approved Lifetime Founding Partner${effectiveDiscount > 0 ? ` (${effectiveDiscount}% OFF)` : ''}`
      : `Admin-Approved Founding Partner (${effectiveDiscount}% Rate Lock)`
    : 'Standard 30-Day Growth Trial · Founding Pilot by Admin Selection';

  const tierRows = SUBSCRIPTION_TIER_ORDER.map((tid) => {
    const spec = resolveSubscriptionTierSpec(tid, pricing);
    const disc = applySubscriptionDiscount(spec.monthly_kes, effectiveDiscount);
    const scopeSummary =
      tid === 'free'
        ? '120 retail SKUs (vertical-adjusted), 1 user (Owner), cash POS & WhatsApp receipts'
        : `${spec.max_skus === null ? 'Unlimited' : spec.max_skus.toLocaleString()} SKUs · ${
            spec.max_tills ?? 'Unlimited'
          } tills · ${spec.max_users ?? 'Unlimited'} users · ${spec.max_branches ?? 'Unlimited'} branches`;
    return {
      id: tid,
      name: spec.label,
      tagline: spec.tagline,
      scopeSummary,
      monthlyKes: spec.monthly_kes,
      annualKes: spec.annual_kes,
      partnerKes: disc.final_amount_kes,
    };
  });

  const handleDownloadBrief = () => {
    const htmlDoc = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Maze Business — Architecture Brief &amp; Founding Partner Pilot</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; color: #0f172a; max-width: 820px; margin: 28px auto; padding: 0 20px; line-height: 1.5; }
  h1 { font-size: 20px; margin-bottom: 4px; color: #064e3b; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: #047857; margin-top: 18px; border-bottom: 1px solid #d1fae5; padding-bottom: 4px; }
  .meta { font-size: 12px; color: #475569; margin-bottom: 14px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .box { border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; background: #f8fafc; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 9px; text-align: left; }
  th { background: #ecfdf5; }
  ul { margin: 6px 0; padding-left: 18px; font-size: 12px; }
</style>
</head>
<body>
  <h1>Maze® Business — 1-Page Technical Architecture &amp; Founding Partner Brief</h1>
  <div class="meta">
    <strong>Partner Store:</strong> ${displayShop} ${locText ? `(${locText})` : ''} ·
    <strong>Status:</strong> ${partnerStatusLabel} ·
    <strong>Connector:</strong> ${erpLabel} (${cadenceMin}-min read-only batch) ·
    <strong>Date:</strong> ${new Date().toISOString().slice(0, 10)}
  </div>
  <h2>1. Zero-Knowledge E2EE Ledger vs. Public Catalog Index</h2>
  <div class="grid">
    <div class="box">
      <strong>Private Encrypted Vault (Zero-Knowledge E2EE)</strong>
      <ul>
        <li>Supplier invoices, wholesale unit cost, cash/bank margins, and customer credit records remain encrypted client-side.</li>
        <li>No third party or competitor can read internal profit margins or transaction streams.</li>
      </ul>
    </div>
    <div class="box">
      <strong>Opt-In Storefront Availability Index</strong>
      <ul>
        <li>Only merchant-selected SKU availability (with phantom-stock safety buffer) and chosen public or local-radius prices are indexed.</li>
        <li>Shoppers search our cached index — zero real-time query load hits your store till server.</li>
      </ul>
    </div>
  </div>
  <h2>2. Anti-Scraping, Privacy &amp; Foot-Traffic Positioning</h2>
  <ul>
    <li><strong>Safety Buffer Protection:</strong> Hold back N units per store or per SKU (current store buffer: ${profile.stock_safety_buffer ?? 0} units) to prevent phantom inventory complaints.</li>
    <li><strong>Anti-Scraping Price Controls:</strong> Restrict non-promo shelf prices to local geo-radius (${profile.price_radius_km ?? 15} km) or show Stock + Promo Offers only.</li>
    <li><strong>Customer Privacy Promise:</strong> Exact consumer search counts and individual search histories are never tracked per person or shown to shops.</li>
  </ul>
  <h2>3. Aligned Pricing Tiers &amp; Admin-Selected Founding Partner Pilot</h2>
  <div className="w-full min-w-0 overflow-x-auto">
  <table>
    <thead>
      <tr><th>Plan Tier</th><th>Included Capacity</th><th>Standard Monthly</th><th>${
        isFoundingPartner ? 'Your Founding Partner Rate' : 'Annual Billing'
      }</th></tr>
    </thead>
    <tbody>
      ${tierRows
        .map(
          (r) =>
            `<tr><td><strong>${r.name}</strong></td><td>${r.scopeSummary}</td><td>${
              r.monthlyKes === 0 ? 'Free' : `KES ${r.monthlyKes.toLocaleString()}/mo`
            }</td><td>${
              r.monthlyKes === 0
                ? 'Free Forever'
                : isFoundingPartner
                ? `KES ${r.partnerKes.toLocaleString()}/mo`
                : `KES ${r.annualKes.toLocaleString()}/yr`
            }</td></tr>`
        )
        .join('')}
    </tbody>
  </table>
  </div>
  <p style="font-size:12px;margin-top:12px;"><strong>Admin Selection Policy:</strong> New businesses receive a 30-Day Growth Free Trial followed by non-destructive Free plan protection. Founding Partner status, custom rate locks, and promotional comps are evaluated and assigned exclusively by Maze® Admin.</p>
</body>
</html>`;

    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Maze_Partner_Brief_${displayShop.replace(/[^a-zA-Z0-9_-]+/g, '_')}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify?.('1-Page Technical Architecture & Partner Brief downloaded');
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Technical Architecture Brief and Founding Partner Pilot"
    >
      <div className="bg-white dark:bg-[#0A0A0A] border-x border-slate-200 dark:border-neutral-800 max-w-4xl mx-auto w-full flex-1 flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-emerald-50/70 shrink-0">
          <div>
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[#248F3B]">
              <FileText className="w-3.5 h-3.5" />
              1-Page Executive &amp; Technical Brief
            </span>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
              Zero-Knowledge E2EE Architecture &amp; Founding Partner Pilot
            </h2>
            <p className="text-xs text-slate-600">
              Prepared for <strong>{displayShop}</strong>
              {locText ? ` · ${locText}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close technical brief"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs text-slate-700">
          {/* Architecture Clarity */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
              <p className="font-bold text-slate-900 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-[#2EAB48]" />
                Private Ledger (Zero-Knowledge E2EE)
              </p>
              <p className="text-slate-600 leading-relaxed">
                Wholesale unit costs, profit margins, supplier invoices, staff PINs, and cash settlements stay isolated in your encrypted merchant workspace.
              </p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-1.5">
              <p className="font-bold text-slate-900 flex items-center gap-1.5">
                <Database className="w-4 h-4 text-[#2EAB48]" />
                Cached Storefront Index ({cadenceMin}-Min Batch Sync)
              </p>
              <p className="text-slate-600 leading-relaxed">
                Shoppers query Maze®&apos;s indexed catalog ({erpLabel}) instead of hitting your POS live. Zero terminal slowdown, with automatic phantom-stock safety buffers ({profile.stock_safety_buffer ?? 0} units).
              </p>
            </div>
          </div>

          {/* Commercial & Anti-Scraping Safeguards */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
            <p className="font-bold text-slate-900 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#1F5FCF]" />
              Retailer Safeguards &amp; Admin-Selected Founding Pilot
            </p>
            <ul className="space-y-1.5 text-slate-600">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2EAB48] shrink-0 mt-0.5" />
                <span>
                  <strong>No Competitor Scraping:</strong> Switch anytime between Public Prices, Stock + Promo Offers Only, or Local Geo-Radius ({profile.price_radius_km ?? 15} km).
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2EAB48] shrink-0 mt-0.5" />
                <span>
                  <strong>30-Day Growth Free Trial:</strong> Every verified store starts with full Growth tools for 30 days, then keeps Free POS &amp; existing SKUs intact without data loss.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2EAB48] shrink-0 mt-0.5" />
                <span>
                  <strong>Founding Partner Selection:</strong> Founding Partner rate locks and lifetime founder designations are decided solely by the <strong>Maze® Admin team</strong> based on active inventory updates and weekly store offers.
                </span>
              </li>
            </ul>
          </div>

          {/* Pricing Tiers */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-slate-900 flex items-center gap-1.5">
                <Store className="w-4 h-4 text-amber-600" />
                Aligned Maze® Business Tiers
              </p>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                  isFoundingPartner
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {partnerStatusLabel}
              </span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Tier</th>
                    <th className="px-3 py-2">Included Capacity</th>
                    <th className="px-3 py-2">Standard</th>
                    <th className="px-3 py-2">
                      {isFoundingPartner ? `Your Founding Rate (${effectiveDiscount}% OFF)` : 'Annual Option'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tierRows.map((row) => (
                    <tr key={row.id} className="bg-white">
                      <td className="px-3 py-2 font-bold text-slate-900">{row.name}</td>
                      <td className="px-3 py-2 text-slate-600">{row.scopeSummary}</td>
                      <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">
                        {row.monthlyKes === 0 ? 'Free' : `KES ${row.monthlyKes.toLocaleString()}/mo`}
                      </td>
                      <td className="px-3 py-2 font-mono font-bold text-[#248F3B] whitespace-nowrap">
                        {row.monthlyKes === 0
                          ? 'Free Baseline'
                          : isFoundingPartner
                          ? `KES ${row.partnerKes.toLocaleString()}/mo`
                          : `KES ${row.annualKes.toLocaleString()}/yr`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Close
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Brief
            </button>
            <button
              type="button"
              onClick={handleDownloadBrief}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-bold shadow-xs"
            >
              <Download className="w-3.5 h-3.5" />
              Download 1-Page Brief
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
