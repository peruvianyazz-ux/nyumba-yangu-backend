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
import type { VendorProfile, VendorTrialTier } from '../shared/types.ts';

interface PartnerBriefModalProps {
  open: boolean;
  shopName: string;
  profile: VendorProfile;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

const TIER_ROWS: Array<{
  id: VendorTrialTier;
  name: string;
  target: string;
  standardFee: string;
  lockedFee: string;
}> = [
  {
    id: 'micro',
    name: 'Tier 1 · Micro / Estate Store',
    target: 'Mama Mboga, kiosks, single-counter dukas, student tuck shops',
    standardFee: 'KES 500 – 1,000 / mo',
    lockedFee: 'KES 250 – 500 / mo (50% lock)',
  },
  {
    id: 'sme',
    name: 'Tier 2 · SME & Campus Minimart',
    target: 'Neighborhood minimarts, pharmacies, agro-vets, hardware stores',
    standardFee: 'KES 1,500 – 3,000 / mo',
    lockedFee: 'KES 750 – 1,500 / mo (50% lock)',
  },
  {
    id: 'chain',
    name: 'Tier 3 · Regional Chain & ERP',
    target: 'Multi-branch supermarkets using Odoo, ERPNext, Dynamics, or iPay',
    standardFee: 'KES 5,000 – 15,000+ / mo',
    lockedFee: 'KES 2,500 – 7,500+ / mo (50% lock)',
  },
];

export const PartnerBriefModal: React.FC<PartnerBriefModalProps> = ({
  open,
  shopName,
  profile,
  onClose,
  onNotify,
}) => {
  if (!open) return null;

  const displayShop = shopName || 'Your Kenyan Store';
  const locText = [profile.exact_location, profile.town, profile.county ? `${profile.county} County` : '']
    .filter(Boolean)
    .join(', ');
  const trialTier = profile.trial_plan?.tier || 'micro';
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

  const handleDownloadBrief = () => {
    const htmlDoc = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Maze Business — Architecture Brief &amp; Founding Partner Agreement</title>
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
  <h2>2. Anti-Scraping, Safety Buffers &amp; Foot-Traffic Positioning</h2>
  <ul>
    <li><strong>Safety Buffer Protection:</strong> Hold back N units per store or per SKU (current store buffer: ${profile.stock_safety_buffer ?? 0} units) to prevent phantom inventory complaints.</li>
    <li><strong>Anti-Scraping Price Controls:</strong> Restrict non-promo shelf prices to local geo-radius (${profile.price_radius_km ?? 15} km) or show Stock + Promo Offers only.</li>
    <li><strong>Zero-Commission Pre-Shopping Planner:</strong> Shoppers plan trips and walk directly into your physical store — no delivery commissions or binding reservations.</li>
  </ul>
  <h2>3. Founding Partner 90-Day / 500-View Pilot Agreement</h2>
  <table>
    <thead>
      <tr><th>Plan Tier</th><th>Best For</th><th>Standard</th><th>Founding 50% Rate Lock (12 Months)</th></tr>
    </thead>
    <tbody>
      ${TIER_ROWS.map(
        (r) =>
          `<tr><td><strong>${r.name}</strong></td><td>${r.target}</td><td>${r.standardFee}</td><td>${r.lockedFee}</td></tr>`
      ).join('')}
    </tbody>
  </table>
  <p style="font-size:12px;margin-top:12px;"><strong>Active Participation Criteria:</strong> Keep stock updated regularly and publish at least one store promotion or SKU offer weekly to retain your 50% Founding Partner rate lock after the 90-day / 500-view free trial.</p>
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
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Technical Architecture Brief and Founding Partner Agreement"
    >
      <div className="bg-white rounded-2xl border border-slate-200 max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-emerald-50/70 shrink-0">
          <div>
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-[#248F3B]">
              <FileText className="w-3.5 h-3.5" />
              1-Page Executive &amp; Technical Brief
            </span>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
              Zero-Knowledge E2EE Architecture &amp; Founding Partner Terms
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
              Retailer Safeguards &amp; Foot-Traffic Engine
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
                  <strong>Pre-Shopping Planner (Zero Commissions):</strong> Shoppers budget trips before visiting your aisles — no binding holds or middleman delivery fees.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2EAB48] shrink-0 mt-0.5" />
                <span>
                  <strong>Founding Partner Pilot:</strong> 90 days or 500 product views free, followed by a <strong>50% rate lock for 12 months</strong> when active (regular stock updates + weekly promo offer).
                </span>
              </li>
            </ul>
          </div>

          {/* Pricing Tiers */}
          <div className="space-y-2">
            <p className="font-bold text-slate-900 flex items-center gap-1.5">
              <Store className="w-4 h-4 text-amber-600" />
              Kenyan Retail Partner Tiers (Founding 50% Rate Lock)
            </p>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Tier</th>
                    <th className="px-3 py-2">Ideal Retailer</th>
                    <th className="px-3 py-2">Standard</th>
                    <th className="px-3 py-2">50% Rate-Lock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {TIER_ROWS.map((row) => {
                    const selected = row.id === trialTier;
                    return (
                      <tr key={row.id} className={selected ? 'bg-emerald-50/70' : 'bg-white'}>
                        <td className="px-3 py-2 font-bold text-slate-900">
                          {row.name}
                          {selected && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#2EAB48] text-white text-[10px]">
                              Selected
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{row.target}</td>
                        <td className="px-3 py-2 font-mono text-slate-500">{row.standardFee}</td>
                        <td className="px-3 py-2 font-mono font-bold text-[#248F3B]">{row.lockedFee}</td>
                      </tr>
                    );
                  })}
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
