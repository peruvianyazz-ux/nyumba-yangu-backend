import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { ASSIGNABLE_ROLES, canManageRole, manageableRoles } from '../src/shared/orgRbac/assignableRoles.ts';
import crypto from 'node:crypto';
import workerApp from '../worker/index.ts';
import { signStaffToken } from '../worker/modules/_shared/staffToken.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

test('every core job role and HR Manager is assignable and seeded with exactly its grants', () => {
  const db = new DatabaseSync(':memory:');
  applySqliteMigrations(db);
  assert.equal(ASSIGNABLE_ROLES.length, 14);
  assert.equal(
    db.prepare("SELECT 1 FROM role_permissions WHERE role_id = 'manager' AND permission_key = 'staff.manage'").get(),
    undefined,
    'migration revokes employee administration from legacy managers'
  );
  assert.ok(
    db.prepare("SELECT 1 FROM role_permissions WHERE role_id = 'manager' AND permission_key = 'branches.manage'").get(),
    'legacy manager retains operational branch workflows'
  );
  for (const role of ASSIGNABLE_ROLES) {
    assert.ok(db.prepare('SELECT 1 FROM roles WHERE id = ?').get(role.id), role.id);
    if (!role.permissions) continue;
    const seeded = db.prepare('SELECT permission_key FROM role_permissions WHERE role_id = ?').all(role.id) as Array<{ permission_key: string }>;
    assert.deepEqual(seeded.map((r) => r.permission_key).sort(), [...role.permissions].sort(), role.id);
  }
});

test('nobody gives their own role or a higher one', () => {
  assert.equal(manageableRoles('owner').length, ASSIGNABLE_ROLES.length);
  assert.equal(canManageRole('hr_manager', 'branch_manager'), true);
  assert.equal(canManageRole('hr_manager', 'owner'), false);
  assert.equal(canManageRole('hr_manager', 'hr_manager'), false);
  assert.equal(canManageRole('hr_manager', 'manager'), false);
  assert.equal(canManageRole('hr_manager', 'it_admin'), false);
  assert.equal(canManageRole('admin', 'it_admin'), false);
  assert.equal(canManageRole('owner', 'it_admin'), true);
  assert.equal(manageableRoles('hr_manager').some((r) => r.id === 'manager'), false);
  assert.equal(manageableRoles('hr_manager').some((r) => r.id === 'it_admin'), false);
  assert.equal(canManageRole('manager', 'cashier'), false);
  assert.equal(manageableRoles('manager').length, 0);
  for (const target of ['owner', 'manager', 'hr_manager', 'operations_manager', 'branch_manager', 'not_a_role']) {
    assert.equal(canManageRole('manager', target), false, target);
  }
  for (const actor of ['cashier', 'supervisor', 'branch_manager', 'it_admin', 'auditor']) {
    assert.equal(manageableRoles(actor).length, 0, actor);
  }
});

test('the server enforces clearance when saving staff and issuing sign-in details', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = { DB: createSqliteD1Adapter(sqlite), JWT_SECRET: 'test-roles-jwt', R2_SIGNING_SECRET: 'test-roles-r2' } as unknown as Parameters<typeof workerApp.fetch>[1];
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const digest = crypto.createHash('sha256').update('tok_r').digest('hex');
  const profile = JSON.stringify({ shop_name: 'Shop', county: 'Nairobi', town: 'Westlands', business_type: 'Shopping', branch_ids: ['main'] });
  sqlite.prepare("INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts) VALUES ('biz_r', 'biz_r', 's', 1, 'h', 0, 'vendor', 1, ?, 1, 'r@example.com', 1, 0, ?, ?)").run(profile, now, nowSec);
  sqlite.prepare("INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, 's_r', 'biz_r', ?, 'test', ?, ?)").run(digest, nowSec + 3600, now, now);
  sqlite.prepare("INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES ('biz_r', ?, ?, 'dual', 1)").run(JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [], subscription_tier: 'enterprise', subscription_billing: 'monthly', subscription_paid_until: new Date(Date.now() + 90 * 86_400_000).toISOString() }), now);
  for (const [id, role] of [['st_owner', 'owner'], ['st_hr', 'hr_manager'], ['st_mgr', 'manager']]) {
    sqlite.prepare("INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created) VALUES (?, 'biz_r', ?, ?, 's', 'x', 1, 'active', ?)").run(id, id, role, now);
  }
  const post = async (staffId: string, path: string, body: Record<string, unknown>) => {
    const row = sqlite.prepare('SELECT credentials_version AS cv FROM shop_staff WHERE id = ?').get(staffId) as { cv: number | null };
    const staffToken = await signStaffToken(digest, { sid: staffId, uid: 'biz_r', exp: nowSec + 3600, cv: row.cv ?? 1 });
    const res = await workerApp.fetch(new Request(`https://roles.test${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'maze-web', Authorization: 'Bearer tok_r', 'x-staff-token': staffToken },
      body: JSON.stringify(body),
    }), env);
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };

  // Owner gives a new role; it is kept, not turned into cashier.
  const made = await post('st_owner', '/api/business/staff/save', { id: 'st_new', name: 'New', role: 'procurement' });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal((sqlite.prepare("SELECT role FROM shop_staff WHERE id = 'st_new'").get() as { role: string }).role, 'procurement');

  // ERP → More → Staff links to the existing HR row without replacing employee details.
  sqlite.prepare(
    `INSERT INTO hr_employees (
      id, business_id, branch_id, employee_code, full_name, department, job_title,
      employment_type, payment_method, hire_date, status, verification_status,
      created_by, created_at, updated_at
    ) VALUES ('emp_hr_only', 'biz_r', 'main', 'EMP-HR-001', 'Amina HR', 'Finance', 'Payroll Officer',
      'CONTRACT', 'BANK', '2025-04-01', 'ACTIVE', 'VERIFIED', 'st_owner', ?, ?)`
  ).run(now, now);
  const reverseLinked = await post('st_owner', '/api/business/staff/save', {
    hr_employee_id: 'emp_hr_only', name: 'Amina HR', role: 'accountant',
  });
  assert.equal(reverseLinked.status, 200, JSON.stringify(reverseLinked.json));
  const linkedHr = sqlite.prepare(
    "SELECT id, staff_id, employee_code, full_name, department, job_title, employment_type, payment_method, hire_date, verification_status FROM hr_employees WHERE id = 'emp_hr_only'"
  ).get() as {
    id: string; staff_id: string; employee_code: string; full_name: string; department: string;
    job_title: string; employment_type: string; payment_method: string; hire_date: string; verification_status: string;
  };
  assert.ok(linkedHr.staff_id);
  assert.equal(linkedHr.id, 'emp_hr_only');
  assert.equal(linkedHr.employee_code, 'EMP-HR-001');
  assert.equal(linkedHr.full_name, 'Amina HR');
  assert.equal(linkedHr.department, 'Finance');
  assert.equal(linkedHr.job_title, 'Payroll Officer');
  assert.equal(linkedHr.employment_type, 'CONTRACT');
  assert.equal(linkedHr.payment_method, 'BANK');
  assert.equal(linkedHr.hire_date, '2025-04-01');
  assert.equal(linkedHr.verification_status, 'VERIFIED');
  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) AS count FROM hr_employees WHERE business_id = 'biz_r' AND staff_id = ?").get(linkedHr.staff_id) as { count: number }).count,
    1,
    'linking must not create a second ERP employee row'
  );
  assert.equal(
    (sqlite.prepare('SELECT company_id FROM shop_staff WHERE id = ? AND shop_uid = ?').get(linkedHr.staff_id, 'biz_r') as { company_id: string | null }).company_id,
    null,
    'staff account creation must not issue sign-in details'
  );
  const duplicateReverseLink = await post('st_owner', '/api/business/staff/save', {
    hr_employee_id: 'emp_hr_only', name: 'Amina HR', role: 'accountant',
  });
  assert.equal(duplicateReverseLink.status, 409, JSON.stringify(duplicateReverseLink.json));
  const unauthorizedReverseLink = await post('st_mgr', '/api/business/staff/save', {
    hr_employee_id: 'emp_hr_only', name: 'Amina HR', role: 'accountant',
  });
  assert.equal(unauthorizedReverseLink.status, 403, JSON.stringify(unauthorizedReverseLink.json));

  // More → Staff provisions exactly one ERP employee and subsequent edits sync only shared fields.
  const firstHr = sqlite.prepare(
    "SELECT id, employee_code, full_name FROM hr_employees WHERE business_id = 'biz_r' AND staff_id = 'st_new'"
  ).get() as { id: string; employee_code: string; full_name: string };
  assert.ok(firstHr.id);
  assert.match(firstHr.employee_code, /^EMP-[A-F0-9]{16}$/);
  assert.equal(firstHr.full_name, 'New');
  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) AS count FROM hr_employees WHERE business_id = 'biz_r' AND staff_id = 'st_new'").get() as { count: number }).count,
    1
  );
  sqlite.prepare("UPDATE hr_employees SET department = 'Finance', job_title = 'Accountant', status = 'SUSPENDED' WHERE id = ?").run(firstHr.id);
  const updatedStaff = await post('st_owner', '/api/business/staff/save', {
    id: 'st_new', name: 'New Updated', role: 'procurement',
  });
  assert.equal(updatedStaff.status, 200, JSON.stringify(updatedStaff.json));
  const syncedHr = sqlite.prepare('SELECT id, full_name, department, job_title, status FROM hr_employees WHERE id = ?')
    .get(firstHr.id) as { id: string; full_name: string; department: string; job_title: string; status: string };
  assert.equal(syncedHr.full_name, 'New Updated');
  assert.equal(syncedHr.department, 'Finance');
  assert.equal(syncedHr.job_title, 'Accountant');
  assert.equal(syncedHr.status, 'SUSPENDED', 'Staff edits must not override an HR suspension.');

  // Deactivating staff suspends, but does not delete, the linked HR identity.
  const deactivated = await post('st_owner', '/api/business/staff/save', {
    id: 'st_new', name: 'New Updated', role: 'procurement', active: false,
  });
  assert.equal(deactivated.status, 200, JSON.stringify(deactivated.json));
  assert.equal(
    (sqlite.prepare('SELECT status FROM hr_employees WHERE id = ?').get(firstHr.id) as { status: string }).status,
    'SUSPENDED'
  );
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS count FROM hr_employees WHERE id = ?").get(firstHr.id) as { count: number }).count, 1);
  assert.equal((await post('st_owner', '/api/business/staff/save', { name: 'X', role: 'wizard' })).status, 400);

  // HR manages people below the owner only.
  const sup = await post('st_hr', '/api/business/staff/save', { id: 'st_sup', name: 'Sup', role: 'supervisor' });
  assert.equal(sup.status, 200, JSON.stringify(sup.json));
  assert.equal((await post('st_hr', '/api/business/staff/save', { id: 'st_owner', name: 'Me', role: 'cashier' })).status, 403);
  assert.equal((await post('st_hr', '/api/business/staff/credentials', { staff_id: 'st_owner' })).status, 403);
  assert.equal((await post('st_hr', '/api/business/staff/save', { name: 'IT Admin', role: 'it_admin' })).status, 403);
  assert.equal((await post('st_mgr', '/api/business/staff/credentials', { staff_id: 'st_hr' })).status, 403);
  assert.equal((await post('st_mgr', '/api/business/staff/save', { id: 'st_hr', name: 'Demoted', role: 'cashier' })).status, 403);

  // The hierarchy backfill records the real job title, not 'cashier'.
  assert.equal((sqlite.prepare("SELECT role_id FROM role_assignments WHERE id = 'ra_staff_st_hr'").get() as { role_id: string }).role_id, 'hr_manager');

  // Legacy generic managers cannot create employees, assign roles or issue credentials; only owner and HR can.
  assert.equal((await post('st_mgr', '/api/business/staff/save', { name: 'New cashier', role: 'cashier' })).status, 403);
  assert.equal((await post('st_mgr', '/api/business/staff/credentials', { staff_id: 'st_hr' })).status, 403);

  // A new operational role cannot manage staff.
  assert.equal((await post('st_new', '/api/business/staff/save', { name: 'Y', role: 'cashier' })).status, 403);
});
