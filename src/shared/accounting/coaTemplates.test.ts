import assert from 'node:assert/strict';
import test from 'node:test';
import { BUSINESS_VERTICALS } from '../businessVerticals.ts';
import {
  applyJournalToBalances,
  buildJournalForCreditNote,
  buildJournalForDeniPayment,
  buildJournalForDepreciation,
  buildJournalForPosSalesBatch,
  buildJournalForRestocksAndExpenses,
  buildStatementsFromBalances,
} from '../erpAccounting.ts';
import { kesToMinor } from '../migration/normalizeVendorState.ts';
import { buildJournalForAffiliateReconcile } from '../jobs/reconcilePosting.ts';
import type { CoaAccount, FixedAssetRecord, VendorRestockPurchase, VendorSale } from '../types.ts';
import {
  assertAccountCanBeDeleted,
  buildCoaFromTemplate,
  CORE_IFRS_SME_ACCOUNTS,
  exportCoaToCsv,
  parseCoaCsv,
  resolveAccountCodeByRole,
  SYSTEM_ROLE_DEFINITIONS,
  validateCoaAccountUpdate,
  validateNewCoaAccount,
  VERTICAL_COA_TEMPLATES,
  type SystemRoleKey,
} from './coaTemplates.ts';
import {
  buildInterBranchJournalInputs,
  buildSuspenseClearJournalInput,
  buildSuspenseJournalInput,
  prepareJournalPosting,
  type CoaAccountPostable,
} from './posting.ts';

test('all 21 verticals have valid hierarchical COA templates preserving core 29 accounts and valid posting roles', () => {
  assert.equal(BUSINESS_VERTICALS.length, 21);
  assert.equal(Object.keys(VERTICAL_COA_TEMPLATES).length, 21);
  assert.equal(CORE_IFRS_SME_ACCOUNTS.length, 29);

  for (const v of BUSINESS_VERTICALS) {
    const { vertical, coa, system_roles } = buildCoaFromTemplate('biz_tpl_test', v.id);
    assert.equal(vertical, v.id);

    const byCode = new Map(coa.map((a) => [a.account_code, a]));
    // Every one of the 29 original core accounts is preserved
    for (const core of CORE_IFRS_SME_ACCOUNTS) {
      const found = byCode.get(core.account_code);
      assert.ok(found, `${v.id} missing core account ${core.account_code}`);
      assert.equal(found.account_type, core.account_type);
      assert.equal(found.normal_side, core.normal_side);
      assert.equal(found.normal_balance, core.normal_balance);
      assert.equal(found.is_postable, true);
    }

    // Hierarchy integrity: parents exist, levels match, headers are non-postable
    for (const acct of coa) {
      assert.ok((acct.level ?? 0) >= 1 && (acct.level ?? 0) <= 5);
      if (acct.parent_code) {
        const parent = byCode.get(acct.parent_code);
        assert.ok(parent, `${v.id}: ${acct.account_code} parent ${acct.parent_code} missing`);
        assert.equal(parent.account_type, acct.account_type);
        assert.equal((acct.level ?? 0), (parent.level ?? 0) + 1);
      }
      if ((acct.level ?? 0) <= 2) {
        assert.equal(acct.is_postable, false);
      }
    }

    // Every system_role resolves to an active postable account of the expected type
    for (const def of SYSTEM_ROLE_DEFINITIONS) {
      const code = resolveAccountCodeByRole(system_roles, def.key, coa);
      const target = byCode.get(code);
      assert.ok(target, `${v.id}: role ${def.key} resolved to missing code ${code}`);
      assert.equal(target.active, true);
      assert.equal(target.is_postable, true);
      assert.equal(
        target.account_type,
        def.account_type,
        `${v.id}: role ${def.key} expects ${def.account_type}, got ${target.account_type}`
      );
    }
  }
});

test('posting engine honors custom system_roles overrides across POS VAT sales, credit notes, restocks, deni, depreciation, affiliate, suspense & inter-branch journals', () => {
  const bizId = 'biz_roles_01';
  const { coa: baseCoa, system_roles: baseRoles } = buildCoaFromTemplate(bizId, 'Pharmacy & Chemists');

  // Add custom sub-accounts and rewire key posting roles away from defaults
  const customAccounts: CoaAccount[] = [
    validateNewCoaAccount(
      {
        business_id: bizId,
        account_code: '1018',
        name: 'Pharmacy Front Counter Cash Till',
        account_type: 'ASSET',
        parent_code: '1005',
        is_postable: true,
        tags: ['pos', 'cash'],
        system_role: 'cash',
      },
      baseCoa
    ),
    validateNewCoaAccount(
      {
        business_id: bizId,
        account_code: '1308',
        name: 'Controlled Dispensary Inventory',
        account_type: 'ASSET',
        parent_code: '1200',
        is_postable: true,
        tags: ['inventory'],
        system_role: 'inventory',
      },
      baseCoa
    ),
    validateNewCoaAccount(
      {
        business_id: bizId,
        account_code: '1358',
        name: 'Claimable eTIMS Input VAT (Custom)',
        account_type: 'ASSET',
        parent_code: '1340',
        is_postable: true,
        tags: ['vat', 'tax'],
        system_role: 'vat_input',
      },
      baseCoa
    ),
    validateNewCoaAccount(
      {
        business_id: bizId,
        account_code: '2108',
        name: 'KRA Output VAT Clearing (Custom)',
        account_type: 'LIABILITY',
        parent_code: '2095',
        is_postable: true,
        tags: ['vat', 'tax'],
        system_role: 'vat_output',
      },
      baseCoa
    ),
    validateNewCoaAccount(
      {
        business_id: bizId,
        account_code: '4018',
        name: 'Dispensary Sales Revenue (Custom)',
        account_type: 'REVENUE',
        parent_code: '4005',
        is_postable: true,
        tags: ['sales'],
        system_role: 'sales',
      },
      baseCoa
    ),
    validateNewCoaAccount(
      {
        business_id: bizId,
        account_code: '5018',
        name: 'Pharmaceutical COGS (Custom)',
        account_type: 'EXPENSE',
        parent_code: '5005',
        is_postable: true,
        tags: ['cogs'],
        system_role: 'cogs',
      },
      baseCoa
    ),
    validateNewCoaAccount(
      {
        business_id: bizId,
        account_code: '2998',
        name: 'M-Pesa Suspense Sub-Clearing',
        account_type: 'LIABILITY',
        parent_code: '2005',
        is_postable: true,
        tags: ['suspense'],
        system_role: 'suspense',
      },
      baseCoa
    ),
  ];

  const coa = [...baseCoa, ...customAccounts];
  const customRoles: Record<SystemRoleKey, string> = {
    ...baseRoles,
    cash: '1018',
    inventory: '1308',
    vat_input: '1358',
    vat_output: '2108',
    sales: '4018',
    cogs: '5018',
    suspense: '2998',
  };

  // 1. Taxable POS Sale (16% VAT inclusive: 1160.00 KES => 1000 net + 160 VAT, COGS = 600)
  const sale: VendorSale = {
    id: 'sale_1',
    receipt_id: 'rcpt_1',
    receipt_no: 'R-0001',
    sku_id: 'sku_1',
    sku_name: 'Amoxicillin 500mg Pack',
    qty: 2,
    unit_price: 580,
    cost_price: 300,
    total: 1160,
    profit: 560,
    channel: 'pos',
    date: '2026-06-15',
    payment_method: 'cash',
    paid: true,
    rcpt_ty_cd: 'S',
    tax_ty_cd: 'B',
    taxable_amount: 1000,
    tax_amount: 160,
  };
  const posEntry = buildJournalForPosSalesBatch({
    journalId: 'j_pos_1',
    businessId: bizId,
    businessType: 'Pharmacy & Chemists',
    entryDate: '2026-06-15',
    receiptId: 'rcpt_1',
    receiptNo: 'R-0001',
    sales: [sale],
    createdBy: 'cashier_1',
    systemRoles: customRoles,
    coa,
  });
  assert.ok(posEntry);
  assert.equal(kesToMinor(posEntry.total_debit_kes), kesToMinor(posEntry.total_credit_kes));
  const posLines = posEntry.lines || [];
  assert.ok(posLines.some((l) => l.account_code === '1018' && l.debit_kes === 1160));
  assert.ok(posLines.some((l) => l.account_code === '4018' && l.credit_kes === 1000));
  assert.ok(posLines.some((l) => l.account_code === '2108' && l.credit_kes === 160));
  assert.ok(posLines.some((l) => l.account_code === '5018' && l.debit_kes === 600));
  assert.ok(posLines.some((l) => l.account_code === '1308' && l.credit_kes === 600));

  // Verify strict minor-unit posting validator accepts the role-mapped lines & rejects non-postable headers
  const postableCoa = coa as CoaAccountPostable[];
  const validatedPos = prepareJournalPosting({
    input: {
      business_id: bizId,
      entry_date: '2026-06-15',
      source_type: 'POS_SALE',
      source_id: 'rcpt_1',
      memo: posEntry.memo,
      lines: posLines.map((l) => ({
        account_code: l.account_code,
        debit_minor: kesToMinor(l.debit_kes),
        credit_minor: kesToMinor(l.credit_kes),
      })),
    },
    idempotencyKey: 'idem_pos_1',
    coa: postableCoa,
  });
  assert.equal(validatedPos.total_debit_minor, 176_000);
  assert.equal(validatedPos.total_credit_minor, 176_000);

  // Header account '1000' (is_postable=false) must be rejected by prepareJournalPosting
  assert.throws(() =>
    prepareJournalPosting({
      input: {
        business_id: bizId,
        entry_date: '2026-06-15',
        source_type: 'MANUAL',
        source_id: 'hdr_test',
        memo: 'Header check',
        lines: [
          { account_code: '1000', debit_minor: 1000, credit_minor: 0 },
          { account_code: '1018', debit_minor: 0, credit_minor: 1000 },
        ],
      },
      idempotencyKey: 'idem_hdr',
      coa: postableCoa,
    })
  );

  // 2. VAT-eligible restock (580 KES incl. 80 KES input VAT => 500 inventory 1308 + 80 input VAT 1358)
  const restock: VendorRestockPurchase = {
    id: 'rst_1',
    sku_id: 'sku_1',
    item_name: 'Amoxicillin 500mg',
    supplier: 'Kemsa Pharma',
    category: 'Antibiotics',
    qty: 2,
    unit_cost: 290,
    total_cost: 580,
    date: '2026-06-15',
    payment_status: 'paid',
    paid: true,
    expense_mode: 'resale_stock',
    vat_eligible: true,
    input_vat_amount: 80,
  };
  const rstEntry = buildJournalForRestocksAndExpenses({
    journalId: 'j_rst_1',
    businessId: bizId,
    entryDate: '2026-06-15',
    restocks: [restock],
    systemRoles: customRoles,
    coa,
  });
  assert.ok(rstEntry);
  const rstLines = rstEntry.lines || [];
  assert.ok(rstLines.some((l) => l.account_code === '1308' && l.debit_kes === 500));
  assert.ok(rstLines.some((l) => l.account_code === '1358' && l.debit_kes === 80));
  assert.ok(rstLines.some((l) => l.account_code === '1018' && l.credit_kes === 580));

  // 3. Credit note, Deni payment, Fixed Asset Depreciation & Affiliate Reconcile
  const cnEntry = buildJournalForCreditNote({
    journalId: 'j_cn_1',
    businessId: bizId,
    entryDate: '2026-06-15',
    cnReceiptId: 'cn_1',
    cnReceiptNo: 'CN-0001',
    cnSales: [{ ...sale, rcpt_ty_cd: 'R', total: 580, tax_amount: 80, qty: 1 }],
    restockInventory: true,
    systemRoles: customRoles,
    coa,
  });
  assert.ok(cnEntry);
  const cnLines = cnEntry.lines || [];
  assert.ok(cnLines.some((l) => l.account_code === '2108' && l.debit_kes === 80));
  assert.ok(cnLines.some((l) => l.account_code === '1018' && l.credit_kes === 580));
  assert.ok(cnLines.some((l) => l.account_code === '1308' && l.debit_kes === 300));
  assert.ok(cnLines.some((l) => l.account_code === '5018' && l.credit_kes === 300));

  const deniEntry = buildJournalForDeniPayment({
    journalId: 'j_deni_1',
    businessId: bizId,
    entryDate: '2026-06-15',
    saleId: 'sale_credit_1',
    amountKes: 450,
    method: 'cash',
    systemRoles: customRoles,
    coa,
  });
  assert.ok(deniEntry);
  const deniLines = deniEntry.lines || [];
  assert.ok(deniLines.some((l) => l.account_code === '1018' && l.debit_kes === 450));

  const asset: FixedAssetRecord = {
    id: 'ast_1',
    business_id: bizId,
    name: 'Cold Storage Fridge',
    asset_category: 'Equipment',
    purchase_date: '2026-01-01',
    cost_kes: 36000,
    salvage_value_kes: 0,
    useful_life_months: 36,
    accumulated_dep_kes: 0,
    status: 'ACTIVE',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
  const dep = buildJournalForDepreciation({
    journalId: 'j_dep_1',
    businessId: bizId,
    entryDate: '2026-06-28',
    asset,
    systemRoles: { ...customRoles, depreciation_expense: '5240', accumulated_depreciation: '1510' },
    coa,
  });
  assert.equal(dep.monthlyDepKes, 1000);
  assert.ok(dep.entry);

  const affEntry = buildJournalForAffiliateReconcile({
    journalId: 'j_aff_1',
    businessId: bizId,
    attributionId: 'attr_1',
    entryDate: '2026-06-15',
    commissionMinor: 10000,
    taxMinor: 1600,
    createdBy: 'job:affiliate_reconcile',
    createdAt: '2026-06-15T12:00:00.000Z',
    systemRoles: customRoles,
    coa,
  });
  assert.ok(affEntry);
  const affLines = affEntry.lines || [];
  assert.ok(affLines.some((l) => l.account_code === '1358' && l.debit_kes === 16));

  // 4. Financial statements & KRA Tax Jar honor custom roles & skip non-postable headers
  let balances = applyJournalToBalances([], posEntry, coa);
  balances = applyJournalToBalances(balances, rstEntry, coa);
  balances = applyJournalToBalances(balances, affEntry, coa);
  const statements = buildStatementsFromBalances({
    coa,
    balances,
    periodYm: '2026-06',
    taxRegime: 'vat_registered',
    systemRoles: customRoles,
  });
  assert.equal(statements.kra_tax_jar.output_vat_kes, 160);
  assert.equal(statements.kra_tax_jar.input_vat_kes, 96); // 80 (restock) + 16 (affiliate)
  assert.equal(statements.kra_tax_jar.net_vat_payable_kes, 64);
  assert.equal(statements.trial_balance.balanced, true);
  assert.equal(
    statements.trial_balance.lines.some((l) => l.account_code === '1000'),
    false
  );

  // 5. Suspense & Inter-branch resolve mapped roles
  const suspIn = buildSuspenseJournalInput({
    business_id: bizId,
    entry_date: '2026-06-15',
    source_id: 'mpesa_unk_1',
    cash_or_counterpart_account: '1020',
    direction: 'INFLOW',
    amount_minor: 50_000,
    memo: 'Unknown till deposit',
    systemRoles: customRoles,
    coa: postableCoa,
  });
  assert.ok(suspIn.lines.some((l) => l.account_code === '2998' && l.credit_minor === 50_000));

  const clearIn = buildSuspenseClearJournalInput({
    suspenseEntry: {
      id: suspIn.id!,
      business_id: bizId,
      branch_id: 'main',
      entry_date: '2026-06-15',
      period_ym: '2026-06',
      source_type: 'MANUAL',
      memo: suspIn.memo,
      entry_kind: 'SUSPENSE',
      is_suspense: 1,
      total_debit_kes: 500,
      total_credit_kes: 500,
      created_at: '2026-06-15T12:00:00.000Z',
    },
    suspenseLines: [
      {
        id: 'sl_1',
        journal_id: suspIn.id!,
        business_id: bizId,
        period_ym: '2026-06',
        account_code: '2998',
        debit_kes: 0,
        credit_kes: 500,
        debit_minor: 0,
        credit_minor: 50_000,
      },
    ],
    allocations: [{ account_code: '4018', amount_minor: 50_000 }],
    clearDate: '2026-06-16',
    systemRoles: customRoles,
    coa: postableCoa,
  });
  assert.ok(clearIn.lines.some((l) => l.account_code === '2998' && l.debit_minor === 50_000));
  assert.ok(clearIn.lines.some((l) => l.account_code === '4018' && l.credit_minor === 50_000));

  const ib = buildInterBranchJournalInputs({
    business_id: bizId,
    transfer_id: 'tr_01',
    entry_date: '2026-06-15',
    from_branch_id: 'main',
    to_branch_id: 'westlands',
    from_account_code: '1018',
    to_account_code: '1018',
    amount_minor: 25_000,
    systemRoles: customRoles,
    coa: postableCoa,
  });
  assert.equal(ib.fromBranchEntry.lines[0].account_code, '1190');
  assert.equal(ib.toBranchEntry.lines[1].account_code, '2190');
});

test('COA delete guard blocks used accounts, allows unused accounts, and CSV export/import preserves hierarchy and roles', () => {
  const bizId = 'biz_csv_01';
  const { coa, system_roles } = buildCoaFromTemplate(bizId, 'Groceries');
  const extra = validateNewCoaAccount(
    {
      business_id: bizId,
      account_code: '5275',
      name: 'Cold Room Electricity',
      account_type: 'EXPENSE',
      parent_code: '5205',
      is_postable: true,
      tags: ['cold_chain', 'utilities'],
    },
    coa
  );
  const fullCoa = [...coa, extra];

  // Deleting an account that has ledger lines or balances throws 409 ACCOUNT_IN_USE
  assert.throws(
    () =>
      assertAccountCanBeDeleted('5275', {
        accounts: fullCoa,
        usedInJournalsCount: 1,
        usedInBalancesCount: 0,
        systemRoles: system_roles,
      }),
    (err: unknown) =>
      Boolean(err && typeof err === 'object' && 'code' in err && err.code === 'ACCOUNT_IN_USE')
  );

  // Deactivating an account bound to a system role is blocked until reassigned
  assert.throws(
    () =>
      validateCoaAccountUpdate(
        fullCoa.find((a) => a.account_code === '4010')!,
        { active: false },
        fullCoa,
        system_roles
      ),
    (err: unknown) =>
      Boolean(
        err &&
          typeof err === 'object' &&
          'code' in err &&
          err.code === 'ACCOUNT_BOUND_TO_SYSTEM_ROLE'
      )
  );

  // Unused custom account can be deactivated and safely deleted
  const deactivated = validateCoaAccountUpdate(extra, { active: false, name: 'Cold Room Power' }, fullCoa, system_roles);
  assert.equal(deactivated.active, false);
  assert.equal(deactivated.name, 'Cold Room Power');
  assertAccountCanBeDeleted('5275', {
    accounts: fullCoa,
    usedInJournalsCount: 0,
    usedInBalancesCount: 0,
    systemRoles: system_roles,
  });

  // CSV roundtrip retains hierarchy, normal_balance, tags, and system_roles
  const csv = exportCoaToCsv(fullCoa, system_roles);
  const imported = parseCoaCsv(csv, bizId, []);
  assert.equal(imported.errors.length, 0);
  assert.equal(imported.accounts.length, fullCoa.length);
  const importedExtra = imported.accounts.find((a) => a.account_code === '5275');
  assert.ok(importedExtra);
  assert.equal(importedExtra.parent_code, '5205');
  assert.equal(importedExtra.normal_balance, 'DEBIT');
  assert.deepEqual(importedExtra.tags, ['cold_chain', 'utilities']);
  assert.equal(imported.system_roles.sales, system_roles.sales);
});
