import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: hash('maze-task-04b-22-salon-catalog-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, id: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: id,
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'retail_duka',
    branch_ids: ['branch_a', 'branch_b'],
  });
  sqlite.prepare(`INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(id, id, profile, `${id}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, 'test', ?, ?)`).run(hash(token), `session_${id}`, id, nowSec + 3600, now, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(`org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`).run(`entity_${id}`, `org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`).run(id, id, `org_${id}`, `entity_${id}`, id, now, now);
  for (const [i, branch] of ['branch_a', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(id, branch, `entity_${id}`, branch, branch, i === 0 ? 1 : 0, now, now);
  }
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'tables', 1)`).run(id, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now);
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string) {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a' WHERE id = ? AND business_id = ?").run(`ra_${businessId}_${staffId}`, businessId);
}

async function call(env: TestEnv, token: string, method: string, path: string, body?: Record<string, unknown>, staffId?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-22.test${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('salon bootstrap and catalog links remain isolated to the authorized branch', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_salon_scope', 'token_salon_scope');
    const createServiceA = await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/services', {
      id: 'salon_service_a',
      branch_id: 'branch_a',
      name: 'Branch A service',
      consumables: [{ material_sku_id: 'sku_branch_a', material_sku_code: 'A', material_sku_name: 'A material', qty_per_service_milli: 1000 }],
      idempotency_key: 'same-service-key',
    });
    assert.equal(createServiceA.status, 201);
    const createServiceB = await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/services', {
      id: 'salon_service_b',
      branch_id: 'branch_b',
      name: 'Branch B service',
      consumables: [{ material_sku_id: 'sku_branch_b', material_sku_code: 'B', material_sku_name: 'B material', qty_per_service_milli: 1000 }],
      idempotency_key: 'same-service-key',
    });
    assert.equal(createServiceB.status, 201);
    assert.equal((createServiceB.json.service as {id:string}).id, 'salon_service_b');

    for (const [branchId, suffix] of [['branch_a', 'a'], ['branch_b', 'b']] as const) {
      assert.equal((await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/staff', {
        id: `salon_staff_${suffix}`, branch_id: branchId, staff_name: `Staff ${suffix}`, idempotency_key: `staff-${suffix}`,
      })).status, 201);
      assert.equal((await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/stations', {
        id: `salon_station_${suffix}`, branch_id: branchId, station_code: `CHAIR-${suffix}`, station_name: `Chair ${suffix}`, idempotency_key: `station-${suffix}`,
      })).status, 201);
      assert.equal((await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/packages', {
        id: `salon_package_${suffix}`, branch_id: branchId, name: `Package ${suffix}`, service_id: `salon_service_${suffix}`, idempotency_key: `package-${suffix}`,
      })).status, 201);
    }

    assert.equal((await call(env, 'token_salon_scope', 'GET', '/api/v2/salon/bootstrap?branch_id=branch_a')).status, 200);
    assert.equal((await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/policies', {
      id: 'salon_policy_branch_b', branch_id: 'branch_b', rule_key: 'DEFAULT_DEPOSIT_BPS', value_int: 1500, idempotency_key: 'policy-b',
    })).status, 201);
    seedBranchManager(sqlite, 'biz_salon_scope', 'staff_salon_branch_a');

    const bootstrap = await call(env, 'token_salon_scope', 'GET', '/api/v2/salon/bootstrap', undefined, 'staff_salon_branch_a');
    assert.equal(bootstrap.status, 200);
    assert.deepEqual((bootstrap.json.services as Array<{id:string}>).map((row) => row.id), ['salon_service_a']);
    const services = bootstrap.json.services as Array<{id:string;consumables:Array<{material_sku_id:string}>}>;
    assert.deepEqual(services[0].consumables.map((row) => row.material_sku_id), ['sku_branch_a']);
    assert.equal((bootstrap.json.policies as Array<{id:string}>).some((row) => row.id === 'salon_policy_branch_b'), false);

    assert.equal((await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/services', {
      id: 'salon_service_b', branch_id: 'branch_a', name: 'Cross-branch overwrite', idempotency_key: 'service-overwrite',
    }, 'staff_salon_branch_a')).status, 403);
    assert.equal((await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/policies', {
      branch_id: '*', rule_key: 'DEFAULT_DEPOSIT_BPS', value_int: 9000, idempotency_key: 'global-policy-denied',
    }, 'staff_salon_branch_a')).status, 403);
    assert.equal((await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/schedules', {
      branch_id: 'branch_a', staff_id: 'salon_staff_b', schedule_date: '2026-12-18', idempotency_key: 'foreign-staff-schedule',
    }, 'staff_salon_branch_a')).status, 404);
    assert.equal((await call(env, 'token_salon_scope', 'POST', '/api/v2/salon/customer-packages', {
      branch_id: 'branch_a', package_id: 'salon_package_b', customer_name: 'Customer', customer_phone: '0700000000', payment_method: 'cash', idempotency_key: 'foreign-package-sale',
    }, 'staff_salon_branch_a')).status, 404);
  } finally {
    sqlite.close();
  }
});


test('salon appointment history and operations enforce the appointment branch', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_salon_appointments', 'token_salon_appointments');
    for (const [branchId, suffix] of [['branch_a', 'a'], ['branch_b', 'b']] as const) {
      assert.equal((await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/services', {
        id: `appt_service_${suffix}`, branch_id: branchId, name: `Appointment service ${suffix}`, price_minor: 1000, idempotency_key: `appt-service-${suffix}`,
      })).status, 201);
      assert.equal((await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/staff', {
        id: `appt_staff_${suffix}`, branch_id: branchId, staff_name: `Appointment staff ${suffix}`, idempotency_key: `appt-staff-${suffix}`,
      })).status, 201);
      assert.equal((await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/packages', {
        id: `appt_package_${suffix}`, branch_id: branchId, name: `Appointment package ${suffix}`, service_id: `appt_service_${suffix}`, price_minor: 0, idempotency_key: `appt-package-${suffix}`,
      })).status, 201);
    }

    const customerPhone = '0712345678';
    const appointmentA = await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/appointments', {
      branch_id: 'branch_a', customer_name: 'Shared Customer', customer_phone: customerPhone,
      staff_id: 'appt_staff_a', service_ids: ['appt_service_a'], appointment_date: '2026-12-18',
      start_time: '09:00', idempotency_key: 'appointment-a',
    });
    assert.equal(appointmentA.status, 201);
    const appointmentB = await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/appointments', {
      branch_id: 'branch_b', customer_name: 'Shared Customer', customer_phone: customerPhone,
      staff_id: 'appt_staff_b', service_ids: ['appt_service_b'], appointment_date: '2026-12-18',
      start_time: '09:00', idempotency_key: 'appointment-b',
    });
    assert.equal(appointmentB.status, 201);
    const appointmentAId = (appointmentA.json.appointment as {id:string}).id;
    const appointmentBId = (appointmentB.json.appointment as {id:string}).id;

    const customerPackageB = await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/customer-packages', {
      branch_id: 'branch_b', package_id: 'appt_package_b', customer_name: 'Shared Customer',
      customer_phone: customerPhone, payment_method: 'cash', idempotency_key: 'customer-package-b',
    });
    assert.equal(customerPackageB.status, 201);
    const customerPackageBId = (customerPackageB.json.customer_package as {id:string}).id;

    seedBranchManager(sqlite, 'biz_salon_appointments', 'staff_salon_appointments_a');
    const history = await call(env, 'token_salon_appointments', 'GET', `/api/v2/salon/customers/history?customer_phone=${customerPhone}`, undefined, 'staff_salon_appointments_a');
    assert.equal(history.status, 200);
    assert.deepEqual((history.json.appointments as Array<{id:string}>).map((row) => row.id), [appointmentAId]);
    assert.equal((history.json.packages as Array<{branch_id:string}>).every((row) => row.branch_id === 'branch_a'), true);

    assert.equal((await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/appointments/reschedule', {
      appointment_id: appointmentBId, appointment_date: '2026-12-19', idempotency_key: 'cross-branch-reschedule',
    }, 'staff_salon_appointments_a')).status, 403);
    assert.equal((await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/appointments/deposit', {
      appointment_id: appointmentBId, amount_minor: 100, payment_method: 'cash', idempotency_key: 'cross-branch-deposit',
    }, 'staff_salon_appointments_a')).status, 403);
    assert.equal((await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/appointments/status', {
      appointment_id: appointmentBId, status: 'CANCELLED', idempotency_key: 'cross-branch-status',
    }, 'staff_salon_appointments_a')).status, 403);
    assert.equal((await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/appointments/complete', {
      appointment_id: appointmentBId, payment_method: 'cash', idempotency_key: 'cross-branch-complete',
    }, 'staff_salon_appointments_a')).status, 403);

    assert.equal((await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/appointments', {
      branch_id: 'branch_a', customer_name: 'Wrong staff', staff_id: 'appt_staff_b',
      service_ids: ['appt_service_a'], appointment_date: '2026-12-18', start_time: '11:00',
      idempotency_key: 'foreign-staff-booking',
    }, 'staff_salon_appointments_a')).status, 404);

    assert.equal((await call(env, 'token_salon_appointments', 'POST', '/api/v2/salon/appointments/complete', {
      appointment_id: appointmentAId, customer_package_id: customerPackageBId,
      payment_method: 'cash', idempotency_key: 'foreign-package-redemption',
    }, 'staff_salon_appointments_a')).status, 404);
  } finally {
    sqlite.close();
  }
});
