export type IspConnectionType = 'FIBER' | 'WISP' | 'DEDICATED_DIA' | 'HOTSPOT';
export type IspSubscriberStatus = 'PENDING_INSTALL' | 'ACTIVE' | 'SUSPENDED' | 'CHURNED';
export type IspCpeDeviceType = 'ONT' | 'ROUTER' | 'CPE_RADIO' | 'AP' | 'MESH_NODE';
export type IspCpeStatus = 'IN_STOCK' | 'ASSIGNED' | 'FAULTY' | 'RMA' | 'RETIRED';
export type IspCpeMovementType = 'STOCK_IN' | 'ASSIGN' | 'RETURN' | 'FAULT' | 'RMA' | 'RETIRE';
export type IspInvoiceKind = 'RECURRING' | 'INSTALLATION' | 'COMBINED' | 'CPE_SALE';
export type IspInvoiceStatus = 'OPEN' | 'PARTIAL' | 'PAID' | 'CREDITED' | 'VOID';
export type IspDeferredStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
export type IspDeferredLineStatus = 'PENDING' | 'RECOGNIZED' | 'CANCELLED';
export type IspPaymentMethod = 'mpesa' | 'cash' | 'bank';

export type IspWebhookProtocol = 'GENERIC_WEBHOOK' | 'MIKROTIK_BRIDGE' | 'RADIUS_BRIDGE';
export type IspWebhookEventType =
  | 'voucher.provision'
  | 'voucher.revoke'
  | 'subscriber.suspend'
  | 'subscriber.activate';
export type IspWebhookDeliveryStatus = 'SIGNED_READY' | 'SENT' | 'FAILED';

export type IspVoucherStatus = 'UNUSED' | 'ACTIVE' | 'EXPIRED' | 'REVOKED';
export type IspTicketCategory =
  | 'LOS_RED_LIGHT'
  | 'SLOW_SPEED'
  | 'NO_AUTH'
  | 'BILLING'
  | 'INSTALLATION'
  | 'CPE_FAULT'
  | 'OTHER';
export type IspTicketPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type IspTicketStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
export type IspOutageStatus = 'OPEN' | 'RESOLVED_CREDITED' | 'RESOLVED_NO_CREDIT';

export type IspPolicyRuleKey =
  | 'ISP_VAT_RATE_BPS'
  | 'ISP_VAT_TAX_TY_CD'
  | 'ISP_EXCISE_DUTY_BPS'
  | 'OUTAGE_CREDIT_THRESHOLD_MINS'
  | 'OUTAGE_CREDIT_MULTIPLIER_BPS'
  | 'DEFAULT_SLA_RESPONSE_MINS'
  | 'DEFAULT_SLA_RESOLUTION_HOURS'
  | 'DEFAULT_DEFERRED_REVENUE_DAYS'
  | 'DEFERRED_REVENUE_ACCOUNT_CODE'
  | 'HOTSPOT_VOUCHER_DEFAULT_EXPIRY_HOURS';

export type IspPolicyVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export interface IspPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: IspPolicyRuleKey;
  value_int: number;
  text_value?: string | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: IspPolicyVerificationStatus;
  active: number;
  notes?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedIspPolicy {
  isp_vat_rate_bps: number;
  isp_vat_tax_ty_cd: string;
  isp_excise_duty_bps: number;
  outage_credit_threshold_mins: number;
  outage_credit_multiplier_bps: number;
  default_sla_response_mins: number;
  default_sla_resolution_hours: number;
  default_deferred_revenue_days: number;
  deferred_revenue_account_code: string;
  hotspot_voucher_default_expiry_hours: number;
  has_unverified_rules: boolean;
  has_unverified_tax_rules: boolean;
  rule_statuses: Record<IspPolicyRuleKey, IspPolicyVerificationStatus>;
}

export interface IspPlanRecord {
  id: string;
  business_id: string;
  branch_id: string;
  plan_code: string;
  name: string;
  connection_type: IspConnectionType;
  download_mbps: number;
  upload_mbps: number;
  burst_mbps: number;
  fup_gb: number;
  billing_cycle_days: number;
  recurring_fee_minor: number;
  installation_fee_minor: number;
  router_deposit_minor: number;
  sla_response_mins: number;
  sla_resolution_hours: number;
  tax_ty_cd: string;
  active: number;
  notes?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface IspSubscriberRecord {
  id: string;
  business_id: string;
  branch_id: string;
  account_no: string;
  full_name: string;
  phone?: string | null;
  email?: string | null;
  kra_pin?: string | null;
  plan_id: string;
  connection_type: IspConnectionType;
  pppoe_username?: string | null;
  static_ip?: string | null;
  estate_zone?: string | null;
  installation_address?: string | null;
  billing_day: number;
  activation_date: string;
  churn_date?: string | null;
  churn_reason?: string | null;
  status: IspSubscriberStatus;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface IspCpeRecord {
  id: string;
  business_id: string;
  branch_id: string;
  serial_no: string;
  mac_address?: string | null;
  device_type: IspCpeDeviceType;
  vendor_model: string;
  unit_cost_minor: number;
  status: IspCpeStatus;
  subscriber_id?: string | null;
  assigned_at?: string | null;
  warranty_expiry?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface IspCpeMovementRecord {
  id: string;
  business_id: string;
  branch_id: string;
  cpe_id: string;
  subscriber_id?: string | null;
  movement_type: IspCpeMovementType;
  unit_cost_minor: number;
  journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface IspInvoiceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  invoice_no: string;
  subscriber_id: string;
  plan_id: string;
  period_ym: string;
  issue_date: string;
  due_date: string;
  invoice_kind: IspInvoiceKind;
  subtotal_minor: number;
  installation_minor: number;
  recurring_minor: number;
  tax_minor: number;
  excise_minor: number;
  total_minor: number;
  credited_minor: number;
  paid_minor: number;
  balance_minor: number;
  deferred_schedule_id?: string | null;
  status: IspInvoiceStatus;
  journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface IspDeferredScheduleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  invoice_id: string;
  subscriber_id: string;
  plan_id: string;
  total_deferred_minor: number;
  recognized_minor: number;
  remaining_minor: number;
  period_count: number;
  start_date: string;
  end_date: string;
  deferred_account_code: string;
  revenue_account_code: string;
  status: IspDeferredStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface IspDeferredScheduleLineRecord {
  id: string;
  business_id: string;
  branch_id: string;
  schedule_id: string;
  line_seq: number;
  release_date: string;
  period_ym: string;
  amount_minor: number;
  status: IspDeferredLineStatus;
  journal_id?: string | null;
  recognized_at?: string | null;
}

export interface IspPaymentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  receipt_no: string;
  invoice_id: string;
  subscriber_id: string;
  payment_date: string;
  amount_minor: number;
  payment_method: IspPaymentMethod;
  payment_reference?: string | null;
  journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface IspHotspotWebhookPublicRecord {
  id: string;
  business_id: string;
  branch_id: string;
  endpoint_name: string;
  webhook_url: string;
  target_protocol: IspWebhookProtocol;
  signing_secret_hint: string;
  active: number;
  last_dispatched_at?: string | null;
  last_status_code?: number | null;
  notes?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface IspHotspotVoucherRecord {
  id: string;
  business_id: string;
  branch_id: string;
  batch_code: string;
  voucher_code: string;
  plan_id?: string | null;
  profile_name: string;
  duration_minutes: number;
  data_cap_mb: number;
  price_minor: number;
  tax_minor: number;
  total_minor: number;
  payment_method: IspPaymentMethod;
  status: IspVoucherStatus;
  activated_at?: string | null;
  expires_at?: string | null;
  journal_id?: string | null;
  batch_idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface IspHotspotWebhookDeliveryRecord {
  id: string;
  business_id: string;
  branch_id: string;
  webhook_id: string;
  event_type: IspWebhookEventType;
  delivery_id: string;
  payload_json: string;
  signature_header: string;
  timestamp_iso: string;
  delivery_status: IspWebhookDeliveryStatus;
  http_status?: number | null;
  response_snippet?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface IspHotspotWebhookEnvelope {
  schema_version: 'maze.isp.webhook.v1';
  delivery_id: string;
  event: IspWebhookEventType;
  timestamp: string;
  business_id: string;
  branch_id: string;
  target_protocol: IspWebhookProtocol;
  data: Record<string, unknown>;
}

export interface IspServiceTicketRecord {
  id: string;
  business_id: string;
  branch_id: string;
  ticket_no: string;
  subscriber_id: string;
  category: IspTicketCategory;
  priority: IspTicketPriority;
  subject: string;
  description?: string | null;
  sla_response_mins: number;
  sla_resolution_hours: number;
  opened_at: string;
  first_response_at?: string | null;
  resolved_at?: string | null;
  response_breached: number;
  resolution_breached: number;
  status: IspTicketStatus;
  assigned_to?: string | null;
  resolution_notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface IspOutageRecord {
  id: string;
  business_id: string;
  branch_id: string;
  outage_no: string;
  node_zone: string;
  plan_id?: string | null;
  title: string;
  root_cause?: string | null;
  started_at: string;
  ended_at: string;
  duration_minutes: number;
  credit_threshold_mins: number;
  credit_multiplier_bps: number;
  affected_subscribers_count: number;
  total_credits_minor: number;
  status: IspOutageStatus;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface IspOutageCreditRecord {
  id: string;
  business_id: string;
  branch_id: string;
  outage_id: string;
  subscriber_id: string;
  invoice_id?: string | null;
  plan_recurring_minor: number;
  outage_minutes: number;
  credit_minor: number;
  journal_id?: string | null;
  status: 'APPLIED_INVOICE' | 'ISSUED_CREDIT';
  created_at: string;
}

export interface IspNetworkUtilisationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  period_ym: string;
  recorded_date: string;
  pop_node: string;
  capacity_mbps: number;
  peak_throughput_mbps: number;
  avg_throughput_mbps: number;
  active_sessions: number;
  upstream_bandwidth_cost_minor: number;
  tower_opex_minor: number;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface IspPopUtilisationRow {
  pop_node: string;
  capacity_mbps: number;
  peak_throughput_mbps: number;
  avg_throughput_mbps: number;
  peak_utilisation_pct: number;
  avg_utilisation_pct: number;
  active_sessions: number;
  upstream_bandwidth_cost_minor: number;
  tower_opex_minor: number;
}

export interface IspReportsSummary {
  total_subscribers: number;
  active_subscribers: number;
  pending_install_subscribers: number;
  suspended_subscribers: number;
  churned_subscribers: number;
  churn_rate_pct: number;
  arpu_minor: number;
  cost_per_subscriber_minor: number;
  total_billed_minor: number;
  total_collected_minor: number;
  open_ar_minor: number;
  total_outage_credits_minor: number;
  total_deferred_liability_minor: number;
  total_recognized_revenue_minor: number;
  hotspot_revenue_minor: number;
  hotspot_vouchers_count: number;
  total_network_cost_minor: number;
  cpe_in_stock_count: number;
  cpe_assigned_count: number;
  cpe_faulty_rma_count: number;
  open_tickets_count: number;
  breached_tickets_count: number;
  sla_compliance_pct: number;
  total_capacity_mbps: number;
  total_peak_throughput_mbps: number;
  overall_peak_utilisation_pct: number;
  pop_utilisation: IspPopUtilisationRow[];
}

export interface IspBootstrapPayload {
  plans: IspPlanRecord[];
  subscribers: IspSubscriberRecord[];
  cpe_inventory: IspCpeRecord[];
  cpe_movements: IspCpeMovementRecord[];
  invoices: IspInvoiceRecord[];
  deferred_schedules: IspDeferredScheduleRecord[];
  deferred_lines: IspDeferredScheduleLineRecord[];
  payments: IspPaymentRecord[];
  webhooks: IspHotspotWebhookPublicRecord[];
  vouchers: IspHotspotVoucherRecord[];
  webhook_deliveries: IspHotspotWebhookDeliveryRecord[];
  tickets: IspServiceTicketRecord[];
  outages: IspOutageRecord[];
  outage_credits: IspOutageCreditRecord[];
  utilisation_logs: IspNetworkUtilisationRecord[];
  policies: IspPolicyRuleRecord[];
  resolved_policy: ResolvedIspPolicy;
  reports: IspReportsSummary;
}
