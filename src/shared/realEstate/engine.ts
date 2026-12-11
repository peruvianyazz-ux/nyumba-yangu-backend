import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  ArrearsAgingBucket,
  ArrearsAgingItem,
  LeaseExpiryAlertItem,
  MaintenanceChargeTo,
  PropertyReportRow,
  RealEstateInvoiceRecord,
  RealEstateLeaseRecord,
  RealEstateMaintenancePaymentMethod,
  RealEstateMaintenanceRequestRecord,
  RealEstatePaymentMethod,
  RealEstatePaymentRecord,
  RealEstatePolicyRuleKey,
  RealEstatePolicyRuleRecord,
  RealEstatePolicyVerificationStatus,
  RealEstatePortfolioReports,
  RealEstatePropertyRecord,
  RealEstateTenantRecord,
  RealEstateUnitRecord,
  RentalIncomeTaxCalculation,
  ResolvedRealEstatePolicy,
  ServiceChargeAllocationMethod,
} from './types.ts';

export class RealEstateDomainError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function minorToKesDisplay(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

function roundPct2(num: number): number {
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function toPostingJournalInput(
  entry: JournalEntryRecord,
  sourceType: ErpJournalSourceType
): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id,
    entry_date: entry.entry_date,
    source_type: sourceType,
    source_id: entry.source_id || '',
    memo: entry.memo,
    currency: entry.currency,
    created_by: entry.created_by,
    lines: (entry.lines || []).map((l) => ({
      account_code: l.account_code,
      debit_minor: Math.round(Number(l.debit_kes || 0) * 100),
      credit_minor: Math.round(Number(l.credit_kes || 0) * 100),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  };
}

export function rePaymentAccountCode(method: RealEstatePaymentMethod | RealEstateMaintenancePaymentMethod): string {
  if (method === 'cash') return '1010';
  if (method === 'mpesa') return '1020';
  if (method === 'bank') return '1030';
  return '2010'; // credit / AP payable for vendor maintenance
}

const DEFAULT_POLICY_STATUSES: Record<RealEstatePolicyRuleKey, RealEstatePolicyVerificationStatus> = {
  RENTAL_TAX_RESIDENTIAL_BPS: 'NEEDS_VERIFICATION',
  RENTAL_TAX_COMMERCIAL_BPS: 'NEEDS_VERIFICATION',
  RENTAL_TAX_ANNUAL_MIN_MINOR: 'NEEDS_VERIFICATION',
  RENTAL_TAX_ANNUAL_MAX_MINOR: 'NEEDS_VERIFICATION',
  RENTAL_VAT_TAX_TY_CD: 'NEEDS_VERIFICATION',
  DEFAULT_AGENT_COMMISSION_BPS: 'NEEDS_VERIFICATION',
  LEASE_EXPIRY_ALERT_DAYS: 'NEEDS_VERIFICATION',
  ARREARS_REMINDER_GRACE_DAYS: 'NEEDS_VERIFICATION',
  WATER_RATE_PER_UNIT_MINOR: 'NEEDS_VERIFICATION',
  ELECTRICITY_RATE_PER_UNIT_MINOR: 'NEEDS_VERIFICATION',
  DEPOSIT_LIABILITY_ACCOUNT_CODE: 'NEEDS_VERIFICATION',
};

/**
 * Resolves effective-dated Real Estate policy rules from DB rows (never hardcoded statutory tax constants).
 */
export function resolveEffectiveRealEstatePolicy(
  rules: readonly RealEstatePolicyRuleRecord[],
  businessId: string,
  branchId = 'main',
  asOfDate = new Date().toISOString().slice(0, 10)
): ResolvedRealEstatePolicy {
  const cleanDate = asOfDate.slice(0, 10);
  const statuses: Record<RealEstatePolicyRuleKey, RealEstatePolicyVerificationStatus> = {
    ...DEFAULT_POLICY_STATUSES,
  };

  const pick = (key: RealEstatePolicyRuleKey): RealEstatePolicyRuleRecord | null => {
    const candidates = rules
      .filter((r) => {
        if (!r || Number(r.active ?? 1) === 0) return false;
        if (r.rule_key !== key) return false;
        if (r.business_id !== businessId && r.business_id !== '*') return false;
        if (r.branch_id !== branchId && r.branch_id !== 'main' && r.branch_id !== '*') return false;
        if (r.effective_from > cleanDate) return false;
        if (r.effective_to && r.effective_to < cleanDate) return false;
        return true;
      })
      .sort((a, b) => {
        const branchScoreA = a.branch_id === branchId ? 2 : a.branch_id === 'main' ? 1 : 0;
        const branchScoreB = b.branch_id === branchId ? 2 : b.branch_id === 'main' ? 1 : 0;
        if (branchScoreB !== branchScoreA) return branchScoreB - branchScoreA;
        if (b.effective_from !== a.effective_from) {
          return b.effective_from.localeCompare(a.effective_from);
        }
        return (b.updated_at || '').localeCompare(a.updated_at || '');
      });
    const best = candidates[0] || null;
    if (best) {
      statuses[key] = best.verification_status;
    }
    return best;
  };

  const resTax = pick('RENTAL_TAX_RESIDENTIAL_BPS');
  const comTax = pick('RENTAL_TAX_COMMERCIAL_BPS');
  const minThresh = pick('RENTAL_TAX_ANNUAL_MIN_MINOR');
  const maxThresh = pick('RENTAL_TAX_ANNUAL_MAX_MINOR');
  const vatCd = pick('RENTAL_VAT_TAX_TY_CD');
  const commBps = pick('DEFAULT_AGENT_COMMISSION_BPS');
  const expDays = pick('LEASE_EXPIRY_ALERT_DAYS');
  const graceDays = pick('ARREARS_REMINDER_GRACE_DAYS');
  const waterRate = pick('WATER_RATE_PER_UNIT_MINOR');
  const powerRate = pick('ELECTRICITY_RATE_PER_UNIT_MINOR');
  const depAcct = pick('DEPOSIT_LIABILITY_ACCOUNT_CODE');

  const hasUnverifiedRules = Object.values(statuses).some((s) => s === 'NEEDS_VERIFICATION');
  const hasUnverifiedTaxRules =
    statuses.RENTAL_TAX_RESIDENTIAL_BPS === 'NEEDS_VERIFICATION' ||
    statuses.RENTAL_TAX_COMMERCIAL_BPS === 'NEEDS_VERIFICATION' ||
    statuses.RENTAL_TAX_ANNUAL_MIN_MINOR === 'NEEDS_VERIFICATION' ||
    statuses.RENTAL_TAX_ANNUAL_MAX_MINOR === 'NEEDS_VERIFICATION';

  return {
    rental_tax_residential_bps: Math.max(0, Math.trunc(resTax?.value_int ?? 0)),
    rental_tax_commercial_bps: Math.max(0, Math.trunc(comTax?.value_int ?? 0)),
    rental_tax_annual_min_minor: Math.max(0, Math.trunc(minThresh?.value_int ?? 0)),
    rental_tax_annual_max_minor: Math.max(0, Math.trunc(maxThresh?.value_int ?? 0)),
    rental_vat_tax_ty_cd: (vatCd?.text_value || 'D').trim().toUpperCase(),
    default_agent_commission_bps: Math.max(
      0,
      Math.min(10000, Math.trunc(commBps?.value_int ?? 0))
    ),
    lease_expiry_alert_days: Math.max(1, Math.trunc(expDays?.value_int ?? 60)),
    arrears_reminder_grace_days: Math.max(0, Math.trunc(graceDays?.value_int ?? 5)),
    water_rate_per_unit_minor: Math.max(0, Math.trunc(waterRate?.value_int ?? 0)),
    electricity_rate_per_unit_minor: Math.max(0, Math.trunc(powerRate?.value_int ?? 0)),
    deposit_liability_account_code: (
      depAcct?.text_value ||
      (depAcct?.value_int ? String(depAcct.value_int) : '2310')
    ).trim(),
    has_unverified_rules: hasUnverifiedRules,
    has_unverified_tax_rules: hasUnverifiedTaxRules,
    rule_statuses: statuses,
  };
}

/**
 * Utility consumption & charge calculation from meter readings (integer minor units).
 */
export function computeMeterUtilityCharge(opts: {
  previous_reading: number;
  current_reading: number;
  rate_per_unit_minor: number;
}): {
  consumption_units: number;
  total_charge_minor: number;
} {
  const prev = Math.max(0, Math.round(Number(opts.previous_reading || 0)));
  const curr = Math.max(0, Math.round(Number(opts.current_reading || 0)));
  if (curr < prev) {
    throw new RealEstateDomainError(
      400,
      'INVALID_METER_READING',
      `Current reading (${curr}) cannot be less than previous reading (${prev}).`
    );
  }
  const rateMinor = Math.max(0, Math.trunc(Number(opts.rate_per_unit_minor || 0)));
  const consumption = curr - prev;
  return {
    consumption_units: consumption,
    total_charge_minor: consumption * rateMinor,
  };
}

/**
 * Allocates a property-level service charge pool across active units using exact integer minor-unit rounding
 * (largest-remainder distribution guarantees SUM(allocations) === total_pool_minor).
 */
export function allocateServiceChargePoolMinor(opts: {
  total_pool_minor: number;
  method: ServiceChargeAllocationMethod;
  units: Array<{
    unit_id: string;
    lease_id?: string | null;
    area_sqft: number;
    service_charge_minor: number;
  }>;
}): Array<{ unit_id: string; lease_id: string | null; allocated_minor: number }> {
  const totalPool = Math.max(0, Math.trunc(opts.total_pool_minor));
  if (totalPool <= 0 || opts.units.length === 0) {
    return opts.units.map((u) => ({
      unit_id: u.unit_id,
      lease_id: u.lease_id ?? null,
      allocated_minor: 0,
    }));
  }

  const weights = opts.units.map((u) => {
    if (opts.method === 'AREA_SQFT') return Math.max(0, Math.trunc(u.area_sqft));
    if (opts.method === 'FIXED_UNIT') return Math.max(0, Math.trunc(u.service_charge_minor));
    return 1;
  });

  const weightSum = weights.reduce((acc, w) => acc + w, 0);
  const effectiveWeights = weightSum > 0 ? weights : opts.units.map(() => 1);
  const effectiveSum = effectiveWeights.reduce((acc, w) => acc + w, 0);

  const exactShares = effectiveWeights.map((w) => (totalPool * w) / effectiveSum);
  const floors = exactShares.map((v) => Math.floor(v));
  let remainder = totalPool - floors.reduce((acc, f) => acc + f, 0);

  const rankedIndices = exactShares
    .map((v, idx) => ({ idx, frac: v - floors[idx] }))
    .sort((a, b) => (b.frac !== a.frac ? b.frac - a.frac : a.idx - b.idx));

  for (let i = 0; i < rankedIndices.length && remainder > 0; i += 1) {
    floors[rankedIndices[i].idx] += 1;
    remainder -= 1;
  }

  return opts.units.map((u, idx) => ({
    unit_id: u.unit_id,
    lease_id: u.lease_id ?? null,
    allocated_minor: floors[idx],
  }));
}

function diffDaysIso(laterIso: string, earlierIso: string): number {
  const msA = Date.parse(`${laterIso.slice(0, 10)}T00:00:00.000Z`);
  const msB = Date.parse(`${earlierIso.slice(0, 10)}T00:00:00.000Z`);
  if (!Number.isFinite(msA) || !Number.isFinite(msB)) return 0;
  return Math.trunc((msA - msB) / 86_400_000);
}

export function classifyArrearsBucket(daysOverdue: number): ArrearsAgingBucket {
  if (daysOverdue <= 0) return 'CURRENT';
  if (daysOverdue <= 30) return '1_30';
  if (daysOverdue <= 60) return '31_60';
  if (daysOverdue <= 90) return '61_90';
  return '90_PLUS';
}

export function computeArrearsAging(opts: {
  invoices: readonly RealEstateInvoiceRecord[];
  propertiesById: ReadonlyMap<string, RealEstatePropertyRecord>;
  unitsById: ReadonlyMap<string, RealEstateUnitRecord>;
  tenantsById: ReadonlyMap<string, RealEstateTenantRecord>;
  asOfDate: string;
  graceDays: number;
}): ArrearsAgingItem[] {
  const asOf = opts.asOfDate.slice(0, 10);
  const grace = Math.max(0, Math.trunc(opts.graceDays));
  const out: ArrearsAgingItem[] = [];

  for (const inv of opts.invoices) {
    if (inv.status === 'PAID' || inv.status === 'VOID') continue;
    const balance = Math.max(0, Math.trunc(inv.balance_minor));
    if (balance <= 0) continue;

    const daysOverdue = diffDaysIso(asOf, inv.due_date);
    const prop = opts.propertiesById.get(inv.property_id);
    const unit = opts.unitsById.get(inv.unit_id);
    const tenant = opts.tenantsById.get(inv.tenant_id);

    out.push({
      invoice_id: inv.id,
      invoice_no: inv.invoice_no,
      property_id: inv.property_id,
      property_name: prop?.name || inv.property_id,
      unit_id: inv.unit_id,
      unit_name: unit?.unit_name || inv.unit_id,
      lease_id: inv.lease_id,
      tenant_id: inv.tenant_id,
      tenant_name: tenant?.full_name || inv.tenant_id,
      tenant_phone: tenant?.phone ?? null,
      tenant_email: tenant?.email ?? null,
      period_ym: inv.period_ym,
      due_date: inv.due_date,
      balance_minor: balance,
      days_overdue: daysOverdue,
      bucket: classifyArrearsBucket(daysOverdue),
      grace_elapsed: daysOverdue >= grace,
    });
  }

  return out.sort((a, b) => b.days_overdue - a.days_overdue || b.balance_minor - a.balance_minor);
}

export function computeLeaseExpiryAlerts(opts: {
  leases: readonly RealEstateLeaseRecord[];
  propertiesById: ReadonlyMap<string, RealEstatePropertyRecord>;
  unitsById: ReadonlyMap<string, RealEstateUnitRecord>;
  tenantsById: ReadonlyMap<string, RealEstateTenantRecord>;
  asOfDate: string;
  alertLeadDays: number;
}): LeaseExpiryAlertItem[] {
  const asOf = opts.asOfDate.slice(0, 10);
  const lead = Math.max(1, Math.trunc(opts.alertLeadDays));
  const alerts: LeaseExpiryAlertItem[] = [];

  for (const lease of opts.leases) {
    if (lease.status !== 'ACTIVE' && lease.status !== 'DRAFT') continue;
    const daysRemaining = diffDaysIso(lease.end_date, asOf);
    if (daysRemaining > lead) continue;

    const prop = opts.propertiesById.get(lease.property_id);
    const unit = opts.unitsById.get(lease.unit_id);
    const tenant = opts.tenantsById.get(lease.tenant_id);

    alerts.push({
      lease_id: lease.id,
      lease_no: lease.lease_no,
      property_id: lease.property_id,
      property_name: prop?.name || lease.property_id,
      unit_id: lease.unit_id,
      unit_name: unit?.unit_name || lease.unit_id,
      tenant_id: lease.tenant_id,
      tenant_name: tenant?.full_name || lease.tenant_id,
      end_date: lease.end_date,
      days_remaining: daysRemaining,
      severity: daysRemaining < 0 ? 'EXPIRED' : 'EXPIRING_SOON',
    });
  }

  return alerts.sort((a, b) => a.days_remaining - b.days_remaining);
}

export function computeLandlordStatementNumbers(opts: {
  gross_rent_collected_minor: number;
  service_charge_collected_minor: number;
  maintenance_deduction_minor: number;
  commission_bps: number;
  rental_tax_withheld_minor?: number;
}): {
  gross_rent_collected_minor: number;
  service_charge_collected_minor: number;
  maintenance_deduction_minor: number;
  commission_bps: number;
  agent_commission_minor: number;
  rental_tax_withheld_minor: number;
  net_payable_minor: number;
} {
  const grossRent = Math.max(0, Math.trunc(opts.gross_rent_collected_minor));
  const serviceCollected = Math.max(0, Math.trunc(opts.service_charge_collected_minor));
  const maintDeduction = Math.max(0, Math.trunc(opts.maintenance_deduction_minor));
  const commBps = Math.max(0, Math.min(10000, Math.trunc(opts.commission_bps)));
  const taxWithheld = Math.max(0, Math.trunc(opts.rental_tax_withheld_minor ?? 0));

  const commissionMinor = Math.round((grossRent * commBps) / 10000);
  const netPayable = Math.max(0, grossRent - maintDeduction - commissionMinor - taxWithheld);

  return {
    gross_rent_collected_minor: grossRent,
    service_charge_collected_minor: serviceCollected,
    maintenance_deduction_minor: maintDeduction,
    commission_bps: commBps,
    agent_commission_minor: commissionMinor,
    rental_tax_withheld_minor: taxWithheld,
    net_payable_minor: netPayable,
  };
}

/**
 * Configurable Rental Income Tax calculation driven strictly by effective-dated DB policy rows.
 * Seed rows start at NEEDS_VERIFICATION (0 bps) so regulatory rates are never invented in code.
 */
export function computeRentalIncomeTax(opts: {
  period_ym: string;
  residential_rent_minor: number;
  commercial_rent_minor: number;
  policy: ResolvedRealEstatePolicy;
}): RentalIncomeTaxCalculation {
  const resRent = Math.max(0, Math.trunc(opts.residential_rent_minor));
  const comRent = Math.max(0, Math.trunc(opts.commercial_rent_minor));
  const resBps = Math.max(0, Math.trunc(opts.policy.rental_tax_residential_bps));
  const comBps = Math.max(0, Math.trunc(opts.policy.rental_tax_commercial_bps));
  const annualMin = Math.max(0, Math.trunc(opts.policy.rental_tax_annual_min_minor));
  const annualMax = Math.max(0, Math.trunc(opts.policy.rental_tax_annual_max_minor));
  const annualizedRes = resRent * 12;

  const meetsMin = annualMin === 0 || annualizedRes >= annualMin;
  const withinMax = annualMax === 0 || annualizedRes <= annualMax;
  const residentialEligible = resRent > 0 && resBps > 0 && meetsMin && withinMax;

  const residentialTax = residentialEligible ? Math.round((resRent * resBps) / 10000) : 0;
  const commercialTax = comRent > 0 && comBps > 0 ? Math.round((comRent * comBps) / 10000) : 0;
  const verificationStatus: RealEstatePolicyVerificationStatus = opts.policy.has_unverified_tax_rules
    ? 'NEEDS_VERIFICATION'
    : 'VERIFIED';

  return {
    period_ym: opts.period_ym,
    residential_rent_minor: resRent,
    commercial_rent_minor: comRent,
    residential_rate_bps: resBps,
    commercial_rate_bps: comBps,
    annualized_residential_minor: annualizedRes,
    annual_min_threshold_minor: annualMin,
    annual_max_threshold_minor: annualMax,
    residential_eligible: residentialEligible,
    residential_tax_minor: residentialTax,
    commercial_tax_minor: commercialTax,
    total_tax_minor: residentialTax + commercialTax,
    verification_status: verificationStatus,
    needs_verification_warning:
      verificationStatus === 'NEEDS_VERIFICATION'
        ? 'Rental income tax rates & thresholds are marked NEEDS_VERIFICATION. Confirm statutory rates in Policies before posting tax entries.'
        : null,
  };
}

export function computeRealEstateReports(opts: {
  properties: readonly RealEstatePropertyRecord[];
  units: readonly RealEstateUnitRecord[];
  tenants: readonly RealEstateTenantRecord[];
  leases: readonly RealEstateLeaseRecord[];
  invoices: readonly RealEstateInvoiceRecord[];
  payments: readonly RealEstatePaymentRecord[];
  maintenance: readonly RealEstateMaintenanceRequestRecord[];
  policy: ResolvedRealEstatePolicy;
  period_ym: string;
  as_of_date: string;
}): RealEstatePortfolioReports {
  const propertiesById = new Map(opts.properties.map((p) => [p.id, p]));
  const unitsById = new Map(opts.units.map((u) => [u.id, u]));
  const tenantsById = new Map(opts.tenants.map((t) => [t.id, t]));
  const invoiceById = new Map(opts.invoices.map((i) => [i.id, i]));

  const propertyRows: PropertyReportRow[] = [];
  let saleListingsCount = 0;
  let saleListingsAskingMinor = 0;
  let resRentPeriodMinor = 0;
  let comRentPeriodMinor = 0;

  for (const prop of opts.properties) {
    if (prop.active === 0) continue;
    if (prop.listing_mode === 'SALE_LISTING_ONLY' || prop.listing_status === 'FOR_SALE' || prop.listing_status === 'UNDER_OFFER') {
      saleListingsCount += 1;
      saleListingsAskingMinor += Math.max(0, Math.trunc(prop.asking_price_minor || 0));
    }

    const propUnits = opts.units.filter((u) => u.property_id === prop.id && u.active !== 0);
    const rentableUnits = propUnits.filter((u) => u.occupancy_status !== 'LISTING_ONLY');
    const listingUnits = propUnits.filter((u) => u.occupancy_status === 'LISTING_ONLY');
    for (const lu of listingUnits) {
      if (lu.listing_price_minor > 0 && prop.listing_mode !== 'SALE_LISTING_ONLY') {
        saleListingsCount += 1;
        saleListingsAskingMinor += lu.listing_price_minor;
      }
    }

    const occupiedCount = rentableUnits.filter((u) => u.occupancy_status === 'OCCUPIED').length;
    const vacantCount = rentableUnits.filter((u) => u.occupancy_status === 'VACANT').length;
    const maintCount = rentableUnits.filter((u) => u.occupancy_status === 'MAINTENANCE').length;
    const reservedCount = rentableUnits.filter((u) => u.occupancy_status === 'RESERVED').length;

    const unitValuationSum = propUnits.reduce((sum, u) => sum + Math.max(0, u.valuation_minor), 0);
    const valuationMinor = prop.market_value_minor > 0 ? prop.market_value_minor : unitValuationSum;

    const potentialMonthlyRentMinor = rentableUnits.reduce(
      (sum, u) => sum + Math.max(0, u.monthly_rent_minor),
      0
    );

    const activeLeases = opts.leases.filter(
      (l) => l.property_id === prop.id && l.status === 'ACTIVE'
    );
    const actualContractedRentMinor = activeLeases.reduce(
      (sum, l) => sum + Math.max(0, l.monthly_rent_minor),
      0
    );
    const depositsHeldMinor = activeLeases.reduce(
      (sum, l) => sum + Math.max(0, l.deposit_held_minor),
      0
    );

    const propInvoicesPeriod = opts.invoices.filter(
      (i) => i.property_id === prop.id && i.status !== 'VOID' && i.period_ym === opts.period_ym
    );
    const invoicedRentMinor = propInvoicesPeriod.reduce(
      (sum, i) => sum + Math.max(0, i.rent_minor),
      0
    );
    const invoicedServiceUtilMinor = propInvoicesPeriod.reduce(
      (sum, i) => sum + Math.max(0, i.service_charge_minor + i.utility_minor),
      0
    );

    if (prop.property_type === 'COMMERCIAL') {
      comRentPeriodMinor += invoicedRentMinor;
    } else {
      resRentPeriodMinor += invoicedRentMinor;
    }

    const collectedCashMinor = opts.payments
      .filter((p) => {
        const inv = invoiceById.get(p.invoice_id);
        return (
          inv?.property_id === prop.id &&
          p.payment_date.slice(0, 7) === opts.period_ym
        );
      })
      .reduce((sum, p) => sum + Math.max(0, p.amount_minor), 0);

    const maintExpenseMinor = opts.maintenance
      .filter(
        (m) =>
          m.property_id === prop.id &&
          m.status === 'COMPLETED' &&
          (m.completed_date || m.reported_date).slice(0, 7) === opts.period_ym
      )
      .reduce((sum, m) => sum + Math.max(0, m.actual_cost_minor), 0);

    const grossOperatingMinor = invoicedRentMinor + invoicedServiceUtilMinor;
    const noiMinor = grossOperatingMinor - maintExpenseMinor;

    const annualizedRent = (invoicedRentMinor > 0 ? invoicedRentMinor : actualContractedRentMinor) * 12;
    const annualizedNoi = noiMinor * 12;

    const grossYieldPct = valuationMinor > 0 ? roundPct2((annualizedRent / valuationMinor) * 100) : 0;
    const netYieldPct = valuationMinor > 0 ? roundPct2((annualizedNoi / valuationMinor) * 100) : 0;
    const occupancyRatePct =
      rentableUnits.length > 0 ? roundPct2((occupiedCount / rentableUnits.length) * 100) : 0;

    const arrearsBalanceMinor = opts.invoices
      .filter((i) => i.property_id === prop.id && i.status !== 'VOID' && i.status !== 'PAID')
      .reduce((sum, i) => sum + Math.max(0, i.balance_minor), 0);

    propertyRows.push({
      property_id: prop.id,
      property_code: prop.property_code,
      property_name: prop.name,
      property_type: prop.property_type,
      listing_mode: prop.listing_mode,
      listing_status: prop.listing_status,
      valuation_minor: valuationMinor,
      asking_price_minor: prop.asking_price_minor,
      rentable_units_count: rentableUnits.length,
      occupied_units_count: occupiedCount,
      vacant_units_count: vacantCount,
      maintenance_units_count: maintCount,
      reserved_units_count: reservedCount,
      listing_only_units_count: listingUnits.length,
      occupancy_rate_pct: occupancyRatePct,
      potential_monthly_rent_minor: potentialMonthlyRentMinor,
      actual_contracted_rent_minor: actualContractedRentMinor,
      vacancy_loss_minor: Math.max(0, potentialMonthlyRentMinor - actualContractedRentMinor),
      invoiced_rent_minor: invoicedRentMinor,
      invoiced_service_utility_minor: invoicedServiceUtilMinor,
      collected_cash_minor: collectedCashMinor,
      maintenance_expense_minor: maintExpenseMinor,
      noi_minor: noiMinor,
      gross_rental_yield_pct: grossYieldPct,
      net_rental_yield_pct: netYieldPct,
      arrears_balance_minor: arrearsBalanceMinor,
      deposits_held_minor: depositsHeldMinor,
    });
  }

  const arrears = computeArrearsAging({
    invoices: opts.invoices,
    propertiesById,
    unitsById,
    tenantsById,
    asOfDate: opts.as_of_date,
    graceDays: opts.policy.arrears_reminder_grace_days,
  });

  const leaseExpiryAlerts = computeLeaseExpiryAlerts({
    leases: opts.leases,
    propertiesById,
    unitsById,
    tenantsById,
    asOfDate: opts.as_of_date,
    alertLeadDays: opts.policy.lease_expiry_alert_days,
  });

  const taxPreview = computeRentalIncomeTax({
    period_ym: opts.period_ym,
    residential_rent_minor: resRentPeriodMinor,
    commercial_rent_minor: comRentPeriodMinor,
    policy: opts.policy,
  });

  const rentableTotal = propertyRows.reduce((s, r) => s + r.rentable_units_count, 0);
  const occupiedTotal = propertyRows.reduce((s, r) => s + r.occupied_units_count, 0);
  const vacantTotal = propertyRows.reduce((s, r) => s + r.vacant_units_count, 0);
  const portfolioValuation = propertyRows.reduce((s, r) => s + r.valuation_minor, 0);
  const potentialRentTotal = propertyRows.reduce((s, r) => s + r.potential_monthly_rent_minor, 0);
  const contractedRentTotal = propertyRows.reduce((s, r) => s + r.actual_contracted_rent_minor, 0);
  const grossOperatingTotal = propertyRows.reduce(
    (s, r) => s + r.invoiced_rent_minor + r.invoiced_service_utility_minor,
    0
  );
  const maintExpenseTotal = propertyRows.reduce((s, r) => s + r.maintenance_expense_minor, 0);
  const noiTotal = grossOperatingTotal - maintExpenseTotal;
  const totalInvoicedRent = propertyRows.reduce((s, r) => s + r.invoiced_rent_minor, 0);

  return {
    as_of_date: opts.as_of_date,
    period_ym: opts.period_ym,
    totals: {
      managed_properties_count: propertyRows.filter((p) => p.listing_mode !== 'SALE_LISTING_ONLY').length,
      sale_listings_count: saleListingsCount,
      sale_listings_asking_value_minor: saleListingsAskingMinor,
      rentable_units_count: rentableTotal,
      occupied_units_count: occupiedTotal,
      vacant_units_count: vacantTotal,
      occupancy_rate_pct: rentableTotal > 0 ? roundPct2((occupiedTotal / rentableTotal) * 100) : 0,
      portfolio_valuation_minor: portfolioValuation,
      potential_monthly_rent_minor: potentialRentTotal,
      actual_contracted_rent_minor: contractedRentTotal,
      gross_operating_income_minor: grossOperatingTotal,
      operating_maintenance_expense_minor: maintExpenseTotal,
      net_operating_income_minor: noiTotal,
      gross_rental_yield_pct:
        portfolioValuation > 0
          ? roundPct2(
              (((totalInvoicedRent > 0 ? totalInvoicedRent : contractedRentTotal) * 12) /
                portfolioValuation) *
                100
            )
          : 0,
      net_rental_yield_pct:
        portfolioValuation > 0 ? roundPct2(((noiTotal * 12) / portfolioValuation) * 100) : 0,
      total_arrears_minor: arrears.reduce((s, a) => s + a.balance_minor, 0),
      overdue_arrears_minor: arrears
        .filter((a) => a.days_overdue > 0)
        .reduce((s, a) => s + a.balance_minor, 0),
      deposits_held_minor: propertyRows.reduce((s, r) => s + r.deposits_held_minor, 0),
      expiring_leases_count: leaseExpiryAlerts.filter((a) => a.severity === 'EXPIRING_SOON').length,
      expired_leases_count: leaseExpiryAlerts.filter((a) => a.severity === 'EXPIRED').length,
      open_maintenance_count: opts.maintenance.filter(
        (m) => m.status === 'OPEN' || m.status === 'IN_PROGRESS'
      ).length,
    },
    properties: propertyRows,
    arrears,
    lease_expiry_alerts: leaseExpiryAlerts,
    tax_preview: taxPreview,
  };
}

/**
 * Balanced double-entry journal for monthly rent / service charge / utility invoice:
 * DR 1100 Accounts Receivable
 * CR 4025 Rental Income Revenue (rent_minor)
 * CR 4026 Service Charge & Utility Recovery Revenue (service_charge_minor + utility_minor)
 * CR 2100 KRA Output VAT Payable (tax_minor)
 */
export function buildRentInvoiceJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  invoice_id: string;
  invoice_no: string;
  tenant_name: string;
  unit_name: string;
  period_ym: string;
  entry_date: string;
  rent_minor: number;
  service_charge_minor: number;
  utility_minor: number;
  tax_minor: number;
  source_type?: ErpJournalSourceType;
  created_by: string;
}): PostingJournalInput | null {
  const rent = Math.max(0, Math.trunc(opts.rent_minor));
  const svcUtil =
    Math.max(0, Math.trunc(opts.service_charge_minor)) + Math.max(0, Math.trunc(opts.utility_minor));
  const tax = Math.max(0, Math.trunc(opts.tax_minor));
  const total = rent + svcUtil + tax;
  if (total <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: '1100',
      debit_kes: total / 100,
      credit_kes: 0,
      line_memo: `Tenant rent receivable · ${opts.invoice_no} (${opts.tenant_name})`,
      dimension_tag: opts.invoice_id,
    },
  ];
  if (rent > 0) {
    lines.push({
      account_code: '4025',
      debit_kes: 0,
      credit_kes: rent / 100,
      line_memo: `Rental income (${opts.unit_name} · ${opts.period_ym})`,
      dimension_tag: opts.invoice_id,
    });
  }
  if (svcUtil > 0) {
    lines.push({
      account_code: '4026',
      debit_kes: 0,
      credit_kes: svcUtil / 100,
      line_memo: `Service charge & utility recovery (${opts.unit_name} · ${opts.period_ym})`,
      dimension_tag: opts.invoice_id,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: tax / 100,
      line_memo: `Output VAT on property invoice (${opts.invoice_no})`,
      dimension_tag: opts.invoice_id,
    });
  }

  const srcType: ErpJournalSourceType = opts.source_type || 'REAL_ESTATE_RENT_INVOICE';
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: srcType,
    source_id: opts.invoice_id,
    memo: `Property invoice ${opts.invoice_no} · ${opts.unit_name} · ${opts.tenant_name}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, srcType);
}

/**
 * Balanced double-entry journal for tenant rent/invoice payment collection:
 * DR 1010/1020/1030 Cash/M-Pesa/Bank
 * CR 1100 Accounts Receivable
 */
export function buildRentPaymentJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  payment_id: string;
  receipt_no: string;
  invoice_no: string;
  tenant_name: string;
  entry_date: string;
  amount_minor: number;
  payment_method: RealEstatePaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.trunc(opts.amount_minor));
  if (amt <= 0) return null;
  const tenderAcct = rePaymentAccountCode(opts.payment_method);
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REAL_ESTATE_RENT_PAYMENT',
    source_id: opts.payment_id,
    memo: `Rent receipt ${opts.receipt_no} · ${opts.invoice_no} (${opts.tenant_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: tenderAcct,
        debit_kes: amt / 100,
        credit_kes: 0,
        line_memo: `Rent collected via ${opts.payment_method} (${opts.receipt_no})`,
        dimension_tag: opts.payment_id,
      },
      {
        account_code: '1100',
        debit_kes: 0,
        credit_kes: amt / 100,
        line_memo: `Clear tenant receivable (${opts.invoice_no})`,
        dimension_tag: opts.payment_id,
      },
    ],
  });
  return toPostingJournalInput(entry, 'REAL_ESTATE_RENT_PAYMENT');
}

/**
 * Balanced double-entry journal for tenant security deposit hold (Liability 2310):
 * DR 1010/1020/1030
 * CR 2310 Tenant Security Deposits Held
 */
export function buildDepositHoldJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  movement_id: string;
  lease_no: string;
  tenant_name: string;
  entry_date: string;
  amount_minor: number;
  payment_method: RealEstatePaymentMethod;
  deposit_account_code: string;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.trunc(opts.amount_minor));
  if (amt <= 0) return null;
  const tenderAcct = rePaymentAccountCode(opts.payment_method);
  const depAcct = opts.deposit_account_code || '2310';
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REAL_ESTATE_DEPOSIT_HOLD',
    source_id: opts.movement_id,
    memo: `Tenant security deposit held · ${opts.lease_no} (${opts.tenant_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: tenderAcct,
        debit_kes: amt / 100,
        credit_kes: 0,
        line_memo: `Deposit collected (${opts.payment_method})`,
        dimension_tag: opts.movement_id,
      },
      {
        account_code: depAcct,
        debit_kes: 0,
        credit_kes: amt / 100,
        line_memo: `Security deposit liability held (${opts.lease_no})`,
        dimension_tag: opts.movement_id,
      },
    ],
  });
  return toPostingJournalInput(entry, 'REAL_ESTATE_DEPOSIT_HOLD');
}

/**
 * Balanced double-entry journal when applying deposit held (2310) to unpaid invoice (1100) or damage recovery (4026).
 */
export function buildDepositApplyJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  movement_id: string;
  lease_no: string;
  tenant_name: string;
  entry_date: string;
  amount_minor: number;
  apply_target: 'INVOICE' | 'DAMAGE';
  deposit_account_code: string;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.trunc(opts.amount_minor));
  if (amt <= 0) return null;
  const depAcct = opts.deposit_account_code || '2310';
  const creditAcct = opts.apply_target === 'INVOICE' ? '1100' : '4026';
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REAL_ESTATE_DEPOSIT_APPLY',
    source_id: opts.movement_id,
    memo: `Apply security deposit (${opts.apply_target}) · ${opts.lease_no} (${opts.tenant_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: depAcct,
        debit_kes: amt / 100,
        credit_kes: 0,
        line_memo: `Release deposit liability (${opts.lease_no})`,
        dimension_tag: opts.movement_id,
      },
      {
        account_code: creditAcct,
        debit_kes: 0,
        credit_kes: amt / 100,
        line_memo:
          opts.apply_target === 'INVOICE'
            ? `Deposit offset against rent arrears (${opts.lease_no})`
            : `Deposit applied to property repair/damage recovery (${opts.lease_no})`,
        dimension_tag: opts.movement_id,
      },
    ],
  });
  return toPostingJournalInput(entry, 'REAL_ESTATE_DEPOSIT_APPLY');
}

/**
 * Balanced double-entry journal when refunding tenant security deposit (2310 -> cash/mpesa/bank).
 */
export function buildDepositRefundJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  movement_id: string;
  lease_no: string;
  tenant_name: string;
  entry_date: string;
  amount_minor: number;
  payment_method: RealEstatePaymentMethod;
  deposit_account_code: string;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.trunc(opts.amount_minor));
  if (amt <= 0) return null;
  const depAcct = opts.deposit_account_code || '2310';
  const tenderAcct = rePaymentAccountCode(opts.payment_method);
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REAL_ESTATE_DEPOSIT_REFUND',
    source_id: opts.movement_id,
    memo: `Tenant deposit refund · ${opts.lease_no} (${opts.tenant_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: depAcct,
        debit_kes: amt / 100,
        credit_kes: 0,
        line_memo: `Clear deposit liability (${opts.lease_no})`,
        dimension_tag: opts.movement_id,
      },
      {
        account_code: tenderAcct,
        debit_kes: 0,
        credit_kes: amt / 100,
        line_memo: `Deposit refunded via ${opts.payment_method}`,
        dimension_tag: opts.movement_id,
      },
    ],
  });
  return toPostingJournalInput(entry, 'REAL_ESTATE_DEPOSIT_REFUND');
}

/**
 * Balanced double-entry journal for Property Maintenance expense (DR 5235, CR cash/mpesa/bank/AP).
 */
export function buildMaintenanceJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  request_id: string;
  request_no: string;
  title: string;
  charge_to: MaintenanceChargeTo;
  entry_date: string;
  actual_cost_minor: number;
  payment_method: RealEstateMaintenancePaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const cost = Math.max(0, Math.trunc(opts.actual_cost_minor));
  if (cost <= 0) return null;
  const creditAcct = rePaymentAccountCode(opts.payment_method);
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REAL_ESTATE_MAINTENANCE',
    source_id: opts.request_id,
    memo: `Property maintenance ${opts.request_no} (${opts.charge_to}) · ${opts.title}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '5235',
        debit_kes: cost / 100,
        credit_kes: 0,
        line_memo: `Property maintenance expense (${opts.request_no} · ${opts.charge_to})`,
        dimension_tag: opts.request_id,
      },
      {
        account_code: creditAcct,
        debit_kes: 0,
        credit_kes: cost / 100,
        line_memo:
          opts.payment_method === 'credit'
            ? `Contractor payable (${opts.request_no})`
            : `Maintenance paid (${opts.payment_method})`,
        dimension_tag: opts.request_id,
      },
    ],
  });
  return toPostingJournalInput(entry, 'REAL_ESTATE_MAINTENANCE');
}

/**
 * Balanced double-entry journal for Landlord Statement accrual & agent commission recognition:
 * - DR 4025 Rental Income Revenue (transfers landlord's gross rent out of agency P&L)
 * - CR 5235 Property Maintenance & Caretaker Fees (recovers landlord-borne maintenance costs)
 * - CR 4028 Property Management Commission Revenue (agent commission earned)
 * - CR 2130 Rental Income Tax Payable (if tax withheld on statement)
 * - CR 2210 Landlord Remittances Payable (net payable to landlord)
 */
export function buildLandlordStatementJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  statement_id: string;
  statement_no: string;
  landlord_name: string;
  property_name: string;
  period_ym: string;
  entry_date: string;
  gross_rent_collected_minor: number;
  maintenance_deduction_minor: number;
  agent_commission_minor: number;
  rental_tax_withheld_minor: number;
  net_payable_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  const gross = Math.max(0, Math.trunc(opts.gross_rent_collected_minor));
  const maint = Math.max(0, Math.trunc(opts.maintenance_deduction_minor));
  const comm = Math.max(0, Math.trunc(opts.agent_commission_minor));
  const tax = Math.max(0, Math.trunc(opts.rental_tax_withheld_minor));
  const net = Math.max(0, Math.trunc(opts.net_payable_minor));
  const creditSum = maint + comm + tax + net;
  if (gross <= 0 || creditSum <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: '4025',
      debit_kes: creditSum / 100,
      credit_kes: 0,
      line_memo: `Allocate collected rent to landlord statement (${opts.statement_no})`,
      dimension_tag: opts.statement_id,
    },
  ];
  if (maint > 0) {
    lines.push({
      account_code: '5235',
      debit_kes: 0,
      credit_kes: maint / 100,
      line_memo: `Recover landlord maintenance deductions (${opts.statement_no})`,
      dimension_tag: opts.statement_id,
    });
  }
  if (comm > 0) {
    lines.push({
      account_code: '4028',
      debit_kes: 0,
      credit_kes: comm / 100,
      line_memo: `Agent management commission (${opts.statement_no})`,
      dimension_tag: opts.statement_id,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: '2130',
      debit_kes: 0,
      credit_kes: tax / 100,
      line_memo: `Rental tax withheld on statement (${opts.statement_no})`,
      dimension_tag: opts.statement_id,
    });
  }
  if (net > 0) {
    lines.push({
      account_code: '2210',
      debit_kes: 0,
      credit_kes: net / 100,
      line_memo: `Net remittance payable to ${opts.landlord_name}`,
      dimension_tag: opts.statement_id,
    });
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REAL_ESTATE_LANDLORD_STATEMENT',
    source_id: opts.statement_id,
    memo: `Landlord statement ${opts.statement_no} · ${opts.property_name} (${opts.period_ym})`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'REAL_ESTATE_LANDLORD_STATEMENT');
}

/**
 * Balanced double-entry journal for Landlord Remittance Payout:
 * DR 2210 Landlord Remittances Payable
 * CR 1010/1020/1030
 */
export function buildLandlordPayoutJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  statement_id: string;
  statement_no: string;
  landlord_name: string;
  entry_date: string;
  net_payable_minor: number;
  settlement_method: RealEstatePaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.trunc(opts.net_payable_minor));
  if (amt <= 0) return null;
  const tenderAcct = rePaymentAccountCode(opts.settlement_method);
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REAL_ESTATE_LANDLORD_PAYOUT',
    source_id: opts.statement_id,
    memo: `Landlord payout ${opts.statement_no} (${opts.landlord_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '2210',
        debit_kes: amt / 100,
        credit_kes: 0,
        line_memo: `Settle landlord payable (${opts.statement_no})`,
        dimension_tag: opts.statement_id,
      },
      {
        account_code: tenderAcct,
        debit_kes: 0,
        credit_kes: amt / 100,
        line_memo: `Landlord remittance via ${opts.settlement_method}`,
        dimension_tag: opts.statement_id,
      },
    ],
  });
  return toPostingJournalInput(entry, 'REAL_ESTATE_LANDLORD_PAYOUT');
}

/**
 * Balanced double-entry journal for Configurable Rental Income Tax provision:
 * DR 5245 Rental Income Tax Expense
 * CR 2130 Rental Income Tax Payable
 */
export function buildRentalIncomeTaxJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  assessment_id: string;
  period_ym: string;
  entry_date: string;
  total_tax_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  const tax = Math.max(0, Math.trunc(opts.total_tax_minor));
  if (tax <= 0) return null;
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REAL_ESTATE_RENTAL_TAX',
    source_id: opts.assessment_id,
    memo: `Rental income tax provision · ${opts.period_ym}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '5245',
        debit_kes: tax / 100,
        credit_kes: 0,
        line_memo: `Rental income tax expense (${opts.period_ym})`,
        dimension_tag: opts.assessment_id,
      },
      {
        account_code: '2130',
        debit_kes: 0,
        credit_kes: tax / 100,
        line_memo: `Rental income tax payable (${opts.period_ym})`,
        dimension_tag: opts.assessment_id,
      },
    ],
  });
  return toPostingJournalInput(entry, 'REAL_ESTATE_RENTAL_TAX');
}
