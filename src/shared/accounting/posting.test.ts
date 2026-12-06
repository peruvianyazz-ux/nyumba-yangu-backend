import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAdjustingJournalInput,
  buildInterBranchJournalInputs,
  buildJournalFromRecurringTemplate,
  buildReversalPostingInput,
  buildSuspenseClearJournalInput,
  buildSuspenseJournalInput,
  computeAccountBalanceDrift,
  computeNextRecurringRunDate,
  INTER_BRANCH_DUE_FROM_CODE,
  INTER_BRANCH_DUE_TO_CODE,
  JournalPostingError,
  prepareJournalPosting,
  seedExtendedAccountingCoa,
  SUSPENSE_CLEARING_CODE,
  type CoaAccountPostable,
  type RecurringJournalTemplateRecord,
} from './posting.ts';
import { postJournal, reverseJournal } from '../../../worker/modules/accounting/posting.ts';

function buildCoaWithHeader(): CoaAccountPostable[] {
  const base = seedExtendedAccountingCoa('biz_1', 'Retail');
  return [
    ...base,
    {
      business_id: 'biz_1',
      account_code: '1000',
      name: 'Cash & Bank Control Header',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      subtype: 'header',
      is_system: true,
      active: true,
      is_postable: false,
    },
    {
      business_id: 'biz_1',
      account_code: '5999',
      name: 'Archived Legacy Expense',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      subtype: 'fixed_opex',
      is_system: false,
      active: false,
      is_postable: true,
    },
  ];
}

// Minimal in-memory D1 stub for testing worker postJournal/reverseJournal atomicity & idempotency
function createInMemoryPostingDb(coa: CoaAccountPostable[]) {
  const journalEntries = new Map<string, Record<string, unknown>>();
  const journalLines: Array<Record<string, unknown>> = [];
  const accountBalances = new Map<string, Record<string, unknown>>();
  const periods = new Map<string, Record<string, unknown>>();
  const idempotencyKeys = new Set<string>();

  function runSql(sql: string, args: unknown[]) {
    const clean = sql.replace(/\s+/g, ' ').trim();

    if (clean.startsWith('SELECT vendor_profile FROM users')) {
      return { first: null, results: [] };
    }
    if (clean.includes('FROM coa_accounts WHERE business_id = ?')) {
      return { first: null, results: coa };
    }
    if (clean.includes('FROM accounting_periods WHERE business_id = ? AND period_ym = ?')) {
      const key = `${String(args[0])}::${String(args[1])}`;
      return { first: periods.get(key) || null, results: [] };
    }
    if (clean.includes('FROM journal_entries WHERE business_id = ? AND idempotency_key = ?')) {
      const biz = String(args[0]);
      const idem = String(args[1]);
      for (const row of journalEntries.values()) {
        if (row.business_id === biz && row.idempotency_key === idem) {
          return { first: { id: row.id }, results: [] };
        }
      }
      return { first: null, results: [] };
    }
    if (clean.includes('SELECT * FROM journal_entries WHERE business_id = ? AND id = ?')) {
      const row = journalEntries.get(String(args[1]));
      return { first: row && row.business_id === args[0] ? row : null, results: [] };
    }
    if (clean.includes('SELECT * FROM journal_lines WHERE business_id = ? AND journal_id = ?')) {
      const rows = journalLines.filter(
        (l) => l.business_id === args[0] && l.journal_id === args[1]
      );
      return { first: null, results: rows };
    }
    if (clean.startsWith('INSERT INTO journal_entries')) {
      const [
        id,
        business_id,
        legal_entity_id,
        branch_id,
        entry_date,
        period_ym,
        source_type,
        source_id,
        memo,
        currency,
        fx_rate,
        total_debit_kes,
        total_credit_kes,
        total_debit_minor,
        total_credit_minor,
        idempotency_key,
        entry_kind,
        reversed_journal_id,
        reversal_reason,
        is_suspense,
        parent_journal_id,
        template_id,
        created_by,
        created_at,
      ] = args;
      const idemKey = `${String(business_id)}::${String(idempotency_key)}`;
      if (idempotencyKeys.has(idemKey)) {
        throw new Error('UNIQUE constraint failed: journal_entries.business_id, journal_entries.idempotency_key');
      }
      idempotencyKeys.add(idemKey);
      journalEntries.set(String(id), {
        id,
        business_id,
        legal_entity_id,
        branch_id,
        entry_date,
        period_ym,
        source_type,
        source_id,
        memo,
        currency,
        fx_rate,
        total_debit_kes,
        total_credit_kes,
        total_debit_minor,
        total_credit_minor,
        idempotency_key,
        entry_kind,
        reversed_journal_id,
        reversed_by_journal_id: null,
        reversal_reason,
        is_suspense,
        parent_journal_id,
        template_id,
        created_by,
        created_at,
      });
      return { meta: { changes: 1 } };
    }
    if (clean.startsWith('INSERT INTO journal_lines')) {
      const [
        id,
        journal_id,
        business_id,
        period_ym,
        branch_id,
        account_code,
        debit_kes,
        credit_kes,
        debit_minor,
        credit_minor,
        line_memo,
        dimension_tag,
      ] = args;
      journalLines.push({
        id,
        journal_id,
        business_id,
        period_ym,
        branch_id,
        account_code,
        debit_kes,
        credit_kes,
        debit_minor,
        credit_minor,
        line_memo,
        dimension_tag,
      });
      return { meta: { changes: 1 } };
    }
    if (clean.startsWith('INSERT INTO account_balances')) {
      const [
        business_id,
        account_code,
        period_ym,
        debit_total,
        credit_total,
        net_balance,
        debit_total_minor,
        credit_total_minor,
        net_balance_minor,
        updated_at,
      ] = args;
      const key = `${String(business_id)}::${String(account_code)}::${String(period_ym)}`;
      const existing = accountBalances.get(key) || {
        business_id,
        account_code,
        period_ym,
        debit_total: 0,
        credit_total: 0,
        net_balance: 0,
        debit_total_minor: 0,
        credit_total_minor: 0,
        net_balance_minor: 0,
        updated_at,
      };
      existing.debit_total = Number(existing.debit_total) + Number(debit_total);
      existing.credit_total = Number(existing.credit_total) + Number(credit_total);
      existing.net_balance = Number(existing.net_balance) + Number(net_balance);
      existing.debit_total_minor = Number(existing.debit_total_minor) + Number(debit_total_minor);
      existing.credit_total_minor = Number(existing.credit_total_minor) + Number(credit_total_minor);
      existing.net_balance_minor = Number(existing.net_balance_minor) + Number(net_balance_minor);
      existing.updated_at = updated_at;
      accountBalances.set(key, existing);
      return { meta: { changes: 1 } };
    }
    if (clean.startsWith('UPDATE journal_entries SET reversed_by_journal_id')) {
      const [reversed_by_journal_id, reversal_reason, id, business_id] = args;
      const row = journalEntries.get(String(id));
      if (row && row.business_id === business_id && !row.reversed_by_journal_id) {
        row.reversed_by_journal_id = reversed_by_journal_id;
        row.reversal_reason = reversal_reason;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    return { meta: { changes: 0 }, first: null, results: [] };
  }

  let batchCallCount = 0;

  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            _sql: sql,
            _args: args,
            async first<T>() {
              return runSql(sql, args).first as T | null;
            },
            async all<T>() {
              return { results: (runSql(sql, args).results || []) as T[] };
            },
            async run() {
              return runSql(sql, args);
            },
          };
        },
      };
    },
    async batch(stmts: Array<{ _sql: string; _args: unknown[] }>) {
      batchCallCount += 1;
      return stmts.map((s) => runSql(s._sql, s._args));
    },
    _state: {
      journalEntries,
      journalLines,
      accountBalances,
      periods,
      getBatchCallCount: () => batchCallCount,
    },
  };

  return db as unknown as Parameters<typeof postJournal>[0] & {
    _state: typeof db._state;
  };
}

test('prepareJournalPosting rejects unbalanced entries, unknown/non-postable/inactive accounts, locked periods, and duplicate keys', () => {
  const coa = buildCoaWithHeader();

  // Rejects even 1 minor unit imbalance (no float tolerance leakage)
  assert.throws(
    () =>
      prepareJournalPosting({
        input: {
          business_id: 'biz_1',
          entry_date: '2026-05-10',
          source_type: 'POS_SALE',
          source_id: 'sale_1',
          memo: 'Unbalanced by 1 cent',
          lines: [
            { account_code: '1010', debit_minor: 10001 },
            { account_code: '4010', credit_minor: 10000 },
          ],
        },
        idempotencyKey: 'idem_unbal_1',
        coa,
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'UNBALANCED_JOURNAL'
  );

  // Rejects unknown account
  assert.throws(
    () =>
      prepareJournalPosting({
        input: {
          business_id: 'biz_1',
          entry_date: '2026-05-10',
          source_type: 'MANUAL',
          source_id: 'man_1',
          memo: 'Unknown account',
          lines: [
            { account_code: '9999', debit_minor: 5000 },
            { account_code: '1010', credit_minor: 5000 },
          ],
        },
        idempotencyKey: 'idem_unk_1',
        coa,
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'UNKNOWN_ACCOUNT'
  );

  // Rejects non-postable control account
  assert.throws(
    () =>
      prepareJournalPosting({
        input: {
          business_id: 'biz_1',
          entry_date: '2026-05-10',
          source_type: 'MANUAL',
          source_id: 'man_2',
          memo: 'Control header account',
          lines: [
            { account_code: '1000', debit_minor: 5000 },
            { account_code: '4010', credit_minor: 5000 },
          ],
        },
        idempotencyKey: 'idem_nonpost_1',
        coa,
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'NON_POSTABLE_ACCOUNT'
  );

  // Rejects inactive account
  assert.throws(
    () =>
      prepareJournalPosting({
        input: {
          business_id: 'biz_1',
          entry_date: '2026-05-10',
          source_type: 'EXPENSE',
          source_id: 'exp_1',
          memo: 'Inactive expense account',
          lines: [
            { account_code: '5999', debit_minor: 5000 },
            { account_code: '1010', credit_minor: 5000 },
          ],
        },
        idempotencyKey: 'idem_inact_1',
        coa,
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'INACTIVE_ACCOUNT'
  );

  // Rejects locked period
  assert.throws(
    () =>
      prepareJournalPosting({
        input: {
          business_id: 'biz_1',
          entry_date: '2026-04-15',
          source_type: 'POS_SALE',
          source_id: 'sale_locked',
          memo: 'Closed month',
          lines: [
            { account_code: '1010', debit_minor: 5000 },
            { account_code: '4010', credit_minor: 5000 },
          ],
        },
        idempotencyKey: 'idem_locked_1',
        coa,
        period: { business_id: 'biz_1', period_ym: '2026-04', status: 'LOCKED' },
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'PERIOD_LOCKED'
  );

  // Soft-locked period rejects STANDARD but allows ADJUSTING with override
  assert.throws(
    () =>
      prepareJournalPosting({
        input: {
          business_id: 'biz_1',
          entry_date: '2026-04-15',
          source_type: 'POS_SALE',
          source_id: 'sale_soft',
          memo: 'Soft locked normal entry',
          lines: [
            { account_code: '1010', debit_minor: 5000 },
            { account_code: '4010', credit_minor: 5000 },
          ],
        },
        idempotencyKey: 'idem_soft_1',
        coa,
        period: { business_id: 'biz_1', period_ym: '2026-04', status: 'SOFT_LOCKED' },
        allowAdjustingInSoftLock: true,
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'PERIOD_LOCKED'
  );

  const adjAllowed = prepareJournalPosting({
    input: buildAdjustingJournalInput({
      business_id: 'biz_1',
      entry_date: '2026-04-30',
      adjustment_id: 'adj_accrual_1',
      memo: 'Month-end rent accrual',
      lines: [
        { account_code: '5230', debit_minor: 2500000 },
        { account_code: '2010', credit_minor: 2500000 },
      ],
    }),
    idempotencyKey: 'idem_adj_soft_1',
    coa,
    period: { business_id: 'biz_1', period_ym: '2026-04', status: 'SOFT_LOCKED' },
    allowAdjustingInSoftLock: true,
  });
  assert.equal(adjAllowed.entry_kind, 'ADJUSTING');
  assert.equal(adjAllowed.total_debit_minor, 2500000);
  assert.equal(adjAllowed.total_credit_minor, 2500000);

  // Rejects missing source_id
  assert.throws(
    () =>
      prepareJournalPosting({
        input: {
          business_id: 'biz_1',
          entry_date: '2026-05-10',
          source_type: 'MANUAL',
          source_id: '',
          memo: 'Missing source',
          lines: [
            { account_code: '1010', debit_minor: 5000 },
            { account_code: '4010', credit_minor: 5000 },
          ],
        },
        idempotencyKey: 'idem_nosrc_1',
        coa,
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'MISSING_SOURCE_REFERENCE'
  );

  // Rejects duplicate idempotency key
  assert.throws(
    () =>
      prepareJournalPosting({
        input: {
          business_id: 'biz_1',
          entry_date: '2026-05-10',
          source_type: 'POS_SALE',
          source_id: 'sale_2',
          memo: 'Duplicate key',
          lines: [
            { account_code: '1010', debit_minor: 5000 },
            { account_code: '4010', credit_minor: 5000 },
          ],
        },
        idempotencyKey: 'idem_dup',
        coa,
        duplicateKeyExists: true,
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'DUPLICATE_IDEMPOTENCY_KEY'
  );
});

test('postJournal writes entries, lines, and balances in a single D1 batch and rejects duplicate idempotency keys', async () => {
  const coa = buildCoaWithHeader();
  const db = createInMemoryPostingDb(coa);

  const posted = await postJournal(
    db,
    {
      id: 'j_sale_100',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-05-10',
      source_type: 'POS_SALE',
      source_id: 'rcpt_100',
      memo: 'POS Sale MZ-100',
      lines: [
        { account_code: '1020', debit_minor: 116000 },
        { account_code: '4010', credit_minor: 100000 },
        { account_code: '2100', credit_minor: 16000 },
      ],
    },
    'idem_pos_100'
  );

  assert.equal(posted.total_debit_minor, 116000);
  assert.equal(posted.total_credit_minor, 116000);
  assert.equal(db._state.getBatchCallCount(), 1);
  assert.equal(db._state.journalEntries.size, 1);
  assert.equal(db._state.journalLines.length, 3);
  assert.equal(db._state.accountBalances.get('biz_1::1020::2026-05')?.net_balance_minor, 116000);
  assert.equal(db._state.accountBalances.get('biz_1::4010::2026-05')?.net_balance_minor, 100000);
  assert.equal(db._state.accountBalances.get('biz_1::2100::2026-05')?.net_balance_minor, 16000);

  // Duplicate idempotencyKey must be rejected
  await assert.rejects(
    () =>
      postJournal(
        db,
        {
          id: 'j_sale_100_dup',
          business_id: 'biz_1',
          branch_id: 'main',
          entry_date: '2026-05-10',
          source_type: 'POS_SALE',
          source_id: 'rcpt_100',
          memo: 'Duplicate submission',
          lines: [
            { account_code: '1020', debit_minor: 116000 },
            { account_code: '4010', credit_minor: 100000 },
            { account_code: '2100', credit_minor: 16000 },
          ],
        },
        'idem_pos_100'
      ),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'DUPLICATE_IDEMPOTENCY_KEY'
  );
});

test('reverseJournal posts mirror entry, links both entries, zeroes net account balances, and prevents double reversal', async () => {
  const coa = buildCoaWithHeader();
  const db = createInMemoryPostingDb(coa);

  await postJournal(
    db,
    {
      id: 'j_orig_1',
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: '2026-05-11',
      source_type: 'EXPENSE',
      source_id: 'exp_1',
      memo: 'Fuel voucher',
      lines: [
        { account_code: '5220', debit_minor: 45000 },
        { account_code: '1010', credit_minor: 45000 },
      ],
    },
    'idem_orig_1'
  );

  const revRes = await reverseJournal(db, {
    businessId: 'biz_1',
    journalId: 'j_orig_1',
    reason: 'Duplicate entry',
    reversalDate: '2026-05-11',
    actorUid: 'owner_1',
    idempotencyKey: 'idem_rev_1',
  });

  assert.equal(revRes.original_journal_id, 'j_orig_1');
  assert.equal(revRes.reversal.entry.source_type, 'REVERSAL');
  assert.equal(revRes.reversal.entry.source_id, 'j_orig_1');
  assert.equal(revRes.reversal.reversed_journal_id, 'j_orig_1');
  assert.equal(revRes.reversal.total_debit_minor, 45000);
  assert.equal(revRes.reversal.total_credit_minor, 45000);

  const origStored = db._state.journalEntries.get('j_orig_1');
  assert.equal(origStored?.reversed_by_journal_id, revRes.reversal.entry.id);
  assert.equal(origStored?.reversal_reason, 'Duplicate entry');

  // Net balance across both accounts must return to 0 minor units
  assert.equal(db._state.accountBalances.get('biz_1::5220::2026-05')?.net_balance_minor, 0);
  assert.equal(db._state.accountBalances.get('biz_1::1010::2026-05')?.net_balance_minor, 0);

  // Double reversal must be rejected
  await assert.rejects(
    () =>
      reverseJournal(db, {
        businessId: 'biz_1',
        journalId: 'j_orig_1',
        reason: 'Second attempt',
        reversalDate: '2026-05-11',
        actorUid: 'owner_1',
        idempotencyKey: 'idem_rev_2',
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'ALREADY_REVERSED'
  );

  // Pure helper also rejects missing reason
  assert.throws(
    () =>
      buildReversalPostingInput({
        original: {
          id: 'j_2',
          business_id: 'biz_1',
          entry_date: '2026-05-11',
          period_ym: '2026-05',
          source_type: 'MANUAL',
          memo: 'Test',
          created_at: '2026-05-11T00:00:00Z',
        },
        originalLines: [
          { id: 'l1', journal_id: 'j_2', business_id: 'biz_1', period_ym: '2026-05', account_code: '1010', debit_minor: 100, credit_minor: 0 },
          { id: 'l2', journal_id: 'j_2', business_id: 'biz_1', period_ym: '2026-05', account_code: '3010', debit_minor: 0, credit_minor: 100 },
        ],
        reason: '   ',
      }),
    (err: unknown) => err instanceof JournalPostingError && err.code === 'INVALID_REVERSAL'
  );
});

test('inter-branch journals create paired due-to and due-from lines and suspense clearing zeroes suspense balance', () => {
  const coa = buildCoaWithHeader();

  // Inter-branch cash transfer
  const { fromBranchEntry, toBranchEntry } = buildInterBranchJournalInputs({
    business_id: 'biz_1',
    transfer_id: 'xfer_501',
    entry_date: '2026-05-12',
    from_branch_id: 'br_cbd',
    to_branch_id: 'br_westlands',
    from_account_code: '1010',
    to_account_code: '1010',
    amount_minor: 500000,
    memo: 'Till float transfer',
  });

  const fromPosted = prepareJournalPosting({
    input: fromBranchEntry,
    idempotencyKey: 'ib_from_501',
    coa,
  });
  const toPosted = prepareJournalPosting({
    input: toBranchEntry,
    idempotencyKey: 'ib_to_501',
    coa,
  });

  assert.equal(fromPosted.entry_kind, 'INTER_BRANCH');
  assert.equal(fromPosted.lines[0].account_code, INTER_BRANCH_DUE_FROM_CODE);
  assert.equal(fromPosted.lines[0].debit_minor, 500000);
  assert.equal(fromPosted.lines[1].account_code, '1010');
  assert.equal(fromPosted.lines[1].credit_minor, 500000);

  assert.equal(toPosted.entry_kind, 'INTER_BRANCH');
  assert.equal(toPosted.lines[0].account_code, '1010');
  assert.equal(toPosted.lines[0].debit_minor, 500000);
  assert.equal(toPosted.lines[1].account_code, INTER_BRANCH_DUE_TO_CODE);
  assert.equal(toPosted.lines[1].credit_minor, 500000);
  assert.equal(fromPosted.parent_journal_id, toPosted.entry.id);
  assert.equal(toPosted.parent_journal_id, fromPosted.entry.id);

  // Suspense park and clear
  const suspInput = buildSuspenseJournalInput({
    journalId: 'j_susp_1',
    business_id: 'biz_1',
    entry_date: '2026-05-12',
    source_id: 'mpesa_unmatched_99',
    cash_or_counterpart_account: '1020',
    direction: 'INFLOW',
    amount_minor: 75000,
    memo: 'Unmatched M-Pesa deposit',
  });
  const suspPosted = prepareJournalPosting({
    input: suspInput,
    idempotencyKey: 'susp_1',
    coa,
  });
  assert.equal(suspPosted.is_suspense, true);
  assert.equal(suspPosted.lines[1].account_code, SUSPENSE_CLEARING_CODE);

  const clearInput = buildSuspenseClearJournalInput({
    suspenseEntry: {
      id: suspPosted.entry.id,
      business_id: 'biz_1',
      branch_id: 'main',
      entry_date: suspPosted.entry.entry_date,
      period_ym: suspPosted.entry.period_ym,
      source_type: suspPosted.entry.source_type,
      source_id: suspPosted.entry.source_id,
      memo: suspPosted.entry.memo,
      created_at: suspPosted.entry.created_at,
    },
    suspenseLines: suspPosted.lines.map((l) => ({
      id: l.line_id,
      journal_id: suspPosted.entry.id,
      business_id: 'biz_1',
      period_ym: suspPosted.entry.period_ym,
      account_code: l.account_code,
      debit_minor: l.debit_minor,
      credit_minor: l.credit_minor,
    })),
    allocations: [
      { account_code: '4010', amount_minor: 64655, line_memo: 'Identified sale' },
      { account_code: '2100', amount_minor: 10345, line_memo: 'Output VAT' },
    ],
    clearDate: '2026-05-13',
  });
  const clearPosted = prepareJournalPosting({
    input: clearInput,
    idempotencyKey: 'susp_clear_1',
    coa,
  });
  assert.equal(clearPosted.entry_kind, 'SUSPENSE_CLEAR');
  assert.equal(clearPosted.total_debit_minor, 75000);
  assert.equal(clearPosted.total_credit_minor, 75000);
});

test('recurring journal cadence calculation and GL integrity drift detection work in minor units', () => {
  assert.equal(computeNextRecurringRunDate('2026-01-31', 'monthly', 31), '2026-02-28');
  assert.equal(computeNextRecurringRunDate('2024-01-31', 'monthly', 31), '2024-02-29');
  assert.equal(computeNextRecurringRunDate('2026-05-01', 'quarterly', 1), '2026-08-01');
  assert.equal(computeNextRecurringRunDate('2026-05-01', 'weekly', 1), '2026-05-08');

  const tpl: RecurringJournalTemplateRecord = {
    id: 'rtpl_rent',
    business_id: 'biz_1',
    branch_id: 'main',
    name: 'Monthly Shop Rent',
    source_type: 'RECURRING',
    memo: 'Monthly rent accrual',
    currency: 'KES',
    fx_rate: 1,
    lines_json: JSON.stringify([
      { account_code: '5230', debit_minor: 3500000 },
      { account_code: '1030', credit_minor: 3500000 },
    ]),
    cadence: 'monthly',
    day_of_month: 1,
    next_run_date: '2026-05-01',
    active: 1,
    verification_status: 'NEEDS_VERIFICATION',
    created_at: '2026-05-01T00:00:00Z',
    updated_at: '2026-05-01T00:00:00Z',
  };

  const coa = buildCoaWithHeader();
  const recInput = buildJournalFromRecurringTemplate({ template: tpl, runDate: '2026-05-01' });
  const recPosted = prepareJournalPosting({
    input: recInput,
    idempotencyKey: 'rec_test_1',
    coa,
  });
  assert.equal(recPosted.entry_kind, 'RECURRING');
  assert.equal(recPosted.template_id, 'rtpl_rent');
  assert.equal(recPosted.total_debit_minor, 3500000);

  // Clean integrity check
  const cleanReport = computeAccountBalanceDrift({
    coa,
    lineTotals: [
      { account_code: '5230', period_ym: '2026-05', line_debit_minor: 3500000, line_credit_minor: 0, line_count: 1 },
      { account_code: '1030', period_ym: '2026-05', line_debit_minor: 0, line_credit_minor: 3500000, line_count: 1 },
    ],
    storedBalances: [
      { business_id: 'biz_1', account_code: '5230', period_ym: '2026-05', debit_total_minor: 3500000, credit_total_minor: 0, net_balance_minor: 3500000 },
      { business_id: 'biz_1', account_code: '1030', period_ym: '2026-05', debit_total_minor: 0, credit_total_minor: 3500000, net_balance_minor: -3500000 },
    ],
  });
  assert.equal(cleanReport.status, 'OK');
  assert.equal(cleanReport.drift_count, 0);

  // Drift detected when stored balance disagrees with journal_lines
  const driftedReport = computeAccountBalanceDrift({
    coa,
    lineTotals: [
      { account_code: '5230', period_ym: '2026-05', line_debit_minor: 3500000, line_credit_minor: 0, line_count: 1 },
    ],
    storedBalances: [
      { business_id: 'biz_1', account_code: '5230', period_ym: '2026-05', debit_total_minor: 3400000, credit_total_minor: 0, net_balance_minor: 3400000 },
    ],
  });
  assert.equal(driftedReport.status, 'DRIFT_DETECTED');
  assert.equal(driftedReport.drift_count, 1);
  assert.equal(driftedReport.drifts[0].debit_drift_minor, 100000);
  assert.equal(driftedReport.drifts[0].reason, 'BALANCE_MISMATCH');
});
