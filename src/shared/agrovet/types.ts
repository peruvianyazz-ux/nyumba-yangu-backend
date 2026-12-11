export type AgrovetVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type AgrovetPolicyRuleKey =
  | 'AGROVET_INPUT_VAT_RATE_BPS'
  | 'AGROVET_INPUT_VAT_TAX_TY_CD'
  | 'AGROVET_VET_VAT_RATE_BPS'
  | 'AGROVET_NEAR_EXPIRY_ALERT_DAYS'
  | 'REQUIRE_PERMIT_NOTE_FOR_RESTRICTED'
  | 'HARVEST_CREDIT_GRACE_DAYS'
  | 'HARVEST_CREDIT_MAX_LIMIT_MINOR'
  | 'SEASONAL_DEMAND_SAFETY_BUFFER_BPS';

export interface AgrovetPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: AgrovetPolicyRuleKey;
  value_int: number;
  text_value: string | null;
  effective_from: string;
  effective_to: string | null;
  verification_status: AgrovetVerificationStatus;
  active: number;
  notes: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedAgrovetPolicy {
  agrovet_input_vat_rate_bps: number;
  agrovet_input_vat_tax_ty_cd: string;
  agrovet_vet_vat_rate_bps: number;
  agrovet_near_expiry_alert_days: number;
  require_permit_note_for_restricted: boolean;
  harvest_credit_grace_days: number;
  harvest_credit_max_limit_minor: number;
  seasonal_demand_safety_buffer_bps: number;
  has_unverified_rules: boolean;
  has_unverified_tax_rules: boolean;
  rule_statuses: Record<AgrovetPolicyRuleKey, AgrovetVerificationStatus>;
}

export type AgrovetProductCategory =
  | 'SEED'
  | 'FERTILIZER'
  | 'AGROCHEMICAL'
  | 'VET_MEDICINE'
  | 'ANIMAL_FEED'
  | 'EQUIPMENT_IRRIGATION';

export type AgrovetLegalityStatus =
  | 'UNVERIFIED'
  | 'USER_DECLARED_PERMITTED'
  | 'RESTRICTED_USER_FLAGGED';

export type AgrovetStorageCondition =
  | 'AMBIENT_DRY'
  | 'COOL_DRY_15_25C'
  | 'COLD_CHAIN_2_8C'
  | 'LOCKED_CHEMICAL_STORE'
  | 'FLAMMABLE_BUNKER';

export type AgrovetSeedAltitudeZone =
  | 'HIGHLAND'
  | 'MID_ALTITUDE'
  | 'DRYLAND'
  | 'COASTAL'
  | 'UNIVERSAL';

export type AgrovetFertiliserForm =
  | 'GRANULAR'
  | 'FOLIAR_LIQUID'
  | 'WATER_SOLUBLE'
  | 'ORGANIC';

export type AgrovetFertiliserStage =
  | 'PLANTING'
  | 'TOP_DRESSING'
  | 'FOLIAR_BLOOM'
  | 'ALL_STAGE';

export type AgrovetSeasonWindow =
  | 'LONG_RAINS_MAM'
  | 'SHORT_RAINS_OND'
  | 'DRY_IRRIGATION'
  | 'ALL_YEAR';

export interface AgrovetProductRecord {
  id: string;
  business_id: string;
  branch_id: string;
  product_code: string;
  product_name: string;
  category: AgrovetProductCategory;
  unit_name: string;
  pack_size_label: string | null;
  manufacturer_or_brand: string | null;
  // User-supplied registration & restriction metadata (always empty until entered by business)
  registration_body: string;
  registration_no: string;
  legality_status: AgrovetLegalityStatus;
  verification_status: AgrovetVerificationStatus;
  restricted_flag: number;
  permit_required: number;
  restriction_note: string | null;
  // Storage & clinical/usage notes
  storage_condition: AgrovetStorageCondition;
  storage_instructions: string | null;
  // Seed specs
  seed_crop: string | null;
  seed_variety: string | null;
  seed_maturity_days: number | null;
  seed_altitude_zone: AgrovetSeedAltitudeZone | null;
  seed_germination_pct: number | null;
  seed_rate_kg_per_acre_x100: number;
  // Fertiliser specs
  npk_ratio: string | null;
  fertiliser_form: AgrovetFertiliserForm | null;
  bag_weight_kg_x100: number;
  application_stage: AgrovetFertiliserStage | null;
  // Active ingredient & withdrawal note
  active_ingredient: string | null;
  target_species_or_crop: string | null;
  withdrawal_phi_note: string | null;
  // Seasonal & pricing
  preferred_season: AgrovetSeasonWindow;
  default_cost_minor: number;
  default_price_minor: number;
  apply_vat: number;
  reorder_level_qty: number;
  active: number;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type AgrovetBatchStatus =
  | 'ACTIVE'
  | 'NEAR_EXPIRY'
  | 'EXPIRED'
  | 'RECALLED'
  | 'QUARANTINED'
  | 'EXHAUSTED';

export type AgrovetIntakePaymentMethod = 'cash' | 'mpesa' | 'bank' | 'credit';
export type AgrovetSalePaymentMethod = 'cash' | 'mpesa' | 'bank' | 'seasonal_credit';
export type AgrovetCashMethod = 'cash' | 'mpesa' | 'bank';

export interface AgrovetBatchRecord {
  id: string;
  business_id: string;
  branch_id: string;
  product_id: string;
  batch_no: string;
  lot_no: string;
  supplier_name: string | null;
  received_date: string;
  manufacture_date: string | null;
  expiry_date: string;
  storage_condition: AgrovetStorageCondition;
  storage_location: string | null;
  initial_qty: number;
  remaining_qty: number;
  unit_cost_minor: number;
  unit_price_minor: number;
  total_cost_minor: number;
  payment_method: AgrovetIntakePaymentMethod;
  status: AgrovetBatchStatus;
  recall_id: string | null;
  intake_journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type AgrovetFarmerStatus = 'ACTIVE' | 'CREDIT_HOLD' | 'INACTIVE';

export interface AgrovetFarmerRecord {
  id: string;
  business_id: string;
  branch_id: string;
  farmer_no: string;
  full_name: string;
  phone: string | null;
  national_id_or_ref: string | null;
  ward_location: string | null;
  farm_size_acres_x100: number;
  primary_crops: string | null;
  preferred_season: AgrovetSeasonWindow;
  expected_harvest_date: string | null;
  credit_limit_minor: number;
  outstanding_credit_minor: number;
  status: AgrovetFarmerStatus;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AgrovetSaleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sale_no: string;
  sale_date: string;
  product_id: string;
  batch_id: string;
  batch_no: string;
  lot_no: string;
  farmer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  customer_id_no: string | null;
  permit_ref_note: string | null;
  qty: number;
  unit_price_minor: number;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
  payment_method: AgrovetSalePaymentMethod;
  season_code: AgrovetSeasonWindow;
  credit_id: string | null;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type AgrovetRecallStatus = 'ACTIVE' | 'RESOLVED';
export type AgrovetRecallNotifStatus =
  | 'PENDING'
  | 'CONTACTED'
  | 'RETURNED_REPLACED'
  | 'UNREACHABLE';

export interface AgrovetRecallRecord {
  id: string;
  business_id: string;
  branch_id: string;
  recall_no: string;
  batch_id: string;
  product_id: string;
  batch_no: string;
  recall_date: string;
  recall_source: string;
  recall_reason: string;
  affected_customers_count: number;
  affected_qty: number;
  status: AgrovetRecallStatus;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AgrovetRecallNotificationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  recall_id: string;
  sale_id: string;
  farmer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  qty_bought: number;
  returned_qty: number;
  refund_minor: number;
  status: AgrovetRecallNotifStatus;
  return_journal_id: string | null;
  notes: string | null;
  updated_at: string;
}

export type AgrovetSeasonalCreditStatus =
  | 'ACTIVE'
  | 'HARVEST_DUE'
  | 'OVERDUE'
  | 'SETTLED';

export interface AgrovetSeasonalCreditRecord {
  id: string;
  business_id: string;
  branch_id: string;
  credit_no: string;
  farmer_id: string;
  sale_id: string | null;
  season_code: AgrovetSeasonWindow;
  crop_name: string | null;
  issue_date: string;
  expected_harvest_date: string;
  due_date: string;
  principal_minor: number;
  paid_minor: number;
  balance_minor: number;
  status: AgrovetSeasonalCreditStatus;
  last_payment_date: string | null;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AgrovetCreditPaymentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  receipt_no: string;
  credit_id: string;
  farmer_id: string;
  payment_date: string;
  amount_minor: number;
  payment_method: AgrovetCashMethod;
  payment_reference: string | null;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type AgrovetWriteoffReason =
  | 'EXPIRED'
  | 'DAMAGED'
  | 'RECALLED_DISPOSAL'
  | 'COLD_CHAIN_FAILURE';

export interface AgrovetBatchWriteoffRecord {
  id: string;
  business_id: string;
  branch_id: string;
  writeoff_no: string;
  batch_id: string;
  product_id: string;
  writeoff_date: string;
  qty: number;
  unit_cost_minor: number;
  loss_value_minor: number;
  reason_code: AgrovetWriteoffReason;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface AgrovetPlantingPlanRecord {
  id: string;
  business_id: string;
  branch_id: string;
  season_code: string;
  season_window: AgrovetSeasonWindow;
  crop_name: string;
  target_acres_x100: number;
  product_id: string;
  planned_qty: number;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AgrovetSeasonalDemandRow {
  product_id: string;
  product_code: string;
  product_name: string;
  category: AgrovetProductCategory;
  unit_name: string;
  season_window: AgrovetSeasonWindow;
  available_stock_qty: number;
  farmer_acreage_demand_qty: number;
  explicit_planned_qty: number;
  historical_season_sales_qty: number;
  buffered_required_qty: number;
  restock_shortfall_qty: number;
  estimated_restock_cost_minor: number;
}

export interface AgrovetReportsSummary {
  products_count: number;
  unverified_products_count: number;
  restricted_products_count: number;
  active_batches_count: number;
  near_expiry_batches_count: number;
  expired_batches_count: number;
  recalled_batches_count: number;
  active_recalls_count: number;
  pending_recall_notifications_count: number;
  stock_value_minor: number;
  farmers_count: number;
  seasonal_credit_outstanding_minor: number;
  harvest_due_credits_count: number;
  overdue_credits_count: number;
  sales_count: number;
  total_sales_minor: number;
  writeoff_loss_minor: number;
  unverified_policies_count: number;
}

export interface AgrovetBootstrapPayload {
  ok: boolean;
  resolved_policy: ResolvedAgrovetPolicy;
  policies: AgrovetPolicyRuleRecord[];
  products: AgrovetProductRecord[];
  batches: AgrovetBatchRecord[];
  farmers: AgrovetFarmerRecord[];
  sales: AgrovetSaleRecord[];
  recalls: AgrovetRecallRecord[];
  recall_notifications: AgrovetRecallNotificationRecord[];
  seasonal_credits: AgrovetSeasonalCreditRecord[];
  credit_payments: AgrovetCreditPaymentRecord[];
  writeoffs: AgrovetBatchWriteoffRecord[];
  planting_plans: AgrovetPlantingPlanRecord[];
  seasonal_demand: AgrovetSeasonalDemandRow[];
  summary: AgrovetReportsSummary;
}
