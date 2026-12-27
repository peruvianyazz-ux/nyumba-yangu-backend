import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bus,
  CheckCircle2,
  ClipboardList,
  FolderKanban,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  ShoppingBag,
  Trash2,
  Wallet,
} from 'lucide-react';
import type { ConsumerLocationPreference } from '../../shared/kenyaLocations.ts';
import {
  buildClientPurchaseRecordFromPlanItem,
  computeProjectPlanRollup,
  kesToMinorInt,
  minorIntToKes,
  PLAN_ITEM_STATUSES,
  PROJECT_PLAN_TYPE_META,
  PROJECT_PLAN_TYPES,
  resolveEffectivePlannerPolicy,
} from '../../shared/planner/engine.ts';
import type {
  HouseholdProjectPlan,
  HouseholdProjectPlanItem,
  HouseholdProjectPlansWorkspaceSnapshot,
  PlanItemPurchaseStatus,
  ProjectPlanRollup,
  ProjectPlanType,
  RecordPlanPurchasePayload,
  UpsertProjectPlanPayload,
} from '../../shared/planner/types.ts';
import { formatDisplayDate, formatKes, formatQty } from '../../shared/summaryCore.ts';
import { UNITS } from '../../shared/syncCore.ts';
import type { HouseholdData, VendorListing } from '../../shared/types.ts';
import {
  deleteOrArchiveProjectPlan,
  deleteProjectPlanItem,
  fetchHouseholdProjectPlans,
  generateNextRecurringPlanCycle,
  recordProjectPlanPurchases,
  upsertHouseholdProjectPlan,
  upsertProjectPlanItems,
} from '../../lib/plannerApi.ts';
import { PlanPurchaseReconcileModal } from './PlanPurchaseReconcileModal.tsx';
import { ProjectPlanEditorModal } from './ProjectPlanEditorModal.tsx';

interface HouseholdProjectPlansWorkspaceProps {
  uid: string;
  username: string;
  token?: string | null;
  readOnly?: boolean;
  vendorListings?: VendorListing[];
  consumerLocation?: ConsumerLocationPreference | null;
  onUpdateData: (updater: (prev: HouseholdData) => HouseholdData) => void;
  onNotify?: (msg: string) => void;
}

const ITEM_STATUS_LABELS: Record<PlanItemPurchaseStatus, string> = {
  pending: 'Pending',
  shortlisted: 'Shortlisted',
  ordered: 'Ordered',
  purchased: 'Purchased',
  skipped: 'Skipped',
};

const ITEM_STATUS_CLASSES: Record<PlanItemPurchaseStatus, string> = {
  pending: 'bg-slate-100 text-slate-700 border-slate-200',
  shortlisted: 'bg-sky-50 text-sky-700 border-sky-200',
  ordered: 'bg-amber-50 text-amber-800 border-amber-200',
  purchased: 'bg-emerald-50 text-[#0F5132] border-emerald-200',
  skipped: 'bg-slate-100 text-slate-400 border-slate-200 line-through',
};

export const HouseholdProjectPlansWorkspace: React.FC<
  HouseholdProjectPlansWorkspaceProps
> = ({
  uid,
  username,
  token = null,
  readOnly = false,
  vendorListings = [],
  consumerLocation = null,
  onUpdateData,
  onNotify,
}) => {
  const [snapshot, setSnapshot] =
    useState<HouseholdProjectPlansWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [typeFilter, setTypeFilter] = useState<ProjectPlanType | 'all'>('all');
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);

  const [editorState, setEditorState] = useState<{
    open: boolean;
    existing: HouseholdProjectPlan | null;
  }>({ open: false, existing: null });

  const [reconcileState, setReconcileState] = useState<{
    open: boolean;
    preselectedIds: string[];
  }>({ open: false, preselectedIds: [] });

  const [newItemDraft, setNewItemDraft] = useState({
    product_name: '',
    quantity: '1',
    unit: 'unit(s)',
    est_price_kes: '',
    preferred_vendor: '',
    notes: '',
  });

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editItemDraft, setEditItemDraft] = useState({
    product_name: '',
    quantity: '1',
    unit: 'unit(s)',
    est_price_kes: '',
    actual_price_kes: '',
    preferred_vendor: '',
    purchase_status: 'pending' as PlanItemPurchaseStatus,
    notes: '',
  });

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchHouseholdProjectPlans({
        token,
        uid: uid || username,
        username,
      });
      setSnapshot(res.snapshot);
      setSelectedPlanId((prev) => {
        if (prev && res.snapshot.plans.some((p) => p.id === prev)) return prev;
        return res.snapshot.plans[0]?.id || null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load project plans.');
    } finally {
      setLoading(false);
    }
  }, [token, uid, username]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const policy = useMemo(
    () => resolveEffectivePlannerPolicy(snapshot?.effective_rules || []),
    [snapshot?.effective_rules]
  );

  const itemsByPlan = useMemo(() => {
    const map = new Map<string, HouseholdProjectPlanItem[]>();
    for (const it of snapshot?.items || []) {
      const list = map.get(it.plan_id) || [];
      list.push(it);
      map.set(it.plan_id, list);
    }
    return map;
  }, [snapshot?.items]);

  const rollupsByPlan = useMemo(() => {
    const map = new Map<string, ProjectPlanRollup>();
    for (const plan of snapshot?.plans || []) {
      map.set(
        plan.id,
        computeProjectPlanRollup({
          plan,
          items: itemsByPlan.get(plan.id) || [],
          sharedBudgets: snapshot?.shared_budgets || [],
          transactions: snapshot?.transactions || [],
          policy,
        })
      );
    }
    return map;
  }, [snapshot, itemsByPlan, policy]);

  const visiblePlans = useMemo(() => {
    const all = snapshot?.plans || [];
    if (typeFilter === 'all') return all;
    return all.filter((p) => p.plan_type === typeFilter);
  }, [snapshot?.plans, typeFilter]);

  const activePlan = useMemo(() => {
    if (!visiblePlans.length) return null;
    return (
      visiblePlans.find((p) => p.id === selectedPlanId) ||
      visiblePlans[0] ||
      null
    );
  }, [visiblePlans, selectedPlanId]);

  const activeItems = useMemo(
    () => (activePlan ? itemsByPlan.get(activePlan.id) || [] : []),
    [activePlan, itemsByPlan]
  );

  const activeRollup = activePlan ? rollupsByPlan.get(activePlan.id) || null : null;

  const activePlanTxs = useMemo(
    () =>
      activePlan
        ? (snapshot?.transactions || []).filter((t) => t.project_plan_id === activePlan.id)
        : [],
    [activePlan, snapshot?.transactions]
  );

  const vendorSuggestions = useMemo(() => {
    const names = new Set<string>();
    for (const v of vendorListings) {
      if (v.shop_name) names.add(v.shop_name);
    }
    return [...names].slice(0, 60);
  }, [vendorListings]);

  const workspaceTotals = useMemo(() => {
    let totalBudgetMinor = 0;
    let totalEstimatedMinor = 0;
    let totalActualMinor = 0;
    let totalLedgerMinor = 0;
    let totalItems = 0;
    let totalPurchased = 0;
    for (const p of snapshot?.plans || []) {
      const r = rollupsByPlan.get(p.id);
      if (!r) continue;
      totalBudgetMinor += r.budget_limit_minor;
      totalEstimatedMinor += r.estimated_total_minor;
      totalActualMinor += r.actual_total_minor;
      totalLedgerMinor += r.ledger_reconciled_minor;
      totalItems += r.active_item_count;
      totalPurchased += r.purchased_count;
    }
    return {
      planCount: snapshot?.plans.length || 0,
      totalBudgetMinor,
      totalEstimatedMinor,
      totalActualMinor,
      totalLedgerMinor,
      completionPct: totalItems > 0 ? Math.round((totalPurchased * 100) / totalItems) : 0,
    };
  }, [snapshot?.plans, rollupsByPlan]);

  const handleSavePlan = async (payload: UpsertProjectPlanPayload) => {
    setSaving(true);
    try {
      const res = await upsertHouseholdProjectPlan({
        token,
        uid: uid || username,
        username,
        payload: {
          ...payload,
          household_id: snapshot?.household.id,
        },
      });
      await loadWorkspace();
      setSelectedPlanId(res.plan.id);
      onNotify?.(
        res.shared_budget
          ? `Saved "${res.plan.title}" and synced ${res.plan.budget_category} budget.`
          : `Saved "${res.plan.title}".`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePlan = async (plan: HouseholdProjectPlan) => {
    if (readOnly) return;
    setSaving(true);
    try {
      const res = await deleteOrArchiveProjectPlan({
        token,
        uid: uid || username,
        username,
        householdId: snapshot?.household.id,
        planId: plan.id,
      });
      await loadWorkspace();
      onNotify?.(res.archived ? `Archived "${plan.title}" (ledger entries preserved).` : `Deleted "${plan.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove plan.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePlan || readOnly) return;
    const cleanName = newItemDraft.product_name.trim();
    if (!cleanName) return;
    setSaving(true);
    setError('');
    try {
      await upsertProjectPlanItems({
        token,
        uid: uid || username,
        username,
        householdId: snapshot?.household.id,
        planId: activePlan.id,
        items: [
          {
            product_name: cleanName,
            quantity: Math.max(0.01, Number(newItemDraft.quantity || 1)),
            unit: newItemDraft.unit || 'unit(s)',
            est_unit_price_minor: kesToMinorInt(Number(newItemDraft.est_price_kes || 0)),
            preferred_vendor: newItemDraft.preferred_vendor.trim() || null,
            notes: newItemDraft.notes.trim() || null,
            purchase_status: 'pending',
          },
        ],
      });
      setNewItemDraft({
        product_name: '',
        quantity: '1',
        unit: 'unit(s)',
        est_price_kes: '',
        preferred_vendor: '',
        notes: '',
      });
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add item.');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatusChange = async (
    item: HouseholdProjectPlanItem,
    nextStatus: PlanItemPurchaseStatus
  ) => {
    if (!activePlan || readOnly) return;
    setSaving(true);
    try {
      await upsertProjectPlanItems({
        token,
        uid: uid || username,
        username,
        householdId: snapshot?.household.id,
        planId: activePlan.id,
        items: [
          {
            id: item.id,
            product_name: item.product_name,
            quantity: item.quantity,
            unit: item.unit,
            est_unit_price_minor: item.est_unit_price_minor,
            actual_unit_price_minor: item.actual_unit_price_minor,
            preferred_vendor: item.preferred_vendor,
            purchase_status: nextStatus,
            notes: item.notes,
          },
        ],
      });
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update item status.');
    } finally {
      setSaving(false);
    }
  };

  const startEditingItem = (item: HouseholdProjectPlanItem) => {
    setEditingItemId(item.id);
    setEditItemDraft({
      product_name: item.product_name,
      quantity: String(item.quantity),
      unit: item.unit,
      est_price_kes: String(minorIntToKes(item.est_unit_price_minor)),
      actual_price_kes:
        item.actual_unit_price_minor !== null && item.actual_unit_price_minor !== undefined
          ? String(minorIntToKes(item.actual_unit_price_minor))
          : '',
      preferred_vendor: item.preferred_vendor || '',
      purchase_status: item.purchase_status,
      notes: item.notes || '',
    });
  };

  const saveEditedItem = async (itemId: string) => {
    if (!activePlan) return;
    setSaving(true);
    try {
      await upsertProjectPlanItems({
        token,
        uid: uid || username,
        username,
        householdId: snapshot?.household.id,
        planId: activePlan.id,
        items: [
          {
            id: itemId,
            product_name: editItemDraft.product_name.trim() || 'Item',
            quantity: Math.max(0.01, Number(editItemDraft.quantity || 1)),
            unit: editItemDraft.unit || 'unit(s)',
            est_unit_price_minor: kesToMinorInt(Number(editItemDraft.est_price_kes || 0)),
            actual_unit_price_minor:
              editItemDraft.actual_price_kes.trim() === ''
                ? null
                : kesToMinorInt(Number(editItemDraft.actual_price_kes)),
            preferred_vendor: editItemDraft.preferred_vendor.trim() || null,
            purchase_status: editItemDraft.purchase_status,
            notes: editItemDraft.notes.trim() || null,
          },
        ],
      });
      setEditingItemId(null);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update item.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (item: HouseholdProjectPlanItem) => {
    if (!activePlan || readOnly) return;
    setSaving(true);
    try {
      await deleteProjectPlanItem({
        token,
        uid: uid || username,
        username,
        householdId: snapshot?.household.id,
        planId: activePlan.id,
        itemId: item.id,
      });
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove item.');
    } finally {
      setSaving(false);
    }
  };

  const handleRecordPurchases = async (payload: RecordPlanPurchasePayload) => {
    if (!activePlan) return;
    setSaving(true);
    try {
      const res = await recordProjectPlanPurchases({
        token,
        uid: uid || username,
        username,
        planId: activePlan.id,
        payload,
      });

      const boughtItems = res.items.filter((it) =>
        payload.items.some((p) => p.item_id === it.id)
      );
      if (boughtItems.length > 0) {
        onUpdateData((prev) => {
          const existingIds = new Set(prev.purchases.map((p) => p.id));
          const additions = boughtItems
            .map((it) => {
              const pInput = payload.items.find((x) => x.item_id === it.id);
              const pid = it.linked_purchase_id || `pplan_${activePlan.id}_${it.id}`;
              if (existingIds.has(pid)) return null;
              return buildClientPurchaseRecordFromPlanItem({
                purchaseId: pid,
                item: it,
                planTitle: activePlan.title,
                boughtDate: payload.tx_date,
                actualUnitPriceMinor:
                  pInput?.actual_unit_price_minor ?? it.actual_unit_price_minor ?? it.est_unit_price_minor,
                quantity: pInput?.quantity ?? it.quantity,
                merchant:
                  pInput?.preferred_vendor ||
                  payload.merchant_override ||
                  it.preferred_vendor ||
                  activePlan.title,
                username,
              });
            })
            .filter((x): x is NonNullable<typeof x> => Boolean(x));
          if (additions.length === 0) return prev;
          return {
            ...prev,
            purchases: [...additions, ...prev.purchases],
          };
        });
      }

      await loadWorkspace();
      onNotify?.(
        `Reconciled ${res.created_transactions.length} ledger entry(ies) for "${activePlan.title}".`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRunRecurrence = async (plan: HouseholdProjectPlan) => {
    if (readOnly) return;
    setSaving(true);
    try {
      const res = await generateNextRecurringPlanCycle({
        token,
        uid: uid || username,
        username,
        householdId: snapshot?.household.id,
        planId: plan.id,
      });
      await loadWorkspace();
      setSelectedPlanId(res.plan.id);
      onNotify?.(`Created next ${plan.recurrence_cadence.toLowerCase()} cycle for "${plan.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate next cycle.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & KPI Ribbon */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#1F5FCF]">
              Household Project Plans &amp; Budget Reconciliation
            </p>
            <h2 className="text-lg font-bold text-slate-900 mt-0.5">
              {snapshot?.household.name || 'Household'} Project Planner
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Groceries, provisioning, school term kits, furniture, building, events, travel &amp; home upgrades synced to your expense ledger.
            </p>
          </div>

          {!readOnly && (
            <button
              type="button"
              onClick={() => setEditorState({ open: true, existing: null })}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1F5FCF] hover:bg-[#194EB0] text-white text-xs font-bold shadow-xs shrink-0"
            >
              <Plus className="w-4 h-4" />
              New Household Plan
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">Active Plans</p>
            <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {workspaceTotals.planCount}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">Planned Est. Total</p>
            <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {formatKes(minorIntToKes(workspaceTotals.totalEstimatedMinor))}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">Budget Cap Total</p>
            <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {formatKes(minorIntToKes(workspaceTotals.totalBudgetMinor))}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
            <p className="text-[11px] font-semibold text-[#0F5132]">Ledger Reconciled</p>
            <p className="text-base font-bold font-mono tabular-nums text-[#0F5132] mt-0.5">
              {formatKes(minorIntToKes(workspaceTotals.totalLedgerMinor))}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">Overall Completion</p>
            <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {workspaceTotals.completionPct}%
            </p>
          </div>
        </div>

        {/* 8 Project Type Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => setTypeFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              typeFilter === 'all'
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            All Projects ({snapshot?.plans.length || 0})
          </button>
          {PROJECT_PLAN_TYPES.map((t) => {
            const m = PROJECT_PLAN_TYPE_META[t];
            const count = (snapshot?.plans || []).filter((p) => p.plan_type === t).length;
            const active = typeFilter === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-[#1F5FCF] text-white border-[#1F5FCF]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {m.shortLabel} {count > 0 ? `(${count})` : ''}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError('')}
            className="text-rose-800 font-bold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading && !snapshot ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs text-slate-500">
          Loading household project plans...
        </div>
      ) : visiblePlans.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <FolderKanban className="w-8 h-8 text-slate-400 mx-auto" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              No {typeFilter === 'all' ? 'household project plans' : PROJECT_PLAN_TYPE_META[typeFilter].label.toLowerCase()} yet
            </h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Create a project plan with budget limits, itemised vendor prices, transport fare estimates, and automatic expense ledger reconciliation.
            </p>
          </div>
          {!readOnly && (
            <button
              type="button"
              onClick={() => setEditorState({ open: true, existing: null })}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1F5FCF] text-white text-xs font-bold"
            >
              <Plus className="w-4 h-4" />
              Create {typeFilter === 'all' ? 'First Plan' : PROJECT_PLAN_TYPE_META[typeFilter].label}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Plan Cards */}
          <div className="lg:col-span-4 space-y-3">
            {visiblePlans.map((plan) => {
              const r = rollupsByPlan.get(plan.id);
              const meta = PROJECT_PLAN_TYPE_META[plan.plan_type];
              const isSelected = activePlan?.id === plan.id;
              const completionPct = Math.round((r?.completion_bps || 0) / 100);
              const budgetPct = Math.min(
                100,
                Math.round((r?.budget_utilization_bps || 0) / 100)
              );

              return (
                <div
                  key={plan.id}
                  onClick={() => setSelectedPlanId(plan.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedPlanId(plan.id);
                    }
                  }}
                  className={`p-4 rounded-2xl border text-left cursor-pointer transition-all ${
                    isSelected
                      ? 'bg-white border-[#1F5FCF] ring-2 ring-[#1F5FCF]/15 shadow-sm'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="px-2 py-0.5 rounded-md text-[10px] font-bold text-white"
                          style={{ backgroundColor: meta.accentHex }}
                        >
                          {meta.shortLabel}
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-700">
                          {plan.status.replace('_', ' ')}
                        </span>
                        {plan.recurrence_cadence !== 'NONE' && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-50 text-indigo-700 inline-flex items-center gap-1">
                            <RefreshCw className="w-2.5 h-2.5" />
                            {plan.recurrence_cadence}
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 mt-1.5 truncate">
                        {plan.title}
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {plan.budget_category} · {plan.target_date ? formatDisplayDate(plan.target_date) : plan.budget_period_ym}
                      </p>
                    </div>
                  </div>

                  {/* Completion bar */}
                  <div className="mt-3 space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-600">
                      <span>
                        Items: {r?.purchased_count || 0}/{r?.active_item_count || 0}
                      </span>
                      <span className="font-mono tabular-nums font-semibold">
                        {completionPct}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-[#0F5132] transition-all"
                        style={{ width: `${completionPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Budget bar */}
                  <div className="mt-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600">
                        Actual{' '}
                        <strong className="font-mono tabular-nums text-slate-900">
                          {formatKes(minorIntToKes(r?.actual_total_minor || 0))}
                        </strong>
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {plan.budget_limit_minor > 0
                          ? `Cap ${formatKes(minorIntToKes(plan.budget_limit_minor))}`
                          : `Est ${formatKes(minorIntToKes(r?.estimated_total_minor || 0))}`}
                      </span>
                    </div>
                    {plan.budget_limit_minor > 0 && (
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            r?.budget_health === 'OVER_BUDGET'
                              ? 'bg-rose-600'
                              : r?.budget_health === 'WATCH'
                                ? 'bg-amber-500'
                                : 'bg-[#1F5FCF]'
                          }`}
                          style={{ width: `${budgetPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Column: Active Plan Workbench */}
          {activePlan && activeRollup && (
            <div className="lg:col-span-8 space-y-4">
              {/* Plan Summary & Actions */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="px-2.5 py-0.5 rounded-md text-[11px] font-bold text-white"
                        style={{
                          backgroundColor: PROJECT_PLAN_TYPE_META[activePlan.plan_type].accentHex,
                        }}
                      >
                        {PROJECT_PLAN_TYPE_META[activePlan.plan_type].label}
                      </span>
                      <span className="text-xs font-semibold text-slate-600">
                        {activePlan.budget_category} · {activePlan.budget_period_ym}
                      </span>
                      {activeRollup.budget_health === 'OVER_BUDGET' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                          <AlertTriangle className="w-3 h-3" />
                          Over Budget
                        </span>
                      )}
                      {activeRollup.budget_health === 'WATCH' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          <AlertTriangle className="w-3 h-3" />
                          Watch ({Math.round(activeRollup.budget_utilization_bps / 100)}%)
                        </span>
                      )}
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 mt-1">
                      {activePlan.title}
                    </h3>
                    {activePlan.notes && (
                      <p className="text-xs text-slate-600 mt-1">{activePlan.notes}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 mt-2 text-[11px] text-slate-500">
                      {(activePlan.origin_town || activePlan.destination_town) && (
                        <span className="inline-flex items-center gap-1">
                          <Bus className="w-3.5 h-3.5 text-[#1F5FCF]" />
                          {activePlan.origin_town || activePlan.origin_county} →{' '}
                          {activePlan.destination_town || activePlan.destination_county} (
                          {activePlan.transport_mode})
                        </span>
                      )}
                      {activePlan.recurrence_cadence !== 'NONE' && (
                        <span className="inline-flex items-center gap-1">
                          <RefreshCw className="w-3.5 h-3.5 text-indigo-600" />
                          Repeats {activePlan.recurrence_cadence.toLowerCase()}
                          {activePlan.next_run_date
                            ? ` · Next: ${formatDisplayDate(activePlan.next_run_date)}`
                            : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  {!readOnly && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setReconcileState({ open: true, preselectedIds: [] })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0F5132] hover:bg-[#0B3E26] text-white text-xs font-bold shadow-xs"
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        Record Purchase &amp; Reconcile
                      </button>
                      {activePlan.recurrence_cadence !== 'NONE' && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleRunRecurrence(activePlan)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Next Cycle
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setEditorState({ open: true, existing: activePlan })
                        }
                        className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
                        title="Edit plan settings"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleDeletePlan(activePlan)}
                        className="p-2 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50"
                        title="Delete or archive plan"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Budget & Ledger Comparison Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <p className="text-[11px] text-slate-500">Est. Items + Transport</p>
                    <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {formatKes(minorIntToKes(activeRollup.estimated_total_minor))}
                    </p>
                    <p className="text-[10px] text-slate-500 font-mono tabular-nums">
                      Transport est: {formatKes(minorIntToKes(activeRollup.transport_est_minor))}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Actual Spend</p>
                    <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {formatKes(minorIntToKes(activeRollup.actual_total_minor))}
                    </p>
                    <p className="text-[10px] text-slate-500 font-mono tabular-nums">
                      Transport act: {formatKes(minorIntToKes(activeRollup.transport_actual_minor))}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Plan Budget Remaining</p>
                    <p
                      className={`text-sm font-bold font-mono tabular-nums ${
                        activeRollup.budget_limit_minor > 0 &&
                        activeRollup.remaining_budget_minor < 0
                          ? 'text-rose-700'
                          : 'text-[#0F5132]'
                      }`}
                    >
                      {activeRollup.budget_limit_minor > 0
                        ? formatKes(minorIntToKes(activeRollup.remaining_budget_minor))
                        : 'No cap set'}
                    </p>
                    <p className="text-[10px] text-slate-500 font-mono tabular-nums">
                      Cap: {formatKes(minorIntToKes(activeRollup.budget_limit_minor))}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500">Ledger Reconciled</p>
                    <p className="text-sm font-bold font-mono tabular-nums text-[#1F5FCF]">
                      {formatKes(minorIntToKes(activeRollup.ledger_reconciled_minor))}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {activeRollup.shared_budget_limit_minor !== null
                        ? `Cat. budget: ${formatKes(minorIntToKes(activeRollup.shared_budget_category_spent_minor))} / ${formatKes(minorIntToKes(activeRollup.shared_budget_limit_minor))}`
                        : `${activeRollup.ledger_tx_count} ledger tx(s)`}
                    </p>
                  </div>
                </div>
              </div>

              {/* Add Item Bar */}
              {!readOnly && (
                <form
                  onSubmit={handleAddItem}
                  className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 inline-flex items-center gap-1.5">
                      <ClipboardList className="w-3.5 h-3.5 text-[#1F5FCF]" />
                      Add Item to Checklist
                    </h4>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      required
                      value={newItemDraft.product_name}
                      onChange={(e) =>
                        setNewItemDraft((s) => ({ ...s, product_name: e.target.value }))
                      }
                      placeholder="Item name (e.g. Bamburi Cement 50kg)"
                      className="sm:col-span-4 px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={newItemDraft.quantity}
                      onChange={(e) =>
                        setNewItemDraft((s) => ({ ...s, quantity: e.target.value }))
                      }
                      placeholder="Qty"
                      className="sm:col-span-1 px-2 py-2 rounded-lg border border-slate-300 text-xs font-mono tabular-nums"
                    />
                    <MazeSelect
                      value={newItemDraft.unit}
                      onChange={(e) =>
                        setNewItemDraft((s) => ({ ...s, unit: e.target.value }))
                      }
                      className="sm:col-span-2 px-2 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      {UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={newItemDraft.est_price_kes}
                      onChange={(e) =>
                        setNewItemDraft((s) => ({ ...s, est_price_kes: e.target.value }))
                      }
                      placeholder="Est. KES/unit"
                      className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-mono tabular-nums"
                    />
                    <input
                      type="text"
                      list="maze-planner-vendors"
                      value={newItemDraft.preferred_vendor}
                      onChange={(e) =>
                        setNewItemDraft((s) => ({ ...s, preferred_vendor: e.target.value }))
                      }
                      placeholder="Preferred vendor"
                      className="sm:col-span-3 px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={newItemDraft.notes}
                      onChange={(e) =>
                        setNewItemDraft((s) => ({ ...s, notes: e.target.value }))
                      }
                      placeholder="Optional specs, brand, size or aisle note..."
                      className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#1F5FCF] hover:bg-[#194EB0] text-white text-xs font-bold shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Item
                    </button>
                  </div>
                  <datalist id="maze-planner-vendors">
                    {vendorSuggestions.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </form>
              )}

              {/* Checklist Items Table */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    Checklist Items ({activeItems.length})
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {activeRollup.purchased_count} purchased · {activeRollup.ordered_count} ordered ·{' '}
                    {activeRollup.pending_count + activeRollup.shortlisted_count} open
                  </span>
                </div>

                {activeItems.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500">
                    No items in this plan yet. Add your first item above.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {activeItems.map((it) => {
                      const isEditing = editingItemId === it.id;
                      if (isEditing) {
                        return (
                          <div key={it.id} className="p-3.5 bg-slate-50 space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                              <input
                                type="text"
                                value={editItemDraft.product_name}
                                onChange={(e) =>
                                  setEditItemDraft((s) => ({
                                    ...s,
                                    product_name: e.target.value,
                                  }))
                                }
                                className="sm:col-span-4 px-2.5 py-1.5 rounded border border-slate-300 text-xs bg-white"
                              />
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                value={editItemDraft.quantity}
                                onChange={(e) =>
                                  setEditItemDraft((s) => ({ ...s, quantity: e.target.value }))
                                }
                                className="sm:col-span-2 px-2 py-1.5 rounded border border-slate-300 text-xs font-mono tabular-nums bg-white"
                              />
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={editItemDraft.est_price_kes}
                                onChange={(e) =>
                                  setEditItemDraft((s) => ({
                                    ...s,
                                    est_price_kes: e.target.value,
                                  }))
                                }
                                placeholder="Est KES"
                                className="sm:col-span-2 px-2 py-1.5 rounded border border-slate-300 text-xs font-mono tabular-nums bg-white"
                              />
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={editItemDraft.actual_price_kes}
                                onChange={(e) =>
                                  setEditItemDraft((s) => ({
                                    ...s,
                                    actual_price_kes: e.target.value,
                                  }))
                                }
                                placeholder="Actual KES"
                                className="sm:col-span-2 px-2 py-1.5 rounded border border-slate-300 text-xs font-mono tabular-nums bg-white"
                              />
                              <MazeSelect
                                value={editItemDraft.purchase_status}
                                onChange={(e) =>
                                  setEditItemDraft((s) => ({
                                    ...s,
                                    purchase_status: e.target.value as PlanItemPurchaseStatus,
                                  }))
                                }
                                className="sm:col-span-2 px-2 py-1.5 rounded border border-slate-300 text-xs bg-white"
                              >
                                {PLAN_ITEM_STATUSES.map((st) => (
                                  <option key={st} value={st}>
                                    {ITEM_STATUS_LABELS[st]}
                                  </option>
                                ))}
                              </MazeSelect>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                              <input
                                type="text"
                                list="maze-planner-vendors"
                                value={editItemDraft.preferred_vendor}
                                onChange={(e) =>
                                  setEditItemDraft((s) => ({
                                    ...s,
                                    preferred_vendor: e.target.value,
                                  }))
                                }
                                placeholder="Preferred vendor"
                                className="sm:col-span-4 px-2.5 py-1.5 rounded border border-slate-300 text-xs bg-white"
                              />
                              <input
                                type="text"
                                value={editItemDraft.notes}
                                onChange={(e) =>
                                  setEditItemDraft((s) => ({ ...s, notes: e.target.value }))
                                }
                                placeholder="Notes"
                                className="sm:col-span-5 px-2.5 py-1.5 rounded border border-slate-300 text-xs bg-white"
                              />
                              <div className="sm:col-span-3 flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingItemId(null)}
                                  className="px-2.5 py-1.5 rounded border border-slate-300 text-xs font-semibold text-slate-600 bg-white"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void saveEditedItem(it.id)}
                                  className="px-3 py-1.5 rounded bg-[#1F5FCF] text-white text-xs font-bold"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={it.id}
                          className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-xs font-bold ${
                                  it.purchase_status === 'skipped'
                                    ? 'line-through text-slate-400'
                                    : 'text-slate-900'
                                }`}
                              >
                                {it.product_name}
                              </span>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                                {formatQty(it.quantity)} {it.unit}
                              </span>
                              {it.preferred_vendor && (
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-medium text-slate-700">
                                  {it.preferred_vendor}
                                </span>
                              )}
                              {it.linked_tx_id && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-[#0F5132] text-[10px] font-semibold">
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                  Ledger Linked
                                </span>
                              )}
                            </div>
                            {it.notes && (
                              <p className="text-[11px] text-slate-500 mt-0.5">{it.notes}</p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
                            <div className="text-right">
                              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                Est: {formatKes(minorIntToKes(it.est_line_total_minor))}
                              </div>
                              {(it.actual_line_total_minor > 0 ||
                                it.actual_unit_price_minor !== null) && (
                                <div className="text-xs font-bold text-[#0F5132] font-mono tabular-nums">
                                  Act: {formatKes(minorIntToKes(it.actual_line_total_minor))}
                                </div>
                              )}
                            </div>

                            {!readOnly ? (
                              <>
                                <MazeSelect
                                  value={it.purchase_status}
                                  disabled={saving}
                                  onChange={(e) =>
                                    void handleQuickStatusChange(
                                      it,
                                      e.target.value as PlanItemPurchaseStatus
                                    )
                                  }
                                  className={`px-2 py-1 rounded-lg border text-[11px] font-semibold ${
                                    ITEM_STATUS_CLASSES[it.purchase_status]
                                  }`}
                                >
                                  {PLAN_ITEM_STATUSES.map((st) => (
                                    <option key={st} value={st}>
                                      {ITEM_STATUS_LABELS[st]}
                                    </option>
                                  ))}
                                </MazeSelect>
                                {it.purchase_status !== 'purchased' &&
                                  it.purchase_status !== 'skipped' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReconcileState({
                                          open: true,
                                          preselectedIds: [it.id],
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#0F5132] text-[11px] font-bold border border-emerald-200"
                                      title="Buy & post to ledger"
                                    >
                                      <ShoppingBag className="w-3 h-3" />
                                      Buy
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => startEditingItem(it)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                                  title="Edit item"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleDeleteItem(it)}
                                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50"
                                  title="Remove item"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            ) : (
                              <span
                                className={`px-2 py-1 rounded-lg border text-[11px] font-semibold ${
                                  ITEM_STATUS_CLASSES[it.purchase_status]
                                }`}
                              >
                                {ITEM_STATUS_LABELS[it.purchase_status]}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Linked Expense Ledger Activity */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
                    <Wallet className="w-3.5 h-3.5 text-[#0F5132]" />
                    Reconciled Expense Ledger Entries ({activePlanTxs.length})
                  </span>
                  <span className="text-[11px] font-mono tabular-nums font-bold text-[#0F5132]">
                    {formatKes(minorIntToKes(activeRollup.ledger_reconciled_minor))}
                  </span>
                </div>
                {activePlanTxs.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500">
                    No purchases reconciled to the expense ledger for this plan yet. Use &ldquo;Record Purchase &amp; Reconcile&rdquo; when buying items.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                    {activePlanTxs.map((tx) => (
                      <div
                        key={tx.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-800 truncate">
                            {tx.item_name || tx.merchant_or_source}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {formatDisplayDate(tx.tx_date)} · {tx.merchant_or_source} · {tx.category}
                          </p>
                        </div>
                        <span className="font-mono tabular-nums font-bold text-slate-900 shrink-0">
                          {formatKes(minorIntToKes(tx.amount_minor))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      <ProjectPlanEditorModal
        open={editorState.open}
        existing={editorState.existing}
        defaultPlanType={typeFilter === 'all' ? 'groceries' : typeFilter}
        wallets={snapshot?.wallets || []}
        consumerLocation={consumerLocation}
        saving={saving}
        onClose={() => setEditorState({ open: false, existing: null })}
        onSave={handleSavePlan}
      />

      <PlanPurchaseReconcileModal
        open={reconcileState.open}
        plan={activePlan}
        items={activeItems}
        preselectedItemIds={reconcileState.preselectedIds}
        wallets={snapshot?.wallets || []}
        saving={saving}
        onClose={() => setReconcileState({ open: false, preselectedIds: [] })}
        onSubmit={handleRecordPurchases}
      />
    </div>
  );
};
