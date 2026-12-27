import { MazeSelect } from '../MazeSelect.tsx';
import React, { useEffect, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellPlus,
  Check,
  Clock,
  Minus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  TrendingDown,
} from 'lucide-react';
import {
  createPriceAlert,
  fetchPriceHistoryAndOffers,
  type PriceHistoryApiResponse,
} from '../../lib/priceIntelligenceApi.ts';
import { formatMinorKes, kesToMinor } from '../../shared/priceIntelligence/engine.ts';
import type {
  FreshnessTier,
  ScoredMarketOffer,
  SubstituteSuggestion,
} from '../../shared/priceIntelligence/types.ts';
import type {
  MarketPriceEntry,
  SponsoredAd,
  VendorListing,
} from '../../shared/types.ts';

interface PriceHistoryAndFreshnessCardProps {
  canonicalId?: string | null;
  productName: string;
  county?: string | null;
  town?: string | null;
  currentPriceKes?: number;
  token?: string | null;
  vendorListings?: readonly VendorListing[];
  marketPrices?: readonly MarketPriceEntry[];
  ads?: readonly SponsoredAd[];
  onSelectOffer?: (offer: ScoredMarketOffer) => void;
  onAlertCreated?: () => void;
}

function freshnessBadgeStyle(tier: FreshnessTier): string {
  if (tier === 'LIVE') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (tier === 'FRESH') return 'bg-sky-50 text-sky-800 border-sky-200';
  if (tier === 'AGING') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (tier === 'STALE') return 'bg-orange-50 text-orange-800 border-orange-200';
  return 'bg-rose-50 text-rose-800 border-rose-200';
}

function availabilityBadgeStyle(status: ScoredMarketOffer['availability_status']): string {
  if (status === 'IN_STOCK') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'LOW_STOCK') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (status === 'OUT_OF_STOCK') return 'bg-slate-100 text-slate-600 border-slate-300';
  if (status === 'PARTNER_REPORTED') return 'bg-sky-50 text-sky-800 border-sky-200';
  return 'bg-slate-100 text-slate-700 border-slate-300';
}

function formatStamp(iso: string | null | undefined): string {
  if (!iso) return 'Unknown time';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso.slice(0, 16);
  return new Date(ts).toLocaleString('en-KE', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const PriceHistoryAndFreshnessCard: React.FC<PriceHistoryAndFreshnessCardProps> = ({
  canonicalId,
  productName,
  county,
  town,
  currentPriceKes,
  token = null,
  vendorListings = [],
  marketPrices = [],
  ads = [],
  onSelectOffer,
  onAlertCreated,
}) => {
  const [data, setData] = useState<PriceHistoryApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [sortMode, setSortMode] = useState<'freshness_adjusted_price' | 'raw_price' | 'freshest'>(
    'freshness_adjusted_price'
  );
  const [alertTargetKes, setAlertTargetKes] = useState(() =>
    currentPriceKes && currentPriceKes > 0 ? String(Math.max(1, Math.round(currentPriceKes * 0.92))) : ''
  );
  const [alertSavedMsg, setAlertSavedMsg] = useState('');
  const [savingAlert, setSavingAlert] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchPriceHistoryAndOffers({
      canonical_id: canonicalId || undefined,
      q: productName,
      county: county || undefined,
      sort: sortMode,
      fallbackContext: { vendorListings, marketPrices, ads },
    })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canonicalId, productName, county, sortMode, vendorListings, marketPrices, ads]);

  const handleSaveAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const targetVal = Number(alertTargetKes);
    if (!Number.isFinite(targetVal) || targetVal <= 0) return;
    setSavingAlert(true);
    setAlertSavedMsg('');
    try {
      await createPriceAlert(token, {
        canonical_id: data.canonical_id,
        product_name_snapshot: data.product_name || productName,
        alert_type: 'TARGET_PRICE',
        target_price_minor: kesToMinor(targetVal),
        baseline_price_minor: data.offers[0]?.effective_price_minor ?? null,
        county: county || null,
        town: town || null,
        channel: 'in_app',
      });
      setAlertSavedMsg(`Target alert set at KES ${targetVal.toLocaleString('en-KE')}`);
      onAlertCreated?.();
    } catch (err) {
      setAlertSavedMsg(err instanceof Error ? err.message : 'Unable to save alert');
    } finally {
      setSavingAlert(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 flex items-center gap-2">
        <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-700" />
        Loading price history, freshness scores, and substitutes...
      </div>
    );
  }

  if (!data) return null;

  const { history, offers, substitutes, sponsored_placements } = data;
  const pts = history.points.slice(-14);
  const prices = pts.map((p) => p.effective_price_minor);
  const minP = prices.length > 0 ? Math.min(...prices) : 0;
  const maxP = prices.length > 0 ? Math.max(...prices) : 0;
  const span = Math.max(1, maxP - minP);

  const svgPoints =
    pts.length >= 2
      ? pts
          .map((p, idx) => {
            const x = Math.round((idx / (pts.length - 1)) * 220);
            const y = Math.round(42 - ((p.effective_price_minor - minP) / span) * 34);
            return `${x},${y}`;
          })
          .join(' ')
      : '';

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <TrendingDown className="w-4 h-4 text-emerald-700" />
            Price Intelligence v2
          </h4>
          <p className="text-[11px] text-slate-500">
            History, freshness scoring, stock stamps &amp; verified substitutes
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <label htmlFor="pi-sort-mode" className="text-[11px] text-slate-500">
            Organic sort:
          </label>
          <MazeSelect
            id="pi-sort-mode"
            value={sortMode}
            onChange={(e) =>
              setSortMode(e.target.value as 'freshness_adjusted_price' | 'raw_price' | 'freshest')
            }
            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-800"
          >
            <option value="freshness_adjusted_price">Freshness-adjusted price</option>
            <option value="raw_price">Quoted price</option>
            <option value="freshest">Most recently updated</option>
          </MazeSelect>
        </div>
      </div>

      {/* Price History Stats & Sparkline */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-800">
            Price History ({history.observation_count} observation{history.observation_count === 1 ? '' : 's'})
          </span>
          {history.observation_count >= 2 && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                history.trend_direction === 'DOWN'
                  ? 'bg-emerald-100 text-emerald-800'
                  : history.trend_direction === 'UP'
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-slate-200 text-slate-700'
              }`}
            >
              {history.trend_direction === 'DOWN' ? (
                <ArrowDownRight className="w-3 h-3" />
              ) : history.trend_direction === 'UP' ? (
                <ArrowUpRight className="w-3 h-3" />
              ) : (
                <Minus className="w-3 h-3" />
              )}
              {history.change_pct_bps > 0 ? '+' : ''}
              {(history.change_pct_bps / 100).toFixed(1)}%
            </span>
          )}
        </div>

        {history.observation_count > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums">
              <div className="rounded-md bg-white border border-slate-200 p-2">
                <p className="text-[10px] text-slate-500 font-sans">Min</p>
                <p className="font-bold text-emerald-700">
                  {history.min_price_minor !== null ? formatMinorKes(history.min_price_minor) : '—'}
                </p>
              </div>
              <div className="rounded-md bg-white border border-slate-200 p-2">
                <p className="text-[10px] text-slate-500 font-sans">Median</p>
                <p className="font-bold text-slate-900">
                  {history.median_price_minor !== null ? formatMinorKes(history.median_price_minor) : '—'}
                </p>
              </div>
              <div className="rounded-md bg-white border border-slate-200 p-2">
                <p className="text-[10px] text-slate-500 font-sans">Max</p>
                <p className="font-bold text-slate-700">
                  {history.max_price_minor !== null ? formatMinorKes(history.max_price_minor) : '—'}
                </p>
              </div>
            </div>

            {svgPoints ? (
              <div className="rounded-md bg-white border border-slate-200 p-2">
                <svg viewBox="0 0 220 48" className="w-full h-11 overflow-visible">
                  <polyline
                    fill="none"
                    stroke="#0f766e"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={svgPoints}
                  />
                </svg>
                <p className="text-[10px] text-slate-500 flex items-center justify-between mt-0.5">
                  <span>{pts[0]?.observed_at.slice(0, 10)}</span>
                  <span>Latest: {formatStamp(history.latest_observed_at)}</span>
                </p>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Latest verified stamp: {formatStamp(history.latest_observed_at)}
              </p>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-slate-500">
            No historical observations logged yet for this item. Current live shop quotes appear below.
          </p>
        )}
      </div>

      {/* Quick Price Alert Trigger */}
      <form
        onSubmit={handleSaveAlert}
        className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex items-center gap-1.5 text-emerald-900 font-semibold">
          <BellPlus className="w-4 h-4 text-emerald-700" />
          <span>Notify me if price drops to (KES):</span>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            min="1"
            step="1"
            value={alertTargetKes}
            onChange={(e) => setAlertTargetKes(e.target.value)}
            placeholder="Target KES"
            className="w-24 rounded-md border border-emerald-300 bg-white px-2 py-1 text-xs font-mono"
          />
          <button
            type="submit"
            disabled={savingAlert || !alertTargetKes}
            className="px-3 py-1 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white font-semibold disabled:opacity-50"
          >
            {savingAlert ? 'Saving...' : 'Set Alert'}
          </button>
        </div>
        {alertSavedMsg && (
          <p className="w-full text-[11px] font-semibold text-emerald-800 flex items-center gap-1">
            <Check className="w-3.5 h-3.5" />
            {alertSavedMsg}
          </p>
        )}
      </form>

      {/* Organic Offers with Freshness + Availability + Last-Updated Stamps */}
      {offers.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-800">
              Organic Price Comparison ({offers.length})
            </span>
            <span className="text-[10px] text-slate-500 flex items-center gap-1">
              <ShieldCheck className="w-3 h-3 text-emerald-700" />
              Uninfluenced by ads
            </span>
          </div>
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {offers.slice(0, 6).map((offer, idx) => (
              <div
                key={offer.id}
                className="p-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50"
              >
                <div className="min-w-0 space-y-1 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-900 text-white">
                      #{idx + 1}
                    </span>
                    <Store className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className="font-semibold text-slate-900 truncate">{offer.shop_name}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${availabilityBadgeStyle(
                        offer.availability_status
                      )}`}
                    >
                      {offer.availability_label}
                    </span>
                    {offer.is_sponsored && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold">
                        Sponsored
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-slate-500">
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-medium ${freshnessBadgeStyle(
                        offer.freshness.tier
                      )}`}
                    >
                      <Clock className="w-2.5 h-2.5" />
                      {offer.freshness.freshness_label} · {(offer.freshness.score_bps / 100).toFixed(0)}%
                    </span>
                    <span>Updated: {formatStamp(offer.last_updated_at)}</span>
                  </div>
                </div>

                <div className="text-right font-mono tabular-nums shrink-0">
                  <p className="text-sm font-bold text-slate-900">
                    {formatMinorKes(offer.effective_price_minor)}
                  </p>
                  {offer.freshness.penalty_bps > 0 && (
                    <p className="text-[10px] text-orange-700">
                      Freshness adj: {formatMinorKes(offer.freshness.freshness_adjusted_price_minor)}
                    </p>
                  )}
                  {onSelectOffer && offer.availability_status !== 'OUT_OF_STOCK' && (
                    <button
                      type="button"
                      onClick={() => onSelectOffer(offer)}
                      className="mt-1 text-[11px] font-sans font-semibold text-emerald-700 hover:underline"
                    >
                      Select
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Substitutions */}
      {substitutes.length > 0 && (
        <div className="space-y-2">
          <p className="font-bold text-slate-800">
            Smart Substitution Suggestions ({substitutes.length})
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {substitutes.slice(0, 4).map((sub: SubstituteSuggestion) => (
              <div
                key={sub.substitute_canonical_id}
                className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-slate-900 line-clamp-1">{sub.standard_name}</p>
                  <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px] font-bold text-slate-700 shrink-0">
                    {Math.round(sub.similarity_bps / 100)}% match
                  </span>
                </div>
                <p className="text-[10.5px] text-slate-600 line-clamp-1">{sub.reason}</p>
                {sub.best_offer && (
                  <div className="flex items-center justify-between text-[11px] pt-0.5">
                    <span className="text-slate-600 truncate">{sub.best_offer.shop_name}</span>
                    <span className="font-mono font-bold text-slate-900">
                      {formatMinorKes(sub.unit_normalized_price_minor ?? sub.best_offer.effective_price_minor)}
                      {sub.estimated_savings_minor && sub.estimated_savings_minor > 0 && (
                        <span className="ml-1 text-emerald-700">
                          (-{formatMinorKes(sub.estimated_savings_minor)})
                        </span>
                      )}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Isolated Sponsored Placements */}
      {sponsored_placements.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-600 text-white text-[10px] font-bold">
              <Sparkles className="w-3 h-3" />
              Sponsored
            </span>
            <span className="text-[10px] text-amber-900">
              Sponsored placements do not affect organic ranking
            </span>
          </div>
          {sponsored_placements.slice(0, 2).map((sp) => (
            <div
              key={sp.id}
              className="flex items-center justify-between gap-2 text-[11px] bg-white rounded border border-amber-200 px-2.5 py-1.5"
            >
              <span className="font-semibold text-slate-900 truncate">
                {sp.title} · <span className="text-slate-600">{sp.sponsor_name}</span>
              </span>
              {(sp.promo_price_minor || sp.price_minor) && (
                <span className="font-mono font-bold text-amber-900 shrink-0">
                  {formatMinorKes(sp.promo_price_minor || sp.price_minor || 0)}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
