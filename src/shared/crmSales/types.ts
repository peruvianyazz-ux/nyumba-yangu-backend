import type {
  ArCustomerRecord,
  ArInvoiceLineInput,
  ArInvoiceRecord,
  ArReceiptRecord,
} from '../customerLedger/types.ts';
import type { ErpCurrencyCode } from '../types.ts';

export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type CrmPolicyRuleKey =
  | 'QUOTE_DEFAULT_VALID_DAYS'
  | 'LAYAWAY_MIN_DEPOSIT_BPS'
  | 'LAYAWAY_MAX_DAYS'
  | 'LAYAWAY_FORFEIT_FEE_BPS'
  | 'GIFT_CARD_EXPIRY_DAYS';

export interface CrmPolicyRuleRow {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: CrmPolicyRuleKey;
  value_int: number;
  unit: 'days' | 'bps';
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  active: number | boolean;
  note?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LoyaltyRuleRow {
  id: string;
  business_id: string;
  rule_name: string;
  earn_points_per_unit: number;
  earn_unit_minor: number;
  redeem_minor_per_point: number;
  min_redeem_points: number;
  max_redeem_bps: number;
  points_expiry_days: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  active: number | boolean;
  note?: string | null;
  updated_at: string;
}

export type SupportTicketPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type SupportTicketStatus =
  | 'OPEN'
  | 'IN_PROGRESS'
  | 'WAITING_CUSTOMER'
  | 'RESOLVED'
  | 'CLOSED';

export interface SupportSlaPolicyRow {
  id: string;
  business_id: string;
  priority: SupportTicketPriority;
  first_response_minutes: number;
  resolution_minutes: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  active: number | boolean;
  note?: string | null;
  updated_at: string;
}

export type LeadStage = 'NEW' | 'CONTACTED' | 'QUALIFIED' | 'PROPOSAL' | 'WON' | 'LOST';
export type OpportunityStage =
  | 'DISCOVERY'
  | 'QUALIFICATION'
  | 'PROPOSAL'
  | 'NEGOTIATION'
  | 'WON'
  | 'LOST';

export interface CrmLeadRecord {
  id: string;
  business_id: string;
  branch_id: string;
  customer_id: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  company: string | null;
  source: string | null;
  stage: LeadStage;
  expected_value_minor: number;
  probability_bps: number;
  assigned_to: string | null;
  next_follow_up_date: string | null;
  notes: string | null;
  converted_customer_id: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CrmOpportunityRecord {
  id: string;
  business_id: string;
  branch_id: string;
  lead_id: string | null;
  customer_id: string;
  customer_name?: string;
  title: string;
  stage: OpportunityStage;
  expected_value_minor: number;
  probability_bps: number;
  expected_close_date: string | null;
  assigned_to: string | null;
  quotation_id: string | null;
  lost_reason: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type QuotationStatus =
  | 'DRAFT'
  | 'SENT'
  | 'ACCEPTED'
  | 'CONVERTED_ORDER'
  | 'CONVERTED_INVOICE'
  | 'EXPIRED'
  | 'CANCELLED';

export type SalesOrderStatus =
  | 'OPEN'
  | 'CONFIRMED'
  | 'PARTIAL_INVOICED'
  | 'INVOICED'
  | 'CANCELLED';

export interface SalesLineRecord {
  id: string;
  business_id: string;
  branch_id: string;
  line_no: number;
  sku_id: string | null;
  description: string;
  qty: number;
  unit_price_minor: number;
  tax_ty_cd: string;
  tax_inclusive: number | boolean;
  rate_bps: number;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
}

export interface SalesQuotationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  quote_no: string;
  customer_id: string;
  customer_name?: string;
  opportunity_id: string | null;
  quote_date: string;
  valid_until: string;
  status: QuotationStatus;
  currency: ErpCurrencyCode;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  converted_order_id: string | null;
  converted_invoice_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  lines?: SalesLineRecord[];
}

export interface SalesOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  order_no: string;
  customer_id: string;
  customer_name?: string;
  quotation_id: string | null;
  order_date: string;
  expected_date: string | null;
  status: SalesOrderStatus;
  currency: ErpCurrencyCode;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  invoiced_minor: number;
  deposit_applied_minor: number;
  converted_invoice_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  lines?: SalesLineRecord[];
}

export type ContractBillingFrequency = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'CUSTOM';
export type ContractStatus = 'DRAFT' | 'ACTIVE' | 'RENEWAL_DUE' | 'EXPIRED' | 'CANCELLED';
export type ContractScheduleStatus = 'PENDING' | 'INVOICED' | 'PAID' | 'OVERDUE' | 'WAIVED';

export interface CustomerContractRecord {
  id: string;
  business_id: string;
  branch_id: string;
  customer_id: string;
  customer_name?: string;
  contract_no: string;
  title: string;
  contract_type: string;
  start_date: string;
  end_date: string;
  renewal_date: string;
  auto_renew: number | boolean;
  billing_frequency: ContractBillingFrequency;
  total_value_minor: number;
  recurring_amount_minor: number;
  status: ContractStatus;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  schedules?: ContractPaymentScheduleRecord[];
}

export interface ContractPaymentScheduleRecord {
  id: string;
  business_id: string;
  contract_id: string;
  installment_no: number;
  due_date: string;
  amount_minor: number;
  status: ContractScheduleStatus;
  invoice_id: string | null;
  paid_at: string | null;
  notes: string | null;
}

export type LoyaltyTxnType = 'EARN' | 'REDEEM' | 'ADJUST' | 'EXPIRE';

export interface LoyaltyAccountRecord {
  business_id: string;
  customer_id: string;
  customer_name?: string;
  points_balance: number;
  lifetime_earned: number;
  lifetime_redeemed: number;
  tier_code: string;
  updated_at: string;
}

export interface LoyaltyTransactionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  customer_id: string;
  customer_name?: string;
  txn_type: LoyaltyTxnType;
  points_delta: number;
  monetary_value_minor: number;
  reference_type: string | null;
  reference_id: string | null;
  journal_id: string | null;
  expires_at: string | null;
  note: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export type GiftCardStatus = 'ACTIVE' | 'DEPLETED' | 'EXPIRED' | 'CANCELLED';
export type GiftCardTxnType = 'ISSUE' | 'TOPUP' | 'REDEEM' | 'EXPIRE_BREAKAGE';

export interface GiftCardRecord {
  id: string;
  business_id: string;
  branch_id: string;
  card_code: string;
  customer_id: string | null;
  customer_name?: string | null;
  initial_balance_minor: number;
  current_balance_minor: number;
  currency: ErpCurrencyCode;
  issued_date: string;
  expiry_date: string | null;
  status: GiftCardStatus;
  issue_journal_id: string | null;
  idempotency_key: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface GiftCardTransactionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  gift_card_id: string;
  txn_type: GiftCardTxnType;
  amount_minor: number;
  balance_after_minor: number;
  payment_method: string | null;
  invoice_id: string | null;
  journal_id: string | null;
  note: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export type LayawayStatus = 'ACTIVE' | 'COMPLETED' | 'FORFEITED' | 'CANCELLED';
export type DepositStatus = 'HELD' | 'PARTIAL_APPLIED' | 'APPLIED' | 'REFUNDED' | 'FORFEITED';

export interface LayawayPlanRecord {
  id: string;
  business_id: string;
  branch_id: string;
  plan_no: string;
  customer_id: string;
  customer_name?: string;
  order_id: string | null;
  total_minor: number;
  deposit_paid_minor: number;
  balance_minor: number;
  due_date: string;
  status: LayawayStatus;
  invoice_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CustomerDepositRecord {
  id: string;
  business_id: string;
  branch_id: string;
  customer_id: string;
  customer_name?: string;
  layaway_id: string | null;
  order_id: string | null;
  receipt_no: string;
  deposit_date: string;
  payment_method: string;
  payment_reference: string | null;
  amount_minor: number;
  applied_minor: number;
  unapplied_minor: number;
  status: DepositStatus;
  journal_id: string | null;
  idempotency_key: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportTicketRecord {
  id: string;
  business_id: string;
  branch_id: string;
  ticket_no: string;
  customer_id: string;
  customer_name?: string;
  subject: string;
  description: string;
  category: string;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  assigned_to_uid: string | null;
  assigned_to_name: string | null;
  sla_policy_id: string | null;
  first_response_due_at: string;
  resolution_due_at: string;
  first_responded_at: string | null;
  resolved_at: string | null;
  sla_response_breached: number | boolean;
  sla_resolution_breached: number | boolean;
  resolution_summary: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportTicketCommentRecord {
  id: string;
  business_id: string;
  ticket_id: string;
  author_uid: string;
  author_name: string | null;
  is_internal: number | boolean;
  body: string;
  created_at: string;
}

export interface CustomerProfileTimelineItem {
  timestamp: string;
  kind:
    | 'INVOICE'
    | 'RECEIPT'
    | 'QUOTATION'
    | 'ORDER'
    | 'OPPORTUNITY'
    | 'CONTRACT'
    | 'LOYALTY'
    | 'GIFT_CARD'
    | 'DEPOSIT'
    | 'LAYAWAY'
    | 'TICKET';
  id: string;
  reference: string;
  summary: string;
  status: string;
  amount_minor?: number;
}

export interface CustomerFullProfile {
  customer: ArCustomerRecord;
  summary: {
    open_ar_balance_minor: number;
    available_credit_minor: number | null;
    loyalty_points_balance: number;
    active_contracts_count: number;
    open_quotes_count: number;
    open_orders_count: number;
    open_tickets_count: number;
    held_deposits_minor: number;
    active_gift_card_balance_minor: number;
    active_layaway_balance_minor: number;
  };
  loyalty_account: LoyaltyAccountRecord | null;
  invoices: ArInvoiceRecord[];
  receipts: ArReceiptRecord[];
  quotations: SalesQuotationRecord[];
  orders: SalesOrderRecord[];
  opportunities: CrmOpportunityRecord[];
  contracts: CustomerContractRecord[];
  loyalty_transactions: LoyaltyTransactionRecord[];
  gift_cards: GiftCardRecord[];
  layaways: LayawayPlanRecord[];
  deposits: CustomerDepositRecord[];
  tickets: SupportTicketRecord[];
  timeline: CustomerProfileTimelineItem[];
}

export type QuoteLineInput = ArInvoiceLineInput;
