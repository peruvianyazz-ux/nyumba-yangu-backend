import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256Hex('maze-task-04b-9-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(
  sqlite: DatabaseSync,
  opts: { uid: string; token: string; branches: string[]; vendorState?: boolean }
): void {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const branchIds = opts.branches;
  const profile = JSON.stringify({
    shop_name: `${opts.uid} Shop`,
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'retail_duka',
    branch_ids: branchIds,
  });

  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(
    opts.uid, opts.uid, profile, `${opts.uid}@example.test`, now, nowSec
  );
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'task-04b-9', ?, ?)`).run(
    sha256Hex(opts.token), `session_${opts.uid}`, opts.uid, nowSec + 3600, now, now
  );
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(`org_${opts.uid}`, opts.uid, `${opts.uid} Org`, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)`).run(
    `entity_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.uid} Legal`, now, now
  );
  sqlite.prepare(`INSERT INTO businesses (
    id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`).run(
    opts.uid, opts.uid, `org_${opts.uid}`, `entity_${opts.uid}`, `${opts.uid} Shop`, now, now
  );
  for (let index = 0; index < branchIds.length; index += 1) {
    const branchId = branchIds[index];
    sqlite.prepare(`INSERT INTO branches (
      business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(
      opts.uid, branchId, `entity_${opts.uid}`, branchId.toUpperCase(),
      `Branch ${branchId}`, index === 0 ? 1 : 0, now, now
    );
  }
  if (opts.vendorState !== false) {
    sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
      VALUES (?, ?, ?, 'tables', 1)`).run(
      opts.uid, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now
    );
  }
}

async function requestJson(
  env: TestEnv,
  opts: {
    token: string;
    method: string;
    path: string;
    body?: Record<string, unknown>;
    staffId?: string;
  }
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (opts.staffId) {
    Object.assign(headers, await signStaffHeaders(env, {
      ...headers,
      'x-staff-id': opts.staffId,
    }));
  }
  const response = await workerApp.fetch(new Request(`https://maze-04b-9.test${opts.path}`, {
    method: opts.method,
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  }), env);
  const raw = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = raw ? JSON.parse(raw) as Record<string, unknown> : {};
  } catch {
    json = { raw };
  }
  return { status: response.status, json };
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string, branchId: string): void {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare(`UPDATE role_assignments
    SET scope_type = 'branch', scope_id = ?
    WHERE id = ? AND business_id = ?`).run(
    branchId, `ra_${businessId}_${staffId}`, businessId
  );
}

function seedDevice(sqlite: DatabaseSync, businessId: string, deviceId: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO devices (
    business_id, device_id, branch_id, label, platform, last_seen, last_sync_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'web', ?, NULL, ?, ?)`).run(
    businessId, deviceId, branchId, `Till ${deviceId}`, now, now, now
  );
}

function seedJob(
  sqlite: DatabaseSync,
  businessId: string,
  jobId: string,
  branchId: string,
  status: 'pending' | 'failed'
): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO jobs (
    id, business_id, branch_id, type, payload, status, attempts, max_attempts,
    next_run_at, idempotency_key, last_error, created_at, updated_at
  ) VALUES (?, ?, ?, 'stock_sync', '{}', ?, 1, 5, ?, ?, NULL, ?, ?)`).run(
    jobId, businessId, branchId, status, now, `idem_${jobId}`, now, now
  );
}

test('04B-9 device list, registration and heartbeat enforce the stored branch scope', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_devices_business';
    seedBusiness(sqlite, { uid: businessId, token: 'authz-devices-token', branches: ['branch_a', 'branch_b'] });
    seedBranchManager(sqlite, businessId, 'authz_manager_devices', 'branch_a');
    seedTestStaff(sqlite, { businessId, staffId: 'authz_it_admin_devices', role: 'it_admin' });
    seedTestStaff(sqlite, { businessId, staffId: 'authz_cashier_sessions', role: 'cashier' });
    seedTestStaff(sqlite, { businessId, staffId: 'authz_accountant_devices', role: 'accountant' });
    seedTestStaff(sqlite, { businessId, staffId: 'authz_auditor_devices', role: 'auditor' });
    sqlite.prepare('UPDATE sessions SET staff_required = 1 WHERE digest = ?').run(sha256Hex('authz-devices-token'));
    seedDevice(sqlite, businessId, 'device_a', 'branch_a');
    seedDevice(sqlite, businessId, 'device_b', 'branch_b');
    sqlite.prepare(
      'UPDATE sessions SET staff_id = ?, staff_role = ?, device_metadata_json = ? WHERE digest = ?'
    ).run(
      'authz_it_admin_devices', 'it_admin',
      JSON.stringify({
        device_id: '123e4567-e89b-42d3-a456-426614174000', device_type: 'Phone',
        device_name: 'Pixel 9', os: 'Android', os_version: '16',
        browser: 'Chrome', browser_version: '131', firmware: '',
      }),
      sha256Hex('authz-devices-token')
    );

    const itAdminList = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/v2/devices', staffId: 'authz_it_admin_devices',
    });
    assert.equal(itAdminList.status, 200, 'IT Admin can view the device inventory');
    const accountantDevices = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/v2/devices', staffId: 'authz_accountant_devices',
    });
    const auditorDevices = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/v2/devices', staffId: 'authz_auditor_devices',
    });
    assert.equal(accountantDevices.status, 403, 'Accountant remains finance-only');
    assert.equal(auditorDevices.status, 403, 'Auditor remains finance-only');
    const itAdminJobs = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/v2/jobs', staffId: 'authz_it_admin_devices',
    });
    assert.equal(itAdminJobs.status, 403, 'IT Admin cannot read broad sync jobs');
    const itAdminRegister = await requestJson(env, {
      token: 'authz-devices-token', method: 'POST', path: '/api/v2/devices/register', staffId: 'authz_it_admin_devices',
      body: { business_id: businessId, branch_id: 'branch_a', device_id: 'it_admin_device' },
    });
    assert.equal(itAdminRegister.status, 200, 'IT Admin can register a device within business scope');

    const syncHealth = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/v2/it-admin/sync-health', staffId: 'authz_it_admin_devices',
    });
    assert.equal(syncHealth.status, 200, 'IT Admin can inspect aggregate sync health');
    assert.ok(Array.isArray(syncHealth.json.queues));

    const sessionNow = Math.floor(Date.now() / 1000);
    const sessionStamp = new Date().toISOString();
    for (const [id, role] of [['owner_session', 'owner'], ['admin_session', 'admin']]) {
      sqlite.prepare(
        'INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen, staff_id, staff_role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(createHash('sha256').update(id).digest('hex'), id, businessId, sessionNow + 3600, 'privileged-device', sessionStamp, sessionStamp, id, role);
    }
    const staffSessions = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/v2/it-admin/staff-sessions', staffId: 'authz_it_admin_devices',
    });
    assert.equal(staffSessions.status, 200);
    const firstSession = (staffSessions.json.sessions as Array<{ device_name: string; browser: string; staff_role: string }>)[0];
    assert.equal(firstSession.device_name, 'Pixel 9');
    assert.equal(firstSession.browser, 'Chrome');
    assert.equal(firstSession.staff_role, 'it_admin');
    const visibleSessionRoles = (staffSessions.json.sessions as Array<{ staff_role: string }>).map((session) => session.staff_role);
    assert.ok(!visibleSessionRoles.includes('owner'), 'owner account sessions are not exposed');
    assert.ok(!visibleSessionRoles.includes('admin'), 'admin account sessions are not exposed');

    sqlite.prepare('UPDATE vendor_states SET payload = ? WHERE uid = ?').run(JSON.stringify({
      etims_config: {}, etims_secrets_enc: 'SECRET_ETIMS', daraja_config: {}, daraja_secrets_enc: 'SECRET_MPESA',
      card_ecr_config: {}, card_secrets_enc: 'SECRET_CARD',
    }), businessId);
    const integrations = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/v2/it-admin/integrations', staffId: 'authz_it_admin_devices',
    });
    assert.equal(integrations.status, 200, 'IT Admin can inspect integration configuration readiness');
    assert.deepEqual(integrations.json.integrations, { etims: 'configured', mpesa: 'configured', card: 'configured' });
    assert.equal(JSON.stringify(integrations.json).includes('SECRET_'), false, 'integration secrets are never returned');

    const revoke = await requestJson(env, {
      token: 'authz-devices-token', method: 'POST', path: '/api/v2/devices/revoke', staffId: 'authz_it_admin_devices',
      body: { business_id: businessId, device_id: 'it_admin_device', reason: 'test revocation' },
    });
    assert.equal(revoke.status, 200, 'IT Admin can revoke a device in its business scope');
    const revokedHeartbeat = await requestJson(env, {
      token: 'authz-devices-token', method: 'POST', path: '/api/v2/devices/heartbeat', staffId: 'authz_it_admin_devices',
      body: { business_id: businessId, device_id: 'it_admin_device' },
    });
    assert.equal(revokedHeartbeat.status, 410, 'revoked devices cannot heartbeat');
    const managerRevoke = await requestJson(env, {
      token: 'authz-devices-token', method: 'POST', path: '/api/v2/devices/revoke', staffId: 'authz_manager_devices',
      body: { business_id: businessId, device_id: 'device_a' },
    });
    assert.equal(managerRevoke.status, 403, 'branch manager cannot revoke devices');

    const beforeRevokeSession = await requestJson(env, {
      token: 'authz-devices-token', method: 'POST', path: '/api/v2/devices/heartbeat', staffId: 'authz_cashier_sessions',
      body: { business_id: businessId, device_id: 'device_a' },
    });
    assert.equal(beforeRevokeSession.status, 200, 'cashier staff token is valid before revocation');
    const revokeSessions = await requestJson(env, {
      token: 'authz-devices-token', method: 'POST', path: '/api/business/staff/sessions/revoke', staffId: 'authz_it_admin_devices',
      body: { staff_id: 'authz_cashier_sessions' },
    });
    assert.equal(revokeSessions.status, 200, 'IT Admin can revoke sessions for eligible staff');
    assert.equal(revokeSessions.json.sessions_revoked, true);
    const afterRevokeSession = await requestJson(env, {
      token: 'authz-devices-token', method: 'POST', path: '/api/v2/devices/heartbeat', staffId: 'authz_cashier_sessions',
      body: { business_id: businessId, device_id: 'device_a' },
    });
    assert.notEqual(afterRevokeSession.status, 200, 'revoked staff tokens are rejected immediately');

    const securityEvents = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/v2/it-admin/security-events', staffId: 'authz_it_admin_devices',
    });
    assert.equal(securityEvents.status, 200, 'IT Admin can view scoped security events');
    const eventTypes = (securityEvents.json.events as Array<{ event_type: string }>).map((event) => event.event_type);
    assert.ok(eventTypes.includes('device.registered'));
    assert.ok(eventTypes.includes('device.revoked'));
    assert.ok(eventTypes.includes('staff.sessions.revoked'));

    const staffList = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/business/staff', staffId: 'authz_it_admin_devices',
    });
    assert.equal(staffList.status, 200);
    assert.ok((staffList.json.staff as Array<{ failed_attempts?: number }>).every((staff) => typeof staff.failed_attempts === 'number'));

    const list = await requestJson(env, {
      token: 'authz-devices-token', method: 'GET', path: '/api/v2/devices', staffId: 'authz_manager_devices',
    });
    assert.equal(list.status, 200);
    const devices = list.json.devices as Array<{ device_id: string; branch_id: string }>;
    assert.ok(devices.some((device) => device.device_id === 'device_a'));
    assert.ok(devices.some((device) => device.device_id === 'it_admin_device'));
    assert.ok(!devices.some((device) => device.device_id === 'device_b'), 'branch manager cannot see branch_b devices');
    assert.ok(devices.every((device) => device.branch_id === 'branch_a'));

    const before = sqlite.prepare('SELECT last_seen, branch_id FROM devices WHERE business_id = ? AND device_id = ?')
      .get(businessId, 'device_b') as { last_seen: string; branch_id: string };
    const heartbeat = await requestJson(env, {
      token: 'authz-devices-token',
      method: 'POST',
      path: '/api/v2/devices/heartbeat',
      staffId: 'authz_manager_devices',
      body: { business_id: businessId, device_id: 'device_b' },
    });
    assert.equal(heartbeat.status, 403);
    assert.deepEqual(
      sqlite.prepare('SELECT last_seen, branch_id FROM devices WHERE business_id = ? AND device_id = ?')
        .get(businessId, 'device_b'),
      before
    );

    const reassignment = await requestJson(env, {
      token: 'authz-devices-token',
      method: 'POST',
      path: '/api/v2/devices/register',
      staffId: 'authz_manager_devices',
      body: { business_id: businessId, branch_id: 'branch_a', device_id: 'device_b' },
    });
    assert.equal(reassignment.status, 403);
    const after = sqlite.prepare('SELECT branch_id FROM devices WHERE business_id = ? AND device_id = ?')
      .get(businessId, 'device_b') as { branch_id: string };
    assert.equal(after.branch_id, 'branch_b');

    const register = await requestJson(env, {
      token: 'authz-devices-token',
      method: 'POST',
      path: '/api/v2/devices/register',
      staffId: 'authz_manager_devices',
      body: { business_id: businessId, branch_id: 'branch_a', device_id: 'device_new' },
    });
    assert.equal(register.status, 200);
    assert.equal((register.json.device as { branch_id: string }).branch_id, 'branch_a');
  } finally {
    sqlite.close();
  }
});

test('04B-9 jobs list, enqueue and retry are scoped to the verified branch', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_jobs_business';
    seedBusiness(sqlite, { uid: businessId, token: 'authz-jobs-token', branches: ['branch_a', 'branch_b'] });
    seedBranchManager(sqlite, businessId, 'authz_manager_jobs', 'branch_a');
    seedJob(sqlite, businessId, 'job_a', 'branch_a', 'failed');
    seedJob(sqlite, businessId, 'job_b', 'branch_b', 'failed');

    const list = await requestJson(env, {
      token: 'authz-jobs-token', method: 'GET', path: '/api/v2/jobs', staffId: 'authz_manager_jobs',
    });
    assert.equal(list.status, 200);
    const jobs = list.json.jobs as Array<{ id: string; branch_id: string }>;
    assert.deepEqual(jobs.map((job) => job.id), ['job_a']);
    assert.equal(jobs[0]?.branch_id, 'branch_a');

    const foreignRetry = await requestJson(env, {
      token: 'authz-jobs-token',
      method: 'POST',
      path: '/api/v2/jobs/job_b/retry',
      staffId: 'authz_manager_jobs',
      body: { business_id: businessId, idempotency_key: 'retry-foreign' },
    });
    assert.equal(foreignRetry.status, 403);
    assert.equal(
      (sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get('job_b') as { status: string }).status,
      'failed'
    );

    const ownRetry = await requestJson(env, {
      token: 'authz-jobs-token',
      method: 'POST',
      path: '/api/v2/jobs/job_a/retry',
      staffId: 'authz_manager_jobs',
      body: { business_id: businessId, idempotency_key: 'retry-own' },
    });
    assert.equal(ownRetry.status, 200);
    assert.equal((ownRetry.json.job as { status: string }).status, 'pending');

    const foreignEnqueue = await requestJson(env, {
      token: 'authz-jobs-token',
      method: 'POST',
      path: '/api/v2/jobs/enqueue',
      staffId: 'authz_manager_jobs',
      body: {
        business_id: businessId, branch_id: 'branch_b', type: 'stock_sync',
        payload: {}, idempotency_key: 'enqueue-foreign',
      },
    });
    assert.equal(foreignEnqueue.status, 403);

    const ownEnqueue = await requestJson(env, {
      token: 'authz-jobs-token',
      method: 'POST',
      path: '/api/v2/jobs/enqueue',
      staffId: 'authz_manager_jobs',
      body: {
        business_id: businessId, branch_id: 'branch_a', type: 'stock_sync',
        payload: {}, idempotency_key: 'enqueue-own',
      },
    });
    assert.equal(ownEnqueue.status, 200);
    assert.equal((ownEnqueue.json.job as { branch_id: string }).branch_id, 'branch_a');
  } finally {
    sqlite.close();
  }
});

test('04B-9 migration cannot target another tenant and business-wide settings require consolidated scope', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const ownerA = 'authz_migration_a';
    const ownerB = 'authz_migration_b';
    seedBusiness(sqlite, { uid: ownerA, token: 'authz-migration-token-a', branches: ['main'] });
    seedBusiness(sqlite, { uid: ownerB, token: 'authz-migration-token-b', branches: ['main'] });

    const foreignBackfill = await requestJson(env, {
      token: 'authz-migration-token-a',
      method: 'POST',
      path: '/api/v2/migration/backfill',
      body: { business_id: ownerB, branch_id: 'main', max_batches: 1 },
    });
    assert.equal(foreignBackfill.status, 403);
    const foreignProgress = sqlite.prepare(
      'SELECT COUNT(*) AS count FROM migration_progress WHERE business_id = ?'
    ).get(ownerB) as { count: number };
    assert.equal(Number(foreignProgress.count), 0);
  } finally {
    sqlite.close();
  }
});

test('04B-9 handler source keeps migration target resolution tenant-bound', () => {
  const source = readFileSync(new URL('../worker/modules/migration/backfill.ts', import.meta.url), 'utf8');
  assert.match(source, /function resolveTargetBusinessId\([\s\S]*?return resolveTenantBusinessId\(ctx, requestedId\);/);
  assert.doesNotMatch(source, /return cleanRequested \|\| null/);
  assert.match(source, /Migration progress is available only in consolidated business scope/);
  assert.match(source, /State mode is a business-wide setting and requires consolidated access/);
});
