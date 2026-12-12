import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { PostingJournalInput } from '../accounting/posting.ts';
import {
  addIsoDays,
  addMonthsIso,
  buildPersonalFinanceJournalInput,
  clampInt,
  kesToMinorInt,
  minorIntToKes,
  PERSONAL_FINANCE_EXPENSE_CATEGORIES,
} from '../personalFinance/engine.ts';
import type {
  PersonalTransaction,
  PersonalWallet,
  SharedBudget,
} from '../personalFinance/types.ts';
import type { JournalEntryRecord, Purchase } from '../types.ts';
import type {
  HouseholdProjectPlan,
  HouseholdProjectPlanItem,
  PlanBudgetHealth,
  PlanItemPurchaseStatus,
  PlanRecurrenceCadence,
  PlannerEffectiveRuleKey,
  ProjectPlanEffectiveRule,
  ProjectPlanRollup,
  ProjectPlanStatus,
  ProjectPlanType,
  ResolvedPlannerPolicy,
} from './types.ts';

export { kesToMinorInt, minorIntToKes };

export interface ProjectPlanTypeMeta {
  type: ProjectPlanType;
  label: string;
  shortLabel: string;
  description: string;
  defaultBudgetCategory: string;
  defaultCadence: PlanRecurrenceCadence;
  accentHex: string;
  starterItems: Array<{
    product_name: string;
    category: string;
    quantity: number;
    unit: string;
    est_unit_price_kes: number;
  }>;
}

export const PROJECT_PLAN_TYPE_META: Record<ProjectPlanType, ProjectPlanTypeMeta> = {
  groceries: {
    type: 'groceries',
    label: 'Groceries',
    shortLabel: 'Groceries',
    description: 'Weekly market basket, fresh produce, dairy, meat and daily kitchen staples.',
    defaultBudgetCategory: 'Groceries & Pantry',
    defaultCadence: 'WEEKLY',
    accentHex: '#0F5132',
    starterItems: [
      { product_name: 'Tomatoes (Fresh)', category: 'Produce', quantity: 2, unit: 'kg', est_unit_price_kes: 140 },
      { product_name: 'Fresh Milk 500ml', category: 'Dairy', quantity: 6, unit: 'pkt', est_unit_price_kes: 65 },
      { product_name: 'Sukuma Wiki / Spinach', category: 'Produce', quantity: 4, unit: 'bunch', est_unit_price_kes: 30 },
      { product_name: 'Bread 400g', category: 'Bakery', quantity: 2, unit: 'loaf', est_unit_price_kes: 65 },
    ],
  },
  monthly_provisioning: {
    type: 'monthly_provisioning',
    label: 'Monthly Provisioning',
    shortLabel: 'Provisioning',
    description: 'Bulk dry foods, cooking oil, flour, rice, detergents and household stock-up.',
    defaultBudgetCategory: 'Groceries & Pantry',
    defaultCadence: 'MONTHLY',
    accentHex: '#1F5FCF',
    starterItems: [
      { product_name: 'Maize Meal (Unga) 2kg', category: 'Dry Goods', quantity: 4, unit: 'pkt', est_unit_price_kes: 175 },
      { product_name: 'Basmati / Pishori Rice 2kg', category: 'Dry Goods', quantity: 2, unit: 'pkt', est_unit_price_kes: 420 },
      { product_name: 'Cooking Oil 2L', category: 'Pantry', quantity: 1, unit: 'bottle', est_unit_price_kes: 680 },
      { product_name: 'Washing Detergent 1kg', category: 'Cleaning', quantity: 2, unit: 'pkt', est_unit_price_kes: 360 },
    ],
  },
  school_shopping: {
    type: 'school_shopping',
    label: 'School Shopping',
    shortLabel: 'School',
    description: 'Back-to-school uniforms, stationery, textbooks, boarding essentials and term kit.',
    defaultBudgetCategory: 'Education & Books',
    defaultCadence: 'TERMLY',
    accentHex: '#4338CA',
    starterItems: [
      { product_name: 'Exercise Books (200pg Pack)', category: 'Stationery', quantity: 2, unit: 'pack', est_unit_price_kes: 650 },
      { product_name: 'School Uniform Shirt / Blouse', category: 'Uniforms', quantity: 2, unit: 'pc', est_unit_price_kes: 850 },
      { product_name: 'School Shoes', category: 'Uniforms', quantity: 1, unit: 'pair', est_unit_price_kes: 2400 },
      { product_name: 'Mathematical Set & Pens', category: 'Stationery', quantity: 1, unit: 'set', est_unit_price_kes: 350 },
    ],
  },
  furniture: {
    type: 'furniture',
    label: 'Furniture',
    shortLabel: 'Furniture',
    description: 'Living room, bedroom, dining sets, mattresses and custom carpenter deliveries.',
    defaultBudgetCategory: 'Cleaning & Home',
    defaultCadence: 'NONE',
    accentHex: '#9A3412',
    starterItems: [
      { product_name: 'Orthopaedic Mattress 5x6', category: 'Bedroom', quantity: 1, unit: 'pc', est_unit_price_kes: 18500 },
      { product_name: 'Hardwood Bed Frame', category: 'Bedroom', quantity: 1, unit: 'pc', est_unit_price_kes: 22000 },
      { product_name: 'Delivery & Offloading Pickup', category: 'Logistics', quantity: 1, unit: 'trip', est_unit_price_kes: 2500 },
    ],
  },
  building_projects: {
    type: 'building_projects',
    label: 'Building Projects',
    shortLabel: 'Building',
    description: 'Cement, ballast, rebar, roofing, plumbing and site labour milestone tracking.',
    defaultBudgetCategory: 'Rent & Housing',
    defaultCadence: 'NONE',
    accentHex: '#B45309',
    starterItems: [
      { product_name: 'Portland Cement 50kg', category: 'Masonry', quantity: 20, unit: 'bag', est_unit_price_kes: 780 },
      { product_name: 'River Sand (Lorry Load)', category: 'Aggregates', quantity: 1, unit: 'load', est_unit_price_kes: 14500 },
      { product_name: 'D12 Steel Rebar Bars', category: 'Steel', quantity: 15, unit: 'bar', est_unit_price_kes: 1250 },
    ],
  },
  events: {
    type: 'events',
    label: 'Events',
    shortLabel: 'Events',
    description: 'Ruracio, birthdays, family gatherings, catering, tents, decor and sound.',
    defaultBudgetCategory: 'Dining & Takeaways',
    defaultCadence: 'NONE',
    accentHex: '#BE185D',
    starterItems: [
      { product_name: 'Tent & Chairs Hire', category: 'Venue Setup', quantity: 1, unit: 'set', est_unit_price_kes: 8500 },
      { product_name: 'Catering & Beverages', category: 'Food & Drinks', quantity: 30, unit: 'plate', est_unit_price_kes: 550 },
      { product_name: 'Cake & Decor Supplies', category: 'Decor', quantity: 1, unit: 'bundle', est_unit_price_kes: 4500 },
    ],
  },
  travel: {
    type: 'travel',
    label: 'Travel',
    shortLabel: 'Travel',
    description: 'Upcountry trips, holiday transport, SGR/bus fares, accommodation and fuel.',
    defaultBudgetCategory: 'Transport & Fuel',
    defaultCadence: 'NONE',
    accentHex: '#0369A1',
    starterItems: [
      { product_name: 'SGR / Coach Tickets (Return)', category: 'Transit', quantity: 2, unit: 'ticket', est_unit_price_kes: 3000 },
      { product_name: 'Accommodation Night(s)', category: 'Lodging', quantity: 2, unit: 'night', est_unit_price_kes: 5500 },
      { product_name: 'Road Meals & Incidentals', category: 'Meals', quantity: 1, unit: 'allowance', est_unit_price_kes: 3000 },
    ],
  },
  home_improvement: {
    type: 'home_improvement',
    label: 'Home Improvement',
    shortLabel: 'Home Fix',
    description: 'Painting, solar backup, shelving, plumbing repairs, curtains and fittings.',
    defaultBudgetCategory: 'Cleaning & Home',
    defaultCadence: 'NONE',
    accentHex: '#0F766E',
    starterItems: [
      { product_name: 'Interior Emulsion Paint 20L', category: 'Finishing', quantity: 1, unit: 'bucket', est_unit_price_kes: 6400 },
      { product_name: 'Rollers, Brushes & Masking Tape', category: 'Tools', quantity: 1, unit: 'kit', est_unit_price_kes: 1450 },
      { product_name: 'LED Ceiling Fittings', category: 'Electrical', quantity: 4, unit: 'pc', est_unit_price_kes: 850 },
    ],
  },
};

export const PROJECT_PLAN_TYPES: readonly ProjectPlanType[] = [
  'groceries',
  'monthly_provisioning',
  'school_shopping',
  'furniture',
  'building_projects',
  'events',
  'travel',
  'home_improvement',
];

export const PLAN_ITEM_STATUSES: readonly PlanItemPurchaseStatus[] = [
  'pending',
  'shortlisted',
  'ordered',
  'purchased',
  'skipped',
];

export const PLAN_RECURRENCE_CADENCES: readonly PlanRecurrenceCadence[] = [
  'NONE',
  'WEEKLY',
  'BIWEEKLY',
  'MONTHLY',
  'QUARTERLY',
  'TERMLY',
  'YEARLY',
];

export function mapPlanTypeToLedgerCategory(planType: ProjectPlanType): string {
  const mapped = PROJECT_PLAN_TYPE_META[planType]?.defaultBudgetCategory || 'Miscellaneous';
  return PERSONAL_FINANCE_EXPENSE_CATEGORIES.includes(mapped) ? mapped : 'Miscellaneous';
}

export function computeLineTotalMinor(quantity: number, unitPriceMinor: number): number {
  const q = Number(quantity || 0);
  const p = Math.trunc(Number(unitPriceMinor || 0));
  if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(p) || p <= 0) return 0;
  return Math.max(0, Math.round(q * p));
}

export function resolveEffectivePlannerPolicy(
  rules: readonly ProjectPlanEffectiveRule[],
  asOfIsoDate?: string
): ResolvedPlannerPolicy {
  const asOf = (asOfIsoDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const defaults: Record<PlannerEffectiveRuleKey, number> = {
    BUDGET_WATCH_THRESHOLD_BPS: 8000,
    BUDGET_OVERRUN_ALERT_BPS: 10000,
    TRANSPORT_CONTINGENCY_BPS: 1000,
    TERM_RECURRENCE_DAYS: 90,
  };

  let hasUnverified = false;
  const pickValue = (key: PlannerEffectiveRuleKey): number => {
    const matching = rules
      .filter(
        (r) =>
          r.rule_key === key &&
          r.effective_from <= asOf &&
          (!r.effective_to || r.effective_to >= asOf)
      )
      .sort((a, b) => {
        const aIsHousehold = a.household_id !== '__default__' ? 1 : 0;
        const bIsHousehold = b.household_id !== '__default__' ? 1 : 0;
        if (aIsHousehold !== bIsHousehold) return bIsHousehold - aIsHousehold;
        return b.effective_from.localeCompare(a.effective_from);
      });
    const winner = matching[0];
    if (!winner) {
      hasUnverified = true;
      return defaults[key];
    }
    if (winner.verification_status === 'NEEDS_VERIFICATION') {
      hasUnverified = true;
    }
    return Math.trunc(Number(winner.value_int || defaults[key]));
  };

  return {
    budget_watch_threshold_bps: clampInt(pickValue('BUDGET_WATCH_THRESHOLD_BPS'), 1000, 10000),
    budget_overrun_alert_bps: clampInt(pickValue('BUDGET_OVERRUN_ALERT_BPS'), 5000, 20000),
    transport_contingency_bps: clampInt(pickValue('TRANSPORT_CONTINGENCY_BPS'), 0, 5000),
    term_recurrence_days: clampInt(pickValue('TERM_RECURRENCE_DAYS'), 30, 180),
    has_unverified_rules: hasUnverified,
  };
}

export function computeNextScheduleDate(
  currentIsoDate: string,
  cadence: PlanRecurrenceCadence,
  termRecurrenceDays = 90,
  customIntervalDays?: number | null
): string | null {
  if (cadence === 'NONE') return null;
  const base = String(currentIsoDate || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  if (customIntervalDays && Number.isFinite(customIntervalDays) && customIntervalDays > 0) {
    return addIsoDays(base, Math.round(customIntervalDays));
  }
  if (cadence === 'WEEKLY') return addIsoDays(base, 7);
  if (cadence === 'BIWEEKLY') return addIsoDays(base, 14);
  if (cadence === 'MONTHLY') return addMonthsIso(base, 1);
  if (cadence === 'QUARTERLY') return addMonthsIso(base, 3);
  if (cadence === 'TERMLY') return addIsoDays(base, clampInt(termRecurrenceDays, 30, 180));
  if (cadence === 'YEARLY') return addMonthsIso(base, 12);
  return null;
}

export function computeTransportWithContingencyMinor(
  baseFareMinor: number,
  contingencyBps: number
): number {
  const base = Math.max(0, Math.trunc(Number(baseFareMinor || 0)));
  if (base === 0) return 0;
  const buffer = Math.round((base * Math.max(0, contingencyBps)) / 10000);
  return base + buffer;
}

export function computeProjectPlanRollup(opts: {
  plan: HouseholdProjectPlan;
  items: readonly HouseholdProjectPlanItem[];
  sharedBudgets?: readonly SharedBudget[];
  transactions?: ReadonlyArray<
    PersonalTransaction & {
      project_plan_id?: string | null;
      project_plan_item_id?: string | null;
    }
  >;
  policy?: ResolvedPlannerPolicy;
}): ProjectPlanRollup {
  const { plan, items } = opts;
  const policy = opts.policy || resolveEffectivePlannerPolicy([]);
  const activeItems = items.filter((i) => i.purchase_status !== 'skipped');
  const skippedItems = items.filter((i) => i.purchase_status === 'skipped');

  let purchasedCount = 0;
  let orderedCount = 0;
  let shortlistedCount = 0;
  let pendingCount = 0;
  let estimatedItemsMinor = 0;
  let actualItemsMinor = 0;

  for (const item of activeItems) {
    const estLine =
      item.est_line_total_minor > 0
        ? Math.trunc(item.est_line_total_minor)
        : computeLineTotalMinor(item.quantity, item.est_unit_price_minor);
    estimatedItemsMinor += estLine;

    if (item.purchase_status === 'purchased') {
      purchasedCount += 1;
      const actUnit =
        item.actual_unit_price_minor !== null && item.actual_unit_price_minor !== undefined
          ? Math.trunc(item.actual_unit_price_minor)
          : Math.trunc(item.est_unit_price_minor);
      const actLine =
        item.actual_line_total_minor > 0
          ? Math.trunc(item.actual_line_total_minor)
          : computeLineTotalMinor(item.quantity, actUnit);
      actualItemsMinor += actLine;
    } else {
      if (item.purchase_status === 'ordered') orderedCount += 1;
      else if (item.purchase_status === 'shortlisted') shortlistedCount += 1;
      else pendingCount += 1;
      if (item.actual_line_total_minor > 0) {
        actualItemsMinor += Math.trunc(item.actual_line_total_minor);
      }
    }
  }

  const transportEstMinor = Math.max(0, Math.trunc(plan.transport_est_minor || 0));
  const transportActualMinor = Math.max(0, Math.trunc(plan.transport_actual_minor || 0));
  const estimatedTotalMinor = estimatedItemsMinor + transportEstMinor;
  const actualTotalMinor = actualItemsMinor + transportActualMinor;

  const completionBps =
    activeItems.length > 0
      ? Math.min(10000, Math.round((purchasedCount * 10000) / activeItems.length))
      : 0;

  let suggestedStatus: ProjectPlanStatus = plan.status;
  if (plan.status !== 'ARCHIVED') {
    if (activeItems.length > 0 && purchasedCount === activeItems.length) {
      suggestedStatus = 'COMPLETED';
    } else if (purchasedCount > 0 || orderedCount > 0 || actualTotalMinor > 0) {
      suggestedStatus = 'IN_PROGRESS';
    } else if (plan.status === 'COMPLETED' || plan.status === 'IN_PROGRESS') {
      suggestedStatus = 'ACTIVE';
    }
  }

  const budgetLimitMinor = Math.max(0, Math.trunc(plan.budget_limit_minor || 0));
  const remainingBudgetMinor =
    budgetLimitMinor > 0 ? budgetLimitMinor - actualTotalMinor : 0;
  const varianceEstVsBudgetMinor =
    budgetLimitMinor > 0 ? estimatedTotalMinor - budgetLimitMinor : 0;
  const varianceActualVsEstMinor = actualTotalMinor - estimatedTotalMinor;
  const budgetUtilizationBps =
    budgetLimitMinor > 0 ? Math.round((actualTotalMinor * 10000) / budgetLimitMinor) : 0;

  let budgetHealth: PlanBudgetHealth = 'UNBOUNDED';
  if (budgetLimitMinor > 0) {
    if (budgetUtilizationBps >= policy.budget_overrun_alert_bps) {
      budgetHealth = 'OVER_BUDGET';
    } else if (budgetUtilizationBps >= policy.budget_watch_threshold_bps) {
      budgetHealth = 'WATCH';
    } else {
      budgetHealth = 'WITHIN_BUDGET';
    }
  }

  const linkedTxs = (opts.transactions || []).filter(
    (t) => t.project_plan_id === plan.id && t.kind === 'expense'
  );
  const ledgerReconciledMinor = linkedTxs.reduce(
    (acc, t) => acc + Math.max(0, Math.trunc(t.amount_minor || 0)),
    0
  );

  const matchingBudget = (opts.sharedBudgets || []).find(
    (b) => b.category === plan.budget_category && b.period_ym === plan.budget_period_ym
  );
  const categorySpentMinor = (opts.transactions || [])
    .filter(
      (t) =>
        (t.kind === 'expense' || t.kind === 'bill_payment') &&
        t.period_ym === plan.budget_period_ym &&
        t.category === plan.budget_category
    )
    .reduce((acc, t) => acc + Math.max(0, Math.trunc(t.amount_minor || 0)), 0);

  return {
    plan_id: plan.id,
    active_item_count: activeItems.length,
    skipped_item_count: skippedItems.length,
    purchased_count: purchasedCount,
    ordered_count: orderedCount,
    shortlisted_count: shortlistedCount,
    pending_count: pendingCount,
    completion_bps: completionBps,
    suggested_status: suggestedStatus,
    estimated_items_minor: estimatedItemsMinor,
    actual_items_minor: actualItemsMinor,
    transport_est_minor: transportEstMinor,
    transport_actual_minor: transportActualMinor,
    estimated_total_minor: estimatedTotalMinor,
    actual_total_minor: actualTotalMinor,
    budget_limit_minor: budgetLimitMinor,
    remaining_budget_minor: remainingBudgetMinor,
    variance_est_vs_budget_minor: varianceEstVsBudgetMinor,
    variance_actual_vs_est_minor: varianceActualVsEstMinor,
    budget_utilization_bps: budgetUtilizationBps,
    budget_health: budgetHealth,
    ledger_reconciled_minor: ledgerReconciledMinor,
    ledger_tx_count: linkedTxs.length,
    shared_budget_limit_minor: matchingBudget ? Math.trunc(matchingBudget.limit_minor) : null,
    shared_budget_category_spent_minor: categorySpentMinor,
    shared_budget_remaining_minor: matchingBudget
      ? Math.trunc(matchingBudget.limit_minor) - categorySpentMinor
      : null,
  };
}

export function buildPlanPurchaseLedgerPosting(opts: {
  journalId: string;
  coaBusinessId: string;
  txId: string;
  txDate: string;
  amountMinor: number;
  wallet: Pick<PersonalWallet, 'id' | 'name' | 'coa_account_code' | 'wallet_type'>;
  category: string;
  merchantOrVendor: string;
  actorUid?: string;
  createdAt?: string;
}): {
  journalInput: PostingJournalInput;
  balancedEntry: JournalEntryRecord;
} {
  const journalInput = buildPersonalFinanceJournalInput({
    journalId: opts.journalId,
    coaBusinessId: opts.coaBusinessId,
    txId: opts.txId,
    txDate: opts.txDate,
    kind: 'expense',
    amountMinor: opts.amountMinor,
    wallet: opts.wallet,
    category: opts.category,
    merchantOrSource: opts.merchantOrVendor,
    actorUid: opts.actorUid,
    createdAt: opts.createdAt,
  });

  const balancedEntry = buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.coaBusinessId,
    branch_id: 'main',
    entry_date: opts.txDate,
    source_type: journalInput.source_type,
    source_id: opts.txId,
    memo: journalInput.memo,
    currency: 'KES',
    fx_rate: 1,
    lines: journalInput.lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorIntToKes(l.debit_minor || 0),
      credit_kes: minorIntToKes(l.credit_minor || 0),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
    created_by: opts.actorUid,
    created_at: opts.createdAt,
  });

  return { journalInput, balancedEntry };
}

export function buildClientPurchaseRecordFromPlanItem(opts: {
  purchaseId: string;
  item: HouseholdProjectPlanItem;
  planTitle: string;
  boughtDate: string;
  actualUnitPriceMinor: number;
  quantity: number;
  merchant: string;
  username: string;
}): Purchase {
  const unitPriceKes = minorIntToKes(opts.actualUnitPriceMinor);
  return {
    id: opts.purchaseId,
    product: opts.item.product_name,
    ...(opts.item.brand ? { brand: opts.item.brand } : {}),
    bought: opts.boughtDate,
    qty: opts.quantity,
    unit: opts.item.unit || 'unit(s)',
    unit_price: unitPriceKes,
    store: opts.merchant,
    depleted: '',
    note: `Project plan: ${opts.planTitle}`,
    by: opts.username,
  };
}
