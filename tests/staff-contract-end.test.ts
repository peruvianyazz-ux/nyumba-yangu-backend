import assert from 'node:assert/strict';
import test from 'node:test';
import { contractEnded, contractToday, parseContractEnd } from '../src/shared/staffContract.ts';

test('the last contract day still works, the next day does not (East Africa Time)', () => {
  const lateUtc = Date.parse('2026-12-31T22:00:00Z'); // already 1 January in Nairobi
  assert.equal(contractToday(lateUtc), '2027-01-01');
  assert.equal(contractEnded('2027-01-01', lateUtc), false);
  assert.equal(contractEnded('2026-12-31', lateUtc), true);
  assert.equal(contractEnded(null, lateUtc), false);
});

test('only real calendar dates are accepted', () => {
  assert.equal(parseContractEnd('2027-02-28'), '2027-02-28');
  assert.equal(parseContractEnd(''), null);
  assert.equal(parseContractEnd(null), null);
  for (const bad of ['2027-02-30', '31/12/2027', 'soon', 5]) assert.equal(parseContractEnd(bad), undefined);
});
