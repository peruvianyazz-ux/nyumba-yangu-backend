import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createTwoBusinessEnv, seedOwnerBusiness } from './helpers/twoBusiness.ts';

async function get(env: unknown, path: string, token?: string) {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'maze-web' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await workerApp.fetch(new Request(`https://maze-so.test${path}`, { headers }), env as never);
  const raw = await res.text();
  let json: Record<string, any> = {};
  try { json = JSON.parse(raw); } catch { /* not json */ }
  return { status: res.status, raw, json };
}

test('sign-in options list only this business active staff, with roles and no PIN material', async () => {
  {
    const { sqlite, env } = createTwoBusinessEnv();
    seedOwnerBusiness(sqlite, { uid: 'vendor_a', token: 'tok_vendor' });
    seedOwnerBusiness(sqlite, { uid: 'vendor_b', token: 'tok_other' });
    const ins = sqlite.prepare(
      'INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, created) VALUES (?,?,?,?,?,?,?,?)'
    );
    ins.run('stf_amina', 'vendor_a', 'Amina', 'cashier', 'SALT_SECRET_A', 'HASH_SECRET_A', 1, '2026-01-01');
    ins.run('stf_gone', 'vendor_a', 'Old Staff', 'cashier', 'SALT_X', 'HASH_X', 0, '2026-01-01');
    ins.run('stf_other', 'vendor_b', 'Other Business', 'manager', 'SALT_Y', 'HASH_Y', 1, '2026-01-01');
    sqlite.prepare(
      "INSERT INTO role_assignments (id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_at, updated_at) VALUES ('ra_1','vendor_a','vendor_a','staff','stf_amina','accountant','business','vendor_a',1,'2026-01-01','2026-01-01')"
    ).run();

    const ok = await get(env, '/api/business/staff/signin-options', 'tok_vendor');
    assert.equal(ok.status, 200, ok.raw);
    assert.deepEqual(ok.json.staff.map((s: any) => s.id), ['stf_amina']);
    assert.deepEqual(ok.json.staff[0].roles.sort(), ['accountant', 'cashier']);
    assert.ok(!ok.raw.includes('SALT_SECRET_A') && !ok.raw.includes('HASH_SECRET_A'), 'no PIN material');
    assert.ok(!ok.raw.includes('Other Business'), 'no other business');

    const anon = await get(env, '/api/business/staff/signin-options');
    assert.equal(anon.status, 401, anon.raw);
  }
});
