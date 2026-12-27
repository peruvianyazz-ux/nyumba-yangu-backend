import { MazeSelect } from '../MazeSelect.tsx';
import React, { useEffect, useState } from 'react';
import { CheckCircle2, Receipt, Wallet, X } from 'lucide-react';
import type { PersonalWallet } from '../../shared/personalFinance/types.ts';
import {
  computeLineTotalMinor,
  kesToMinorInt,
  minorIntToKes,
} from '../../shared/planner/engine.ts';
import type {
  HouseholdProjectPlan,
  HouseholdProjectPlanItem,
  RecordPlanPurchasePayload,
} from '../../shared/planner/types.ts';
import { formatKes, todayIsoDate } from '../../shared/summaryCore.ts';

interface PlanPurchaseReconcileModalProps {
  open: boolean;
  plan: HouseholdProjectPlan | null;
  items: HouseholdProjectPlanItem[];
  preselectedItemIds?: string[];
  wallets: PersonalWallet[];
  saving?: boolean;
  onClose: () => void;
  onSubmit: (payload: RecordPlanPurchasePayload) => Promise<void>;
}

interface DraftRow {
  selected: boolean;
  quantity: string;
  actualPriceKes: string;
  vendor: string;
}

export const PlanPurchaseReconcileModal: React.FC<PlanPurchaseReconcileModalProps> = ({
  open,
  plan,
  items,
  preselectedItemIds,
  wallets,
  saving = false,
  onClose,
  onSubmit,
}) => {
  const [walletId, setWalletId] = useState('');
  const [txDate, setTxDate] = useState(todayIsoDate());
  const [merchantOverride, setMerchantOverride] = useState('');
  const [transportActualKes, setTransportActualKes] = useState('0');
  const [notes, setNotes] = useState('');
  const [reconcileBudget, setReconcileBudget] = useState(true);
  const [rows, setRows] = useState<Record<string, DraftRow>>({});
  const [error, setError] = useState('');

  const buyableItems = items.filter(
    (it) => it.purchase_status !== 'purchased' && it.purchase_status !== 'skipped'
  );

  useEffect(() => {
    if (!open || !plan) return;
    setWalletId(plan.linked_wallet_id || wallets[0]?.id || '');
    setTxDate(todayIsoDate());
    setMerchantOverride('');
    setTransportActualKes(
      String(
        minorIntToKes(
          plan.transport_actual_minor > 0 ? plan.transport_actual_minor : plan.transport_est_minor
        )
      )
    );
    setNotes('');
    setReconcileBudget(Boolean(plan.auto_reconcile_budget));
    setError('');

    const preSet = new Set(preselectedItemIds || []);
    const nextRows: Record<string, DraftRow> = {};
    for (const it of buyableItems) {
      const unitKes = minorIntToKes(
        it.actual_unit_price_minor !== null && it.actual_unit_price_minor !== undefined
          ? it.actual_unit_price_minor
          : it.est_unit_price_minor
      );
      nextRows[it.id] = {
        selected: preSet.size > 0 ? preSet.has(it.id) : true,
        quantity: String(it.quantity),
        actualPriceKes: String(unitKes),
        vendor: it.preferred_vendor || '',
      };
    }
    setRows(nextRows);
  }, [open, plan?.id, preselectedItemIds?.join(',')]);

  if (!open || !plan) return null;

  const selectedItems = buyableItems.filter((it) => rows[it.id]?.selected);
  const itemsSubtotalMinor = selectedItems.reduce((sum, it) => {
    const r = rows[it.id];
    const qty = Math.max(0.001, Number(r?.quantity || it.quantity || 1));
    const unitMinor = kesToMinorInt(Number(r?.actualPriceKes || 0));
    return sum + computeLineTotalMinor(qty, unitMinor);
  }, 0);

  const nextTransportMinor = kesToMinorInt(Number(transportActualKes || 0));
  const transportDeltaMinor = Math.max(0, nextTransportMinor - (plan.transport_actual_minor || 0));
  const totalPostingMinor = itemsSubtotalMinor + transportDeltaMinor;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!walletId) {
      setError('Select a payment wallet to reconcile against your ledger.');
      return;
    }
    if (selectedItems.length === 0 && transportDeltaMinor === 0) {
      setError('Select at least one item or enter transport spend.');
      return;
    }

    const payload: RecordPlanPurchasePayload = {
      household_id: plan.household_id,
      wallet_id: walletId,
      tx_date: txDate || todayIsoDate(),
      merchant_override: merchantOverride.trim() || null,
      notes: notes.trim() || null,
      transport_actual_minor: nextTransportMinor,
      reconcile_shared_budget: reconcileBudget,
      items: selectedItems.map((it) => {
        const r = rows[it.id];
        return {
          item_id: it.id,
          quantity: Math.max(0.001, Number(r?.quantity || it.quantity || 1)),
          actual_unit_price_minor: kesToMinorInt(Number(r?.actualPriceKes || 0)),
          preferred_vendor: r?.vendor.trim() || null,
          mark_status: 'purchased',
        };
      }),
    };

    try {
      await onSubmit(payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reconcile purchase.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F5132]">
              Expense Ledger Reconciliation
            </p>
            <h3 className="text-base font-bold text-slate-900">
              Record Purchases · {plan.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                <Wallet className="w-3.5 h-3.5 inline mr-1 text-slate-500" />
                Payment Wallet
              </label>
              <MazeSelect
                value={walletId}
                onChange={(e) => setWalletId(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 bg-white"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({formatKes(minorIntToKes(w.current_balance_minor))})
                  </option>
                ))}
              </MazeSelect>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Purchase Date
              </label>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Default Store / Vendor
              </label>
              <input
                type="text"
                value={merchantOverride}
                onChange={(e) => setMerchantOverride(e.target.value)}
                placeholder="e.g., Naivas Westlands"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Checklist Items ({selectedItems.length} selected)</span>
              <span className="text-[11px] font-normal text-slate-500">
                Category: {plan.budget_category}
              </span>
            </div>
            {buyableItems.length === 0 ? (
              <p className="p-4 text-xs text-slate-500">
                All active items in this plan are already purchased. You can still update transport actuals below.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {buyableItems.map((it) => {
                  const r = rows[it.id] || {
                    selected: false,
                    quantity: String(it.quantity),
                    actualPriceKes: String(minorIntToKes(it.est_unit_price_minor)),
                    vendor: it.preferred_vendor || '',
                  };
                  return (
                    <div
                      key={it.id}
                      className={`p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center ${
                        r.selected ? 'bg-white' : 'bg-slate-50/70 opacity-70'
                      }`}
                    >
                      <label className="sm:col-span-4 flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={r.selected}
                          onChange={(e) =>
                            setRows((prev) => ({
                              ...prev,
                              [it.id]: { ...r, selected: e.target.checked },
                            }))
                          }
                          className="rounded border-slate-300 text-[#0F5132]"
                        />
                        <span className="truncate">{it.product_name}</span>
                      </label>
                      <div className="sm:col-span-2">
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={r.quantity}
                          disabled={!r.selected}
                          onChange={(e) =>
                            setRows((prev) => ({
                              ...prev,
                              [it.id]: { ...r, quantity: e.target.value },
                            }))
                          }
                          className="w-full px-2 py-1.5 rounded border border-slate-300 text-xs font-mono tabular-nums"
                          title="Quantity"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={r.actualPriceKes}
                          disabled={!r.selected}
                          onChange={(e) =>
                            setRows((prev) => ({
                              ...prev,
                              [it.id]: { ...r, actualPriceKes: e.target.value },
                            }))
                          }
                          className="w-full px-2 py-1.5 rounded border border-slate-300 text-xs font-mono tabular-nums"
                          placeholder="Actual unit KES"
                          title="Actual Unit Price (KES)"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <input
                          type="text"
                          value={r.vendor}
                          disabled={!r.selected}
                          onChange={(e) =>
                            setRows((prev) => ({
                              ...prev,
                              [it.id]: { ...r, vendor: e.target.value },
                            }))
                          }
                          placeholder="Preferred vendor"
                          className="w-full px-2 py-1.5 rounded border border-slate-300 text-xs"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Actual Transport / Delivery (KES)
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={transportActualKes}
                onChange={(e) => setTransportActualKes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono tabular-nums"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Est: {formatKes(minorIntToKes(plan.transport_est_minor))} · Recorded so far:{' '}
                {formatKes(minorIntToKes(plan.transport_actual_minor))}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Ledger Memo / Receipt Note
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="M-Pesa ref or receipt note"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 mt-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reconcileBudget}
                  onChange={(e) => setReconcileBudget(e.target.checked)}
                  className="rounded border-slate-300 text-[#0F5132]"
                />
                Reconcile automatically to {plan.budget_category} budget
              </label>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-emerald-900">
              <Receipt className="w-4 h-4 text-[#0F5132]" />
              <span>
                Posts balanced GL entry &amp; expense ledger spend for{' '}
                <strong>{selectedItems.length}</strong> item(s)
              </span>
            </div>
            <span className="text-sm font-bold font-mono tabular-nums text-[#0F5132]">
              {formatKes(minorIntToKes(totalPostingMinor))}
            </span>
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
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3E26] text-white text-xs font-bold disabled:opacity-60"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {saving ? 'Posting to Ledger...' : 'Record & Reconcile to Ledger'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
