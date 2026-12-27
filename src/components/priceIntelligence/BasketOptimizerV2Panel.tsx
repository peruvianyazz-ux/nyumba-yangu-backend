import { MazeSelect } from '../MazeSelect.tsx';
import React, { useState } from 'react';
import {
  ArrowRight,
  Bus,
  Calculator,
  Check,
  Clock,
  Navigation,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { formatMinorKes, minorToKes } from '../../shared/priceIntelligence/engine.ts';
import type {
  BasketOptimizeResponseV2,
  BasketPlanOptionV2,
} from '../../shared/priceIntelligence/types.ts';
import type { TransportMode } from '../../shared/types.ts';

interface BasketOptimizerV2PanelProps {
  open: boolean;
  onClose: () => void;
  itemsCount: number;
  customItemsText: string;
  onChangeCustomItemsText: (text: string) => void;
  originLabel: string;
  transportMode: TransportMode;
  onChangeTransportMode: (mode: TransportMode) => void;
  loading: boolean;
  error: string;
  result: BasketOptimizeResponseV2 | null;
  onRunOptimize: () => void;
  onApplyOption?: (option: BasketPlanOptionV2) => void;
}

const TRANSPORT_MODES: Array<{ id: TransportMode; label: string }> = [
  { id: 'matatu', label: 'Matatu' },
  { id: 'boda', label: 'Boda Boda' },
  { id: 'tuktuk', label: 'TukTuk' },
  { id: 'personal_car', label: 'Car' },
  { id: 'walk', label: 'Walk' },
  { id: 'shuttle', label: 'Shuttle' },
];

export const BasketOptimizerV2Panel: React.FC<BasketOptimizerV2PanelProps> = ({
  open,
  onClose,
  itemsCount,
  customItemsText,
  onChangeCustomItemsText,
  originLabel,
  transportMode,
  onChangeTransportMode,
  loading,
  error,
  result,
  onRunOptimize,
  onApplyOption,
}) => {
  const [viewMode, setViewMode] = useState<'recommended' | 'single' | 'split'>('recommended');

  if (!open) return null;

  const displayedOptions: BasketPlanOptionV2[] = !result
    ? []
    : viewMode === 'single'
      ? result.single_shop_options
      : viewMode === 'split'
        ? result.split_options
        : result.recommended_options;

  const j = result?.justification;
  const verdictBannerClass =
    j?.verdict === 'SPLIT_RECOMMENDED'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
      : j?.verdict === 'SINGLE_SHOP_BETTER'
        ? 'border-sky-300 bg-sky-50 text-sky-950'
        : j?.verdict === 'MARGINAL_TIE'
          ? 'border-amber-300 bg-amber-50 text-amber-950'
          : 'border-slate-200 bg-slate-50 text-slate-900';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Basket Optimiser v2"
    >
      <div className="w-full max-w-3xl bg-[#FFFFFF] rounded-xl border border-[#E5E7EB] flex flex-col max-h-[92vh] overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-base font-bold text-[#111827] flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-[#0F5132]" />
              Basket Optimiser v2
            </h3>
            <p className="text-xs text-[#6B7280]">
              Compares Single-Shop vs 2-Store Split baskets using live stock, substitutes, price freshness &amp; corridor transit fares.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close basket optimizer"
            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-[#F6F6F4]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1 min-h-0">
          {/* Controls */}
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-semibold text-[#111827]">
                Shopping List Items ({itemsCount} item{itemsCount === 1 ? '' : 's'})
              </label>
              <span className="text-[11px] text-[#6B7280]">
                Leave blank for active Trip/Planner items, or type items (e.g. Sugar 2kg x 2)
              </span>
            </div>

            <textarea
              rows={2}
              value={customItemsText}
              onChange={(e) => onChangeCustomItemsText(e.target.value)}
              placeholder="Optional override: Cooking Oil 2L, Sugar 2kg x 2, Fresh Milk 500ml"
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] px-3 py-2 text-xs"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[#6B7280] flex items-center gap-1">
                  <Navigation className="w-3 h-3 text-[#0F5132]" />
                  {originLabel}
                </span>
                <div className="flex items-center gap-1.5">
                  <Bus className="w-3.5 h-3.5 text-[#64748B]" />
                  <MazeSelect
                    value={transportMode}
                    onChange={(e) => onChangeTransportMode(e.target.value as TransportMode)}
                    aria-label="Transport mode for fare calculation"
                    className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800"
                  >
                    {TRANSPORT_MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={onRunOptimize}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold disabled:opacity-50"
              >
                {loading ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Calculator className="w-3.5 h-3.5" />
                )}
                {loading ? 'Optimizing...' : 'Compare Single vs Split'}
              </button>
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-[#FED7AA] bg-[#FFF7ED] px-3 py-2 text-[#C2410C] font-medium">
              {error}
            </p>
          )}

          {/* Extra Trip Justification Verdict */}
          {result && j && result.recommended_options.length > 0 && (
            <div className={`rounded-xl border p-4 space-y-2.5 ${verdictBannerClass}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold tracking-wide uppercase">
                    {j.verdict.replace(/_/g, ' ')}
                  </span>
                  <h4 className="text-sm font-bold">{j.headline}</h4>
                </div>
                <span className="text-[10.5px] font-semibold flex items-center gap-1 opacity-80">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Organic rankings only
                </span>
              </div>

              <p className="text-xs leading-relaxed">{j.explanation}</p>

              {j.best_single_shop && j.best_split_basket && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono tabular-nums">
                  <div className="rounded-lg bg-white/80 border border-black/10 p-2">
                    <p className="text-[10px] font-sans opacity-75">Goods Saving</p>
                    <p className="font-bold text-sm">
                      {j.gross_goods_savings_minor >= 0 ? '+' : '-'}
                      {formatMinorKes(Math.abs(j.gross_goods_savings_minor))}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white/80 border border-black/10 p-2">
                    <p className="text-[10px] font-sans opacity-75">Extra Fare</p>
                    <p className="font-bold text-sm text-rose-700">
                      -{formatMinorKes(j.extra_transport_cost_minor)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white/80 border border-black/10 p-2">
                    <p className="text-[10px] font-sans opacity-75">Net After Fare</p>
                    <p
                      className={`font-bold text-sm ${
                        j.net_savings_minor > 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {j.net_savings_minor >= 0 ? '+' : '-'}
                      {formatMinorKes(Math.abs(j.net_savings_minor))}
                    </p>
                  </div>
                  <div className="rounded-lg bg-white/80 border border-black/10 p-2">
                    <p className="text-[10px] font-sans opacity-75">Extra Distance</p>
                    <p className="font-bold text-sm">+{j.extra_distance_km.toFixed(1)} km</p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Filter Tabs */}
          {result && (result.single_shop_options.length > 0 || result.split_options.length > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200 gap-1">
                <button
                  type="button"
                  onClick={() => setViewMode('recommended')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold ${
                    viewMode === 'recommended' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-600'
                  }`}
                >
                  Recommended ({result.recommended_options.length})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('single')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold ${
                    viewMode === 'single' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-600'
                  }`}
                >
                  Single-Shop ({result.single_shop_options.length})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('split')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold ${
                    viewMode === 'split' ? 'bg-white shadow-xs text-slate-900' : 'text-slate-600'
                  }`}
                >
                  Split Baskets ({result.split_options.length})
                </button>
              </div>
              <span className="text-[11px] text-slate-500">
                Mode: {result.transport_mode.replace('_', ' ')}
              </span>
            </div>
          )}

          {result && displayedOptions.length === 0 && !error && (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-slate-500">
              No matching options found in this category. Try widening your location scope or enabling substitutes.
            </div>
          )}

          {/* Options List */}
          <div className="space-y-3">
            {displayedOptions.map((opt) => (
              <div
                key={`${opt.mode}_${opt.rank}_${opt.primary_business_id}_${opt.secondary_business_id || ''}`}
                className={`rounded-xl border p-4 space-y-3 ${
                  opt.rank === 1 && viewMode === 'recommended'
                    ? 'border-[#0F5132] bg-[#ECFDF5]/60'
                    : 'border-[#E5E7EB] bg-white'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-[#111827] text-white font-mono text-[10px] font-bold">
                        #{opt.rank}
                      </span>
                      <Store className="w-3.5 h-3.5 text-[#0F5132]" />
                      <span className="text-sm font-bold text-[#111827]">
                        {opt.mode === 'two_store_split' && opt.secondary_shop_name
                          ? `${opt.primary_shop_name} + ${opt.secondary_shop_name}`
                          : opt.primary_shop_name}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-800">
                        {opt.mode === 'two_store_split' ? '2-Store Split' : 'Single Shop'}
                      </span>
                      {opt.substituted_count > 0 && (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold">
                          {opt.substituted_count} substitute{opt.substituted_count === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#64748B] mt-0.5">
                      {opt.matched_count}/{opt.total_requested} items ({opt.coverage_pct}% coverage) ·
                      Avg Freshness: {(opt.avg_freshness_score_bps / 100).toFixed(0)}%
                    </p>
                  </div>

                  <div className="text-right font-mono tabular-nums">
                    <p className="text-base font-bold text-[#111827]">
                      {formatMinorKes(opt.total_with_transport_minor)}
                    </p>
                    <p className="text-[10.5px] text-[#64748B]">
                      {formatMinorKes(opt.goods_subtotal_minor)} goods +{' '}
                      {formatMinorKes(opt.transport_fare_minor)} fare
                    </p>
                  </div>
                </div>

                {/* Transit Legs */}
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                  <Bus className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  {opt.transport_legs.map((leg, i) => (
                    <span key={i} className="inline-flex items-center gap-1 text-slate-700">
                      <span className="font-medium">{leg.from_label}</span>
                      <ArrowRight className="w-3 h-3 text-slate-400" />
                      <span className="font-semibold">{leg.to_label}</span>
                      <span className="font-mono text-slate-600">
                        ({formatMinorKes(leg.fare_minor)}, {leg.distance_km.toFixed(1)}km)
                      </span>
                      {i < opt.transport_legs.length - 1 && (
                        <span className="text-slate-300 mx-1">|</span>
                      )}
                    </span>
                  ))}
                </div>

                {/* Lines */}
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                  {opt.lines.map((line, idx) => (
                    <div
                      key={`${line.matched_listing_id}_${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <strong className="font-mono text-slate-900">{line.qty}×</strong>
                          <span className="font-semibold text-slate-900 truncate">
                            {line.matched_product}
                          </span>
                          <span className="text-slate-500">@{line.shop_name}</span>
                          {line.is_substitute && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-semibold">
                              Substitute for {line.demand_product}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                          <span>{line.availability_label}</span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="w-2.5 h-2.5" />
                            {line.freshness.freshness_label}
                          </span>
                        </div>
                      </div>

                      <div className="text-right font-mono tabular-nums shrink-0">
                        <span className="font-bold text-slate-900">
                          {formatMinorKes(line.line_total_minor)}
                        </span>
                        <span className="block text-[10px] text-slate-500">
                          KES {minorToKes(line.unit_price_minor).toLocaleString('en-KE')}/{line.unit}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {opt.missing_items.length > 0 && (
                  <p className="text-[11px] text-[#C2410C]">
                    Not stocked in this plan: {opt.missing_items.join(', ')}
                  </p>
                )}

                {onApplyOption && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onApplyOption(opt)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#E85D04] hover:bg-[#C2410C] text-white text-xs font-bold"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Apply Option #{opt.rank} to Trip
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Strictly Isolated Sponsored Placements */}
          {result && result.sponsored_placements.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-600 text-white text-[10px] font-bold">
                  <Sparkles className="w-3 h-3" />
                  Sponsored Offers
                </span>
                <span className="text-[10.5px] text-amber-900">
                  {result.organic_ranking_guarantee}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {result.sponsored_placements.slice(0, 4).map((sp) => (
                  <div
                    key={sp.id}
                    className="rounded-lg border border-amber-200 bg-white p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold text-amber-800 uppercase">
                        {sp.sponsored_label}
                      </span>
                      <p className="text-xs font-semibold text-slate-900 truncate">{sp.title}</p>
                      <p className="text-[10.5px] text-slate-500 truncate">{sp.sponsor_name}</p>
                    </div>
                    {(sp.promo_price_minor || sp.price_minor) && (
                      <span className="font-mono font-bold text-slate-900 shrink-0">
                        {formatMinorKes(sp.promo_price_minor || sp.price_minor || 0)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
