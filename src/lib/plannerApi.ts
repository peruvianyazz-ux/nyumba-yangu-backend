import { periodYmFromDate } from '../shared/erpAccounting.ts';
import type {
  PersonalFinanceWorkspaceSnapshot,
  PersonalHousehold,
  PersonalTransaction,
  PersonalWallet,
  SharedBudget,
} from '../shared/personalFinance/types.ts';
import {
  buildPlanPurchaseLedgerPosting,
  computeLineTotalMinor,
  computeNextScheduleDate,
  computeProjectPlanRollup,
  mapPlanTypeToLedgerCategory,
  resolveEffectivePlannerPolicy,
} from '../shared/planner/engine.ts';
import type {
  HouseholdProjectPlan,
  HouseholdProjectPlanItem,
  HouseholdProjectPlansWorkspaceSnapshot,
  ProjectPlanEffectiveRule,
  RecordPlanPurchasePayload,
  RecordPlanPurchaseResult,
  UpsertProjectPlanItemPayload,
  UpsertProjectPlanPayload,
} from '../shared/planner/types.ts';
import { ApiHttpError } from './api.ts';
import { v2Request } from './v2Fetch.ts';

function pfUidKey(uid: string): string {
  return `maze:pf:v1:${uid}`;
}

function plannerUidKey(uid: string): string {
  return `maze:planner:v1:${uid}`;
}

function localId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function shouldFallbackToLocal(err: unknown): boolean {
  if (err instanceof ApiHttpError) {
    return err.status === 0 || err.status === 401 || err.status === 404 || err.status >= 500;
  }
  return true;
}

function defaultPlannerRules(nowIso: string): ProjectPlanEffectiveRule[] {
  return [
    {
      id: 'pf_plan_rule_watch_bps_default',
      household_id: '__default__',
      rule_key: 'BUDGET_WATCH_THRESHOLD_BPS',
      value_int: 8000,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Warning threshold (80.00%) for household project budget utilization.',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'pf_plan_rule_overrun_bps_default',
      household_id: '__default__',
      rule_key: 'BUDGET_OVERRUN_ALERT_BPS',
      value_int: 10000,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Overrun threshold (100.00%) for household project budget alerts.',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'pf_plan_rule_transport_buf_default',
      household_id: '__default__',
      rule_key: 'TRANSPORT_CONTINGENCY_BPS',
      value_int: 1000,
      unit: 'bps',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Recommended transport contingency buffer (10.00%).',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      id: 'pf_plan_rule_term_days_default',
      household_id: '__default__',
      rule_key: 'TERM_RECURRENCE_DAYS',
      value_int: 90,
      unit: 'days',
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: 'Default Kenyan school-term recurrence spacing (90 days).',
      updated_by: 'system',
      created_at: nowIso,
      updated_at: nowIso,
    },
  ];
}

interface LocalPlannerStore {
  by_household: Record<
    string,
    {
      plans: HouseholdProjectPlan[];
      items: HouseholdProjectPlanItem[];
      effective_rules: ProjectPlanEffectiveRule[];
    }
  >;
}

interface LocalPfBundle {
  active_household_id: string;
  households: PersonalHousehold[];
  by_household: Record<
    string,
    Omit<PersonalFinanceWorkspaceSnapshot, 'household' | 'households'>
  >;
}

function loadLocalPfBundle(uid: string, username: string): LocalPfBundle {
  const nowIso = new Date().toISOString();
  const defaultHhId = `hh_${uid}`;
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(pfUidKey(uid));
      if (raw) {
        const parsed = JSON.parse(raw) as LocalPfBundle;
        if (parsed && Array.isArray(parsed.households) && parsed.by_household) {
          return parsed;
        }
      }
    } catch {
      // fall through
    }
  }
  const hh: PersonalHousehold = {
    id: defaultHhId,
    name: `${username}'s Household`,
    owner_uid: uid,
    currency: 'KES',
    coa_business_id: `pf_${defaultHhId}`,
    my_role: 'owner',
    created_at: nowIso,
    updated_at: nowIso,
  };
  const fresh: LocalPfBundle = {
    active_household_id: defaultHhId,
    households: [hh],
    by_household: {
      [defaultHhId]: {
        members: [
          {
            household_id: defaultHhId,
            member_uid: uid,
            username,
            role: 'owner',
            invited_by: uid,
            active: 1,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ],
        wallets: [
          {
            id: `w_${uid}_cash`,
            household_id: defaultHhId,
            owner_uid: uid,
            name: 'Cash Wallet',
            wallet_type: 'cash',
            provider_name: 'Cash in Hand',
            account_ref: null,
            currency: 'KES',
            coa_account_code: '1010',
            opening_balance_minor: 0,
            current_balance_minor: 0,
            active: 1,
            created_at: nowIso,
            updated_at: nowIso,
          },
          {
            id: `w_${uid}_mpesa`,
            household_id: defaultHhId,
            owner_uid: uid,
            name: 'M-Pesa Wallet',
            wallet_type: 'mpesa',
            provider_name: 'Safaricom M-Pesa',
            account_ref: null,
            currency: 'KES',
            coa_account_code: '1020',
            opening_balance_minor: 0,
            current_balance_minor: 0,
            active: 1,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ],
        transactions: [],
        rules: [],
        bills: [],
        goals: [],
        goal_contributions: [],
        debts: [],
        debt_payments: [],
        budgets: [],
        effective_rules: [],
      },
    },
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(pfUidKey(uid), JSON.stringify(fresh));
    } catch {
      // ignore
    }
  }
  return fresh;
}

function saveLocalPfBundle(uid: string, bundle: LocalPfBundle): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(pfUidKey(uid), JSON.stringify(bundle));
  } catch {
    // ignore
  }
}

function loadLocalPlannerStore(uid: string): LocalPlannerStore {
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(plannerUidKey(uid));
      if (raw) {
        const parsed = JSON.parse(raw) as LocalPlannerStore;
        if (parsed && parsed.by_household) return parsed;
      }
    } catch {
      // ignore
    }
  }
  return { by_household: {} };
}

function saveLocalPlannerStore(uid: string, store: LocalPlannerStore): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(plannerUidKey(uid), JSON.stringify(store));
  } catch {
    // ignore
  }
}

function buildLocalWorkspace(
  uid: string,
  username: string,
  householdId?: string | null,
  includeArchived = false
): HouseholdProjectPlansWorkspaceSnapshot {
  const nowIso = new Date().toISOString();
  const pf = loadLocalPfBundle(uid, username);
  const hhId =
    (householdId && pf.by_household[householdId] ? householdId : null) ||
    pf.active_household_id ||
    pf.households[0].id;
  const household = pf.households.find((h) => h.id === hhId) || pf.households[0];
  const pfData = pf.by_household[household.id];
  const plannerStore = loadLocalPlannerStore(uid);
  const hhPlanner = plannerStore.by_household[household.id] || {
    plans: [],
    items: [],
    effective_rules: defaultPlannerRules(nowIso),
  };

  return {
    household,
    member_role: household.my_role || 'owner',
    plans: includeArchived
      ? hhPlanner.plans
      : hhPlanner.plans.filter((p) => p.status !== 'ARCHIVED'),
    items: hhPlanner.items,
    effective_rules:
      hhPlanner.effective_rules.length > 0
        ? hhPlanner.effective_rules
        : defaultPlannerRules(nowIso),
    wallets: pfData?.wallets || [],
    shared_budgets: pfData?.budgets || [],
    transactions: (pfData?.transactions || []) as HouseholdProjectPlansWorkspaceSnapshot['transactions'],
  };
}

export async function fetchHouseholdProjectPlans(opts: {
  token?: string | null;
  uid: string;
  username: string;
  householdId?: string | null;
  includeArchived?: boolean;
}): Promise<{ snapshot: HouseholdProjectPlansWorkspaceSnapshot; source: 'remote' | 'local' }> {
  try {
    const q = new URLSearchParams();
    if (opts.householdId) q.set('household_id', opts.householdId);
    if (opts.includeArchived) q.set('include_archived', '1');
    const qs = q.toString();
    const res = await v2Request<{ ok: boolean } & HouseholdProjectPlansWorkspaceSnapshot>({
      method: 'GET',
      path: `/api/v2/planner/plans${qs ? `?${qs}` : ''}`,
      token: opts.token,
    });
    return {
      snapshot: {
        household: res.household,
        member_role: res.member_role,
        plans: res.plans || [],
        items: res.items || [],
        effective_rules: res.effective_rules || [],
        wallets: res.wallets || [],
        shared_budgets: res.shared_budgets || [],
        transactions: res.transactions || [],
      },
      source: 'remote',
    };
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    return {
      snapshot: buildLocalWorkspace(
        opts.uid,
        opts.username,
        opts.householdId,
        Boolean(opts.includeArchived)
      ),
      source: 'local',
    };
  }
}

export async function upsertHouseholdProjectPlan(opts: {
  token?: string | null;
  uid: string;
  username: string;
  payload: UpsertProjectPlanPayload;
}): Promise<{
  plan: HouseholdProjectPlan;
  created_items: HouseholdProjectPlanItem[];
  shared_budget: SharedBudget | null;
  source: 'remote' | 'local';
}> {
  try {
    const res = await v2Request<{
      ok: boolean;
      plan: HouseholdProjectPlan;
      created_items: HouseholdProjectPlanItem[];
      shared_budget: SharedBudget | null;
    }>({
      method: 'POST',
      path: '/api/v2/planner/plans',
      token: opts.token,
      body: opts.payload,
      idempotencyPrefix: 'pplan',
    });
    return {
      plan: res.plan,
      created_items: res.created_items || [],
      shared_budget: res.shared_budget || null,
      source: 'remote',
    };
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;

    const nowIso = new Date().toISOString();
    const pf = loadLocalPfBundle(opts.uid, opts.username);
    const hhId = opts.payload.household_id || pf.active_household_id || pf.households[0].id;
    const store = loadLocalPlannerStore(opts.uid);
    const hhStore = store.by_household[hhId] || {
      plans: [],
      items: [],
      effective_rules: defaultPlannerRules(nowIso),
    };
    const policy = resolveEffectivePlannerPolicy(hhStore.effective_rules);
    const existing = opts.payload.id
      ? hhStore.plans.find((p) => p.id === opts.payload.id)
      : undefined;
    const planId = existing?.id || localId('pplan');
    const targetDate = opts.payload.target_date || existing?.target_date || nowIso.slice(0, 10);
    const cadence = opts.payload.recurrence_cadence || existing?.recurrence_cadence || 'NONE';
    const budgetCategory =
      opts.payload.budget_category ||
      existing?.budget_category ||
      mapPlanTypeToLedgerCategory(opts.payload.plan_type);
    const budgetPeriodYm =
      opts.payload.budget_period_ym || existing?.budget_period_ym || periodYmFromDate(targetDate);

    const createdItems: HouseholdProjectPlanItem[] = [];
    if (!existing && Array.isArray(opts.payload.starter_items)) {
      opts.payload.starter_items.forEach((st, idx) => {
        const qty = Math.max(0.001, Number(st.quantity || 1));
        const estUnit = Math.max(0, Math.round(Number(st.est_unit_price_minor || 0)));
        const it: HouseholdProjectPlanItem = {
          id: localId('pitem'),
          household_id: hhId,
          plan_id: planId,
          product_name: st.product_name,
          brand: st.brand || null,
          category: st.category || null,
          quantity: qty,
          unit: st.unit || 'unit(s)',
          est_unit_price_minor: estUnit,
          actual_unit_price_minor: null,
          est_line_total_minor: computeLineTotalMinor(qty, estUnit),
          actual_line_total_minor: 0,
          preferred_vendor: st.preferred_vendor || null,
          vendor_listing_id: null,
          purchase_status: 'pending',
          purchased_date: null,
          linked_tx_id: null,
          linked_journal_id: null,
          linked_purchase_id: null,
          notes: st.notes || null,
          sort_order: idx,
          created_at: nowIso,
          updated_at: nowIso,
        };
        createdItems.push(it);
        hhStore.items.push(it);
      });
    }

    const planItems = hhStore.items.filter((i) => i.plan_id === planId);
    const nextRunDate =
      cadence === 'NONE'
        ? null
        : opts.payload.next_run_date ||
          computeNextScheduleDate(
            targetDate,
            cadence,
            policy.term_recurrence_days,
            opts.payload.recurrence_interval_days
          );

    const draft: HouseholdProjectPlan = {
      id: planId,
      household_id: hhId,
      owner_uid: existing?.owner_uid || opts.uid,
      title: opts.payload.title,
      plan_type: opts.payload.plan_type,
      status: opts.payload.status || existing?.status || 'ACTIVE',
      budget_limit_minor: Math.max(0, Math.round(opts.payload.budget_limit_minor || 0)),
      transport_est_minor: Math.max(0, Math.round(opts.payload.transport_est_minor || 0)),
      transport_actual_minor:
        opts.payload.transport_actual_minor !== undefined
          ? Math.max(0, Math.round(opts.payload.transport_actual_minor))
          : existing?.transport_actual_minor || 0,
      estimated_items_minor: 0,
      actual_items_minor: 0,
      estimated_total_minor: 0,
      actual_total_minor: 0,
      item_count: 0,
      purchased_count: 0,
      completion_bps: 0,
      budget_category: budgetCategory,
      budget_period_ym: budgetPeriodYm,
      auto_reconcile_budget: opts.payload.auto_reconcile_budget !== false ? 1 : 0,
      linked_wallet_id: opts.payload.linked_wallet_id ?? existing?.linked_wallet_id ?? null,
      target_date: targetDate,
      recurrence_cadence: cadence,
      recurrence_interval_days: opts.payload.recurrence_interval_days ?? null,
      next_run_date: nextRunDate,
      last_generated_at: existing?.last_generated_at || null,
      parent_plan_id: existing?.parent_plan_id || null,
      origin_county: opts.payload.origin_county ?? existing?.origin_county ?? null,
      origin_town: opts.payload.origin_town ?? existing?.origin_town ?? null,
      destination_county: opts.payload.destination_county ?? existing?.destination_county ?? null,
      destination_town: opts.payload.destination_town ?? existing?.destination_town ?? null,
      transport_mode: opts.payload.transport_mode ?? existing?.transport_mode ?? 'matatu',
      round_trip: opts.payload.round_trip === false ? 0 : 1,
      notes: opts.payload.notes ?? existing?.notes ?? null,
      completed_at: existing?.completed_at || null,
      created_at: existing?.created_at || nowIso,
      updated_at: nowIso,
    };

    const rollup = computeProjectPlanRollup({ plan: draft, items: planItems, policy });
    const savedPlan: HouseholdProjectPlan = {
      ...draft,
      status:
        draft.status === 'ARCHIVED' || draft.status === 'DRAFT'
          ? draft.status
          : rollup.suggested_status,
      estimated_items_minor: rollup.estimated_items_minor,
      actual_items_minor: rollup.actual_items_minor,
      estimated_total_minor: rollup.estimated_total_minor,
      actual_total_minor: rollup.actual_total_minor,
      item_count: rollup.active_item_count,
      purchased_count: rollup.purchased_count,
      completion_bps: rollup.completion_bps,
    };

    if (existing) {
      hhStore.plans = hhStore.plans.map((p) => (p.id === planId ? savedPlan : p));
    } else {
      hhStore.plans = [savedPlan, ...hhStore.plans];
    }
    store.by_household[hhId] = hhStore;
    saveLocalPlannerStore(opts.uid, store);

    let syncedBudget: SharedBudget | null = null;
    if (savedPlan.auto_reconcile_budget && savedPlan.budget_limit_minor > 0) {
      const pfHh = pf.by_household[hhId];
      if (pfHh) {
        const idx = pfHh.budgets.findIndex(
          (b) => b.category === budgetCategory && b.period_ym === budgetPeriodYm
        );
        if (idx >= 0) {
          const cur = pfHh.budgets[idx];
          syncedBudget = {
            ...cur,
            limit_minor: Math.max(cur.limit_minor, savedPlan.budget_limit_minor),
            updated_at: nowIso,
          };
          pfHh.budgets[idx] = syncedBudget;
        } else {
          syncedBudget = {
            id: localId('pfbud'),
            household_id: hhId,
            owner_uid: opts.uid,
            category: budgetCategory,
            period_ym: budgetPeriodYm,
            limit_minor: savedPlan.budget_limit_minor,
            alert_threshold_bps: policy.budget_watch_threshold_bps,
            rollover_enabled: 0,
            notes: `Auto-linked from household plan: ${savedPlan.title}`,
            created_by_uid: opts.uid,
            created_at: nowIso,
            updated_at: nowIso,
          };
          pfHh.budgets.push(syncedBudget);
        }
        saveLocalPfBundle(opts.uid, pf);
      }
    }

    return {
      plan: savedPlan,
      created_items: createdItems,
      shared_budget: syncedBudget,
      source: 'local',
    };
  }
}

export async function deleteOrArchiveProjectPlan(opts: {
  token?: string | null;
  uid: string;
  username: string;
  householdId?: string | null;
  planId: string;
  archive?: boolean;
}): Promise<{ archived: boolean; deleted: boolean; source: 'remote' | 'local' }> {
  try {
    const res = await v2Request<{ ok: boolean; archived: boolean; deleted: boolean }>({
      method: 'DELETE',
      path: `/api/v2/planner/plans/${encodeURIComponent(opts.planId)}${opts.archive ? '?archive=1' : ''}`,
      token: opts.token,
      idempotencyPrefix: 'pplan_del',
    });
    return { archived: Boolean(res.archived), deleted: Boolean(res.deleted), source: 'remote' };
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const pf = loadLocalPfBundle(opts.uid, opts.username);
    const hhId = opts.householdId || pf.active_household_id || pf.households[0].id;
    const store = loadLocalPlannerStore(opts.uid);
    const hhStore = store.by_household[hhId];
    if (hhStore) {
      const hasLinked = hhStore.items.some(
        (i) => i.plan_id === opts.planId && Boolean(i.linked_tx_id)
      );
      if (opts.archive || hasLinked) {
        hhStore.plans = hhStore.plans.map((p) =>
          p.id === opts.planId
            ? { ...p, status: 'ARCHIVED', updated_at: new Date().toISOString() }
            : p
        );
        saveLocalPlannerStore(opts.uid, store);
        return { archived: true, deleted: false, source: 'local' };
      }
      hhStore.items = hhStore.items.filter((i) => i.plan_id !== opts.planId);
      hhStore.plans = hhStore.plans.filter((p) => p.id !== opts.planId);
      saveLocalPlannerStore(opts.uid, store);
    }
    return { archived: false, deleted: true, source: 'local' };
  }
}

export async function upsertProjectPlanItems(opts: {
  token?: string | null;
  uid: string;
  username: string;
  householdId?: string | null;
  planId: string;
  items: UpsertProjectPlanItemPayload[];
}): Promise<{
  plan: HouseholdProjectPlan;
  items: HouseholdProjectPlanItem[];
  source: 'remote' | 'local';
}> {
  try {
    const res = await v2Request<{
      ok: boolean;
      plan: HouseholdProjectPlan;
      items: HouseholdProjectPlanItem[];
    }>({
      method: 'POST',
      path: `/api/v2/planner/plans/${encodeURIComponent(opts.planId)}/items`,
      token: opts.token,
      body: { household_id: opts.householdId, items: opts.items },
      idempotencyPrefix: 'pitem',
    });
    return { plan: res.plan, items: res.items || [], source: 'remote' };
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const nowIso = new Date().toISOString();
    const pf = loadLocalPfBundle(opts.uid, opts.username);
    const hhId = opts.householdId || pf.active_household_id || pf.households[0].id;
    const store = loadLocalPlannerStore(opts.uid);
    const hhStore = store.by_household[hhId];
    const plan = hhStore?.plans.find((p) => p.id === opts.planId);
    if (!hhStore || !plan) {
      throw new Error('Plan not found.');
    }

    for (const input of opts.items) {
      const existing = input.id
        ? hhStore.items.find((i) => i.id === input.id && i.plan_id === opts.planId)
        : undefined;
      const qty = Math.max(0.001, Number(input.quantity || existing?.quantity || 1));
      const estUnit = Math.max(0, Math.round(input.est_unit_price_minor ?? existing?.est_unit_price_minor ?? 0));
      const actUnit =
        input.actual_unit_price_minor === null
          ? null
          : input.actual_unit_price_minor !== undefined
            ? Math.max(0, Math.round(input.actual_unit_price_minor))
            : existing?.actual_unit_price_minor ?? null;
      const status = input.purchase_status || existing?.purchase_status || 'pending';
      const estLine = computeLineTotalMinor(qty, estUnit);
      const actLine =
        actUnit !== null
          ? computeLineTotalMinor(qty, actUnit)
          : status === 'purchased'
            ? estLine
            : existing?.actual_line_total_minor || 0;

      const saved: HouseholdProjectPlanItem = {
        id: existing?.id || localId('pitem'),
        household_id: hhId,
        plan_id: opts.planId,
        product_name: input.product_name,
        brand: input.brand !== undefined ? input.brand : existing?.brand || null,
        category: input.category !== undefined ? input.category : existing?.category || null,
        quantity: qty,
        unit: input.unit || existing?.unit || 'unit(s)',
        est_unit_price_minor: estUnit,
        actual_unit_price_minor: actUnit,
        est_line_total_minor: estLine,
        actual_line_total_minor: actLine,
        preferred_vendor:
          input.preferred_vendor !== undefined
            ? input.preferred_vendor
            : existing?.preferred_vendor || null,
        vendor_listing_id:
          input.vendor_listing_id !== undefined
            ? input.vendor_listing_id
            : existing?.vendor_listing_id || null,
        purchase_status: status,
        purchased_date:
          status === 'purchased' ? existing?.purchased_date || nowIso.slice(0, 10) : null,
        linked_tx_id: existing?.linked_tx_id || null,
        linked_journal_id: existing?.linked_journal_id || null,
        linked_purchase_id: existing?.linked_purchase_id || null,
        notes: input.notes !== undefined ? input.notes : existing?.notes || null,
        sort_order: input.sort_order ?? existing?.sort_order ?? hhStore.items.length,
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso,
      };
      if (existing) {
        hhStore.items = hhStore.items.map((i) => (i.id === existing.id ? saved : i));
      } else {
        hhStore.items.push(saved);
      }
    }

    const planItems = hhStore.items
      .filter((i) => i.plan_id === opts.planId)
      .sort((a, b) => a.sort_order - b.sort_order);
    const rollup = computeProjectPlanRollup({ plan, items: planItems });
    const updatedPlan: HouseholdProjectPlan = {
      ...plan,
      status: rollup.suggested_status,
      estimated_items_minor: rollup.estimated_items_minor,
      actual_items_minor: rollup.actual_items_minor,
      estimated_total_minor: rollup.estimated_total_minor,
      actual_total_minor: rollup.actual_total_minor,
      item_count: rollup.active_item_count,
      purchased_count: rollup.purchased_count,
      completion_bps: rollup.completion_bps,
      completed_at: rollup.suggested_status === 'COMPLETED' ? plan.completed_at || nowIso : null,
      updated_at: nowIso,
    };
    hhStore.plans = hhStore.plans.map((p) => (p.id === plan.id ? updatedPlan : p));
    saveLocalPlannerStore(opts.uid, store);
    return { plan: updatedPlan, items: planItems, source: 'local' };
  }
}

export async function deleteProjectPlanItem(opts: {
  token?: string | null;
  uid: string;
  username: string;
  householdId?: string | null;
  planId: string;
  itemId: string;
}): Promise<{
  plan: HouseholdProjectPlan;
  items: HouseholdProjectPlanItem[];
  source: 'remote' | 'local';
}> {
  try {
    const res = await v2Request<{
      ok: boolean;
      plan: HouseholdProjectPlan;
      items: HouseholdProjectPlanItem[];
    }>({
      method: 'DELETE',
      path: `/api/v2/planner/plans/${encodeURIComponent(opts.planId)}/items/${encodeURIComponent(opts.itemId)}`,
      token: opts.token,
      idempotencyPrefix: 'pitem_del',
    });
    return { plan: res.plan, items: res.items || [], source: 'remote' };
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const nowIso = new Date().toISOString();
    const pf = loadLocalPfBundle(opts.uid, opts.username);
    const hhId = opts.householdId || pf.active_household_id || pf.households[0].id;
    const store = loadLocalPlannerStore(opts.uid);
    const hhStore = store.by_household[hhId];
    const plan = hhStore?.plans.find((p) => p.id === opts.planId);
    if (!hhStore || !plan) throw new Error('Plan not found.');
    hhStore.items = hhStore.items.filter((i) => i.id !== opts.itemId);
    const planItems = hhStore.items.filter((i) => i.plan_id === opts.planId);
    const rollup = computeProjectPlanRollup({ plan, items: planItems });
    const updatedPlan: HouseholdProjectPlan = {
      ...plan,
      status: rollup.suggested_status,
      estimated_items_minor: rollup.estimated_items_minor,
      actual_items_minor: rollup.actual_items_minor,
      estimated_total_minor: rollup.estimated_total_minor,
      actual_total_minor: rollup.actual_total_minor,
      item_count: rollup.active_item_count,
      purchased_count: rollup.purchased_count,
      completion_bps: rollup.completion_bps,
      completed_at: rollup.suggested_status === 'COMPLETED' ? plan.completed_at || nowIso : null,
      updated_at: nowIso,
    };
    hhStore.plans = hhStore.plans.map((p) => (p.id === plan.id ? updatedPlan : p));
    saveLocalPlannerStore(opts.uid, store);
    return { plan: updatedPlan, items: planItems, source: 'local' };
  }
}

export async function recordProjectPlanPurchases(opts: {
  token?: string | null;
  uid: string;
  username: string;
  planId: string;
  payload: RecordPlanPurchasePayload;
}): Promise<RecordPlanPurchaseResult & { source: 'remote' | 'local' }> {
  try {
    const res = await v2Request<{ ok: boolean } & RecordPlanPurchaseResult>({
      method: 'POST',
      path: `/api/v2/planner/plans/${encodeURIComponent(opts.planId)}/record-purchase`,
      token: opts.token,
      body: opts.payload,
      idempotencyPrefix: 'pplan_buy',
    });
    return {
      plan: res.plan,
      items: res.items || [],
      created_transactions: res.created_transactions || [],
      wallet: res.wallet,
      shared_budget: res.shared_budget || null,
      source: 'remote',
    };
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const nowIso = new Date().toISOString();
    const pf = loadLocalPfBundle(opts.uid, opts.username);
    const hhId = opts.payload.household_id || pf.active_household_id || pf.households[0].id;
    const household = pf.households.find((h) => h.id === hhId) || pf.households[0];
    const pfData = pf.by_household[hhId];
    const wallet = pfData?.wallets.find((w) => w.id === opts.payload.wallet_id);
    const store = loadLocalPlannerStore(opts.uid);
    const hhStore = store.by_household[hhId];
    const plan = hhStore?.plans.find((p) => p.id === opts.planId);

    if (!pfData || !wallet || !hhStore || !plan) {
      throw new Error('Plan or wallet not found locally.');
    }

    const txDate = opts.payload.tx_date || nowIso.slice(0, 10);
    const periodYm = periodYmFromDate(txDate);
    const createdTxs: Array<
      PersonalTransaction & {
        project_plan_id?: string | null;
        project_plan_item_id?: string | null;
      }
    > = [];
    let totalSpentMinor = 0;

    for (const input of opts.payload.items) {
      const idx = hhStore.items.findIndex((i) => i.id === input.item_id && i.plan_id === plan.id);
      if (idx < 0) continue;
      const cur = hhStore.items[idx];
      const qty = Math.max(0.001, Number(input.quantity ?? cur.quantity ?? 1));
      const actUnit = Math.max(0, Math.round(input.actual_unit_price_minor ?? cur.est_unit_price_minor));
      const actLine = computeLineTotalMinor(qty, actUnit);
      const vendor = input.preferred_vendor || opts.payload.merchant_override || cur.preferred_vendor || plan.title;
      const status = input.mark_status === 'ordered' ? 'ordered' : 'purchased';

      let linkedTxId = cur.linked_tx_id || null;
      let linkedJournalId = cur.linked_journal_id || null;
      let linkedPurchaseId = cur.linked_purchase_id || null;

      if (actLine > 0 && !linkedTxId) {
        const txId = localId('pftx');
        const journalId = localId('j_pfp');
        linkedTxId = txId;
        linkedJournalId = journalId;
        linkedPurchaseId = `pplan_${plan.id}_${cur.id}`;

        buildPlanPurchaseLedgerPosting({
          journalId,
          coaBusinessId: household.coa_business_id,
          txId,
          txDate,
          amountMinor: actLine,
          wallet,
          category: plan.budget_category,
          merchantOrVendor: vendor,
          actorUid: opts.uid,
          createdAt: nowIso,
        });

        const tx: PersonalTransaction & {
          project_plan_id?: string | null;
          project_plan_item_id?: string | null;
        } = {
          id: txId,
          household_id: hhId,
          created_by_uid: opts.uid,
          created_by_username: opts.username,
          kind: 'expense',
          wallet_id: wallet.id,
          counterparty_wallet_id: null,
          amount_minor: actLine,
          tx_date: txDate,
          period_ym: periodYm,
          category: plan.budget_category,
          merchant_or_source: vendor,
          item_name: cur.product_name,
          quantity: qty,
          unit_of_measure: cur.unit,
          unit_price_minor: actUnit > 0 ? actUnit : actLine,
          notes: input.notes || opts.payload.notes || `Project plan: ${plan.title}`,
          categorization_source: 'import',
          rule_id: null,
          journal_id: journalId,
          source_purchase_id: linkedPurchaseId,
          project_plan_id: plan.id,
          project_plan_item_id: cur.id,
          created_at: nowIso,
          updated_at: nowIso,
        };
        createdTxs.push(tx);
        pfData.transactions.unshift(tx);
        totalSpentMinor += actLine;
      }

      hhStore.items[idx] = {
        ...cur,
        quantity: qty,
        actual_unit_price_minor: actUnit,
        actual_line_total_minor: actLine,
        preferred_vendor: input.preferred_vendor ?? cur.preferred_vendor ?? null,
        purchase_status: status,
        purchased_date: status === 'purchased' ? txDate : cur.purchased_date || null,
        linked_tx_id: linkedTxId,
        linked_journal_id: linkedJournalId,
        linked_purchase_id: linkedPurchaseId,
        notes: input.notes ?? cur.notes ?? null,
        updated_at: nowIso,
      };
    }

    let nextTransportActual = plan.transport_actual_minor || 0;
    if (opts.payload.transport_actual_minor !== undefined) {
      const nextVal = Math.max(0, Math.round(opts.payload.transport_actual_minor));
      const delta = nextVal - nextTransportActual;
      nextTransportActual = nextVal;
      if (delta > 0) {
        const txId = localId('pftx');
        const journalId = localId('j_pfp');
        buildPlanPurchaseLedgerPosting({
          journalId,
          coaBusinessId: household.coa_business_id,
          txId,
          txDate,
          amountMinor: delta,
          wallet,
          category: plan.budget_category,
          merchantOrVendor: `${plan.title} Transport`,
          actorUid: opts.uid,
          createdAt: nowIso,
        });
        const tx: PersonalTransaction & {
          project_plan_id?: string | null;
          project_plan_item_id?: string | null;
        } = {
          id: txId,
          household_id: hhId,
          created_by_uid: opts.uid,
          created_by_username: opts.username,
          kind: 'expense',
          wallet_id: wallet.id,
          counterparty_wallet_id: null,
          amount_minor: delta,
          tx_date: txDate,
          period_ym: periodYm,
          category: plan.budget_category,
          merchant_or_source: opts.payload.merchant_override || `${plan.title} Transport`,
          item_name: 'Project Transport & Delivery',
          quantity: 1,
          unit_of_measure: 'trip',
          unit_price_minor: delta,
          notes: opts.payload.notes || `Transport for ${plan.title}`,
          categorization_source: 'import',
          rule_id: null,
          journal_id: journalId,
          source_purchase_id: `pplan_tr_${plan.id}_${txId}`,
          project_plan_id: plan.id,
          project_plan_item_id: null,
          created_at: nowIso,
          updated_at: nowIso,
        };
        createdTxs.push(tx);
        pfData.transactions.unshift(tx);
        totalSpentMinor += delta;
      }
    }

    const updatedWallet: PersonalWallet = {
      ...wallet,
      current_balance_minor: wallet.current_balance_minor - totalSpentMinor,
      updated_at: nowIso,
    };
    pfData.wallets = pfData.wallets.map((w) => (w.id === wallet.id ? updatedWallet : w));

    let syncedBudget: SharedBudget | null =
      pfData.budgets.find(
        (b) => b.category === plan.budget_category && b.period_ym === periodYm
      ) || null;
    if (
      !syncedBudget &&
      opts.payload.reconcile_shared_budget !== false &&
      plan.auto_reconcile_budget &&
      plan.budget_limit_minor > 0
    ) {
      syncedBudget = {
        id: localId('pfbud'),
        household_id: hhId,
        owner_uid: opts.uid,
        category: plan.budget_category,
        period_ym: periodYm,
        limit_minor: plan.budget_limit_minor,
        alert_threshold_bps: 8000,
        rollover_enabled: 0,
        notes: `Auto-linked from household plan: ${plan.title}`,
        created_by_uid: opts.uid,
        created_at: nowIso,
        updated_at: nowIso,
      };
      pfData.budgets.push(syncedBudget);
    }

    const planItems = hhStore.items.filter((i) => i.plan_id === plan.id);
    const rollup = computeProjectPlanRollup({
      plan: { ...plan, transport_actual_minor: nextTransportActual },
      items: planItems,
    });
    const updatedPlan: HouseholdProjectPlan = {
      ...plan,
      transport_actual_minor: nextTransportActual,
      status: rollup.suggested_status,
      estimated_items_minor: rollup.estimated_items_minor,
      actual_items_minor: rollup.actual_items_minor,
      estimated_total_minor: rollup.estimated_total_minor,
      actual_total_minor: rollup.actual_total_minor,
      item_count: rollup.active_item_count,
      purchased_count: rollup.purchased_count,
      completion_bps: rollup.completion_bps,
      completed_at: rollup.suggested_status === 'COMPLETED' ? plan.completed_at || nowIso : null,
      updated_at: nowIso,
    };
    hhStore.plans = hhStore.plans.map((p) => (p.id === plan.id ? updatedPlan : p));

    saveLocalPlannerStore(opts.uid, store);
    saveLocalPfBundle(opts.uid, pf);

    return {
      plan: updatedPlan,
      items: planItems,
      created_transactions: createdTxs,
      wallet: updatedWallet,
      shared_budget: syncedBudget,
      source: 'local',
    };
  }
}

export async function generateNextRecurringPlanCycle(opts: {
  token?: string | null;
  uid: string;
  username: string;
  householdId?: string | null;
  planId: string;
  targetDate?: string;
}): Promise<{
  plan: HouseholdProjectPlan;
  items: HouseholdProjectPlanItem[];
  parent_plan: HouseholdProjectPlan;
  source: 'remote' | 'local';
}> {
  try {
    const res = await v2Request<{
      ok: boolean;
      plan: HouseholdProjectPlan;
      items: HouseholdProjectPlanItem[];
      parent_plan: HouseholdProjectPlan;
    }>({
      method: 'POST',
      path: `/api/v2/planner/plans/${encodeURIComponent(opts.planId)}/recurrence`,
      token: opts.token,
      body: { household_id: opts.householdId, target_date: opts.targetDate },
      idempotencyPrefix: 'pplan_rec',
    });
    return {
      plan: res.plan,
      items: res.items || [],
      parent_plan: res.parent_plan,
      source: 'remote',
    };
  } catch (err) {
    if (!shouldFallbackToLocal(err)) throw err;
    const nowIso = new Date().toISOString();
    const pf = loadLocalPfBundle(opts.uid, opts.username);
    const hhId = opts.householdId || pf.active_household_id || pf.households[0].id;
    const store = loadLocalPlannerStore(opts.uid);
    const hhStore = store.by_household[hhId];
    const parent = hhStore?.plans.find((p) => p.id === opts.planId);
    if (!hhStore || !parent || parent.recurrence_cadence === 'NONE') {
      throw new Error('Recurring plan not found.');
    }
    const policy = resolveEffectivePlannerPolicy(hhStore.effective_rules);
    const scheduled =
      opts.targetDate ||
      parent.next_run_date ||
      computeNextScheduleDate(
        parent.target_date || nowIso.slice(0, 10),
        parent.recurrence_cadence,
        policy.term_recurrence_days,
        parent.recurrence_interval_days
      ) ||
      nowIso.slice(0, 10);
    const following = computeNextScheduleDate(
      scheduled,
      parent.recurrence_cadence,
      policy.term_recurrence_days,
      parent.recurrence_interval_days
    );
    const nextPlanId = localId('pplan');
    const srcItems = hhStore.items.filter(
      (i) => i.plan_id === parent.id && i.purchase_status !== 'skipped'
    );
    const clonedItems: HouseholdProjectPlanItem[] = srcItems.map((src, idx) => ({
      ...src,
      id: localId('pitem'),
      plan_id: nextPlanId,
      actual_unit_price_minor: null,
      actual_line_total_minor: 0,
      purchase_status: 'pending',
      purchased_date: null,
      linked_tx_id: null,
      linked_journal_id: null,
      linked_purchase_id: null,
      sort_order: idx,
      created_at: nowIso,
      updated_at: nowIso,
    }));
    const estItems = clonedItems.reduce((a, b) => a + b.est_line_total_minor, 0);
    const newPlan: HouseholdProjectPlan = {
      ...parent,
      id: nextPlanId,
      status: 'ACTIVE',
      transport_actual_minor: 0,
      estimated_items_minor: estItems,
      actual_items_minor: 0,
      estimated_total_minor: estItems + (parent.transport_est_minor || 0),
      actual_total_minor: 0,
      item_count: clonedItems.length,
      purchased_count: 0,
      completion_bps: 0,
      budget_period_ym: periodYmFromDate(scheduled),
      target_date: scheduled,
      next_run_date: following,
      last_generated_at: null,
      parent_plan_id: parent.id,
      completed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const updatedParent: HouseholdProjectPlan = {
      ...parent,
      next_run_date: following,
      last_generated_at: nowIso,
      updated_at: nowIso,
    };
    hhStore.items.push(...clonedItems);
    hhStore.plans = [
      newPlan,
      ...hhStore.plans.map((p) => (p.id === parent.id ? updatedParent : p)),
    ];
    saveLocalPlannerStore(opts.uid, store);
    return {
      plan: newPlan,
      items: clonedItems,
      parent_plan: updatedParent,
      source: 'local',
    };
  }
}
