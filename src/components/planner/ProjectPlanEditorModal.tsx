import { MazeSelect } from '../MazeSelect.tsx';
import React, { useState } from 'react';
import { Bus, Calendar, RefreshCw, Sparkles, X } from 'lucide-react';
import {
  KENYA_COUNTIES,
  townsForCounty,
  type ConsumerLocationPreference,
} from '../../shared/kenyaLocations.ts';
import { estimateKenyaCorridorFare } from '../../shared/kenyaTransportRoutes.ts';
import { periodYmFromDate } from '../../shared/erpAccounting.ts';
import { PERSONAL_FINANCE_EXPENSE_CATEGORIES } from '../../shared/personalFinance/engine.ts';
import type { PersonalWallet } from '../../shared/personalFinance/types.ts';
import {
  kesToMinorInt,
  minorIntToKes,
  PLAN_RECURRENCE_CADENCES,
  PROJECT_PLAN_TYPE_META,
  PROJECT_PLAN_TYPES,
} from '../../shared/planner/engine.ts';
import type {
  HouseholdProjectPlan,
  PlanRecurrenceCadence,
  ProjectPlanType,
  UpsertProjectPlanPayload,
} from '../../shared/planner/types.ts';
import { todayIsoDate } from '../../shared/summaryCore.ts';
import type { TransportMode } from '../../shared/types.ts';
import { LocationSearchSelect } from '../LocationSearchSelect.tsx';

interface ProjectPlanEditorModalProps {
  open: boolean;
  existing?: HouseholdProjectPlan | null;
  defaultPlanType?: ProjectPlanType;
  wallets: PersonalWallet[];
  consumerLocation?: ConsumerLocationPreference | null;
  saving?: boolean;
  onClose: () => void;
  onSave: (payload: UpsertProjectPlanPayload) => Promise<void>;
}

const CADENCE_LABELS: Record<PlanRecurrenceCadence, string> = {
  NONE: 'One-off project',
  WEEKLY: 'Every week',
  BIWEEKLY: 'Every 2 weeks',
  MONTHLY: 'Monthly',
  QUARTERLY: 'Quarterly',
  TERMLY: 'Every school term',
  YEARLY: 'Yearly',
};

export const ProjectPlanEditorModal: React.FC<ProjectPlanEditorModalProps> = ({
  open,
  existing = null,
  defaultPlanType = 'groceries',
  wallets,
  consumerLocation = null,
  saving = false,
  onClose,
  onSave,
}) => {
  const initialType: ProjectPlanType = existing?.plan_type || defaultPlanType;
  const initialMeta = PROJECT_PLAN_TYPE_META[initialType];
  const oCounty = existing?.origin_county || consumerLocation?.county || 'Nairobi';
  const oTown = existing?.origin_town || consumerLocation?.town || townsForCounty(oCounty)[0] || 'Nairobi CBD';
  const dCounty = existing?.destination_county || oCounty;
  const dTown = existing?.destination_town || townsForCounty(dCounty)[1] || townsForCounty(dCounty)[0] || '';
  const initialTargetDate = existing?.target_date || todayIsoDate();

  const [title, setTitle] = useState(existing?.title || '');
  const [planType, setPlanType] = useState<ProjectPlanType>(initialType);
  const [budgetLimitKes, setBudgetLimitKes] = useState(
    existing && existing.budget_limit_minor > 0
      ? String(minorIntToKes(existing.budget_limit_minor))
      : ''
  );
  const [budgetCategory, setBudgetCategory] = useState(
    existing?.budget_category || initialMeta.defaultBudgetCategory
  );
  const [targetDate, setTargetDate] = useState(initialTargetDate);
  const [budgetPeriodYm, setBudgetPeriodYm] = useState(
    existing?.budget_period_ym || periodYmFromDate(initialTargetDate)
  );
  const [autoReconcile, setAutoReconcile] = useState(
    existing ? Boolean(existing.auto_reconcile_budget) : true
  );
  const [linkedWalletId, setLinkedWalletId] = useState(
    existing?.linked_wallet_id || wallets[0]?.id || ''
  );
  const [recurrenceCadence, setRecurrenceCadence] = useState<PlanRecurrenceCadence>(
    existing?.recurrence_cadence || initialMeta.defaultCadence
  );
  const [originCounty, setOriginCounty] = useState(oCounty);
  const [originTown, setOriginTown] = useState(oTown);
  const [destinationCounty, setDestinationCounty] = useState(dCounty);
  const [destinationTown, setDestinationTown] = useState(dTown);
  const [transportMode, setTransportMode] = useState<TransportMode>(
    existing?.transport_mode || 'matatu'
  );
  const [roundTrip, setRoundTrip] = useState(existing ? Boolean(existing.round_trip) : true);
  const [transportEstKes, setTransportEstKes] = useState(
    existing ? String(minorIntToKes(existing.transport_est_minor)) : '100'
  );
  const [notes, setNotes] = useState(existing?.notes || '');
  const [includeStarterItems, setIncludeStarterItems] = useState(!existing);
  const [error, setError] = useState('');

  if (!open) return null;

  const handlePlanTypeChange = (nextType: ProjectPlanType) => {
    setPlanType(nextType);
    if (!existing) {
      const meta = PROJECT_PLAN_TYPE_META[nextType];
      setBudgetCategory(meta.defaultBudgetCategory);
      setRecurrenceCadence(meta.defaultCadence);
    }
  };

  const recalcTransportEstimate = (
    oC: string,
    oT: string,
    dC: string,
    dT: string,
    mode: TransportMode,
    isRoundTrip: boolean
  ) => {
    const est = estimateKenyaCorridorFare({
      originCounty: oC,
      originTown: oT,
      destinationCounty: dC,
      destinationTown: dT,
      mode,
    });
    const totalKes = isRoundTrip ? est.oneWayFareKes * 2 : est.oneWayFareKes;
    setTransportEstKes(String(Math.max(0, Math.round(totalKes))));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Enter a project plan title.');
      return;
    }

    const meta = PROJECT_PLAN_TYPE_META[planType];
    const payload: UpsertProjectPlanPayload = {
      ...(existing ? { id: existing.id } : {}),
      title: cleanTitle,
      plan_type: planType,
      budget_limit_minor: kesToMinorInt(Number(budgetLimitKes || 0)),
      transport_est_minor: kesToMinorInt(Number(transportEstKes || 0)),
      budget_category: budgetCategory,
      budget_period_ym: budgetPeriodYm || periodYmFromDate(targetDate),
      auto_reconcile_budget: autoReconcile,
      linked_wallet_id: linkedWalletId || null,
      target_date: targetDate,
      recurrence_cadence: recurrenceCadence,
      origin_county: originCounty,
      origin_town: originTown,
      destination_county: destinationCounty,
      destination_town: destinationTown,
      transport_mode: transportMode,
      round_trip: roundTrip,
      notes: notes.trim() || null,
      ...(!existing && includeStarterItems
        ? {
            starter_items: meta.starterItems.map((it) => ({
              product_name: it.product_name,
              category: it.category,
              quantity: it.quantity,
              unit: it.unit,
              est_unit_price_minor: kesToMinorInt(it.est_unit_price_kes),
            })),
          }
        : {}),
    };

    try {
      await onSave(payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save project plan.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#1F5FCF]">
              {existing ? 'Update Household Plan' : 'New Household Project Plan'}
            </p>
            <h3 className="text-base font-bold text-slate-900">
              {existing ? existing.title : 'Structured Household Budget & Shopping Plan'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">
              Project Type
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {PROJECT_PLAN_TYPES.map((t) => {
                const m = PROJECT_PLAN_TYPE_META[t];
                const active = planType === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handlePlanTypeChange(t)}
                    className={`text-left px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${
                      active
                        ? 'border-[#1F5FCF] bg-[#1F5FCF]/8 text-[#1F5FCF] shadow-xs'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <div className="truncate">{m.label}</div>
                    <div className="text-[10px] font-normal text-slate-500 truncate mt-0.5">
                      {m.defaultBudgetCategory}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Plan Title
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={`e.g., ${PROJECT_PLAN_TYPE_META[planType].label} — ${budgetPeriodYm}`}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/30 focus:border-[#1F5FCF]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Budget Limit (KES)
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={budgetLimitKes}
                onChange={(e) => setBudgetLimitKes(e.target.value)}
                placeholder="e.g., 18000"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/30 focus:border-[#1F5FCF]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Expense Ledger Category
              </label>
              <MazeSelect
                value={budgetCategory}
                onChange={(e) => setBudgetCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/30 focus:border-[#1F5FCF]"
              >
                {PERSONAL_FINANCE_EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </MazeSelect>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                <Calendar className="w-3.5 h-3.5 inline mr-1 text-slate-500" />
                Target Date
              </label>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => {
                  setTargetDate(e.target.value);
                  if (e.target.value) {
                    setBudgetPeriodYm(periodYmFromDate(e.target.value));
                  }
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/30 focus:border-[#1F5FCF]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                <RefreshCw className="w-3.5 h-3.5 inline mr-1 text-slate-500" />
                Recurring Schedule
              </label>
              <MazeSelect
                value={recurrenceCadence}
                onChange={(e) => setRecurrenceCadence(e.target.value as PlanRecurrenceCadence)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/30 focus:border-[#1F5FCF]"
              >
                {PLAN_RECURRENCE_CADENCES.map((c) => (
                  <option key={c} value={c}>
                    {CADENCE_LABELS[c]}
                  </option>
                ))}
              </MazeSelect>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Default Payment Wallet
              </label>
              <MazeSelect
                value={linkedWalletId}
                onChange={(e) => setLinkedWalletId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/30 focus:border-[#1F5FCF]"
              >
                <option value="">Choose when recording purchase</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.wallet_type.toUpperCase()})
                  </option>
                ))}
              </MazeSelect>
            </div>

            <div className="flex items-center pt-5">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoReconcile}
                  onChange={(e) => setAutoReconcile(e.target.checked)}
                  className="rounded border-slate-300 text-[#1F5FCF] focus:ring-[#1F5FCF]"
                />
                Auto-sync limit &amp; purchases to Expense Ledger budget
              </label>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
                <Bus className="w-4 h-4 text-[#1F5FCF]" />
                Transport &amp; Delivery Estimate
              </span>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={roundTrip}
                  onChange={(e) => {
                    setRoundTrip(e.target.checked);
                    recalcTransportEstimate(
                      originCounty,
                      originTown,
                      destinationCounty,
                      destinationTown,
                      transportMode,
                      e.target.checked
                    );
                  }}
                  className="rounded border-slate-300 text-[#1F5FCF]"
                />
                Round trip
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Origin County
                </label>
                <MazeSelect
                  value={originCounty}
                  onChange={(e) => {
                    const val = e.target.value;
                    const nextTown = townsForCounty(val)[0] || '';
                    setOriginCounty(val);
                    setOriginTown(nextTown);
                    recalcTransportEstimate(
                      val,
                      nextTown,
                      destinationCounty,
                      destinationTown,
                      transportMode,
                      roundTrip
                    );
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 bg-white"
                >
                  {KENYA_COUNTIES.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Origin Town / Estate
                </label>
                <LocationSearchSelect
                  value={originTown}
                  county={originCounty}
                  size="compact"
                  allowCustom
                  onChange={(val, matchedCounty) => {
                    const nextCounty = matchedCounty || originCounty;
                    setOriginCounty(nextCounty);
                    setOriginTown(val);
                    recalcTransportEstimate(
                      nextCounty,
                      val,
                      destinationCounty,
                      destinationTown,
                      transportMode,
                      roundTrip
                    );
                  }}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Destination County
                </label>
                <MazeSelect
                  value={destinationCounty}
                  onChange={(e) => {
                    const val = e.target.value;
                    const nextTown = townsForCounty(val)[0] || '';
                    setDestinationCounty(val);
                    setDestinationTown(nextTown);
                    recalcTransportEstimate(
                      originCounty,
                      originTown,
                      val,
                      nextTown,
                      transportMode,
                      roundTrip
                    );
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 bg-white"
                >
                  {KENYA_COUNTIES.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Destination Town / Market
                </label>
                <LocationSearchSelect
                  value={destinationTown}
                  county={destinationCounty}
                  size="compact"
                  allowCustom
                  onChange={(val, matchedCounty) => {
                    const nextCounty = matchedCounty || destinationCounty;
                    setDestinationCounty(nextCounty);
                    setDestinationTown(val);
                    recalcTransportEstimate(
                      originCounty,
                      originTown,
                      nextCounty,
                      val,
                      transportMode,
                      roundTrip
                    );
                  }}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Transport Mode
                </label>
                <MazeSelect
                  value={transportMode}
                  onChange={(e) => {
                    const nextMode = e.target.value as TransportMode;
                    setTransportMode(nextMode);
                    recalcTransportEstimate(
                      originCounty,
                      originTown,
                      destinationCounty,
                      destinationTown,
                      nextMode,
                      roundTrip
                    );
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 bg-white"
                >
                  <option value="walk">Walking (KES 0)</option>
                  <option value="bodaboda">Boda Boda</option>
                  <option value="matatu">Matatu / PSV</option>
                  <option value="bus">Intercity Coach / Bus</option>
                  <option value="sgr">SGR Train</option>
                  <option value="taxi">Cab / Ride-hail</option>
                  <option value="car">Own Car / Pickup Fuel</option>
                </MazeSelect>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Estimated Transport / Delivery (KES)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={transportEstKes}
                  onChange={(e) => setTransportEstKes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono tabular-nums text-slate-900 bg-white"
                />
              </div>
            </div>
          </div>

          {!existing && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-emerald-200 bg-emerald-50/70 cursor-pointer">
              <input
                type="checkbox"
                checked={includeStarterItems}
                onChange={(e) => setIncludeStarterItems(e.target.checked)}
                className="mt-0.5 rounded border-emerald-400 text-[#0F5132] focus:ring-[#0F5132]"
              />
              <span className="text-xs text-slate-800">
                <span className="font-semibold inline-flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-[#0F5132]" />
                  Pre-load starter checklist for {PROJECT_PLAN_TYPE_META[planType].label}
                </span>
                <span className="block text-[11px] text-slate-600 mt-0.5">
                  Adds {PROJECT_PLAN_TYPE_META[planType].starterItems.length} editable template items with baseline quantities &amp; estimates.
                </span>
              </span>
            </label>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Project Notes
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Store priorities, contractor instructions, school term notes, or checklist reminders..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1F5FCF]/30 focus:border-[#1F5FCF]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-[#1F5FCF] hover:bg-[#194EB0] text-white text-xs font-bold disabled:opacity-60 shadow-xs"
            >
              {saving ? 'Saving Plan...' : existing ? 'Save Changes' : 'Create Project Plan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
