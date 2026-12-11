export type EnergyPolicyVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export type EnergyPolicyRuleKey =
  | 'ENERGY_SOLAR_VAT_RATE_BPS'
  | 'ENERGY_SOLAR_VAT_TAX_TY_CD'
  | 'ENERGY_FUEL_VAT_RATE_BPS'
  | 'ENERGY_LPG_VAT_RATE_BPS'
  | 'PAYG_GRACE_DAYS'
  | 'PAYG_ARREARS_LOCKOUT_DAYS'
  | 'PAYG_LATE_FEE_BPS'
  | 'LPG_DEFAULT_6KG_DEPOSIT_MINOR'
  | 'LPG_DEFAULT_13KG_DEPOSIT_MINOR'
  | 'LPG_DEFAULT_50KG_DEPOSIT_MINOR'
  | 'FUEL_PUMP_VARIANCE_TOLERANCE_BPS'
  | 'WARRANTY_PROVISION_BPS';

export interface EnergyPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: EnergyPolicyRuleKey;
  value_int: number;
  text_value: string | null;
  effective_from: string;
  effective_to: string | null;
  verification_status: EnergyPolicyVerificationStatus;
  active: number;
  notes: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ResolvedEnergyPolicy {
  energy_solar_vat_rate_bps: number;
  energy_solar_vat_tax_ty_cd: string;
  energy_fuel_vat_rate_bps: number;
  energy_lpg_vat_rate_bps: number;
  payg_grace_days: number;
  payg_arrears_lockout_days: number;
  payg_late_fee_bps: number;
  lpg_default_6kg_deposit_minor: number;
  lpg_default_13kg_deposit_minor: number;
  lpg_default_50kg_deposit_minor: number;
  fuel_pump_variance_tolerance_bps: number;
  warranty_provision_bps: number;
  has_unverified_rules: boolean;
  has_unverified_tax_rules: boolean;
  rule_statuses: Record<EnergyPolicyRuleKey, EnergyPolicyVerificationStatus>;
}

export type EnergyRegulatorAuthority =
  | 'EPRA'
  | 'KEBS'
  | 'NEMA'
  | 'KRA'
  | 'COUNTY_FIRE'
  | 'OTHER';

export type EnergyLicenceCategory =
  | 'SOLAR_T1'
  | 'SOLAR_T2'
  | 'SOLAR_T3'
  | 'SOLAR_VENDOR'
  | 'SOLAR_CONTRACTOR'
  | 'PETROLEUM_RETAIL'
  | 'LPG_RETAIL'
  | 'LPG_BULK_FILLING'
  | 'METER_CALIBRATION'
  | 'EIA_NEMA'
  | 'OTHER';

export interface EnergyRegulatorLicenceRecord {
  id: string;
  business_id: string;
  branch_id: string;
  authority: EnergyRegulatorAuthority;
  licence_category: EnergyLicenceCategory;
  licence_number: string;
  holder_name: string;
  issued_date: string | null;
  expiry_date: string | null;
  verification_status: EnergyPolicyVerificationStatus;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type SolarSystemType =
  | 'ON_GRID'
  | 'HYBRID'
  | 'OFF_GRID'
  | 'SOLAR_PUMP'
  | 'SOLAR_HEATER';

export type SolarQuoteStatus =
  | 'DRAFT'
  | 'SENT'
  | 'APPROVED'
  | 'CONVERTED'
  | 'REJECTED';

export type SolarBomComponentType =
  | 'PANEL'
  | 'INVERTER'
  | 'BATTERY'
  | 'CHARGE_CONTROLLER'
  | 'MOUNTING_BOS'
  | 'CABLE_PROTECTION'
  | 'LABOUR'
  | 'OTHER';

export interface SolarQuoteBomLineInput {
  component_type: SolarBomComponentType;
  item_name: string;
  brand_model?: string | null;
  rated_wp?: number;
  inverter_kva?: number;
  battery_kwh?: number;
  voltage_v?: number;
  chemistry?: string | null;
  mppt_spec?: string | null;
  warranty_months?: number;
  qty: number;
  unit_cost_minor: number;
  unit_price_minor: number;
}

export interface SolarQuoteBomLineRecord {
  id: string;
  business_id: string;
  branch_id: string;
  quote_id: string;
  line_seq: number;
  component_type: SolarBomComponentType;
  item_name: string;
  brand_model: string | null;
  rated_wp: number;
  inverter_kva_x100: number;
  battery_kwh_x100: number;
  voltage_v: number;
  chemistry: string | null;
  mppt_spec: string | null;
  warranty_months: number;
  qty: number;
  unit_cost_minor: number;
  unit_price_minor: number;
  line_cost_minor: number;
  line_total_minor: number;
}

export interface SolarQuoteRecord {
  id: string;
  business_id: string;
  branch_id: string;
  quote_no: string;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  site_location: string | null;
  system_type: SolarSystemType;
  total_panel_wp: number;
  total_inverter_kva_x100: number;
  total_battery_kwh_x100: number;
  bom_subtotal_minor: number;
  labour_minor: number;
  discount_minor: number;
  tax_minor: number;
  total_minor: number;
  total_cost_minor: number;
  margin_bps: number;
  valid_until: string | null;
  status: SolarQuoteStatus;
  project_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type InstallProjectStatus =
  | 'PLANNED'
  | 'MOBILIZED'
  | 'IN_PROGRESS'
  | 'COMMISSIONED'
  | 'HANDED_OVER'
  | 'ON_HOLD';

export interface EnergyInstallProjectRecord {
  id: string;
  business_id: string;
  branch_id: string;
  project_no: string;
  quote_id: string | null;
  project_name: string;
  customer_name: string;
  customer_phone: string | null;
  site_location: string | null;
  lead_technician: string | null;
  system_kwp_x100: number;
  contract_value_minor: number;
  billed_minor: number;
  materials_cost_minor: number;
  labour_cost_minor: number;
  status: InstallProjectStatus;
  start_date: string;
  target_completion_date: string | null;
  commissioned_date: string | null;
  epra_compliance_status: EnergyPolicyVerificationStatus;
  epra_cert_ref: string;
  wip_journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type InstallMilestoneStatus = 'PENDING' | 'COMPLETED' | 'BILLED';

export interface EnergyInstallMilestoneRecord {
  id: string;
  business_id: string;
  branch_id: string;
  project_id: string;
  milestone_seq: number;
  title: string;
  billing_pct_bps: number;
  amount_minor: number;
  tax_minor: number;
  total_minor: number;
  target_date: string | null;
  completed_date: string | null;
  status: InstallMilestoneStatus;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EnergyInstallLabourLogRecord {
  id: string;
  business_id: string;
  branch_id: string;
  project_id: string;
  technician_name: string;
  task_description: string;
  work_date: string;
  hours_x100: number;
  hourly_rate_minor: number;
  total_cost_minor: number;
  journal_id: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type EnergyEquipmentType =
  | 'PANEL'
  | 'INVERTER'
  | 'BATTERY'
  | 'CHARGE_CONTROLLER'
  | 'SOLAR_PUMP'
  | 'FUEL_DISPENSER'
  | 'LPG_SCALE'
  | 'OTHER';

export type EnergyEquipmentStatus =
  | 'IN_STOCK'
  | 'INSTALLED'
  | 'UNDER_WARRANTY'
  | 'CLAIM_OPEN'
  | 'REPLACED'
  | 'RETIRED';

export interface EnergyEquipmentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  serial_no: string;
  equipment_type: EnergyEquipmentType;
  brand_model: string;
  rated_spec: string | null;
  project_id: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  purchase_date: string | null;
  commission_date: string | null;
  warranty_months: number;
  warranty_expiry: string | null;
  supplier_name: string | null;
  status: EnergyEquipmentStatus;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type EnergyWarrantyResolutionType =
  | 'PENDING'
  | 'REPAIR'
  | 'REPLACE'
  | 'CREDIT'
  | 'REJECTED';

export type EnergyWarrantyClaimStatus =
  | 'OPEN'
  | 'RMA_SUBMITTED'
  | 'RESOLVED'
  | 'CLOSED';

export interface EnergyWarrantyClaimRecord {
  id: string;
  business_id: string;
  branch_id: string;
  claim_no: string;
  equipment_id: string;
  issue_summary: string;
  claim_date: string;
  resolution_type: EnergyWarrantyResolutionType;
  replacement_serial_no: string | null;
  claim_cost_minor: number;
  status: EnergyWarrantyClaimStatus;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type EnergyMaintenanceFrequency =
  | 'MONTHLY'
  | 'QUARTERLY'
  | 'BIANNUAL'
  | 'ANNUAL';

export type EnergyMaintenanceStatus =
  | 'ACTIVE'
  | 'PAUSED'
  | 'EXPIRED'
  | 'CANCELLED';

export interface EnergyMaintenanceContractRecord {
  id: string;
  business_id: string;
  branch_id: string;
  contract_no: string;
  site_name: string;
  customer_name: string;
  customer_phone: string | null;
  project_id: string | null;
  frequency: EnergyMaintenanceFrequency;
  fee_minor: number;
  tax_minor: number;
  sla_response_hours: number;
  start_date: string;
  end_date: string | null;
  next_service_date: string;
  status: EnergyMaintenanceStatus;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export type EnergyVisitPaymentMethod = 'invoice' | 'mpesa' | 'cash' | 'bank';

export interface EnergyMaintenanceVisitRecord {
  id: string;
  business_id: string;
  branch_id: string;
  contract_id: string;
  visit_no: string;
  visit_date: string;
  technician_name: string;
  findings: string;
  kwh_generation_check: string | null;
  payment_method: EnergyVisitPaymentMethod;
  billed_minor: number;
  tax_minor: number;
  total_minor: number;
  journal_id: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type EnergyPaymentMethod = 'mpesa' | 'cash' | 'bank';

export type PaygLockStatus =
  | 'UNLOCKED'
  | 'ARREARS_WARNING'
  | 'LOCKED'
  | 'PAID_OFF';

export type PaygInstallmentStatus = 'PENDING' | 'DUE' | 'OVERDUE' | 'PAID';

export interface EnergyPaygPlanRecord {
  id: string;
  business_id: string;
  branch_id: string;
  account_no: string;
  customer_name: string;
  customer_phone: string | null;
  equipment_serial: string | null;
  device_lock_id: string | null;
  principal_minor: number;
  deposit_minor: number;
  tax_minor: number;
  cost_minor: number;
  financed_minor: number;
  installment_count: number;
  interval_days: number;
  installment_amount_minor: number;
  paid_minor: number;
  late_fee_accrued_minor: number;
  balance_minor: number;
  grace_days: number;
  lockout_days: number;
  late_fee_bps: number;
  arrears_days: number;
  lock_status: PaygLockStatus;
  last_token_code: string | null;
  start_date: string;
  next_due_date: string | null;
  last_arrears_eval_at: string | null;
  origination_journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EnergyPaygInstallmentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  plan_id: string;
  installment_seq: number;
  due_date: string;
  principal_due_minor: number;
  late_fee_minor: number;
  paid_minor: number;
  status: PaygInstallmentStatus;
}

export interface EnergyPaygPaymentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  receipt_no: string;
  plan_id: string;
  payment_date: string;
  amount_minor: number;
  late_fee_portion_minor: number;
  payment_method: EnergyPaymentMethod;
  payment_reference: string | null;
  generated_token_code: string | null;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type LpgSizeKg = '3KG' | '6KG' | '13KG' | '22_5KG' | '50KG';
export type LpgValveType = 'STANDARD' | 'COMPACT' | 'INDUSTRIAL';
export type LpgTransactionType =
  | 'ISSUE_DEPOSIT'
  | 'SWAP_REFILL'
  | 'RETURN_REFUND'
  | 'RESTOCK_FULL';

export interface EnergyLpgCylinderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  brand_name: string;
  size_kg: LpgSizeKg;
  valve_type: LpgValveType;
  full_qty: number;
  empty_qty: number;
  defective_qty: number;
  deposit_per_cylinder_minor: number;
  refill_price_minor: number;
  refill_cost_minor: number;
  issued_customer_deposits_qty: number;
  total_deposit_liability_minor: number;
  kebs_cert_ref: string;
  verification_status: EnergyPolicyVerificationStatus;
  created_at: string;
  updated_at: string;
}

export interface EnergyLpgTransactionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  tx_no: string;
  cylinder_id: string;
  tx_type: LpgTransactionType;
  customer_name: string | null;
  customer_phone: string | null;
  qty: number;
  unit_deposit_minor: number;
  deposit_delta_minor: number;
  gas_revenue_minor: number;
  tax_minor: number;
  total_cash_minor: number;
  payment_method: EnergyPaymentMethod;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export type FuelGrade = 'PMS' | 'AGO' | 'IK' | 'AUTOGAS';
export type FuelVarianceStatus =
  | 'BALANCED'
  | 'OVER'
  | 'SHORT'
  | 'FLAGGED_VARIANCE';

export interface EnergyFuelPumpRecord {
  id: string;
  business_id: string;
  branch_id: string;
  pump_code: string;
  nozzle_code: string;
  fuel_grade: FuelGrade;
  tank_name: string;
  current_meter_ml: number;
  unit_price_minor: number;
  cost_price_minor: number;
  epra_calibration_cert: string;
  verification_status: EnergyPolicyVerificationStatus;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface EnergyFuelShiftReconRecord {
  id: string;
  business_id: string;
  branch_id: string;
  shift_no: string;
  pump_id: string;
  shift_date: string;
  attendant_name: string;
  opening_meter_ml: number;
  closing_meter_ml: number;
  test_return_ml: number;
  metered_ml: number;
  unit_price_minor: number;
  cost_price_minor: number;
  expected_gross_minor: number;
  tax_minor: number;
  expected_net_minor: number;
  expected_cogs_minor: number;
  cash_collected_minor: number;
  mpesa_collected_minor: number;
  card_collected_minor: number;
  credit_collected_minor: number;
  collected_total_minor: number;
  variance_minor: number;
  variance_status: FuelVarianceStatus;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface EnergyLcoeAssumptions {
  system_kwp: number;
  capex_kes: number;
  annual_opex_kes: number;
  replacement_kes: number;
  replacement_year: number;
  annual_yield_kwh: number;
  degradation_pct: number;
  discount_rate_pct: number;
  project_life_years: number;
  grid_tariff_kes_per_kwh: number;
  grid_escalation_pct: number;
}

export interface EnergyLcoeYearRow {
  year: number;
  generation_kwh: number;
  grid_tariff_kes: number;
  annual_cost_kes: number;
  annual_savings_kes: number;
  net_cashflow_kes: number;
  cumulative_cashflow_kes: number;
  discounted_cashflow_kes: number;
  cumulative_discounted_kes: number;
}

export interface EnergyLcoeResult {
  simple_payback_years: number | null;
  discounted_payback_years: number | null;
  roi_pct: number;
  annualized_roi_pct: number;
  lcoe_kes_per_kwh: number;
  npv_kes: number;
  lifetime_generation_kwh: number;
  lifetime_gross_savings_kes: number;
  lifetime_total_cost_kes: number;
  year_rows: EnergyLcoeYearRow[];
}

export interface EnergyLcoeScenarioRecord {
  id: string;
  business_id: string;
  branch_id: string;
  scenario_name: string;
  system_kwp_x100: number;
  capex_minor: number;
  annual_opex_minor: number;
  replacement_minor: number;
  replacement_year: number;
  annual_yield_kwh: number;
  degradation_bps: number;
  discount_rate_bps: number;
  project_life_years: number;
  grid_tariff_minor_per_kwh: number;
  grid_escalation_bps: number;
  computed_payback_years_x100: number;
  computed_roi_pct_bps: number;
  computed_lcoe_minor_per_kwh: number;
  computed_npv_minor: number;
  notes: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EnergyReportsSummary {
  quotes_count: number;
  quotes_pipeline_minor: number;
  active_projects_count: number;
  project_contract_value_minor: number;
  project_billed_minor: number;
  equipment_count: number;
  open_warranty_claims_count: number;
  active_maintenance_contracts_count: number;
  payg_plans_count: number;
  payg_outstanding_minor: number;
  payg_arrears_warning_count: number;
  payg_locked_count: number;
  lpg_full_cylinders_qty: number;
  lpg_empty_cylinders_qty: number;
  lpg_deposit_liability_minor: number;
  fuel_pumps_count: number;
  fuel_shift_reconciliations_count: number;
  fuel_total_metered_ml: number;
  fuel_net_variance_minor: number;
  unverified_licences_count: number;
  unverified_policies_count: number;
}

export interface EnergySolarBootstrapPayload {
  ok: boolean;
  resolved_policy: ResolvedEnergyPolicy;
  policies: EnergyPolicyRuleRecord[];
  licences: EnergyRegulatorLicenceRecord[];
  quotes: SolarQuoteRecord[];
  bom_lines: SolarQuoteBomLineRecord[];
  projects: EnergyInstallProjectRecord[];
  milestones: EnergyInstallMilestoneRecord[];
  labour_logs: EnergyInstallLabourLogRecord[];
  equipment: EnergyEquipmentRecord[];
  warranty_claims: EnergyWarrantyClaimRecord[];
  maintenance_contracts: EnergyMaintenanceContractRecord[];
  maintenance_visits: EnergyMaintenanceVisitRecord[];
  payg_plans: EnergyPaygPlanRecord[];
  payg_installments: EnergyPaygInstallmentRecord[];
  payg_payments: EnergyPaygPaymentRecord[];
  lpg_cylinders: EnergyLpgCylinderRecord[];
  lpg_transactions: EnergyLpgTransactionRecord[];
  fuel_pumps: EnergyFuelPumpRecord[];
  fuel_reconciliations: EnergyFuelShiftReconRecord[];
  lcoe_scenarios: EnergyLcoeScenarioRecord[];
  summary: EnergyReportsSummary;
}
