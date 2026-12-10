export type EventPaymentMethod = 'cash' | 'mpesa' | 'bank' | 'credit';

export type ErpEventStatus =
  | 'DRAFT'
  | 'PUBLISHED'
  | 'ON_SALE'
  | 'CHECKIN_OPEN'
  | 'COMPLETED'
  | 'CANCELLED';

export type EventPolicyRuleKey =
  | 'DEFAULT_TICKET_TAX_TY_CD'
  | 'DEFAULT_EXPENSE_TAX_TY_CD'
  | 'DEFAULT_REFUND_FEE_BPS'
  | 'REFUND_CUTOFF_HOURS_BEFORE_EVENT'
  | 'SPONSOR_REVENUE_DEFER_UNTIL_EVENT'
  | 'TICKET_DEFER_ACCOUNT_CODE';

export interface EventPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: EventPolicyRuleKey;
  value_int: number;
  text_value?: string | null;
  unit: string;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  notes?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ErpEventRecord {
  id: string;
  business_id: string;
  branch_id: string;
  legal_entity_id?: string | null;
  event_code: string;
  title: string;
  event_type: string;
  category: string;
  venue: string;
  county: string;
  event_date: string;
  end_date?: string | null;
  start_time: string;
  end_time?: string | null;
  capacity: number;
  budget_minor: number;
  currency: string;
  organizer_name?: string | null;
  dress_code?: string | null;
  age_requirement?: string | null;
  description?: string | null;
  consumer_event_id?: string | null;
  consumer_published: number;
  consumer_featured: number;
  revenue_recognized: number;
  recognized_at?: string | null;
  status: ErpEventStatus;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EventTicketCategoryRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  code: string;
  name: string;
  tier_group: string;
  price_minor: number;
  capacity: number;
  sold_count: number;
  refunded_count: number;
  sale_window_start: string;
  sale_window_end: string;
  tax_ty_cd: string;
  tax_inclusive: number;
  perks_json?: string | null;
  sort_order: number;
  active: number;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface EventTicketOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  category_id: string;
  order_no: string;
  buyer_name: string;
  buyer_phone?: string | null;
  buyer_email?: string | null;
  qty: number;
  unit_price_minor: number;
  discount_minor: number;
  net_minor: number;
  tax_minor: number;
  total_minor: number;
  refunded_minor: number;
  refunded_qty: number;
  tax_ty_cd: string;
  payment_method: EventPaymentMethod;
  payment_reference?: string | null;
  promo_campaign_id?: string | null;
  promo_code?: string | null;
  schedule_id?: string | null;
  origin_journal_id?: string | null;
  release_journal_id?: string | null;
  deferred_status: 'DEFERRED' | 'RECOGNIZED' | 'REFUNDED' | 'FREE';
  revenue_recognized_at?: string | null;
  order_date: string;
  status: 'PAID' | 'PARTIALLY_REFUNDED' | 'REFUNDED';
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type QrTicketStatus = 'VALID' | 'CHECKED_IN' | 'REFUNDED' | 'CANCELLED';

export interface EventQrTicketRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  category_id: string;
  order_id: string;
  ticket_code: string;
  qr_token: string;
  holder_name: string;
  holder_phone?: string | null;
  seat_label?: string | null;
  status: QrTicketStatus;
  checked_in_at?: string | null;
  checked_in_by?: string | null;
  checkin_device_id?: string | null;
  checkin_mode?: string | null;
  checkin_idempotency_key?: string | null;
  issued_at: string;
  updated_at: string;
}

export type EventGuestType =
  | 'VIP'
  | 'MEDIA'
  | 'SPEAKER'
  | 'SPONSOR_GUEST'
  | 'COMP'
  | 'TICKET_HOLDER';

export type EventGuestRsvpStatus = 'INVITED' | 'CONFIRMED' | 'DECLINED' | 'WAITLIST';

export interface EventGuestRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  ticket_id?: string | null;
  full_name: string;
  phone?: string | null;
  email?: string | null;
  guest_type: EventGuestType;
  organization?: string | null;
  table_or_zone?: string | null;
  plus_ones: number;
  rsvp_status: EventGuestRsvpStatus;
  checked_in: number;
  checked_in_at?: string | null;
  dietary_notes?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EventSponsorRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  sponsor_name: string;
  tier: string;
  contact_name?: string | null;
  contact_phone?: string | null;
  contact_email?: string | null;
  pledged_minor: number;
  collected_minor: number;
  promo_campaign_id?: string | null;
  deliverables_json?: string | null;
  deliverables_completed_pct: number;
  payment_status: 'PLEDGED' | 'PARTIAL' | 'PAID' | 'CANCELLED';
  schedule_id?: string | null;
  ar_journal_id?: string | null;
  receipt_journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EventVendorRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  vendor_name: string;
  service_category: string;
  contact_name?: string | null;
  contact_phone?: string | null;
  contracted_minor: number;
  paid_minor: number;
  deliverables_json?: string | null;
  delivery_status: 'CONTRACTED' | 'IN_PROGRESS' | 'DELIVERED' | 'VERIFIED' | 'DISPUTED';
  payment_status: 'UNPAID' | 'PARTIAL' | 'PAID';
  bill_journal_id?: string | null;
  payment_journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EventBudgetLineRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  category: string;
  line_name: string;
  planned_minor: number;
  actual_minor: number;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type EventExpenseStage = 'PRE_EVENT' | 'DURING_EVENT' | 'POST_EVENT';
export type EventExpensePaymentStatus = 'PAID' | 'UNPAID' | 'SETTLED';

export interface EventExpenseRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  budget_line_id?: string | null;
  vendor_id?: string | null;
  category: string;
  description: string;
  expense_date: string;
  tax_ty_cd: string;
  net_minor: number;
  input_vat_minor: number;
  total_minor: number;
  payment_method: EventPaymentMethod;
  payment_reference?: string | null;
  expense_stage?: EventExpenseStage;
  is_unprecedented?: number;
  payment_status?: EventExpensePaymentStatus;
  settled_at?: string | null;
  settlement_journal_id?: string | null;
  settlement_method?: EventPaymentMethod | null;
  notes?: string | null;
  journal_id?: string | null;
  status: 'POSTED' | 'VOID';
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EventRefundRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  order_id: string;
  ticket_id?: string | null;
  qty_refunded: number;
  net_reversed_minor: number;
  tax_reversed_minor: number;
  fee_retained_minor: number;
  refund_minor: number;
  payment_method: EventPaymentMethod;
  reason: string;
  refund_date: string;
  was_deferred: number;
  journal_id?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface EventPromoCampaignRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_id: string;
  campaign_name: string;
  channel: string;
  promo_code?: string | null;
  discount_bps: number;
  budget_minor: number;
  spend_minor: number;
  consumer_event_id?: string | null;
  boost_requested: number;
  boost_fee_minor: number;
  boost_checkout_request_id?: string | null;
  boost_mpesa_receipt?: string | null;
  boost_status: 'NONE' | 'PENDING_STK' | 'FEATURED' | 'FAILED';
  clicks: number;
  attributed_orders: number;
  attributed_revenue_minor: number;
  start_date?: string | null;
  end_date?: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  journal_id?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EventDeferredScheduleSummary {
  id: string;
  event_id?: string;
  title: string;
  source_account_code: string;
  recognition_account_code: string;
  total_minor: number;
  recognized_minor: number;
  next_release_date: string;
  status: string;
}

export interface OfflineCheckInScanItem {
  idempotency_key: string;
  event_id: string;
  scan_input: string;
  scanned_at: string;
  device_id: string;
  operator_name?: string;
}

export interface OfflineCheckInResult {
  idempotency_key: string;
  ticket_id: string | null;
  ticket_code: string | null;
  holder_name: string | null;
  category_id: string | null;
  outcome: 'CHECKED_IN' | 'ALREADY_CHECKED_IN' | 'REFUNDED' | 'CANCELLED' | 'NOT_FOUND';
  message: string;
  checked_in_at: string | null;
}

export interface EventProfitabilityRow {
  event_id: string;
  event_code: string;
  title: string;
  event_date: string;
  status: ErpEventStatus;
  revenue_recognized: boolean;
  tickets_sold: number;
  tickets_refunded: number;
  deferred_ticket_revenue_minor: number;
  recognized_ticket_revenue_minor: number;
  gross_ticket_net_minor: number;
  refunds_net_minor: number;
  sponsor_pledged_minor: number;
  sponsor_collected_minor: number;
  sponsor_recognized_minor: number;
  expenses_net_minor: number;
  post_event_expenses_minor: number;
  unprecedented_expenses_minor: number;
  vendor_unpaid_committed_minor: number;
  promo_spend_minor: number;
  total_cost_minor: number;
  net_profit_minor: number;
  margin_bps: number;
}

export interface TicketVelocityDayPoint {
  date: string;
  tickets_sold: number;
  cumulative_sold: number;
  revenue_minor: number;
}

export interface CategoryVelocityRow {
  category_id: string;
  code: string;
  name: string;
  price_minor: number;
  capacity: number;
  sold_count: number;
  refunded_count: number;
  remaining: number;
  sell_through_bps: number;
  revenue_minor: number;
  window_status: 'UPCOMING' | 'OPEN' | 'CLOSED' | 'INACTIVE';
}

export interface EventSalesVelocitySummary {
  event_id: string;
  title: string;
  capacity: number;
  sold_count: number;
  remaining_capacity: number;
  sell_through_bps: number;
  avg_daily_tickets: number;
  projected_days_to_sellout: number | null;
  daily_series: TicketVelocityDayPoint[];
  categories: CategoryVelocityRow[];
}

export interface SponsorshipReturnRow {
  sponsor_id: string;
  event_id: string;
  event_title: string;
  sponsor_name: string;
  tier: string;
  pledged_minor: number;
  collected_minor: number;
  outstanding_minor: number;
  collection_rate_bps: number;
  deliverables_completed_pct: number;
  attributed_orders: number;
  attributed_revenue_minor: number;
  campaign_spend_minor: number;
  net_return_minor: number;
}

export interface BudgetVarianceLineRow {
  budget_line_id: string;
  event_id: string;
  event_title: string;
  category: string;
  line_name: string;
  planned_minor: number;
  actual_minor: number;
  variance_minor: number;
  utilization_bps: number;
  over_budget: boolean;
  is_unbudgeted?: boolean;
}

export interface EventBudgetVarianceSummary {
  event_id: string;
  event_title: string;
  event_budget_minor: number;
  total_planned_lines_minor: number;
  total_actual_expenses_minor: number;
  unbudgeted_expenses_minor: number;
  post_event_expenses_minor: number;
  unprecedented_expenses_minor: number;
  vendor_contracted_minor: number;
  variance_vs_event_budget_minor: number;
  utilization_bps: number;
  over_budget: boolean;
  lines: BudgetVarianceLineRow[];
}

export interface EventsPlannerReportsBundle {
  profitability: EventProfitabilityRow[];
  sales_velocity: EventSalesVelocitySummary[];
  sponsorship_return: SponsorshipReturnRow[];
  budget_variance: EventBudgetVarianceSummary[];
  totals: {
    events_count: number;
    tickets_sold: number;
    tickets_checked_in: number;
    deferred_revenue_minor: number;
    recognized_revenue_minor: number;
    sponsor_collected_minor: number;
    expenses_total_minor: number;
    net_profit_minor: number;
  };
}
