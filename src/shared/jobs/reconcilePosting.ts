import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  resolveAccountCodeByRole,
  resolveSystemRolesMap,
} from '../accounting/coaTemplates.ts';
import {
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { CoaAccount, JournalEntryRecord, JournalLineInput } from '../types.ts';

export interface AffiliateCommissionRuleRow {
  id: string;
  business_id: string;
  rate_bps: number;
  effective_from: string; // YYYY-MM-DD
  effective_to?: string | null; // YYYY-MM-DD inclusive, null = open-ended
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
}

export interface AffiliateReconcileCalculation {
  orderTotalMinor: number;
  commissionRateBps: number;
  commissionMinor: number;
  taxRateBps: number;
  taxMinor: number;
  totalPayableMinor: number;
  ruleId: string | null;
  taxRuleId: string | null;
}

function isEffectiveOnDate(
  effectiveFrom: string,
  effectiveTo: string | null | undefined,
  asOfDate: string
): boolean {
  if (effectiveFrom > asOfDate) return false;
  if (effectiveTo && effectiveTo < asOfDate) return false;
  return true;
}

export function resolveEffectiveAffiliateRule(
  rules: readonly AffiliateCommissionRuleRow[],
  businessId: string,
  asOfDate: string
): AffiliateCommissionRuleRow | null {
  const cleanDate = String(asOfDate || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
  const matching = rules
    .filter(
      (r) =>
        (r.business_id === businessId || r.business_id === '*') &&
        isEffectiveOnDate(r.effective_from, r.effective_to, cleanDate)
    )
    .sort((a, b) => {
      // Business-specific override takes precedence over wildcard '*'; newer effective_from wins.
      const aSpec = a.business_id === businessId ? 1 : 0;
      const bSpec = b.business_id === businessId ? 1 : 0;
      if (aSpec !== bSpec) return bSpec - aSpec;
      return b.effective_from.localeCompare(a.effective_from);
    });
  return matching[0] || null;
}

export function computeAffiliateReconcileAmountsMinor(opts: {
  orderTotalMinor: number;
  commissionRules: readonly AffiliateCommissionRuleRow[];
  taxRules: readonly TaxRateRuleRow[];
  businessId: string;
  taxTyCd?: string;
  asOfDate: string;
}): AffiliateReconcileCalculation {
  const orderTotalMinor = Math.max(0, Math.round(Number(opts.orderTotalMinor || 0)));
  const commRule = resolveEffectiveAffiliateRule(
    opts.commissionRules,
    opts.businessId,
    opts.asOfDate
  );
  const commissionRateBps = commRule ? Math.max(0, Math.round(commRule.rate_bps)) : 0;
  const commissionMinor = Math.round((orderTotalMinor * commissionRateBps) / 10_000);

  const taxRule = resolveEffectiveTaxRule(
    [...opts.taxRules],
    opts.taxTyCd || 'D',
    opts.asOfDate
  );
  const taxRateBps = taxRule ? Math.max(0, Math.round(taxRule.rate_bps)) : 0;
  const taxMinor =
    commissionMinor > 0 && taxRateBps > 0
      ? Math.round((commissionMinor * taxRateBps) / 10_000)
      : 0;

  return {
    orderTotalMinor,
    commissionRateBps,
    commissionMinor,
    taxRateBps,
    taxMinor,
    totalPayableMinor: commissionMinor + taxMinor,
    ruleId: commRule?.id ?? null,
    taxRuleId: taxRule?.id ?? null,
  };
}

export function buildJournalForAffiliateReconcile(opts: {
  journalId: string;
  businessId: string;
  branchId?: string;
  legalEntityId?: string | null;
  attributionId: string;
  entryDate: string;
  commissionMinor: number;
  taxMinor: number;
  createdBy: string;
  createdAt: string;
  systemRoles?: Partial<Record<string, string>>;
  coa?: readonly CoaAccount[];
}): JournalEntryRecord | null {
  const commissionMinor = Math.max(0, Math.round(opts.commissionMinor));
  const taxMinor = Math.max(0, Math.round(opts.taxMinor));
  const totalPayableMinor = commissionMinor + taxMinor;
  if (totalPayableMinor <= 0) return null;

  const roles = resolveSystemRolesMap({ coa: opts.coa, explicitRoles: opts.systemRoles });
  const lines: JournalLineInput[] = [
    {
      account_code: resolveAccountCodeByRole(roles, 'affiliate_expense', opts.coa),
      debit_kes: minorToKes(commissionMinor),
      credit_kes: 0,
      line_memo: `Affiliate commission (${opts.attributionId})`,
      dimension_tag: opts.branchId || 'main',
    },
  ];

  if (taxMinor > 0) {
    lines.push({
      account_code: resolveAccountCodeByRole(roles, 'vat_input', opts.coa),
      debit_kes: minorToKes(taxMinor),
      credit_kes: 0,
      line_memo: `Input VAT on affiliate commission (${opts.attributionId})`,
      dimension_tag: opts.branchId || 'main',
    });
  }

  lines.push({
    account_code: resolveAccountCodeByRole(roles, 'payables', opts.coa),
    debit_kes: 0,
    credit_kes: minorToKes(totalPayableMinor),
    line_memo: `Affiliate commission payable (${opts.attributionId})`,
    dimension_tag: opts.branchId || 'main',
  });

  return buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId || 'main',
    entry_date: opts.entryDate,
    source_type: 'AFFILIATE',
    source_id: opts.attributionId,
    memo: `Affiliate reconciliation ${opts.attributionId}`,
    lines,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  });
}
