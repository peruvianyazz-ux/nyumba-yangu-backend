export type RealEstatePolicyVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type RealEstatePolicyRuleKey =
  | 'RENTAL_TAX_RESIDENTIAL_BPS'
  | 'RENTAL_TAX_COMMERCIAL_BPS'
  | 'RENTAL_TAX_ANNUAL_MIN_MINOR'
  | 'RENTAL_TAX_ANNUAL_MAX_MINOR'
  | 'RENTAL_VAT_TAX_TY_CD'
  | 'DEFAULT_AGENT_COMMISSION_BPS'
  | 'LEASE_EXPIRY_ALERT_DAYS'
  | 'ARREARS_REMINDER_GRACE_DAYS'
  | 'WATER_RATE_PER_UNIT_MINOR'
  | 'ELECTRICITY_RATE_PER_UNIT_MINOR'
  | 'DEPOSIT_LIABILITY_ACCOUNT_CODE';

export interface RealEstatePolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: RealEstatePolicyRuleKey;
  value_int: number;
  text_value?: string | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: RealEstatePolicyVerificationStatus;
  active: number;
  notes?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedRealEstatePolicy {
  rental_tax_residential_bps: number;
  rental_tax_commercial_bps: number;
  rental_tax_annual_min_minor: number;
  rental_tax_annual_max_minor: number;
  rental_vat_tax_ty_cd: string;
  default_agent_commission_bps: number;
  lease_expiry_alert_days: number;
  arrears_reminder_grace_days: number;
  water_rate_per_unit_minor: number;
  electricity_rate_per_unit_minor: number;
  deposit_liability_account_code: string;
  has_unverified_rules: boolean;
  has_unverified_tax_rules: boolean;
  rule_statuses: Record<RealEstatePolicyRuleKey, RealEstatePolicyVerificationStatus>;
}

export type RealEstatePaymentMethod = 'mpesa' | 'cash' | 'bank';
export type RealEstateMaintenancePaymentMethod = 'mpesa' | 'cash' | 'bank' | 'credit';

export interface RealEstateLandlordRecord {
  id: string;
  business_id: string;
  branch_id: string;
  landlord_code: string;
  full_name: string;
  phone?: string | null;
  email?: string | null;
  kra_pin?: string | null;
  payout_method: RealEstatePaymentMethod;
  payout_account?: string | null;
  default_commission_bps: number;
  notes?: string | null;
  active: number;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type RealEstatePropertyType =
  | 'RESIDENTIAL'
  | 'COMMERCIAL'
  | 'MIXED_USE'
  | 'LAND'
  | 'SHORT_STAY';

export type RealEstateListingMode =
  | 'MANAGED_RENTAL'
  | 'SALE_LISTING_ONLY'
  | 'MIXED';

export type RealEstateListingStatus =
  | 'NONE'
  | 'FOR_SALE'
  | 'UNDER_OFFER'
  | 'SOLD_OFFLINE'
  | 'WITHDRAWN';

export interface RealEstatePropertyRecord {
  id: string;
  business_id: string;
  branch_id: string;
  landlord_id?: string | null;
  property_code: string;
  name: string;
  property_type: RealEstatePropertyType;
  listing_mode: RealEstateListingMode;
  county?: string | null;
  town?: string | null;
  address?: string | null;
  lr_title_ref?: string | null;
  total_area_sqft: number;
  market_value_minor: number;
  asking_price_minor: number;
  listing_status: RealEstateListingStatus;
  default_service_charge_minor: number;
  default_agent_commission_bps: number;
  notes?: string | null;
  active: number;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type RealEstateUnitType =
  | 'APARTMENT'
  | 'STUDIO'
  | 'BEDSITTER'
  | 'HOUSE'
  | 'OFFICE'
  | 'SHOP_RETAIL'
  | 'WAREHOUSE'
  | 'PARKING_BAY'
  | 'PLOT'
  | 'COMMON_SPACE';

export type RealEstateOccupancyStatus =
  | 'VACANT'
  | 'OCCUPIED'
  | 'RESERVED'
  | 'MAINTENANCE'
  | 'LISTING_ONLY';

export interface RealEstateUnitRecord {
  id: string;
  business_id: string;
  branch_id: string;
  property_id: string;
  unit_code: string;
  unit_name: string;
  unit_type: RealEstateUnitType;
  floor_label?: string | null;
  area_sqft: number;
  bedrooms: number;
  occupancy_status: RealEstateOccupancyStatus;
  monthly_rent_minor: number;
  service_charge_minor: number;
  deposit_required_minor: number;
  valuation_minor: number;
  listing_price_minor: number;
  meter_water_no?: string | null;
  meter_power_no?: string | null;
  notes?: string | null;
  active: number;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RealEstateTenantRecord {
  id: string;
  business_id: string;
  branch_id: string;
  tenant_code: string;
  full_name: string;
  phone?: string | null;
  email?: string | null;
  national_id_ref?: string | null;
  kra_pin?: string | null;
  emergency_contact?: string | null;
  notes?: string | null;
  active: number;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type RealEstateLeaseStatus = 'DRAFT' | 'ACTIVE' | 'TERMINATED' | 'EXPIRED';

export interface RealEstateLeaseRecord {
  id: string;
  business_id: string;
  branch_id: string;
  lease_no: string;
  property_id: string;
  unit_id: string;
  tenant_id: string;
  start_date: string;
  end_date: string;
  billing_day: number;
  monthly_rent_minor: number;
  service_charge_minor: number;
  deposit_required_minor: number;
  deposit_held_minor: number;
  tax_ty_cd: string;
  escalation_pct_bps: number;
  last_billed_period_ym?: string | null;
  status: RealEstateLeaseStatus;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type RealEstateDepositMovementType =
  | 'HOLD'
  | 'APPLY_TO_INVOICE'
  | 'APPLY_TO_DAMAGE'
  | 'REFUND';

export interface RealEstateDepositMovementRecord {
  id: string;
  business_id: string;
  branch_id: string;
  lease_id: string;
  tenant_id: string;
  movement_type: RealEstateDepositMovementType;
  amount_minor: number;
  payment_method: RealEstatePaymentMethod;
  reference?: string | null;
  invoice_id?: string | null;
  entry_date: string;
  journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type RealEstateInvoiceKind =
  | 'RENT'
  | 'UTILITY'
  | 'SERVICE_CHARGE'
  | 'MAINTENANCE_RECOVERY';

export type RealEstateInvoiceSource =
  | 'MANUAL'
  | 'JOB_AUTO'
  | 'UTILITY'
  | 'SERVICE_CHARGE'
  | 'MAINTENANCE';

export type RealEstateInvoiceStatus = 'OPEN' | 'PARTIAL' | 'PAID' | 'VOID';

export interface RealEstateInvoiceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  invoice_no: string;
  property_id: string;
  unit_id: string;
  lease_id: string;
  tenant_id: string;
  period_ym: string;
  issue_date: string;
  due_date: string;
  invoice_kind: RealEstateInvoiceKind;
  source: RealEstateInvoiceSource;
  rent_minor: number;
  service_charge_minor: number;
  utility_minor: number;
  tax_minor: number;
  total_minor: number;
  paid_minor: number;
  balance_minor: number;
  status: RealEstateInvoiceStatus;
  journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface RealEstatePaymentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  receipt_no: string;
  invoice_id: string;
  lease_id: string;
  tenant_id: string;
  payment_date: string;
  amount_minor: number;
  payment_method: RealEstatePaymentMethod;
  payment_reference?: string | null;
  journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type RealEstateUtilityType = 'WATER' | 'ELECTRICITY' | 'GAS' | 'OTHER';
export type RealEstateMeterStatus = 'RECORDED' | 'BILLED';

export interface RealEstateMeterReadingRecord {
  id: string;
  business_id: string;
  branch_id: string;
  property_id: string;
  unit_id: string;
  lease_id?: string | null;
  utility_type: RealEstateUtilityType;
  meter_no?: string | null;
  period_ym: string;
  reading_date: string;
  previous_reading: number;
  current_reading: number;
  consumption_units: number;
  rate_per_unit_minor: number;
  total_charge_minor: number;
  status: RealEstateMeterStatus;
  invoice_id?: string | null;
  journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type ServiceChargeAllocationMethod = 'EQUAL' | 'AREA_SQFT' | 'FIXED_UNIT';

export interface RealEstateServiceChargePoolRecord {
  id: string;
  business_id: string;
  branch_id: string;
  property_id: string;
  period_ym: string;
  description: string;
  allocation_method: ServiceChargeAllocationMethod;
  total_pool_minor: number;
  allocated_units_count: number;
  status: 'DRAFT' | 'BILLED';
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type ArrearsReminderChannel = 'SMS' | 'EMAIL' | 'WHATSAPP' | 'CALL';

export interface RealEstateArrearsReminderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  invoice_id: string;
  lease_id: string;
  tenant_id: string;
  channel: ArrearsReminderChannel;
  recipient?: string | null;
  message: string;
  balance_at_send_minor: number;
  job_id?: string | null;
  idempotency_key: string;
  sent_by: string;
  sent_at: string;
}

export type MaintenanceCategory =
  | 'PLUMBING'
  | 'ELECTRICAL'
  | 'STRUCTURAL'
  | 'PAINTING'
  | 'SECURITY'
  | 'CLEANING'
  | 'APPLIANCE'
  | 'OTHER';

export type MaintenancePriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type MaintenanceChargeTo = 'LANDLORD' | 'TENANT' | 'MANAGEMENT';
export type MaintenanceStatus = 'OPEN' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export interface RealEstateMaintenanceRequestRecord {
  id: string;
  business_id: string;
  branch_id: string;
  request_no: string;
  property_id: string;
  unit_id?: string | null;
  lease_id?: string | null;
  title: string;
  category: MaintenanceCategory;
  priority: MaintenancePriority;
  reported_date: string;
  completed_date?: string | null;
  vendor_name?: string | null;
  estimated_cost_minor: number;
  actual_cost_minor: number;
  charge_to: MaintenanceChargeTo;
  payment_method: RealEstateMaintenancePaymentMethod;
  status: MaintenanceStatus;
  invoice_id?: string | null;
  journal_id?: string | null;
  landlord_statement_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type LandlordStatementStatus = 'DRAFT' | 'POSTED' | 'SETTLED';

export interface RealEstateLandlordStatementRecord {
  id: string;
  business_id: string;
  branch_id: string;
  statement_no: string;
  landlord_id: string;
  property_id: string;
  period_ym: string;
  gross_rent_collected_minor: number;
  service_charge_collected_minor: number;
  maintenance_deduction_minor: number;
  commission_bps: number;
  agent_commission_minor: number;
  rental_tax_withheld_minor: number;
  net_payable_minor: number;
  status: LandlordStatementStatus;
  accrual_journal_id?: string | null;
  settlement_method?: string | null;
  settlement_reference?: string | null;
  settlement_date?: string | null;
  settlement_journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface RealEstateTaxAssessmentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  period_ym: string;
  residential_rent_minor: number;
  commercial_rent_minor: number;
  residential_rate_bps: number;
  commercial_rate_bps: number;
  annualized_residential_minor: number;
  annual_min_threshold_minor: number;
  annual_max_threshold_minor: number;
  residential_tax_minor: number;
  commercial_tax_minor: number;
  total_tax_minor: number;
  verification_status: RealEstatePolicyVerificationStatus;
  posted_to_ledger: number;
  journal_id?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type ArrearsAgingBucket = 'CURRENT' | '1_30' | '31_60' | '61_90' | '90_PLUS';

export interface ArrearsAgingItem {
  invoice_id: string;
  invoice_no: string;
  property_id: string;
  property_name: string;
  unit_id: string;
  unit_name: string;
  lease_id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_phone?: string | null;
  tenant_email?: string | null;
  period_ym: string;
  due_date: string;
  balance_minor: number;
  days_overdue: number;
  bucket: ArrearsAgingBucket;
  grace_elapsed: boolean;
}

export interface LeaseExpiryAlertItem {
  lease_id: string;
  lease_no: string;
  property_id: string;
  property_name: string;
  unit_id: string;
  unit_name: string;
  tenant_id: string;
  tenant_name: string;
  end_date: string;
  days_remaining: number;
  severity: 'EXPIRED' | 'EXPIRING_SOON';
}

export interface RentalIncomeTaxCalculation {
  period_ym: string;
  residential_rent_minor: number;
  commercial_rent_minor: number;
  residential_rate_bps: number;
  commercial_rate_bps: number;
  annualized_residential_minor: number;
  annual_min_threshold_minor: number;
  annual_max_threshold_minor: number;
  residential_eligible: boolean;
  residential_tax_minor: number;
  commercial_tax_minor: number;
  total_tax_minor: number;
  verification_status: RealEstatePolicyVerificationStatus;
  needs_verification_warning: string | null;
}

export interface PropertyReportRow {
  property_id: string;
  property_code: string;
  property_name: string;
  property_type: RealEstatePropertyType;
  listing_mode: RealEstateListingMode;
  listing_status: RealEstateListingStatus;
  valuation_minor: number;
  asking_price_minor: number;
  rentable_units_count: number;
  occupied_units_count: number;
  vacant_units_count: number;
  maintenance_units_count: number;
  reserved_units_count: number;
  listing_only_units_count: number;
  occupancy_rate_pct: number;
  potential_monthly_rent_minor: number;
  actual_contracted_rent_minor: number;
  vacancy_loss_minor: number;
  invoiced_rent_minor: number;
  invoiced_service_utility_minor: number;
  collected_cash_minor: number;
  maintenance_expense_minor: number;
  noi_minor: number;
  gross_rental_yield_pct: number;
  net_rental_yield_pct: number;
  arrears_balance_minor: number;
  deposits_held_minor: number;
}

export interface RealEstatePortfolioReports {
  as_of_date: string;
  period_ym: string;
  totals: {
    managed_properties_count: number;
    sale_listings_count: number;
    sale_listings_asking_value_minor: number;
    rentable_units_count: number;
    occupied_units_count: number;
    vacant_units_count: number;
    occupancy_rate_pct: number;
    portfolio_valuation_minor: number;
    potential_monthly_rent_minor: number;
    actual_contracted_rent_minor: number;
    gross_operating_income_minor: number;
    operating_maintenance_expense_minor: number;
    net_operating_income_minor: number;
    gross_rental_yield_pct: number;
    net_rental_yield_pct: number;
    total_arrears_minor: number;
    overdue_arrears_minor: number;
    deposits_held_minor: number;
    expiring_leases_count: number;
    expired_leases_count: number;
    open_maintenance_count: number;
  };
  properties: PropertyReportRow[];
  arrears: ArrearsAgingItem[];
  lease_expiry_alerts: LeaseExpiryAlertItem[];
  tax_preview: RentalIncomeTaxCalculation;
}
