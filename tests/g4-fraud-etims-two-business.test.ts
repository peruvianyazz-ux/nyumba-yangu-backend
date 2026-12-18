import assert from 'node:assert/strict';
import test from 'node:test';
import { createTwoBusinessEnv, ownerGet, plantRow, seedOwnerBusiness } from './helpers/twoBusiness.ts';

// G-4 batch 2: fraud and eTIMS list/read endpoints must never expose another business's rows.
const MARK_A = 'MARKER_A_ONLY_7d2';
const MARK_B = 'MARKER_B_ONLY_5e8';

function setup() {
  const { sqlite, env } = createTwoBusinessEnv();
  seedOwnerBusiness(sqlite, { uid: 'g4_fe_a', token: 'g4-fe-token-a' });
  seedOwnerBusiness(sqlite, { uid: 'g4_fe_b', token: 'g4-fe-token-b' });
  return { sqlite, env };
}

test('fraud alert list never returns another business alerts', async () => {
  const { sqlite, env } = setup();
  try {
    plantRow(sqlite, 'fraud_alerts', { id: 'fa_a', business_id: 'g4_fe_a', branch_id: 'main', title: MARK_A, summary: MARK_A, status: 'open', detector_key: 'DISCOUNT_ABUSE', severity: 'LOW' });
    plantRow(sqlite, 'fraud_alerts', { id: 'fa_b', business_id: 'g4_fe_b', branch_id: 'main', title: MARK_B, summary: MARK_B, status: 'open', detector_key: 'DISCOUNT_ABUSE', severity: 'LOW' });
    const r = await ownerGet(env, 'g4-fe-token-b', '/api/v2/fraud/alerts');
    assert.equal(r.status, 200);
    assert.ok(r.raw.includes(MARK_B), 'own alert is returned');
    assert.ok(!r.raw.includes(MARK_A), 'other business alert must not appear');
  } finally { sqlite.close(); }
});

test('fraud alert by id and its evidence pack return 404 for another business', async () => {
  const { sqlite, env } = setup();
  try {
    plantRow(sqlite, 'fraud_alerts', { id: 'fa_a', business_id: 'g4_fe_a', branch_id: 'main', title: MARK_A, summary: MARK_A, status: 'open', detector_key: 'DISCOUNT_ABUSE', severity: 'LOW' });
    for (const path of ['/api/v2/fraud/alerts/fa_a', '/api/v2/fraud/alerts/fa_a/evidence-pack']) {
      const r = await ownerGet(env, 'g4-fe-token-b', path);
      assert.ok(r.status === 404 || r.status === 403, `${path} -> ${r.status}`);
      assert.ok(!r.raw.includes(MARK_A), `${path} must not leak A`);
    }
    const own = await ownerGet(env, 'g4-fe-token-a', '/api/v2/fraud/alerts/fa_a');
    assert.equal(own.status, 200);
    assert.ok(own.raw.includes(MARK_A));
  } finally { sqlite.close(); }
});

test('etims submissions list never returns another business submissions', async () => {
  const { sqlite, env } = setup();
  try {
    plantRow(sqlite, 'etims_submissions', { id: 'es_a', business_id: 'g4_fe_a', branch_id: 'main', receipt_no: MARK_A, status: 'rejected' });
    plantRow(sqlite, 'etims_submissions', { id: 'es_b', business_id: 'g4_fe_b', branch_id: 'main', receipt_no: MARK_B, status: 'rejected' });
    const r = await ownerGet(env, 'g4-fe-token-b', '/api/v2/etims/submissions');
    assert.equal(r.status, 200);
    assert.ok(r.raw.includes(MARK_B), 'own submission is returned');
    assert.ok(!r.raw.includes(MARK_A), 'other business submission must not appear');
  } finally { sqlite.close(); }
});
