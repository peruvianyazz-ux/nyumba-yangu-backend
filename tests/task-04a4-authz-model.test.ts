import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { authorizeRoute } from '../worker/modules/_shared/guards.ts';
import { signStaffToken } from '../worker/modules/_shared/staffToken.ts';
import { createModuleRouter, getModuleRouter } from '../worker/modules/registry.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createEnv(extra: Record<string, string> = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: 'test-04a4-jwt-secret',
    R2_SIGNING_SECRET: 'test-04a4-r2-secret',
    ...extra,
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedAccount(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    role?: 'vendor' | 'consumer' | 'admin';
    isAdmin?: boolean;
    approved?: number;
    pending?: number;
    branches?: string[];
    expiresOffsetSec?: number;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const branchIds = opts.branches || ['main', 'br_west', 'br_cbd'];
  const shopName = `${opts.username} Shop`;
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const vendorProfile =
    role === 'vendor'
      ? JSON.stringify({
          shop_name: shopName,
          county: 'Nairobi',
          town: 'Westlands',
          business_type: 'Retail & Wholesale',
          tax_regime: 'vat_registered',
          branch_ids: branchIds,
        })
      : null;

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', ?, ?, 1, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      opts.isAdmin ? 1 : 0,
      role,
      vendorProfile,
      opts.approved ?? 1,
      `${opts.uid}@example.com`,
      opts.pending ?? 0,
      nowIso,
      nowSec
    );

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, '04a4-test', ?, ?)`
    )
    .run(
      sha256Hex(opts.token),
      `sess_${opts.uid}`,
      opts.uid,
      nowSec + (opts.expiresOffsetSec ?? 86_400),
      nowIso,
      nowIso
    );

  if (role === 'vendor') {
    const statePayload = JSON.stringify({
      skus: [{ id: `sku_${opts.uid}_1`, name: 'Sugar 1kg', price: 200, cost: 150, stock: 50 }],
      sales: [],
      restocks: [],
      dispatches: [],
      subscription_tier: 'enterprise',
      subscription_billing: 'monthly',
      subscription_paid_until: paidUntil,
    });
    sqlite
      .prepare(
        `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
         VALUES (?, ?, ?, 'dual', 1)`
      )
      .run(opts.uid, statePayload, nowIso);

    sqlite
      .prepare(
        `INSERT INTO organisations (id, owner_uid, name, status, created_at, updated_at)
         VALUES (?, ?, ?, 'ACTIVE', ?, ?)`
      )
      .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`
      )
      .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

    for (let i = 0; i < branchIds.length; i += 1) {
      const brId = branchIds[i];
      sqlite
        .prepare(
          `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          opts.uid,
          brId,
          `ent_${opts.uid}`,
          brId.toUpperCase(),
          `Branch ${brId}`,
          i === 0 ? 1 : 0,
          nowIso,
          nowIso
        );
    }
  }
}

function seedStaff(
  sqlite: DatabaseSync,
  opts: {
    businessId: string;
    staffId: string;
    name: string;
    role: string;
    scopeType?: 'business' | 'branch';
    scopeId?: string;
    active?: boolean;
    status?: string;
    assignmentActive?: boolean;
  }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', ?, ?, ?)`
    )
    .run(
      opts.staffId,
      opts.businessId,
      opts.name,
      opts.role,
      opts.active === false ? 0 : 1,
      opts.status || (opts.active === false ? 'inactive' : 'active'),
      nowIso
    );

  sqlite
    .prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      `ra_${opts.businessId}_${opts.staffId}`,
      opts.businessId,
      opts.staffId,
      opts.staffId,
      opts.role,
      opts.scopeType || 'business',
      opts.scopeId || opts.businessId,
      opts.assignmentActive === false ? 0 : 1,
      opts.businessId,
      nowIso,
      nowIso
    );
}

async function apiReq(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    path: string;
    token?: string;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(opts.headers || {}),
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const req = new Request(`https://authz-04a4.test${opts.path}`, {
    method: opts.method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return {
    status: res.status,
    json,
    code:
      ((json.error as { code?: string } | undefined)?.code ??
        (json.code as string | undefined)) || '',
  };
}

function makeStaffToken(ownerToken: string, businessId: string, staffId: string) {
  return signStaffToken(sha256Hex(ownerToken), {
    sid: staffId,
    uid: businessId,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
}

test('Task 04A-4: default deny on undeclared module route and 100% route policy coverage', async () => {
  const { sqlite, env } = createEnv();
  seedAccount(sqlite, {
    uid: 'admin_u',
    username: 'platadmin',
    token: 'tok-admin',
    role: 'admin',
    isAdmin: true,
  });
  seedAccount(sqlite, {
    uid: 'biz_u',
    username: 'owneru',
    token: 'tok-owner',
    role: 'vendor',
  });

  // 1. Every mounted route on ModuleRouter must declare a valid policy.
  const mainRouter = getModuleRouter(env);
  const routes = mainRouter.getRegisteredRoutes();
  assert.ok(routes.length >= 900, `Expected full module route catalog, got ${routes.length}`);
  for (const r of routes) {
    assert.ok(r.policy && r.policy.access, `Route missing declared policy: ${r.method} ${r.path}`);
    if (r.policy.access === 'business' || r.policy.access === 'business_or_platform_admin') {
      const hasPerm = Boolean(r.policy.permission || (r.policy.permissionsAny && r.policy.permissionsAny.length > 0));
      assert.equal(hasPerm, true, `Business route missing required permission: ${r.method} ${r.path}`);
    }
  }

  // 2. An isolated ModuleRouter route with NO declared policy fails closed (403 AUTHZ_POLICY_MISSING) and never runs handler.
  let handlerInvoked = false;
  const router = createModuleRouter();
  router.get('/api/v2/test/undeclared-secret', () => {
    handlerInvoked = true;
    return Response.json({ ok: true });
  });

  const adminRes = await router.handle(
    new Request('https://authz-04a4.test/api/v2/test/undeclared-secret', {
      headers: { Authorization: 'Bearer tok-admin' },
    }),
    env
  );
  assert.ok(adminRes);
  assert.equal(adminRes.status, 403);
  const adminBody = (await adminRes.json()) as { error?: { code?: string }; code?: string };
  assert.equal(adminBody.error?.code ?? adminBody.code, 'AUTHZ_POLICY_MISSING');
  assert.equal(handlerInvoked, false);

  // 3. Direct authorizeRoute default deny for missing policy or business policy missing permission.
  await assert.rejects(
    () =>
      authorizeRoute(
        new Request('https://authz-04a4.test/api/v2/anything', {
          headers: { Authorization: 'Bearer tok-owner' },
        }),
        env,
        undefined
      ),
    (err: { status?: number; code?: string }) =>
      err.status === 403 && err.code === 'AUTHZ_POLICY_MISSING'
  );

  await assert.rejects(
    () =>
      authorizeRoute(
        new Request('https://authz-04a4.test/api/v2/anything', {
          headers: { Authorization: 'Bearer tok-owner' },
        }),
        env,
        { access: 'business' }
      ),
    (err: { status?: number; code?: string }) =>
      err.status === 403 && err.code === 'AUTHZ_PERMISSION_REQUIRED'
  );
});

test('Task 04A-4: unauthenticated and pending/expired sessions fail closed across routes', async () => {
  const { sqlite, env } = createEnv();
  seedAccount(sqlite, {
    uid: 'biz_exp',
    username: 'bizexp',
    token: 'tok-expired',
    role: 'vendor',
    expiresOffsetSec: -60,
  });
  seedAccount(sqlite, {
    uid: 'biz_pend',
    username: 'bizpend',
    token: 'tok-pending',
    role: 'vendor',
    approved: 0,
    pending: 1,
  });

  for (const [label, token] of [
    ['missing', undefined],
    ['forged', 'not-a-real-session-token'],
    ['expired', 'tok-expired'],
    ['pending', 'tok-pending'],
  ] as const) {
    const modRes = await apiReq(env, {
      method: 'GET',
      path: '/api/v2/ads/rules',
      token,
    });
    assert.equal(modRes.status, 401, `${label} token must return 401 on module route`);

    const legacyRes = await apiReq(env, {
      method: 'GET',
      path: '/api/business/staff',
      token,
    });
    assert.equal(legacyRes.status, 401, `${label} token must return 401 on legacy route`);
  }
});

test('Task 04A-4: missing permissions, forged roles, and role escalation are denied', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(sqlite, {
    uid: 'biz_perm',
    username: 'bizperm',
    token: 'tok-owner',
    role: 'vendor',
  });
  seedAccount(sqlite, {
    uid: 'cons_u',
    username: 'consumer1',
    token: 'tok-consumer',
    role: 'consumer',
  });
  seedStaff(sqlite, {
    businessId: 'biz_perm',
    staffId: 'stf_cashier',
    name: 'Cashier Grace',
    role: 'cashier',
    scopeType: 'branch',
    scopeId: 'br_west',
  });
  seedStaff(sqlite, {
    businessId: 'biz_perm',
    staffId: 'stf_auditor',
    name: 'Auditor Sam',
    role: 'auditor',
    scopeType: 'business',
    scopeId: 'biz_perm',
  });
  seedStaff(sqlite, {
    businessId: 'biz_perm',
    staffId: 'stf_forged_admin',
    name: 'Forged Admin',
    role: 'admin',
    scopeType: 'business',
    scopeId: 'biz_perm',
  });

  const cashierToken = await makeStaffToken('tok-owner', 'biz_perm', 'stf_cashier');
  const auditorToken = await makeStaffToken('tok-owner', 'biz_perm', 'stf_auditor');

  // Consumer on business route -> 403
  const consumerBiz = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/accounting/coa/templates',
    token: 'tok-consumer',
  });
  assert.equal(consumerBiz.status, 403);

  // Cashier missing reports.view on newly guarded /api/v2/accounting/coa/templates -> 403
  const cashierCoa = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/accounting/coa/templates',
    token: 'tok-owner',
    headers: { 'x-staff-token': cashierToken },
  });
  assert.equal(cashierCoa.status, 403);

  // Cashier missing staff.manage on RBAC roles -> 403
  const cashierRbac = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/business/rbac/roles',
    token: 'tok-owner',
    headers: { 'x-staff-token': cashierToken },
  });
  assert.equal(cashierRbac.status, 403);

  // Auditor missing branches.manage mutation permission -> 403
  const auditorMutate = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/ads/rules',
    token: 'tok-owner',
    headers: { 'x-staff-token': auditorToken },
    body: {
      branch_id: 'br_west',
      rule_name: 'Promo',
      channel: 'in_app',
      min_margin_pct: 5,
      auto_pause_low_stock: true,
    },
  });
  assert.equal(auditorMutate.status, 403);

  // Forged staff token -> 401 STAFF_TOKEN_INVALID
  const forgedTokenRes = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_west',
    token: 'tok-owner',
    headers: { 'x-staff-token': 'stf1.forged.invalidsig' },
  });
  assert.equal(forgedTokenRes.status, 401);
  assert.equal(forgedTokenRes.code, 'STAFF_TOKEN_INVALID');

  // Mismatched x-staff-id vs token -> 403 STAFF_IDENTITY_MISMATCH
  const mismatchIdRes = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_west',
    token: 'tok-owner',
    headers: {
      'x-staff-token': cashierToken,
      'x-staff-id': 'stf_auditor',
    },
  });
  assert.equal(mismatchIdRes.status, 403);
  assert.equal(mismatchIdRes.code, 'STAFF_IDENTITY_MISMATCH');

  // Forged x-staff-role (invalid / admin) without token in compat mode -> 403
  const compatEnv = createEnv();
  seedAccount(compatEnv.sqlite, {
    uid: 'biz_compat',
    username: 'bizcompat',
    token: 'tok-compat',
    role: 'vendor',
  });
  seedStaff(compatEnv.sqlite, {
    businessId: 'biz_compat',
    staffId: 'stf_c1',
    name: 'Cashier Compat',
    role: 'cashier',
    scopeType: 'branch',
    scopeId: 'br_west',
  });

  const forgedRoleHeader = await apiReq(compatEnv.env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_west',
    token: 'tok-compat',
    headers: { 'x-staff-id': 'stf_c1', 'x-staff-role': 'admin' },
  });
  assert.equal(forgedRoleHeader.status, 403);

  // Role escalation: cashier header claiming manager/owner in compat mode -> 403 ROLE_ESCALATION_DENIED
  const escalateHeader = await apiReq(compatEnv.env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_west',
    token: 'tok-compat',
    headers: { 'x-staff-id': 'stf_c1', 'x-staff-role': 'manager' },
  });
  assert.equal(escalateHeader.status, 403);
  assert.equal(escalateHeader.code, 'ROLE_ESCALATION_DENIED');

  // Forged 'admin' role stored inside tenant staff/role_assignments -> 403
  const forgedAdminInDbToken = await makeStaffToken('tok-owner', 'biz_perm', 'stf_forged_admin');
  const forgedDbRoleRes = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok-owner',
    headers: { 'x-staff-token': forgedAdminInDbToken },
  });
  assert.equal(forgedDbRoleRes.status, 403);

  // Role escalation via RBAC assignment API trying to assign 'admin' inside tenant -> 403
  const assignAdminRes = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/business/rbac/assignments',
    token: 'tok-owner',
    body: {
      subject_uid: 'stf_cashier',
      staff_id: 'stf_cashier',
      role_id: 'admin',
      scope_type: 'business',
      scope_id: 'biz_perm',
    },
  });
  assert.equal(assignAdminRes.status, 403);
});

test('Task 04A-4: revoked and stale memberships lose access immediately', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(sqlite, {
    uid: 'biz_rev',
    username: 'bizrev',
    token: 'tok-owner',
    role: 'vendor',
  });
  seedAccount(sqlite, {
    uid: 'hh_user',
    username: 'hhuser',
    token: 'tok-hh',
    role: 'consumer',
  });

  seedStaff(sqlite, {
    businessId: 'biz_rev',
    staffId: 'stf_inactive',
    name: 'Inactive Staff',
    role: 'manager',
    active: false,
    status: 'revoked',
  });
  seedStaff(sqlite, {
    businessId: 'biz_rev',
    staffId: 'stf_stale_deleted',
    name: 'Deleted Staff',
    role: 'manager',
  });
  // Delete shop_staff row while leaving active role_assignments row intact (stale membership)
  sqlite.prepare('DELETE FROM shop_staff WHERE shop_uid = ? AND id = ?').run('biz_rev', 'stf_stale_deleted');

  seedStaff(sqlite, {
    businessId: 'biz_rev',
    staffId: 'stf_revoked_ra',
    name: 'Revoked Assignment',
    role: 'manager',
    assignmentActive: false,
  });

  for (const staffId of ['stf_inactive', 'stf_stale_deleted', 'stf_revoked_ra']) {
    const stfToken = await makeStaffToken('tok-owner', 'biz_rev', staffId);
    const res = await apiReq(env, {
      method: 'GET',
      path: '/api/v2/ads/rules?branch_id=main',
      token: 'tok-owner',
      headers: { 'x-staff-token': stfToken },
    });
    assert.equal(res.status, 403, `${staffId} must be denied`);
    assert.equal(res.code, 'MEMBERSHIP_REVOKED', `${staffId} must return MEMBERSHIP_REVOKED`);
  }

  // Revoked personal-finance / planner default household membership -> 403 MEMBERSHIP_REVOKED
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO pf_households (id, name, owner_uid, created_at, updated_at)
       VALUES ('hh_1', 'Revoked Household', 'other_owner', ?, ?)`
    )
    .run(nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO pf_household_members (household_id, uid, role, active, created_at)
       VALUES ('hh_1', 'hh_user', 'editor', 0, ?)`
    )
    .run(nowIso);
  const pfRes = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/personal-finance/workspace',
    token: 'tok-hh',
  });
  assert.equal(pfRes.status, 403);
  assert.equal(pfRes.code, 'MEMBERSHIP_REVOKED');

  // Suspended / revoked organisation or business -> 403 BUSINESS_INACTIVE
  sqlite.prepare(`UPDATE organisations SET status = 'SUSPENDED' WHERE id = ?`).run('org_biz_rev');
  const orgSuspended = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok-owner',
  });
  assert.equal(orgSuspended.status, 403);
  assert.equal(orgSuspended.code, 'BUSINESS_INACTIVE');

  sqlite.prepare(`UPDATE organisations SET status = 'ACTIVE' WHERE id = ?`).run('org_biz_rev');
  sqlite.prepare(`UPDATE businesses SET status = 'REVOKED' WHERE id = ?`).run('biz_rev');
  const bizRevoked = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok-owner',
  });
  assert.equal(bizRevoked.status, 403);
  assert.equal(bizRevoked.code, 'BUSINESS_INACTIVE');
});

test('Task 04A-4: platform vs tenant privilege separation and branch/tenant boundaries', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(sqlite, {
    uid: 'plat_only',
    username: 'platonly',
    token: 'tok-plat',
    role: 'admin',
    isAdmin: true,
  });
  seedAccount(sqlite, {
    uid: 'biz_a',
    username: 'biza',
    token: 'tok-biza',
    role: 'vendor',
  });
  seedAccount(sqlite, {
    uid: 'biz_b',
    username: 'bizb',
    token: 'tok-bizb',
    role: 'vendor',
  });
  seedStaff(sqlite, {
    businessId: 'biz_a',
    staffId: 'stf_mgr_west',
    name: 'West Manager',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });

  // 1. Platform-only admin cannot enter tenant business routes (module or legacy)
  for (const path of [
    '/api/v2/ads/rules',
    '/api/v2/accounting/coa/details',
    '/api/business/state',
    '/api/business/staff',
  ]) {
    const res = await apiReq(env, { method: 'GET', path, token: 'tok-plat' });
    assert.equal(res.status, 403, `Platform-only admin must be denied on ${path}`);
  }
  const platLock = await apiReq(env, {
    method: 'POST',
    path: '/api/business/staff/lock-to',
    token: 'tok-plat',
    body: { staff_id: 'x' },
  });
  assert.equal(platLock.status, 403);

  // 2. Vendor owner cannot enter platform admin routes
  for (const reqSpec of [
    { method: 'GET' as const, path: '/api/v2/admin/jobs/failed' },
    { method: 'GET' as const, path: '/api/v2/etims/admin/rejections' },
    {
      method: 'POST' as const,
      path: '/api/v2/entitlements/grace',
      body: { business_id: 'biz_b', reason: 'test', grace_days: 3 },
    },
    {
      method: 'POST' as const,
      path: '/api/v2/canonical-catalog/items',
      body: { canonical_name: 'Test Item' },
    },
  ]) {
    const res = await apiReq(env, { ...reqSpec, token: 'tok-biza' });
    assert.equal(res.status, 403, `Vendor owner must be denied on platform route ${reqSpec.path}`);
  }

  // 3. Platform admin cannot act under staff headers/tokens on platform admin routes
  const bogusStaffTok = await makeStaffToken('tok-plat', 'plat_only', 'stf_x');
  for (const path of ['/api/v2/admin/jobs/failed', '/api/v2/etims/admin/rejections']) {
    const res = await apiReq(env, {
      method: 'GET',
      path,
      token: 'tok-plat',
      headers: { 'x-staff-token': bogusStaffTok },
    });
    assert.equal(res.status, 403, `Platform admin with staff token must be denied on ${path}`);
  }

  // 4. Cross-tenant access denied
  const crossBiz = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?business_id=biz_b',
    token: 'tok-biza',
  });
  assert.equal(crossBiz.status, 403);

  // 5. Branch-scoped manager denied on other branch and consolidated/star scope
  const mgrWestToken = await makeStaffToken('tok-biza', 'biz_a', 'stf_mgr_west');
  const wrongBranch = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_cbd',
    token: 'tok-biza',
    headers: { 'x-staff-token': mgrWestToken },
  });
  assert.equal(wrongBranch.status, 403);

  const consolidatedDenied = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/cash-flow/rules?branch_id=__consolidated__',
    token: 'tok-biza',
    headers: { 'x-staff-token': mgrWestToken },
  });
  assert.equal(consolidatedDenied.status, 403);
});

test('Task 04A-4: allowed access succeeds for verified owner, scoped staff, platform admin, session, and public routes', async () => {
  const { sqlite, env } = createEnv({ REQUIRE_STAFF_TOKEN: 'true' });
  seedAccount(sqlite, {
    uid: 'plat_ok',
    username: 'platok',
    token: 'tok-plat',
    role: 'admin',
    isAdmin: true,
  });
  seedAccount(sqlite, {
    uid: 'biz_ok',
    username: 'bizok',
    token: 'tok-owner',
    role: 'vendor',
  });
  seedAccount(sqlite, {
    uid: 'cons_ok',
    username: 'consok',
    token: 'tok-cons',
    role: 'consumer',
  });
  seedStaff(sqlite, {
    businessId: 'biz_ok',
    staffId: 'stf_mgr_west',
    name: 'West Manager',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });

  // Public route
  const health = await apiReq(env, { method: 'GET', path: '/api/v2/health' });
  assert.equal(health.status, 200);

  // Session route for consumer
  const pf = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/personal-finance/workspace',
    token: 'tok-cons',
  });
  assert.equal(pf.status, 200);

  // Business owner allowed
  const ownerCoa = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/accounting/coa/templates',
    token: 'tok-owner',
  });
  assert.equal(ownerCoa.status, 200);

  // Branch-scoped manager via signed token on assigned branch allowed
  const mgrWestToken = await makeStaffToken('tok-owner', 'biz_ok', 'stf_mgr_west');
  const mgrAds = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_west',
    token: 'tok-owner',
    headers: { 'x-staff-token': mgrWestToken },
  });
  assert.equal(mgrAds.status, 200);

  // Platform admin allowed on platform admin routes
  const failedJobs = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/admin/jobs/failed',
    token: 'tok-plat',
  });
  assert.equal(failedJobs.status, 200);

  const platAnalyticsKey = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/analytics/api-keys',
    token: 'tok-plat',
    body: {
      business_id: '*',
      name: 'platform-forecast',
      scopes: ['analytics:read'],
    },
  });
  assert.equal(platAnalyticsKey.status, 201);
});
