import assert from 'node:assert/strict';
import test from 'node:test';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import {
  buildJournalForStorageOverage,
  computeStorageOverageChargeMinor,
  evaluateStorageQuota,
  resolveEffectiveStorageQuotaRule,
  type StorageQuotaRuleRow,
} from './storageCore.ts';

const SAMPLE_QUOTA_RULES: StorageQuotaRuleRow[] = [
  {
    id: 'sq_starter_2025',
    tier_id: 'starter',
    quota_bytes: 100 * 1024 * 1024,
    max_file_bytes: 2 * 1024 * 1024,
    overage_unit_bytes: 100 * 1024 * 1024, // 100 MB blocks
    overage_rate_minor: 15000, // KES 150.00 per 100 MB
    tax_ty_cd: 'B',
    effective_from: '2025-01-01',
    effective_to: '2025-12-31',
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'sq_starter_2026',
    tier_id: 'starter',
    quota_bytes: 250 * 1024 * 1024,
    max_file_bytes: 5 * 1024 * 1024,
    overage_unit_bytes: 100 * 1024 * 1024, // 100 MB blocks
    overage_rate_minor: 20000, // KES 200.00 per 100 MB
    tax_ty_cd: 'B',
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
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

test('effective-dated storage quota rules and overage tax resolve cleanly in integer minor units', () => {
  const rule2025 = resolveEffectiveStorageQuotaRule(
    SAMPLE_QUOTA_RULES,
    'starter',
    '2025-08-10'
  );
  assert.equal(rule2025?.id, 'sq_starter_2025');
  assert.equal(rule2025?.overage_rate_minor, 15000);

  const rule2026 = resolveEffectiveStorageQuotaRule(
    SAMPLE_QUOTA_RULES,
    'starter',
    '2026-06-15'
  );
  assert.equal(rule2026?.id, 'sq_starter_2026');
  assert.equal(rule2026?.overage_rate_minor, 20000);

  const evalOver = evaluateStorageQuota({
    tierId: 'starter',
    rule: rule2026,
    currentUsedBytes: 249 * 1024 * 1024,
    incomingBytes: 3 * 1024 * 1024,
  });
  assert.equal(evalOver.allowed, false);
  assert.equal(evalOver.overage_bytes, 2 * 1024 * 1024);

  const calc = computeStorageOverageChargeMinor({
    overageBytes: 150 * 1024 * 1024, // 150 MB -> rounds up to 2 x 100 MB units
    quotaRule: rule2026,
    taxRules: SAMPLE_TAX_RULES,
    asOfDate: '2026-06-15',
  });

  // 2 units * 20,000 minor = 40,000 minor (KES 400.00); 16% VAT = 6,400 minor (KES 64.00)
  assert.equal(calc.billableUnits, 2);
  assert.equal(calc.subtotalMinor, 40000);
  assert.equal(calc.taxRateBps, 1600);
  assert.equal(calc.taxMinor, 6400);
  assert.equal(calc.totalMinor, 46400);
});

test('storage overage posting produces balanced double-entry journal via erpAccounting', () => {
  const journal = buildJournalForStorageOverage({
    journalId: 'j_stg_101',
    businessId: 'biz_1',
    branchId: 'branch_nbo',
    legalEntityId: 'ent_1',
    referenceId: 'ovg_2026_06',
    entryDate: '2026-06-15',
    subtotalMinor: 40000,
    taxMinor: 6400,
    createdBy: 'owner_1',
    createdAt: '2026-06-15T12:00:00Z',
  });

  assert.ok(journal);
  assert.equal(journal.source_type, 'SAAS_BILLING');
  assert.equal(journal.total_debit_kes, 464);
  assert.equal(journal.total_credit_kes, 464);
  assert.equal(journal.lines?.length, 3);
  assert.equal(journal.lines?.[0].account_code, '5230');
  assert.equal(journal.lines?.[0].debit_kes, 400);
  assert.equal(journal.lines?.[1].account_code, '1350');
  assert.equal(journal.lines?.[1].debit_kes, 64);
  assert.equal(journal.lines?.[2].account_code, '2010');
  assert.equal(journal.lines?.[2].credit_kes, 464);

  const zeroJournal = buildJournalForStorageOverage({
    journalId: 'j_stg_zero',
    businessId: 'biz_1',
    referenceId: 'ovg_zero',
    entryDate: '2026-06-15',
    subtotalMinor: 0,
    taxMinor: 0,
    createdBy: 'owner_1',
    createdAt: '2026-06-15T12:00:00Z',
  });
  assert.equal(zeroJournal, null);
});
