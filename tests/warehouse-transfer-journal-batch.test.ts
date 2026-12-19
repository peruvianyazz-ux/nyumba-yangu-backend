import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  AccountingPeriodRecord,
  CoaAccountPostable,
  PostingJournalInput,
} from '../src/shared/accounting/posting.ts';
import type { Env } from '../worker/index.ts';
import { prepareValidatedJournalStatementsBatch } from '../worker/modules/warehouse/routes.ts';

function createPeriodReadDb(status: AccountingPeriodRecord['status'] = 'OPEN') {
  let periodReadCount = 0;
  const periodRow: AccountingPeriodRecord = {
    business_id: 'biz_warehouse_batch',
    period_ym: '2026-12',
    status,
    locked_by: null,
    locked_at: null,
    lock_reason: null,
    updated_at: '2026-12-19T10:00:00.000Z',
  };
  const db = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          return {
            async first<T>() {
              if (/FROM accounting_periods/i.test(sql)) {
                periodReadCount += 1;
                return periodRow as T;
              }
              return null;
            },
            async all<T>() {
              if (/FROM accounting_periods/i.test(sql)) {
                periodReadCount += 1;
                const requestedPeriods = values.slice(1).map(String);
                return {
                  results: requestedPeriods.map((period_ym) => ({ ...periodRow, period_ym }) as T),
                } as { results: T[] };
              }
              return { results: [] as T[] };
            },
          };
        },
      };
    },
  } as unknown as Env['DB'];
  return { db, getPeriodReadCount: () => periodReadCount };
}

const coa: CoaAccountPostable[] = [
  {
    business_id: 'biz_warehouse_batch',
    account_code: '1000',
    name: 'Cash and Bank',
    account_type: 'ASSET',
    normal_side: 'DEBIT',
    is_system: true,
    active: true,
    is_postable: true,
  },
  {
    business_id: 'biz_warehouse_batch',
    account_code: '4000',
    name: 'Sales Revenue',
    account_type: 'REVENUE',
    normal_side: 'CREDIT',
    is_system: true,
    active: true,
    is_postable: true,
  },
];

function journal(index: number, entryDate = '2026-12-19'): PostingJournalInput {
  return {
    id: `j_wh_batch_${index}`,
    business_id: 'biz_warehouse_batch',
    branch_id: 'main',
    entry_date: entryDate,
    source_type: 'POS_SALE',
    source_id: `warehouse-transfer-receive-${index}`,
    memo: 'Warehouse transfer receipt valuation',
    lines: [
      { account_code: '1000', debit_minor: 12500 },
      { account_code: '4000', credit_minor: 12500 },
    ],
  };
}

test('warehouse multi-journal batch shares one period read for same-period entries', async () => {
  const { db, getPeriodReadCount } = createPeriodReadDb();
  const entries = [0, 1, 2].map((index) => ({
    input: journal(index),
    idempotencyKey: `wh-transfer-receive:${index}`,
  }));

  const statements = await prepareValidatedJournalStatementsBatch(db, coa, entries);

  assert.equal(statements.length, 3);
  assert.ok(statements.every((group) => group.length >= 3));
  assert.equal(getPeriodReadCount(), 1, 'three journals in one accounting period must share one D1 read');
});


test('warehouse multi-journal batch bulk-loads distinct accounting periods', async () => {
  const { db, getPeriodReadCount } = createPeriodReadDb();
  const entries = [
    { input: journal(1, '2026-10-03'), idempotencyKey: 'wh-periods:1' },
    { input: journal(2, '2026-11-14'), idempotencyKey: 'wh-periods:2' },
    { input: journal(3, '2026-12-19'), idempotencyKey: 'wh-periods:3' },
  ];

  const statements = await prepareValidatedJournalStatementsBatch(db, coa, entries);

  assert.equal(statements.length, 3);
  assert.ok(statements.every((group) => group.length >= 3));
  assert.equal(getPeriodReadCount(), 1, 'distinct periods should be loaded by one bounded IN query');
});

test('warehouse multi-journal batch still rejects a locked accounting period', async () => {
  const { db, getPeriodReadCount } = createPeriodReadDb('LOCKED');
  await assert.rejects(
    () => prepareValidatedJournalStatementsBatch(db, coa, [
      { input: journal(1), idempotencyKey: 'wh-transfer-locked:1' },
      { input: journal(2), idempotencyKey: 'wh-transfer-locked:2' },
    ]),
    (err: unknown) => (err as { code?: string })?.code === 'PERIOD_LOCKED'
  );
  assert.equal(getPeriodReadCount(), 1);
});
