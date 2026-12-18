import assert from 'node:assert/strict';
import test from 'node:test';
import { createTwoBusinessEnv, ownerGet, plantRow, seedOwnerBusiness } from './helpers/twoBusiness.ts';

// G-4: tenant isolation of tax list endpoints. Business A and B each own a marked row; B must never see A's.
const MARK_A = 'MARKER_A_ONLY_9f3';
const MARK_B = 'MARKER_B_ONLY_4c1';

function setup() {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'g4_tax_a', token: 'g4-tax-token-a' });
  seedOwnerBusiness(sqlite, { uid: 'g4_tax_b', token: 'g4-tax-token-b' });
  return { sqlite, env };
}

test('tax transactions list never returns another business rows', async () => {
  const { sqlite, env } = setup();
  try {
    for (const [biz, mark] of [['g4_tax_a', MARK_A], ['g4_tax_b', MARK_B]] as const) {
      plantRow(sqlite, 'transaction_tax_records', { id: `ttr_${mark}`, business_id: biz, period_ym: '2026-12', tx_date: '2026-12-10', source_id: mark, source_ref: mark, direction: 'OUTPUT', doc_type: 'INVOICE', supply_type: 'STANDARD' });
    }
    const b = await ownerGet(env, 'g4-tax-token-b', '/api/v2/tax/transactions');
    assert.equal(b.status, 200);
    assert.ok(b.raw.includes(MARK_B), 'own row is returned');
    assert.ok(!b.raw.includes(MARK_A), 'other business row must not appear');
    const a = await ownerGet(env, 'g4-tax-token-a', '/api/v2/tax/transactions?period_ym=2026-12');
    assert.ok(a.raw.includes(MARK_A) && !a.raw.includes(MARK_B));
  } finally { sqlite.close(); }
});

test('tax transactions ignores a business_id query pointing at another business', async () => {
  const { sqlite, env } = setup();
  try {
    plantRow(sqlite, 'transaction_tax_records', { id: `ttr_${MARK_A}`, business_id: 'g4_tax_a', period_ym: '2026-12', tx_date: '2026-12-10', source_id: MARK_A, source_ref: MARK_A, direction: 'OUTPUT', doc_type: 'INVOICE', supply_type: 'STANDARD' });
    const r = await ownerGet(env, 'g4-tax-token-b', '/api/v2/tax/transactions?business_id=g4_tax_a');
    assert.ok(!r.raw.includes(MARK_A), 'must not leak A through a business_id parameter');
  } finally { sqlite.close(); }
});

test('tax exceptions list never returns another business exemptions or SKUs', async () => {
  const { sqlite, env } = setup();
  try {
    plantRow(sqlite, 'vendor_skus', { business_id: 'g4_tax_a', id: 'sku_a', name: MARK_A, sku_code: MARK_A });
    plantRow(sqlite, 'vendor_skus', { business_id: 'g4_tax_b', id: 'sku_b', name: MARK_B, sku_code: MARK_B });
    const r = await ownerGet(env, 'g4-tax-token-b', '/api/v2/tax/exceptions');
    assert.equal(r.status, 200);
    assert.ok(r.raw.includes(MARK_B), 'own SKU is returned (proves the endpoint reads this table)');
    assert.ok(!r.raw.includes(MARK_A));
  } finally { sqlite.close(); }
});
