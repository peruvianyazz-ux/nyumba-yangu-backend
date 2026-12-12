import type {
  HouseholdRole,
  PersonalHousehold,
  PersonalTransaction,
  PersonalWallet,
  SharedBudget,
} from '../personalFinance/types.ts';
import type { TransportMode } from '../types.ts';

export type ProjectPlanType =
  | 'groceries'
  | 'monthly_provisioning'
  | 'school_shopping'
  | 'furniture'
  | 'building_projects'
  | 'events'
  | 'travel'
  | 'home_improvement';

export type ProjectPlanStatus =
  | 'DRAFT'
  | 'ACTIVE'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'ARCHIVED';

export type PlanItemPurchaseStatus =
  | 'pending'
  | 'shortlisted'
  | 'ordered'
  | 'purchased'
  | 'skipped';

export type PlanRecurrenceCadence =
  | 'NONE'
  | 'WEEKLY'
  | 'BIWEEKLY'
  | 'MONTHLY'
  | 'QUARTERLY'
  | 'TERMLY'
  | 'YEARLY';

export type PlannerEffectiveRuleKey =
  | 'BUDGET_WATCH_THRESHOLD_BPS'
  | 'BUDGET_OVERRUN_ALERT_BPS'
  | 'TRANSPORT_CONTINGENCY_BPS'
  | 'TERM_RECURRENCE_DAYS';

export interface ProjectPlanEffectiveRule {
  id: string;
  household_id: string;
  rule_key: PlannerEffectiveRuleKey;
  value_int: number;
  unit: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  notes?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedPlannerPolicy {
  budget_watch_threshold_bps: number;
  budget_overrun_alert_bps: number;
  transport_contingency_bps: number;
  term_recurrence_days: number;
  has_unverified_rules: boolean;
}

export interface HouseholdProjectPlan {
  id: string;
  household_id: string;
  owner_uid: string;
  title: string;
  plan_type: ProjectPlanType;
  status: ProjectPlanStatus;
  budget_limit_minor: number;
  transport_est_minor: number;
  transport_actual_minor: number;
  estimated_items_minor: number;
  actual_items_minor: number;
  estimated_total_minor: number;
  actual_total_minor: number;
  item_count: number;
  purchased_count: number;
  completion_bps: number;
  budget_category: string;
  budget_period_ym: string;
  auto_reconcile_budget: boolean | number;
  linked_wallet_id?: string | null;
  target_date?: string | null;
  recurrence_cadence: PlanRecurrenceCadence;
  recurrence_interval_days?: number | null;
  next_run_date?: string | null;
  last_generated_at?: string | null;
  parent_plan_id?: string | null;
  origin_county?: string | null;
  origin_town?: string | null;
  destination_county?: string | null;
  destination_town?: string | null;
  transport_mode?: TransportMode | null;
  round_trip: boolean | number;
  notes?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HouseholdProjectPlanItem {
  id: string;
  household_id: string;
  plan_id: string;
  product_name: string;
  brand?: string | null;
  category?: string | null;
  quantity: number;
  unit: string;
  est_unit_price_minor: number;
  actual_unit_price_minor?: number | null;
  est_line_total_minor: number;
  actual_line_total_minor: number;
  preferred_vendor?: string | null;
  vendor_listing_id?: string | null;
  purchase_status: PlanItemPurchaseStatus;
  purchased_date?: string | null;
  linked_tx_id?: string | null;
  linked_journal_id?: string | null;
  linked_purchase_id?: string | null;
  notes?: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export type PlanBudgetHealth = 'UNBOUNDED' | 'WITHIN_BUDGET' | 'WATCH' | 'OVER_BUDGET';

export interface ProjectPlanRollup {
  plan_id: string;
  active_item_count: number;
  skipped_item_count: number;
  purchased_count: number;
  ordered_count: number;
  shortlisted_count: number;
  pending_count: number;
  completion_bps: number;
  suggested_status: ProjectPlanStatus;
  estimated_items_minor: number;
  actual_items_minor: number;
  transport_est_minor: number;
  transport_actual_minor: number;
  estimated_total_minor: number;
  actual_total_minor: number;
  budget_limit_minor: number;
  remaining_budget_minor: number;
  variance_est_vs_budget_minor: number;
  variance_actual_vs_est_minor: number;
  budget_utilization_bps: number;
  budget_health: PlanBudgetHealth;
  ledger_reconciled_minor: number;
  ledger_tx_count: number;
  shared_budget_limit_minor: number | null;
  shared_budget_category_spent_minor: number;
  shared_budget_remaining_minor: number | null;
}

export interface HouseholdProjectPlansWorkspaceSnapshot {
  household: PersonalHousehold;
  member_role: HouseholdRole;
  plans: HouseholdProjectPlan[];
  items: HouseholdProjectPlanItem[];
  effective_rules: ProjectPlanEffectiveRule[];
  wallets: PersonalWallet[];
  shared_budgets: SharedBudget[];
  transactions: Array<
    PersonalTransaction & {
      project_plan_id?: string | null;
      project_plan_item_id?: string | null;
    }
  >;
}

export interface UpsertProjectPlanPayload {
  id?: string;
  household_id?: string;
  title: string;
  plan_type: ProjectPlanType;
  status?: ProjectPlanStatus;
  budget_limit_minor: number;
  transport_est_minor?: number;
  transport_actual_minor?: number;
  budget_category?: string;
  budget_period_ym?: string;
  auto_reconcile_budget?: boolean;
  linked_wallet_id?: string | null;
  target_date?: string | null;
  recurrence_cadence?: PlanRecurrenceCadence;
  recurrence_interval_days?: number | null;
  next_run_date?: string | null;
  origin_county?: string | null;
  origin_town?: string | null;
  destination_county?: string | null;
  destination_town?: string | null;
  transport_mode?: TransportMode | null;
  round_trip?: boolean;
  notes?: string | null;
  starter_items?: Array<{
    product_name: string;
    brand?: string;
    category?: string;
    quantity: number;
    unit: string;
    est_unit_price_minor: number;
    preferred_vendor?: string;
    notes?: string;
  }>;
}

export interface UpsertProjectPlanItemPayload {
  id?: string;
  product_name: string;
  brand?: string | null;
  category?: string | null;
  quantity: number;
  unit: string;
  est_unit_price_minor: number;
  actual_unit_price_minor?: number | null;
  preferred_vendor?: string | null;
  vendor_listing_id?: string | null;
  purchase_status?: PlanItemPurchaseStatus;
  notes?: string | null;
  sort_order?: number;
}

export interface RecordPlanPurchaseItemInput {
  item_id: string;
  actual_unit_price_minor: number;
  quantity?: number;
  preferred_vendor?: string | null;
  notes?: string | null;
  mark_status?: 'purchased' | 'ordered';
}

export interface RecordPlanPurchasePayload {
  household_id?: string;
  wallet_id: string;
  tx_date: string;
  merchant_override?: string | null;
  notes?: string | null;
  items: RecordPlanPurchaseItemInput[];
  transport_actual_minor?: number;
  reconcile_shared_budget?: boolean;
}

export interface RecordPlanPurchaseResult {
  plan: HouseholdProjectPlan;
  items: HouseholdProjectPlanItem[];
  created_transactions: Array<
    PersonalTransaction & {
      project_plan_id?: string | null;
      project_plan_item_id?: string | null;
    }
  >;
  wallet: PersonalWallet;
  shared_budget: SharedBudget | null;
}
