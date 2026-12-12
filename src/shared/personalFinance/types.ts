import type { Purchase, SubscriptionRecord } from '../types.ts';

export type WalletType = 'cash' | 'mpesa' | 'bank' | 'sacco';

export type PersonalTransactionKind =
  | 'income'
  | 'expense'
  | 'transfer'
  | 'bill_payment'
  | 'goal_contribution'
  | 'goal_withdrawal'
  | 'debt_payment';

export type HouseholdRole = 'owner' | 'admin' | 'editor' | 'contributor' | 'viewer';

export type CategoryRuleMatchType = 'exact' | 'contains' | 'starts_with';

export type BillCadence = 'WEEKLY' | 'BIWEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

export type DebtType =
  | 'loan'
  | 'sacco'
  | 'mobile_loan'
  | 'credit_card'
  | 'chama'
  | 'informal';

export type PersonalFinanceRuleKey =
  | 'ANOMALY_Z_THRESHOLD_BPS'
  | 'ANOMALY_MIN_HISTORY_COUNT'
  | 'RECURRING_AMOUNT_TOLERANCE_BPS'
  | 'FORECAST_LOOKBACK_DAYS'
  | 'BUDGET_ALERT_DEFAULT_BPS'
  | 'INFLATION_MIN_SPAN_DAYS';

export interface PersonalHousehold {
  id: string;
  name: string;
  owner_uid: string;
  currency: string;
  coa_business_id: string;
  my_role?: HouseholdRole;
  created_at: string;
  updated_at: string;
}

export interface PersonalHouseholdMember {
  household_id: string;
  member_uid: string;
  username: string;
  role: HouseholdRole;
  invited_by?: string | null;
  active: boolean | number;
  created_at: string;
  updated_at: string;
}

export interface PersonalWallet {
  id: string;
  household_id: string;
  owner_uid: string;
  name: string;
  wallet_type: WalletType;
  provider_name?: string | null;
  account_ref?: string | null;
  currency: string;
  coa_account_code: string;
  opening_balance_minor: number;
  current_balance_minor: number;
  active: boolean | number;
  created_at: string;
  updated_at: string;
}

export interface PersonalTransaction {
  id: string;
  household_id: string;
  created_by_uid: string;
  created_by_username?: string | null;
  kind: PersonalTransactionKind;
  wallet_id: string;
  counterparty_wallet_id?: string | null;
  amount_minor: number;
  tx_date: string;
  period_ym: string;
  category: string;
  merchant_or_source: string;
  item_name?: string | null;
  quantity: number;
  unit_of_measure?: string | null;
  unit_price_minor?: number | null;
  notes?: string | null;
  categorization_source: 'manual' | 'learned_rule' | 'keyword' | 'import';
  rule_id?: string | null;
  journal_id?: string | null;
  source_purchase_id?: string | null;
  idempotency_key?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CategoryRule {
  id: string;
  household_id: string;
  owner_uid: string;
  pattern: string;
  match_type: CategoryRuleMatchType;
  tx_kind: 'expense' | 'income' | 'any';
  category: string;
  priority: number;
  confidence_hits: number;
  learned_from_corrections: number;
  active: boolean | number;
  last_used_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RecurringBill {
  id: string;
  household_id: string;
  owner_uid: string;
  title: string;
  kind: 'bill' | 'subscription' | 'income';
  category: string;
  merchant_or_source: string;
  amount_minor: number;
  cadence: BillCadence;
  next_due_date: string;
  reminder_days_before: number;
  wallet_id?: string | null;
  last_paid_date?: string | null;
  detected_from_history: boolean | number;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  created_at: string;
  updated_at: string;
}

export interface SavingsGoal {
  id: string;
  household_id: string;
  owner_uid: string;
  title: string;
  target_minor: number;
  current_minor: number;
  target_date?: string | null;
  monthly_target_minor: number;
  linked_wallet_id?: string | null;
  status: 'ACTIVE' | 'COMPLETED' | 'PAUSED';
  created_at: string;
  updated_at: string;
}

export interface GoalContribution {
  id: string;
  household_id: string;
  goal_id: string;
  wallet_id: string;
  amount_minor: number;
  tx_date: string;
  direction: 'CONTRIBUTE' | 'WITHDRAW';
  notes?: string | null;
  journal_id?: string | null;
  created_by_uid: string;
  created_at: string;
}

export interface DebtAccount {
  id: string;
  household_id: string;
  owner_uid: string;
  lender: string;
  title: string;
  debt_type: DebtType;
  principal_minor: number;
  balance_minor: number;
  apr_bps: number;
  min_payment_minor: number;
  due_day_of_month: number;
  linked_wallet_id?: string | null;
  status: 'ACTIVE' | 'PAID_OFF' | 'PAUSED';
  created_at: string;
  updated_at: string;
}

export interface DebtPayment {
  id: string;
  household_id: string;
  debt_id: string;
  wallet_id: string;
  amount_minor: number;
  principal_minor: number;
  interest_minor: number;
  tx_date: string;
  notes?: string | null;
  journal_id?: string | null;
  created_by_uid: string;
  created_at: string;
}

export interface SharedBudget {
  id: string;
  household_id: string;
  owner_uid: string;
  category: string;
  period_ym: string;
  limit_minor: number;
  alert_threshold_bps: number;
  rollover_enabled: boolean | number;
  notes?: string | null;
  created_by_uid: string;
  created_at: string;
  updated_at: string;
}

export interface EffectiveFinanceRule {
  id: string;
  household_id: string;
  rule_key: PersonalFinanceRuleKey;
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

export interface ResolvedFinancePolicy {
  anomaly_z_threshold_bps: number;
  anomaly_min_history_count: number;
  recurring_amount_tolerance_bps: number;
  forecast_lookback_days: number;
  budget_alert_default_bps: number;
  inflation_min_span_days: number;
  has_unverified_rules: boolean;
}

export interface CategorisationResult {
  category: string;
  source: 'manual' | 'learned_rule' | 'keyword';
  rule_id: string | null;
  confidence: number;
}

export interface BillReminder {
  bill_id: string;
  title: string;
  kind: RecurringBill['kind'];
  category: string;
  amount_minor: number;
  next_due_date: string;
  days_until_due: number;
  status_band: 'OVERDUE' | 'DUE_SOON' | 'UPCOMING';
  wallet_id?: string | null;
}

export interface DebtPayoffPerDebt {
  debt_id: string;
  title: string;
  lender: string;
  starting_balance_minor: number;
  apr_bps: number;
  min_payment_minor: number;
  months_to_payoff: number;
  payoff_date: string;
  total_interest_minor: number;
  total_paid_minor: number;
}

export interface DebtPayoffSchedulePoint {
  month_index: number;
  period_ym: string;
  remaining_balance_minor: number;
  monthly_payment_minor: number;
  monthly_interest_minor: number;
  cumulative_interest_minor: number;
}

export interface DebtPayoffProjection {
  strategy: 'avalanche' | 'snowball';
  extra_monthly_minor: number;
  total_starting_balance_minor: number;
  months_to_debt_free: number;
  payoff_date: string;
  total_interest_minor: number;
  total_paid_minor: number;
  capped_at_max_horizon: boolean;
  per_debt: DebtPayoffPerDebt[];
  schedule: DebtPayoffSchedulePoint[];
}

export interface DetectedRecurringPayment {
  signature: string;
  merchant_or_source: string;
  category: string;
  cadence: BillCadence;
  avg_amount_minor: number;
  occurrences: number;
  last_date: string;
  next_expected_date: string;
  confidence_pct: number;
  already_tracked: boolean;
}

export interface SpendingAnomalyAlert {
  id: string;
  tx_id: string;
  tx_date: string;
  category: string;
  merchant_or_source: string;
  amount_minor: number;
  baseline_median_minor: number;
  deviation_ratio: number;
  severity: 'MEDIUM' | 'HIGH';
  reason: string;
}

export interface BudgetOverrunStatus {
  budget_id: string;
  category: string;
  period_ym: string;
  limit_minor: number;
  spent_minor: number;
  projected_month_end_minor: number;
  p10_minor: number;
  p50_minor: number;
  p90_minor: number;
  overrun_probability_pct: number;
  utilization_pct: number;
  status: 'ON_TRACK' | 'WATCH' | 'AT_RISK' | 'EXCEEDED';
}

export interface MonthlyForecastBucket {
  period_ym: string;
  projected_spend_minor: number;
  p10_minor: number;
  p90_minor: number;
  projected_income_minor: number;
}

export interface MonthlySpendingForecast {
  period_ym: string;
  as_of_date: string;
  days_elapsed: number;
  days_in_month: number;
  days_remaining: number;
  month_to_date_spend_minor: number;
  month_to_date_income_minor: number;
  projected_month_end_spend_minor: number;
  projected_p10_minor: number;
  projected_p50_minor: number;
  projected_p90_minor: number;
  projected_savings_minor: number;
  overall_budget_limit_minor: number;
  overall_overrun_probability_pct: number;
  next_3_months: MonthlyForecastBucket[];
  budget_statuses: BudgetOverrunStatus[];
}

export interface PersonalInflationItem {
  item_key: string;
  label: string;
  unit: string;
  baseline_date: string;
  baseline_unit_price_minor: number;
  latest_date: string;
  latest_unit_price_minor: number;
  price_change_pct: number;
  observations: number;
  total_spend_minor: number;
}

export interface PersonalInflationReport {
  overall_inflation_pct: number;
  basket_weight_total_minor: number;
  tracked_items_count: number;
  items: PersonalInflationItem[];
  monthly_unit_index: Array<{ period_ym: string; index_value: number }>;
}

export interface PersonalFinanceDatasetPayload {
  household_id: string;
  as_of_date: string;
  transactions: PersonalTransaction[];
  purchases: Purchase[];
  subscriptions: SubscriptionRecord[];
  bills: RecurringBill[];
  budgets: SharedBudget[];
  debts: DebtAccount[];
  effective_rules: EffectiveFinanceRule[];
  extra_debt_monthly_minor?: number;
  monte_carlo_trials?: number;
}

export interface PersonalFinanceInsightsResult {
  policy: ResolvedFinancePolicy;
  forecast: MonthlySpendingForecast;
  anomalies: SpendingAnomalyAlert[];
  detected_recurring: DetectedRecurringPayment[];
  inflation: PersonalInflationReport;
  bill_reminders: BillReminder[];
  debt_avalanche: DebtPayoffProjection;
  debt_snowball: DebtPayoffProjection;
}

export interface PersonalFinanceWorkspaceSnapshot {
  household: PersonalHousehold;
  households: PersonalHousehold[];
  members: PersonalHouseholdMember[];
  wallets: PersonalWallet[];
  transactions: PersonalTransaction[];
  rules: CategoryRule[];
  bills: RecurringBill[];
  goals: SavingsGoal[];
  goal_contributions: GoalContribution[];
  debts: DebtAccount[];
  debt_payments: DebtPayment[];
  budgets: SharedBudget[];
  effective_rules: EffectiveFinanceRule[];
}

export interface PersonalFinanceWorkerRequest {
  id: string;
  type: 'COMPUTE_PERSONAL_FINANCE_INSIGHTS';
  payload: PersonalFinanceDatasetPayload;
}

export type PersonalFinanceWorkerResponse =
  | {
      id: string;
      type: 'COMPUTE_PERSONAL_FINANCE_INSIGHTS';
      ok: true;
      result: PersonalFinanceInsightsResult;
    }
  | {
      id: string;
      type: 'COMPUTE_PERSONAL_FINANCE_INSIGHTS';
      ok: false;
      error: string;
    };
