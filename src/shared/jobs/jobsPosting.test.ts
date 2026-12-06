import assert from 'node:assert/strict';
import test from 'node:test';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import {
  buildJournalForAffiliateReconcile,
  computeAffiliateReconcileAmountsMinor,
  resolveEffectiveAffiliateRule,
  type AffiliateCommissionRuleRow,
} from './reconcilePosting.ts';

const SAMPLE_COMMISSION_RULES: AffiliateCommissionRuleRow[] = [
  {
    id: 'aff_global_2025',
    business_id: '*',
    rate_bps: 300,
    effective_from: '2025-01-01',
    effective_to: '2025-12-31',
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'aff_global_2026',
    business_id: '*',
    rate_bps: 500,
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'aff_biz1_override',
    business_id: 'biz_1',
    rate_bps: 750,
    effective_from: '2026-06-01',
    effective_to: null,
    verification_status: 'VERIFIED',
  },
];

const SAMPLE_TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'kra_tax_b_std',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '2021-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'kra_tax_d_nonvat',
    tax_ty_cd: 'D',
    rate_bps: 0,
    effective_from: '2020-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
];

test('effective-dated affiliate commission and tax rules resolve cleanly in minor units', () => {
  const rule2025 = resolveEffectiveAffiliateRule(
    SAMPLE_COMMISSION_RULES,
    'biz_1',
    '2025-11-15'
  );
  assert.equal(rule2025?.id, 'aff_global_2025');
  assert.equal(rule2025?.rate_bps, 300);

  const override2026 = resolveEffectiveAffiliateRule(
    SAMPLE_COMMISSION_RULES,
    'biz_1',
    '2026-06-15'
  );
  assert.equal(override2026?.id, 'aff_biz1_override');
  assert.equal(override2026?.rate_bps, 750);

  const calc = computeAffiliateReconcileAmountsMinor({
    orderTotalMinor: 200000, // KES 2,000.00
    commissionRules: SAMPLE_COMMISSION_RULES,
    taxRules: SAMPLE_TAX_RULES,
    businessId: 'biz_1',
    taxTyCd: 'B',
    asOfDate: '2026-06-15',
  });

  // 7.5% of 200,000 minor = 15,000 minor (KES 150.00); 16% VAT = 2,400 minor (KES 24.00)
  assert.equal(calc.commissionRateBps, 750);
  assert.equal(calc.commissionMinor, 15000);
  assert.equal(calc.taxRateBps, 1600);
  assert.equal(calc.taxMinor, 2400);
  assert.equal(calc.totalPayableMinor, 17400);
});

test('affiliate reconcile posting produces balanced double-entry journal via erpAccounting', () => {
  const journal = buildJournalForAffiliateReconcile({
    journalId: 'j_aff_101',
    businessId: 'biz_1',
    branchId: 'branch_nbo',
    legalEntityId: 'ent_1',
    attributionId: 'attr_101',
    entryDate: '2026-06-15',
    commissionMinor: 15000,
    taxMinor: 2400,
    createdBy: 'job:affiliate_reconcile',
    createdAt: '2026-06-15T12:00:00Z',
  });

  assert.ok(journal);
  assert.equal(journal.source_type, 'AFFILIATE');
  assert.equal(journal.total_debit_kes, 174);
  assert.equal(journal.total_credit_kes, 174);
  assert.equal(journal.lines?.length, 3);
  assert.equal(journal.lines?.[0].account_code, '5260');
  assert.equal(journal.lines?.[0].debit_kes, 150);
  assert.equal(journal.lines?.[1].account_code, '1350');
  assert.equal(journal.lines?.[1].debit_kes, 24);
  assert.equal(journal.lines?.[2].account_code, '2010');
  assert.equal(journal.lines?.[2].credit_kes, 174);

  const zeroJournal = buildJournalForAffiliateReconcile({
    journalId: 'j_aff_zero',
    businessId: 'biz_1',
    attributionId: 'attr_zero',
    entryDate: '2026-06-15',
    commissionMinor: 0,
    taxMinor: 0,
    createdBy: 'job:affiliate_reconcile',
    createdAt: '2026-06-15T12:00:00Z',
  });
  assert.equal(zeroJournal, null);
});
