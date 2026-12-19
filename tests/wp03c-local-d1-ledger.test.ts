import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyLocalD1MigrationLedger } from '../scripts/verify-local-d1-migrations.ts';

const expected = ['0001_init.sql', '0002_staff_ads_mpesa.sql', '0011_c2b_pool_and_zreport.sql'];

test('local D1 ledger verifier accepts applied rows and resolves repeated progress rows by final status', () => {
  const output = [
    'Migrations to be applied:',
    '│ 0001_init.sql │ 🕒️ │',
    '│ 0002_staff_ads_mpesa.sql │ 🕒️ │',
    '│ 0011_c2b_pool_and_zreport.sql │ 🕒️ │',
    '\u001b[32m│ 0001_init.sql │ ✅ │\u001b[0m',
    '│ 0002_staff_ads_mpesa.sql │ ✅ │',
    '│ 0011_c2b_pool_and_zreport.sql │ ✅ │',
  ].join('\r\n');

  assert.equal(verifyLocalD1MigrationLedger(output, expected), expected.length);
});

test('local D1 ledger verifier accepts Wrangler no-pending-migrations response', () => {
  assert.equal(
    verifyLocalD1MigrationLedger('⛅️ wrangler 4.x\\n✅ No migrations to apply!', expected),
    expected.length
  );
});

test('local D1 ledger verifier rejects pending migrations', () => {
  const output = [
    '│ 0001_init.sql │ ✅ │',
    '│ 0002_staff_ads_mpesa.sql │ 🕒️ │',
    '│ 0011_c2b_pool_and_zreport.sql │ ✅ │',
  ].join('\n');

  assert.throws(
    () => verifyLocalD1MigrationLedger(output, expected),
    /Not marked applied: 0002_staff_ads_mpesa\.sql/
  );
});

test('local D1 ledger verifier rejects missing and unexpected migration rows', () => {
  const missing = [
    '│ 0001_init.sql │ ✅ │',
    '│ 0002_staff_ads_mpesa.sql │ ✅ │',
  ].join('\n');
  assert.throws(
    () => verifyLocalD1MigrationLedger(missing, expected),
    /Missing from Wrangler ledger: 0011_c2b_pool_and_zreport\.sql/
  );

  const unexpected = [
    '│ 0001_init.sql │ ✅ │',
    '│ 0002_staff_ads_mpesa.sql │ ✅ │',
    '│ 0011_c2b_pool_and_zreport.sql │ ✅ │',
    '│ 0099_unexpected.sql │ ✅ │',
  ].join('\n');
  assert.throws(
    () => verifyLocalD1MigrationLedger(unexpected, expected),
    /Unexpected ledger entries: 0099_unexpected\.sql/
  );
});
