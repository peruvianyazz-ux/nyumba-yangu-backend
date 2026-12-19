import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { CANONICAL_PERMISSION_KEYS } from '../src/shared/orgRbac/permissions.ts';
import { authorizeRoute, requireBusiness } from '../worker/modules/_shared/guards.ts';
import { signStaffToken } from '../worker/modules/_shared/staffToken.ts';
import {
  ROUTE_POLICIES,
  normalizeRoutePolicyKey,
  type RoutePolicy,
} from '../worker/modules/_shared/routePolicies.ts';
import { createModuleRouter, getModuleRouter, mountModules } from '../worker/modules/registry.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...(bound as never[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite
        .prepare(sql)
        .run(...((Array.isArray(bound) ? bound : []) as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> =
        [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite
              .prepare(st.sql)
              .all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as {
              changes?: number;
            };
            results.push({ success: true, meta: { changes: Number(info?.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
    JWT_SECRET: 'test-04a4a-jwt-secret',
    R2_SIGNING_SECRET: 'test-04a4a-r2-secret',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedAccount(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    role?: 'vendor' | 'consumer';
    isAdmin?: boolean;
    branches?: string[];
    expiresOffsetSec?: number;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const branches = opts.branches || ['main', 'br_west', 'br_cbd'];
  const vendorProfile =
    role === 'vendor'
      ? JSON.stringify({
          shop_name: `${opts.username} Shop`,
          county: 'Nairobi',
          town: 'Westlands',
          business_type: 'Retail & Wholesale',
          branch_ids: branches,
        })
      : null;

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', ?, ?, 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      opts.isAdmin ? 1 : 0,
      role,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'task-04a4a', ?, ?)`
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
    sqlite
      .prepare(
        `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
         VALUES (?, ?, ?, 'dual', 1)`
      )
      .run(
        opts.uid,
        JSON.stringify({
          skus: [{ id: `sku_${opts.uid}_1`, name: 'Test Sugar', price: 150, cost: 100, stock: 25 }],
          sales: [],
          restocks: [],
          dispatches: [],
          subscription_tier: 'enterprise',
          subscription_paid_until: new Date(Date.now() + 90 * 86_400_000).toISOString(),
        }),
        nowIso
      );

    sqlite
      .prepare(
        `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(`org_${opts.uid}`, opts.uid, `${opts.username} Org`, nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.username} Ltd`, nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`
      )
      .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, `${opts.username} Shop`, nowIso, nowIso);

    for (let i = 0; i < branches.length; i += 1) {
      const brId = branches[i];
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
    role: 'cashier' | 'manager' | 'accountant' | 'auditor';
    scopeType?: 'business' | 'branch';
    scopeId?: string;
  }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run(opts.staffId, opts.businessId, opts.name, opts.role, nowIso);

  sqlite
    .prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      `ra_${opts.businessId}_${opts.staffId}`,
      opts.businessId,
      opts.staffId,
      opts.staffId,
      opts.role,
      opts.scopeType || 'business',
      opts.scopeId || opts.businessId,
      opts.businessId,
      nowIso,
      nowIso
    );
}

function responseErrorCode(json: Record<string, unknown>): string | undefined {
  const error = json.error;
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

async function callApi(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    token?: string;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
    /** Send x-staff-* headers exactly as given (models a forged, unsigned client). */
    unsignedStaffHeaders?: boolean;
  }
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(opts.headers || {}),
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  // Models the signed token issued only after a successful PIN verification.
  if (opts.token && !opts.unsignedStaffHeaders && headers['x-staff-id'] && !headers['x-staff-token']) {
    const session = await env.DB.prepare('SELECT uid FROM sessions WHERE digest = ? LIMIT 1')
      .bind(sha256Hex(opts.token))
      .first<{ uid: string }>();
    if (session?.uid) {
      headers['x-staff-token'] = await signStaffToken(sha256Hex(opts.token), {
        sid: String(headers['x-staff-id']),
        uid: session.uid,
        exp: Math.floor(Date.now() / 1000) + 600,
      });
    }
  }
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await workerApp.fetch(
    new Request(`https://authz-test.local${opts.path}`, {
      method: opts.method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    }),
    env
  );
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

test('04A-4a: Every registered ModuleRouter route has a valid declared policy and canonical permissions', () => {
  const { env } = createTestEnv();
  const router = getModuleRouter(env);
  const registered = router.listRoutes();
  assert.ok(registered.length >= 900, `Expected full module route list, found ${registered.length}`);

  const canonicalSet = new Set<string>(CANONICAL_PERMISSION_KEYS);
  const missingPolicies: string[] = [];
  const invalidBusinessPermissions: string[] = [];
  const registeredKeys = new Set<string>();

  for (const route of registered) {
    const key = normalizeRoutePolicyKey(route.method, route.path);
    registeredKeys.add(key);
    const policy = Object.prototype.hasOwnProperty.call(ROUTE_POLICIES, key)
      ? ROUTE_POLICIES[key]
      : undefined;
    if (!policy) {
      missingPolicies.push(key);
      continue;
    }
    if (policy.kind === 'business') {
      const perms = [
        ...(policy.permission ? [policy.permission] : []),
        ...(policy.anyPermission || []),
        ...(policy.allPermissions || []),
      ];
      if (perms.length === 0) {
        invalidBusinessPermissions.push(`${key} (no permission declared)`);
      } else {
        for (const p of perms) {
          if (!canonicalSet.has(p)) {
            invalidBusinessPermissions.push(`${key} (non-canonical permission '${p}')`);
          }
        }
      }
    }
  }

  assert.deepEqual(
    missingPolicies,
    [],
    `Routes missing declared policy in ROUTE_POLICIES:\n${missingPolicies.join('\n')}`
  );
  assert.deepEqual(
    invalidBusinessPermissions,
    [],
    `Business routes missing or using invalid permissions:\n${invalidBusinessPermissions.join('\n')}`
  );

  const stalePolicyKeys = Object.keys(ROUTE_POLICIES).filter((k) => !registeredKeys.has(k));
  assert.deepEqual(
    stalePolicyKeys,
    [],
    `Declared policies with no matching registered route:\n${stalePolicyKeys.join('\n')}`
  );
});

test('04A-4a: Missing policy (AUTHZ_POLICY_MISSING) and business route without permission (AUTHZ_PERMISSION_REQUIRED) fail closed with 403', async () => {
  const { sqlite, env } = createTestEnv();
  seedAccount(sqlite, { uid: 'biz_policy', username: 'policy_owner', token: 'tok_policy' });

  // 1. Fresh router with an undeclared route -> 403 AUTHZ_POLICY_MISSING
  const testPolicies: Record<string, RoutePolicy> = {
    'GET /api/v2/no-perm-biz': { kind: 'business', branchScope: 'none' },
  };
  const router = createModuleRouter(testPolicies);
  let handlerExecuted = false;
  router.get('/api/v2/undeclared-endpoint', () => {
    handlerExecuted = true;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  router.get('/api/v2/no-perm-biz', () => {
    handlerExecuted = true;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });

  const missingRes = await router.handle(
    new Request('https://authz-test.local/api/v2/undeclared-endpoint', {
      headers: { Authorization: 'Bearer tok_policy' },
    }),
    env
  );
  assert.ok(missingRes);
  assert.equal(missingRes.status, 403);
  const missingBody = (await missingRes.json()) as { error?: { code?: string } };
  assert.equal(missingBody.error?.code, 'AUTHZ_POLICY_MISSING');
  assert.equal(handlerExecuted, false);

  // 2. Business route declared with NO permission -> 403 AUTHZ_PERMISSION_REQUIRED
  const noPermRes = await router.handle(
    new Request('https://authz-test.local/api/v2/no-perm-biz', {
      headers: { Authorization: 'Bearer tok_policy' },
    }),
    env
  );
  assert.ok(noPermRes);
  assert.equal(noPermRes.status, 403);
  const noPermBody = (await noPermRes.json()) as { error?: { code?: string } };
  assert.equal(noPermBody.error?.code, 'AUTHZ_PERMISSION_REQUIRED');
  assert.equal(handlerExecuted, false);

  // 3. Direct authorizeRoute calls verify the same invariant
  await assert.rejects(
    () =>
      authorizeRoute(
        new Request('https://authz-test.local/api/v2/undeclared-endpoint'),
        env,
        { method: 'GET', path: '/api/v2/undeclared-endpoint' },
        testPolicies
      ),
    (err: unknown) =>
      err instanceof Error &&
      (err as { status?: number; code?: string }).status === 403 &&
      (err as { code?: string }).code === 'AUTHZ_POLICY_MISSING'
  );

  await assert.rejects(
    () =>
      authorizeRoute(
        new Request('https://authz-test.local/api/v2/no-perm-biz', {
          headers: { Authorization: 'Bearer tok_policy' },
        }),
        env,
        { method: 'GET', path: '/api/v2/no-perm-biz' },
        testPolicies
      ),
    (err: unknown) =>
      err instanceof Error &&
      (err as { status?: number; code?: string }).status === 403 &&
      (err as { code?: string }).code === 'AUTHZ_PERMISSION_REQUIRED'
  );

  // 4. Smoke check mounting full router still preserves policies
  const fullTestRouter = createModuleRouter(ROUTE_POLICIES);
  mountModules(fullTestRouter, env);
  assert.ok(fullTestRouter.listRoutes().length >= 900);
});

test('04A-4a: Unauthenticated and expired sessions are rejected (401) across session, business, and platform_admin routes', async () => {
  const { sqlite, env } = createTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_exp_authz',
    username: 'exp_authz',
    token: 'tok_exp_authz',
    expiresOffsetSec: -120,
  });

  // Public route works without auth
  const healthRes = await callApi(env, { method: 'GET', path: '/api/v2/health' });
  assert.equal(healthRes.status, 200);

  const guardedTargets: Array<{ method: 'GET' | 'POST'; path: string }> = [
    { method: 'GET', path: '/api/v2/personal-finance/workspace' }, // session
    { method: 'GET', path: '/api/v2/ads/campaigns' }, // business
    { method: 'GET', path: '/api/v2/admin/jobs/failed' }, // platform_admin
  ];

  for (const target of guardedTargets) {
    const anon = await callApi(env, target);
    assert.equal(anon.status, 401, `Expected 401 unauthenticated on ${target.method} ${target.path}`);

    const expired = await callApi(env, { ...target, token: 'tok_exp_authz' });
    assert.equal(expired.status, 401, `Expected 401 expired on ${target.method} ${target.path}`);
  }
});

test('04A-4a: Missing permissions, cross-tenant requests, and wrong branch scope are rejected (403) before handler execution', async () => {
  const { sqlite, env } = createTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_owner_a',
    username: 'owner_a',
    token: 'tok_owner_a',
    branches: ['main', 'br_west', 'br_cbd'],
  });
  seedAccount(sqlite, {
    uid: 'biz_owner_b',
    username: 'owner_b',
    token: 'tok_owner_b',
    branches: ['main'],
  });
  seedAccount(sqlite, {
    uid: 'usr_cons_a',
    username: 'consumer_a',
    token: 'tok_cons_a',
    role: 'consumer',
  });
  seedStaff(sqlite, {
    businessId: 'biz_owner_a',
    staffId: 'stf_cash_a',
    name: 'Cashier A',
    role: 'cashier',
  });
  seedStaff(sqlite, {
    businessId: 'biz_owner_a',
    staffId: 'stf_mgr_west_a',
    name: 'West Manager',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });

  // Consumer rejected on business route, allowed on session route
  const consOnBiz = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_cons_a',
  });
  assert.equal(consOnBiz.status, 403);

  const consOnSess = await callApi(env, {
    method: 'GET',
    path: '/api/v2/personal-finance/workspace',
    token: 'tok_cons_a',
  });
  assert.equal(consOnSess.status, 200);

  // Cashier lacks reports.view and branches.manage
  const cashierAds = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_owner_a',
    headers: { 'x-staff-id': 'stf_cash_a' },
  });
  assert.equal(cashierAds.status, 403);

  const cashierProcurementRule = await callApi(env, {
    method: 'POST',
    path: '/api/v2/procurement/rules',
    token: 'tok_owner_a',
    headers: { 'x-staff-id': 'stf_cash_a' },
    idempotencyKey: 'cash_proc_1',
    body: { rule_key: 'MAX_PO', value_int: 1000 },
  });
  assert.equal(cashierProcurementRule.status, 403);

  // Branch-scoped manager denied on other branch and consolidated view; allowed on assigned branch
  const mgrOtherBranch = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_cbd',
    token: 'tok_owner_a',
    headers: { 'x-staff-id': 'stf_mgr_west_a', 'x-staff-role': 'manager' },
  });
  assert.equal(mgrOtherBranch.status, 403);

  const mgrConsolidated = await callApi(env, {
    method: 'GET',
    path: '/api/v2/cash-flow/rules?branch_id=__consolidated__',
    token: 'tok_owner_a',
    headers: { 'x-staff-id': 'stf_mgr_west_a', 'x-staff-role': 'manager' },
  });
  assert.equal(mgrConsolidated.status, 403);

  const mgrAllowedBranch = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_west',
    token: 'tok_owner_a',
    headers: { 'x-staff-id': 'stf_mgr_west_a', 'x-staff-role': 'manager' },
  });
  assert.equal(mgrAllowedBranch.status, 200);

  // Tenant B denied attempting to access Tenant A via query or JSON body
  const crossQuery = await callApi(env, {
    method: 'GET',
    path: '/api/v2/partners?business_id=biz_owner_a',
    token: 'tok_owner_b',
  });
  assert.equal(crossQuery.status, 403);

  const crossBody = await callApi(env, {
    method: 'POST',
    path: '/api/v2/ads/campaigns',
    token: 'tok_owner_b',
    idempotencyKey: 'cross_camp_1',
    body: {
      business_id: 'biz_owner_a',
      name: 'Cross Tenant',
    },
  });
  assert.equal(crossBody.status, 403);
});

test('04A-4a: Platform admin stays separate from business roles and authorized requests succeed across all policy kinds', async () => {
  const { sqlite, env } = createTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_live_ok',
    username: 'live_ok',
    token: 'tok_live_ok',
    branches: ['main', 'br_west'],
  });
  // Platform admin user intentionally has role='consumer' and NO businesses row
  seedAccount(sqlite, {
    uid: 'usr_platform_only',
    username: 'platform_only',
    token: 'tok_platform_only',
    role: 'consumer',
    isAdmin: true,
  });

  // 1. Platform admin succeeds on platform_admin endpoint without a business role or businesses row
  const adminOk = await callApi(env, {
    method: 'GET',
    path: '/api/v2/admin/jobs/failed',
    token: 'tok_platform_only',
  });
  assert.equal(adminOk.status, 200);
  assert.equal(adminOk.json.ok, true);

  // 2. Platform admin attaching tenant staff headers is denied (403)
  const adminStaffHdr = await callApi(env, {
    method: 'GET',
    path: '/api/v2/admin/jobs/failed',
    token: 'tok_platform_only',
    headers: { 'x-staff-token': 'forged_staff_tok' },
  });
  assert.equal(adminStaffHdr.status, 403);

  // 3. Platform-only admin cannot impersonate a tenant or access tenant business routes
  const adminOnBiz = await callApi(env, {
    method: 'GET',
    path: '/api/v2/partners?business_id=biz_live_ok',
    token: 'tok_platform_only',
  });
  assert.equal(adminOnBiz.status, 403);

  // 4. Tenant owner cannot access any platform_admin endpoint
  const tenantAdminTargets: Array<{ method: 'GET' | 'POST'; path: string; body?: Record<string, unknown> }> = [
    { method: 'GET', path: '/api/v2/admin/jobs/failed' },
    { method: 'GET', path: '/api/v2/etims/admin/rejections' },
    { method: 'POST', path: '/api/v2/canonical-catalog/items', body: { canonical_name: 'X' } },
    { method: 'POST', path: '/api/v2/entitlements/suspend', body: { business_id: 'biz_live_ok' } },
    { method: 'POST', path: '/api/v2/admin/entitlements/plans', body: { code: 'pro' } },
  ];
  for (const target of tenantAdminTargets) {
    const res = await callApi(env, {
      ...target,
      token: 'tok_live_ok',
      idempotencyKey: 'adm_forbid_1',
    });
    assert.equal(res.status, 403, `Expected tenant owner blocked from ${target.method} ${target.path}`);
  }

  // 5. Authorized business owner succeeds on business read and branch-scoped write
  const bizRead = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_west',
    token: 'tok_live_ok',
  });
  assert.equal(bizRead.status, 200);
  assert.equal(bizRead.json.branch_id, 'br_west');

  const bizWrite = await callApi(env, {
    method: 'POST',
    path: '/api/v2/ads/campaigns',
    token: 'tok_live_ok',
    idempotencyKey: 'ok_authz_camp_1',
    body: {
      name: 'Authorized Campaign',
      creative_title: 'Authorized Campaign',
      branch_id: 'br_west',
      campaign_type: 'sponsored_product',
      placement_slot: 'sponsored_product_slot',
      pricing_model: 'CPC',
      daily_budget_minor: 10000,
      total_budget_minor: 50000,
      bid_minor: 1000,
    },
  });
  assert.equal(bizWrite.status, 201);
});

test('04A-4b: forged staff roles and role escalation are denied', async () => {
  const { sqlite, env } = createTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_role_guard',
    username: 'role_guard',
    token: 'tok_role_guard',
  });
  seedStaff(sqlite, {
    businessId: 'biz_role_guard',
    staffId: 'stf_cash_guard',
    name: 'Cashier Guard',
    role: 'cashier',
  });

  const forgedWithoutIdentity = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_role_guard',
    headers: { 'x-staff-role': 'owner' },
    unsignedStaffHeaders: true,
  });
  assert.equal(forgedWithoutIdentity.status, 401);
  assert.equal(responseErrorCode(forgedWithoutIdentity.json), 'STAFF_TOKEN_REQUIRED');

  const unsignedStaffId = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_role_guard',
    headers: { 'x-staff-id': 'stf_cash_guard', 'x-staff-role': 'manager' },
    unsignedStaffHeaders: true,
  });
  assert.equal(unsignedStaffId.status, 401);
  assert.equal(responseErrorCode(unsignedStaffId.json), 'STAFF_TOKEN_REQUIRED');

  const escalatedStaffRole = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_role_guard',
    headers: { 'x-staff-id': 'stf_cash_guard', 'x-staff-role': 'manager' },
  });
  // Signed identity is the cashier; the client-asserted manager role header is ignored,
  // so the cashier's database role still lacks reports.view.
  assert.equal(escalatedStaffRole.status, 403);
  assert.equal(responseErrorCode(escalatedStaffRole.json), 'FORBIDDEN');
});

test('04A-4b: deleted staff membership and inactive business are denied despite lingering assignments', async () => {
  const { sqlite, env } = createTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_stale_guard',
    username: 'stale_guard',
    token: 'tok_stale_guard',
  });
  seedStaff(sqlite, {
    businessId: 'biz_stale_guard',
    staffId: 'stf_deleted_guard',
    name: 'Deleted Staff',
    role: 'cashier',
  });

  sqlite.prepare('DELETE FROM shop_staff WHERE shop_uid = ? AND id = ?')
    .run('biz_stale_guard', 'stf_deleted_guard');

  const staleMembership = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_stale_guard',
    headers: { 'x-staff-id': 'stf_deleted_guard' },
  });
  assert.equal(staleMembership.status, 403);
  assert.equal(responseErrorCode(staleMembership.json), 'MEMBERSHIP_REVOKED');

  sqlite.prepare('UPDATE businesses SET status = ? WHERE id = ?')
    .run('SUSPENDED', 'biz_stale_guard');
  const inactiveBusiness = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_stale_guard',
  });
  assert.equal(inactiveBusiness.status, 403);
  assert.equal(responseErrorCode(inactiveBusiness.json), 'BUSINESS_INACTIVE');
});

test('04A-4b: platform admins cannot attach tenant staff headers to business routes', async () => {
  const { sqlite, env } = createTestEnv();
  seedAccount(sqlite, {
    uid: 'usr_platform_staff_guard',
    username: 'platform_staff_guard',
    token: 'tok_platform_staff_guard',
    role: 'consumer',
    isAdmin: true,
  });

  const response = await callApi(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_platform_staff_guard',
    headers: { 'x-staff-id': 'stf_forged', 'x-staff-role': 'owner' },
    unsignedStaffHeaders: true,
  });
  assert.equal(response.status, 403);
  assert.equal(responseErrorCode(response.json), 'ROLE_ESCALATION_DENIED');
});



test('business authorization context is reused only within the same request', async () => {
  const { sqlite, env } = createTestEnv();
  const token = 'request-scoped-business-context-token';
  seedAccount(sqlite, {
    uid: 'biz_request_context',
    username: 'request-context',
    token,
  });

  const originalDb = env.DB;
  let selectCount = 0;
  env.DB = new Proxy(originalDb as object, {
    get(target, property, receiver) {
      if (property === 'prepare') {
        return (sql: string) => {
          if (/^\s*(SELECT|WITH|PRAGMA)\b/i.test(sql)) selectCount += 1;
          return originalDb.prepare(sql);
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as typeof env.DB;

  const makeRequest = () =>
    new Request('https://authz-test.local/api/v2/test-auth-context', {
      headers: { Authorization: `Bearer ${token}` },
    });

  try {
    const request = makeRequest();
    const policies: Record<string, RoutePolicy> = {
      'GET /api/v2/test-auth-context': { kind: 'business', permission: 'reports.view', branchScope: 'none' },
    };
    await authorizeRoute(
      request,
      env,
      {
        method: 'GET',
        path: '/api/v2/test-auth-context',
        url: new URL(request.url),
      },
      policies
    );
    const afterAuthorization = selectCount;
    assert.ok(afterAuthorization > 0);

    await requireBusiness(request, env);
    assert.equal(
      selectCount,
      afterAuthorization,
      'the handler must reuse the context already resolved by authorizeRoute'
    );

    await requireBusiness(makeRequest(), env);
    assert.ok(
      selectCount > afterAuthorization,
      'a distinct Request must perform fresh session, staff, tenant and branch checks'
    );

    const standaloneRequest = makeRequest();
    await requireBusiness(standaloneRequest, env);
    const afterStandaloneFirstCall = selectCount;
    await requireBusiness(standaloneRequest, env);
    assert.ok(
      selectCount > afterStandaloneFirstCall,
      'standalone handler calls outside authorizeRoute retain fresh-check behavior'
    );

    sqlite
      .prepare('UPDATE sessions SET expires = 0 WHERE uid = ?')
      .run('biz_request_context');
    await assert.rejects(
      requireBusiness(makeRequest(), env),
      (err: unknown) =>
        err instanceof Error &&
        'code' in err &&
        (err as { status?: unknown }).status === 401
    );
  } finally {
    sqlite.close();
  }
});
