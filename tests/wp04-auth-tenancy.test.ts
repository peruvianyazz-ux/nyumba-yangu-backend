import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { evaluatePermission, type PermissionEvaluationContext } from '../src/shared/orgRbac/permissions.ts';
import { createTenantRepository, requireBusiness } from '../worker/modules/_shared/guards.ts';
import { signStaffToken } from '../worker/modules/_shared/staffToken.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}


function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    JWT_SECRET: 'test-wp04-jwt-secret',
    R2_SIGNING_SECRET: 'test-wp04-r2-secret',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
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
       VALUES (?, ?, ?, ?, 'wp04-test', ?, ?)`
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
      skus: [{ id: `sku_${opts.uid}_1`, name: 'Test Maize Flour', price: 200, cost: 150, stock: 50 }],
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
        `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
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
    role: 'cashier' | 'manager' | 'accountant' | 'auditor' | 'owner';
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
  // Test helper models the signed token returned only after successful PIN verification.
  // Tests for unsigned/forged headers use the dedicated 04A-1 endpoint suite.
  if (opts.token && headers['x-staff-id'] && !headers['x-staff-token']) {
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
  const req = new Request(`https://wp04.test${opts.path}`, {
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
  return { status: res.status, json };
}

test('WP04: Unauthenticated and expired sessions are rejected across protected routes (401)', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_exp',
    username: 'expired_biz',
    token: 'tok_expired',
    expiresOffsetSec: -60,
  });

  const protectedEndpoints: Array<{ method: 'GET' | 'POST'; path: string }> = [
    { method: 'GET', path: '/api/v2/ads/campaigns' },
    { method: 'GET', path: '/api/v2/partners' },
    { method: 'POST', path: '/api/v2/business/push' },
    { method: 'GET', path: '/api/v2/entitlements/me' },
    { method: 'GET', path: '/api/v2/business/org/structure' },
    { method: 'GET', path: '/api/v2/admin/jobs/failed' },
    { method: 'GET', path: '/api/business/staff' },
  ];

  for (const ep of protectedEndpoints) {
    const noAuth = await apiReq(env, { method: ep.method, path: ep.path });
    assert.equal(noAuth.status, 401, `Expected 401 without auth on ${ep.method} ${ep.path}`);

    const badAuth = await apiReq(env, {
      method: ep.method,
      path: ep.path,
      token: 'tok_nonexistent',
    });
    assert.equal(badAuth.status, 401, `Expected 401 with forged token on ${ep.method} ${ep.path}`);

    const expAuth = await apiReq(env, {
      method: ep.method,
      path: ep.path,
      token: 'tok_expired',
    });
    assert.equal(expAuth.status, 401, `Expected 401 with expired token on ${ep.method} ${ep.path}`);
  }
});

test('WP04: Missing permissions are rejected (403) and cannot access ungranted routes', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'biz_perm', username: 'perm_owner', token: 'tok_perm' });
  seedAccount(sqlite, {
    uid: 'usr_consumer',
    username: 'consumer_one',
    token: 'tok_consumer',
    role: 'consumer',
  });
  seedStaff(sqlite, {
    businessId: 'biz_perm',
    staffId: 'stf_cash',
    name: 'Cashier',
    role: 'cashier',
  });
  seedStaff(sqlite, {
    businessId: 'biz_perm',
    staffId: 'stf_aud',
    name: 'Auditor',
    role: 'auditor',
  });

  // Consumer account cannot access vendor business routes
  const consumerRes = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_consumer',
  });
  assert.equal(consumerRes.status, 403);

  // Cashier lacks reports.view and sync.write and branches.manage
  const cashierAds = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_perm',
    headers: { 'x-staff-id': 'stf_cash' },
  });
  assert.equal(cashierAds.status, 403);

  const cashierPartners = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners',
    token: 'tok_perm',
    headers: { 'x-staff-id': 'stf_cash' },
  });
  assert.equal(cashierPartners.status, 403);

  const auditorPush = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/business/push',
    token: 'tok_perm',
    headers: { 'x-staff-id': 'stf_aud' },
    body: { mutations: [] },
  });
  assert.equal(auditorPush.status, 403);

  const cashierStaffSave = await apiReq(env, {
    method: 'POST',
    path: '/api/business/staff/save',
    token: 'tok_perm',
    headers: { 'x-staff-id': 'stf_cash' },
    body: { id: 'stf_new', name: 'Rogue', role: 'manager', pin: '1234' },
  });
  assert.equal(cashierStaffSave.status, 403);

  // Auditor is read-only on legacy/edge mutation endpoints
  const auditorSku = await apiReq(env, {
    method: 'POST',
    path: '/api/business/skus/bulk',
    token: 'tok_perm',
    headers: { 'x-staff-id': 'stf_aud' },
    body: { upserts: [{ id: 'sku_1', name: 'Soap', price: 100 }] },
  });
  assert.equal(auditorSku.status, 403);

  // Custom narrow DB permission check
  const narrowCtx: PermissionEvaluationContext = {
    uid: 'biz_perm',
    business_id: 'biz_perm',
    organisation_id: 'org_biz_perm',
    legal_entity_id: 'ent_biz_perm',
    role: 'cashier',
    is_platform_admin: false,
    branch_ids: ['main'],
    has_branch_registry: true,
    branch_legal_entity_map: { main: 'ent_biz_perm' },
    assignments: [
      {
        id: 'ra_custom',
        business_id: 'biz_perm',
        subject_uid: 'stf_cash',
        subject_type: 'staff',
        staff_id: 'stf_cash',
        role_id: 'custom_pos',
        scope_type: 'branch',
        scope_id: 'main',
        active: true,
        permissions: ['sales.create'],
      },
    ],
  };
  assert.equal(evaluatePermission(narrowCtx, 'sales.create', 'main').allowed, true);
  assert.equal(evaluatePermission(narrowCtx, 'reports.view', 'main').allowed, false);
});

test('WP04: Tenant A cannot access or mutate Tenant B records even with forged IDs or direct-ID lookups', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'biz_a', username: 'tenant_a', token: 'tok_a' });
  seedAccount(sqlite, { uid: 'biz_b', username: 'tenant_b', token: 'tok_b' });

  // Tenant B creates a partner and a campaign
  const partnerB = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/partners',
    token: 'tok_b',
    idempotencyKey: 'pt_b_1',
    body: {
      partner_code: 'BETA_PARTNER',
      name: 'Beta Secret Partner',
      listing_type: 'partner',
      feed_format: 'NONE',
      status: 'ACTIVE',
    },
  });
  assert.equal(partnerB.status, 201);
  const partnerBId = String((partnerB.json.partner as { id: string }).id);

  const campB = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/ads/campaigns',
    token: 'tok_b',
    idempotencyKey: 'camp_b_1',
    body: {
      name: 'Beta Secret Campaign',
      creative_title: 'Beta Secret Campaign',
      campaign_type: 'sponsored_product',
      placement_slot: 'sponsored_product_slot',
      pricing_model: 'CPC',
      daily_budget_minor: 50000,
      total_budget_minor: 200000,
      bid_minor: 1000,
    },
  });
  assert.equal(campB.status, 201);
  const campBId = String((campB.json.campaign as { id: string }).id);

  // Tenant A cannot pass ?business_id=biz_b or body.business_id='biz_b'
  const forgedRead = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners?business_id=biz_b',
    token: 'tok_a',
  });
  assert.equal(forgedRead.status, 403);

  const forgedWrite = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/jobs/enqueue',
    token: 'tok_a',
    idempotencyKey: 'job_forged_1',
    body: {
      business_id: 'biz_b',
      type: 'model_backtest_monthly',
      payload: {},
    },
  });
  assert.equal(forgedWrite.status, 403);

  // Tenant A cannot mutate Tenant B's records via direct ID
  const directPatchCamp = await apiReq(env, {
    method: 'PATCH',
    path: `/api/v2/ads/campaigns/${campBId}`,
    token: 'tok_a',
    idempotencyKey: 'camp_a_hijack',
    body: { name: 'Hijacked' },
  });
  assert.ok(directPatchCamp.status === 403 || directPatchCamp.status === 404);

  const directPatchPartner = await apiReq(env, {
    method: 'PATCH',
    path: `/api/v2/partners/${partnerBId}`,
    token: 'tok_a',
    idempotencyKey: 'pt_a_hijack',
    body: { status: 'SUSPENDED' },
  });
  assert.ok(directPatchPartner.status === 403 || directPatchPartner.status === 404);

  // TenantRepository boundary blocks cross-tenant ID requests and cross-tenant direct-ID lookups
  const ctxA = await requireBusiness(
    new Request('https://wp04.test/api/v2/partners', {
      headers: { Authorization: 'Bearer tok_a' },
    }),
    env
  );
  assert.throws(
    () => createTenantRepository(env, ctxA, 'biz_b'),
    (err: unknown) => err instanceof Error && /Tenancy violation/i.test(err.message)
  );
  const repoA = createTenantRepository(env, ctxA);
  const crossRow = await repoA.findScopedById('ad_campaigns', campBId);
  assert.equal(crossRow, null);
  await assert.rejects(
    () => repoA.requireScopedById('ad_campaigns', campBId),
    (err: unknown) => err instanceof Error && /not found/i.test(err.message)
  );
});

test('WP04: Cross-branch access and main/consolidated bypasses are rejected for branch-scoped actors', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_br',
    username: 'multi_branch_owner',
    token: 'tok_br_owner',
    branches: ['br_west', 'br_cbd', 'main'],
  });
  seedStaff(sqlite, {
    businessId: 'biz_br',
    staffId: 'stf_mgr_west',
    name: 'Westlands Manager',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });

  // Legitimate access on assigned branch br_west works
  const okWest = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_west',
    token: 'tok_br_owner',
    headers: { 'x-staff-id': 'stf_mgr_west', 'x-staff-role': 'manager' },
  });
  assert.equal(okWest.status, 200);
  assert.equal(okWest.json.branch_id, 'br_west');

  const okCashFlowWest = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/cash-flow/rules?branch_id=br_west',
    token: 'tok_br_owner',
    headers: { 'x-staff-id': 'stf_mgr_west', 'x-staff-role': 'manager' },
  });
  assert.equal(okCashFlowWest.status, 200);

  // Cross-branch access to br_cbd rejected
  const denyCbd = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_cbd',
    token: 'tok_br_owner',
    headers: { 'x-staff-id': 'stf_mgr_west', 'x-staff-role': 'manager' },
  });
  assert.equal(denyCbd.status, 403);

  // 'main' bypass no longer works for branch-restricted staff
  const denyMain = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=main',
    token: 'tok_br_owner',
    headers: { 'x-staff-id': 'stf_mgr_west', 'x-staff-role': 'manager' },
  });
  assert.equal(denyMain.status, 403);

  // Consolidated '__consolidated__' / '*' views are rejected for branch-restricted staff
  const denyConsol = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/cash-flow/rules?branch_id=__consolidated__',
    token: 'tok_br_owner',
    headers: { 'x-staff-id': 'stf_mgr_west', 'x-staff-role': 'manager' },
  });
  assert.equal(denyConsol.status, 403);

  const denyStarFraud = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/fraud/alerts?branch_id=*',
    token: 'tok_br_owner',
    headers: { 'x-staff-id': 'stf_mgr_west', 'x-staff-role': 'manager' },
  });
  assert.equal(denyStarFraud.status, 403);

  // Forged unknown branch ID rejected even for business owner
  const denyFakeBranch = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?branch_id=br_forged',
    token: 'tok_br_owner',
  });
  assert.equal(denyFakeBranch.status, 403);

  // Unit & repository level verification of branch scope
  const ctxWestToken = await signStaffToken(sha256Hex('tok_br_owner'), {
    sid: 'stf_mgr_west',
    uid: 'biz_br',
    exp: Math.floor(Date.now() / 1000) + 600,
  });
  const ctxWest = await requireBusiness(
    new Request('https://wp04.test/api/v2/ads/rules', {
      headers: {
        Authorization: 'Bearer tok_br_owner',
        'x-staff-token': ctxWestToken,
      },
    }),
    env
  );
  assert.equal(evaluatePermission(ctxWest, 'reports.view', 'br_west').allowed, true);
  assert.equal(evaluatePermission(ctxWest, 'reports.view', 'br_cbd').allowed, false);
  assert.equal(evaluatePermission(ctxWest, 'reports.view', 'main').allowed, false);

  const repoWest = createTenantRepository(env, ctxWest);
  assert.equal(repoWest.resolveBranch(), 'br_west');
  assert.throws(
    () => repoWest.resolveBranch('br_cbd'),
    (err: unknown) => err instanceof Error && /outside your assigned branch scope/i.test(err.message)
  );
});

test('WP04: Client-supplied staff role, unknown staff ID, or tenant/branch values cannot escalate privileges', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'biz_esc', username: 'esc_owner', token: 'tok_esc' });
  seedAccount(sqlite, { uid: 'biz_other', username: 'other_owner', token: 'tok_other' });
  seedStaff(sqlite, {
    businessId: 'biz_esc',
    staffId: 'stf_cashier',
    name: 'Real Cashier',
    role: 'cashier',
  });
  seedStaff(sqlite, {
    businessId: 'biz_esc',
    staffId: 'stf_auditor',
    name: 'Real Auditor',
    role: 'auditor',
  });
  seedStaff(sqlite, {
    businessId: 'biz_other',
    staffId: 'stf_other_mgr',
    name: 'Other Tenant Manager',
    role: 'manager',
  });

  // Cashier spoofing manager/owner/admin role header -> rejected 403
  for (const spoofedRole of ['manager', 'owner', 'admin']) {
    const res = await apiReq(env, {
      method: 'GET',
      path: '/api/v2/ads/rules',
      token: 'tok_esc',
      headers: {
        'x-staff-id': 'stf_cashier',
        'x-staff-role': spoofedRole,
      },
    });
    assert.equal(res.status, 403, `Spoofing x-staff-role=${spoofedRole} must be denied`);
  }

  // Auditor spoofing manager on legacy edge mutation route -> rejected 403
  const edgeSpoof = await apiReq(env, {
    method: 'POST',
    path: '/api/business/skus/bulk',
    token: 'tok_esc',
    headers: {
      'x-staff-id': 'stf_auditor',
      'x-staff-role': 'manager',
    },
    body: { upserts: [{ id: 'sku_bad', name: 'Spoofed', price: 50 }] },
  });
  assert.equal(edgeSpoof.status, 403);

  // Unknown x-staff-id or cross-tenant x-staff-id -> rejected 403
  const unknownStaff = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/entitlements/me',
    token: 'tok_esc',
    headers: {
      'x-staff-id': 'stf_does_not_exist',
      'x-staff-role': 'manager',
    },
  });
  assert.equal(unknownStaff.status, 403);

  const crossTenantStaff = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/entitlements/me',
    token: 'tok_esc',
    headers: {
      'x-staff-id': 'stf_other_mgr',
      'x-staff-role': 'manager',
    },
  });
  assert.equal(crossTenantStaff.status, 403);

  // Non-admin owner sending x-staff-role: admin -> rejected 403
  const adminHdrSpoof = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_esc',
    headers: { 'x-staff-role': 'admin' },
  });
  assert.ok(adminHdrSpoof.status === 401 || adminHdrSpoof.status === 403);
});

test('WP04: Revoked or stale memberships cannot retain access', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'biz_rev', username: 'rev_owner', token: 'tok_rev' });
  seedStaff(sqlite, {
    businessId: 'biz_rev',
    staffId: 'stf_mgr_live',
    name: 'Active Manager',
    role: 'manager',
  });
  seedStaff(sqlite, {
    businessId: 'biz_rev',
    staffId: 'stf_mgr_assign_rev',
    name: 'Revoked Assignment Manager',
    role: 'manager',
    active: true,
    assignmentActive: false,
  });

  // Active manager initially works
  const beforeRevoke = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_rev',
    headers: { 'x-staff-id': 'stf_mgr_live' },
  });
  assert.equal(beforeRevoke.status, 200);

  // Manager with revoked role_assignment (even while shop_staff.active=1) is denied
  const assignRevoked = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_rev',
    headers: { 'x-staff-id': 'stf_mgr_assign_rev' },
  });
  assert.equal(assignRevoked.status, 403);

  // Owner deactivates active manager via /api/business/staff/save -> immediate 403 on next request
  const deactivateRes = await apiReq(env, {
    method: 'POST',
    path: '/api/business/staff/save',
    token: 'tok_rev',
    body: {
      id: 'stf_mgr_live',
      name: 'Active Manager',
      role: 'manager',
      active: false,
    },
  });
  assert.equal(deactivateRes.status, 200);

  const afterDeactivate = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_rev',
    headers: { 'x-staff-id': 'stf_mgr_live' },
  });
  assert.equal(afterDeactivate.status, 403);

  // Revoking business status in DB blocks business owner access too
  sqlite.prepare("UPDATE businesses SET status = 'REVOKED' WHERE id = ?").run('biz_rev');
  const revokedBizRes = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules',
    token: 'tok_rev',
  });
  assert.equal(revokedBizRes.status, 403);
});

test('WP04: Platform-staff and tenant privileges cannot be confused, while authorised tenant/branch/platform calls succeed', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_live',
    username: 'live_vendor',
    token: 'tok_live',
    branches: ['main', 'br_west'],
  });
  seedAccount(sqlite, {
    uid: 'usr_plat_admin',
    username: 'platform_root',
    token: 'tok_plat_admin',
    isAdmin: true,
    branches: ['main'],
  });

  // 1. Tenant owner cannot call platform-admin endpoints
  const tenantOnJobsAdmin = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/admin/jobs/failed',
    token: 'tok_live',
  });
  assert.equal(tenantOnJobsAdmin.status, 403);

  const tenantOnSuspend = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/entitlements/suspend',
    token: 'tok_live',
    idempotencyKey: 'susp_attempt_1',
    body: { business_id: 'biz_live' },
  });
  assert.equal(tenantOnSuspend.status, 403);

  const tenantOnEtimsAdmin = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/etims/admin/rejections',
    token: 'tok_live',
  });
  assert.equal(tenantOnEtimsAdmin.status, 403);

  const tenantOnCatalogAdmin = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/canonical-catalog/items',
    token: 'tok_live',
    idempotencyKey: 'cat_attempt_1',
    body: { canonical_name: 'Forged Catalog Item' },
  });
  assert.equal(tenantOnCatalogAdmin.status, 403);

  // Even if a tenant assignment somehow holds admin.*, non-platform-admin cannot evaluate admin.*
  const nonPlatformCtx: PermissionEvaluationContext = {
    uid: 'biz_live',
    business_id: 'biz_live',
    organisation_id: 'org_biz_live',
    legal_entity_id: 'ent_biz_live',
    role: 'admin',
    is_platform_admin: false,
    branch_ids: ['main'],
    has_branch_registry: true,
    assignments: [
      {
        id: 'ra_fake_adm',
        business_id: 'biz_live',
        subject_uid: 'biz_live',
        subject_type: 'user',
        staff_id: null,
        role_id: 'admin',
        scope_type: 'business',
        scope_id: 'biz_live',
        active: true,
        permissions: ['admin.*'],
      },
    ],
  };
  assert.equal(evaluatePermission(nonPlatformCtx, 'admin.*').allowed, false);
  assert.equal(evaluatePermission(nonPlatformCtx, 'platform.manage').allowed, false);

  // 2. Platform admin cannot impersonate tenant data on operational routes
  const adminOnTenantAds = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/rules?business_id=biz_live',
    token: 'tok_plat_admin',
  });
  assert.equal(adminOnTenantAds.status, 403);

  const adminOnTenantPartners = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners?business_id=biz_live',
    token: 'tok_plat_admin',
  });
  assert.equal(adminOnTenantPartners.status, 403);

  const adminOnTenantJobs = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/jobs?business_id=biz_live',
    token: 'tok_plat_admin',
  });
  assert.equal(adminOnTenantJobs.status, 403);

  // Platform admin cannot attach tenant staff headers on platform-admin endpoints
  const adminWithStaffHdr = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/admin/jobs/failed',
    token: 'tok_plat_admin',
    headers: { 'x-staff-id': 'stf_any', 'x-staff-role': 'manager' },
  });
  assert.equal(adminWithStaffHdr.status, 403);

  // Platform admin without tenant assignment cannot bypass tenant permissions in evaluatePermission
  const platformNoAssignCtx: PermissionEvaluationContext = {
    uid: 'usr_plat_admin',
    business_id: 'usr_plat_admin',
    organisation_id: 'org_usr_plat_admin',
    legal_entity_id: 'ent_usr_plat_admin',
    role: 'admin',
    is_platform_admin: true,
    branch_ids: ['main'],
    has_branch_registry: true,
    assignments: [],
  };
  assert.equal(evaluatePermission(platformNoAssignCtx, 'admin.*').allowed, true);
  assert.equal(evaluatePermission(platformNoAssignCtx, 'reports.view').allowed, false);

  // 3. Legitimate authorised requests succeed
  const okPlatformAdmin = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/admin/jobs/failed',
    token: 'tok_plat_admin',
  });
  assert.equal(okPlatformAdmin.status, 200);
  assert.equal(okPlatformAdmin.json.ok, true);

  const okTenantCampaign = await apiReq(env, {
    method: 'POST',
    path: '/api/v2/ads/campaigns',
    token: 'tok_live',
    idempotencyKey: 'ok_camp_1',
    body: {
      name: 'Authorised Westlands Promo',
      creative_title: 'Authorised Westlands Promo',
      branch_id: 'br_west',
      campaign_type: 'sponsored_product',
      placement_slot: 'sponsored_product_slot',
      pricing_model: 'CPC',
      daily_budget_minor: 10000,
      total_budget_minor: 50000,
      bid_minor: 1000,
    },
  });
  assert.equal(okTenantCampaign.status, 201);
  const okCampaignId = String((okTenantCampaign.json.campaign as { id: string }).id);

  const okTenantList = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/ads/campaigns?branch_id=br_west',
    token: 'tok_live',
  });
  assert.equal(okTenantList.status, 200);
  const campaigns = okTenantList.json.campaigns as Array<{ id: string }>;
  assert.ok(campaigns.some((c) => c.id === okCampaignId));

  // TenantRepository direct-ID access succeeds for owning tenant and branch
  const liveCtx = await requireBusiness(
    new Request('https://wp04.test/api/v2/ads/campaigns', {
      headers: { Authorization: 'Bearer tok_live' },
    }),
    env
  );
  const liveRepo = createTenantRepository(env, liveCtx);
  const owned = await liveRepo.requireScopedById<{ id: string; business_id: string }>('ad_campaigns', okCampaignId, {
    branchId: 'br_west',
  });
  assert.equal(owned.id, okCampaignId);
  assert.equal(owned.business_id, 'biz_live');
});


test('04B: tenant repository scopes list, insert, update, delete and branch reads', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, { uid: 'biz_scope_a', username: 'scope_a', token: 'tok_scope_a', branches: ['main', 'br_west', 'br_cbd'] });
  seedAccount(sqlite, { uid: 'biz_scope_b', username: 'scope_b', token: 'tok_scope_b', branches: ['main', 'br_west', 'br_cbd'] });

  const now = new Date().toISOString();
  const addPartner = (id: string, businessId: string, branchId: string, code: string) => {
    sqlite.prepare(`INSERT INTO partners (
      id, business_id, branch_id, partner_code, name, listing_type, status, feed_format, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'partner', 'ACTIVE', 'NONE', ?, ?)`)
      .run(id, businessId, branchId, code, code, now, now);
  };
  addPartner('pa_west', 'biz_scope_a', 'br_west', 'A_WEST');
  addPartner('pa_cbd', 'biz_scope_a', 'br_cbd', 'A_CBD');
  addPartner('pb_west', 'biz_scope_b', 'br_west', 'B_WEST');
  const addSchedule = (id: string, businessId: string, branchId: string, partnerId: string) => {
    sqlite.prepare(`INSERT INTO partner_commission_schedules (
      id, business_id, branch_id, partner_id, category, rate_bps, fixed_fee_minor,
      currency, effective_from, priority, verification_status, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, '*', 500, 0, 'KES', '2026-01-01', 100, 'VERIFIED', 1, ?, ?)`)
      .run(id, businessId, branchId, partnerId, now, now);
  };
  addSchedule('sa_west', 'biz_scope_a', 'br_west', 'pa_west');
  addSchedule('sa_cbd', 'biz_scope_a', 'br_cbd', 'pa_cbd');
  addSchedule('sb_west', 'biz_scope_b', 'br_west', 'pb_west');
  const addCatalogItem = (id: string, businessId: string, branchId: string, partnerId: string) => {
    sqlite.prepare(`INSERT INTO partner_catalog_items (
      id, business_id, branch_id, partner_id, external_item_id, title,
      price_minor, external_url, feed_synced_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1000, 'https://partner.example/item', ?, ?, ?)`)
      .run(id, businessId, branchId, partnerId, id, id, now, now, now);
  };
  addCatalogItem('ia_west', 'biz_scope_a', 'br_west', 'pa_west');
  addCatalogItem('ia_cbd', 'biz_scope_a', 'br_cbd', 'pa_cbd');
  addCatalogItem('ib_west', 'biz_scope_b', 'br_west', 'pb_west');
  addCatalogItem('ia_wrong_branch', 'biz_scope_a', 'br_cbd', 'pa_west');
  const addClick = (id: string, businessId: string, branchId: string, partnerId: string) => {
    sqlite.prepare(`INSERT INTO partner_clicks (
      id, business_id, branch_id, partner_id, click_token, signature_hex,
      shopper_hash, target_url, deep_link_url, clicked_at, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, 'sig', 'shopper', 'https://partner.example', 'https://partner.example', ?, ?, ?)`)
      .run(id, businessId, branchId, partnerId, id, now, now, now);
  };
  addClick('ca_west', 'biz_scope_a', 'br_west', 'pa_west');
  addClick('ca_cbd', 'biz_scope_a', 'br_cbd', 'pa_cbd');
  addClick('cb_west', 'biz_scope_b', 'br_west', 'pb_west');
  const addConversion = (id: string, businessId: string, branchId: string, partnerId: string) => {
    sqlite.prepare(`INSERT INTO partner_conversions (
      id, business_id, branch_id, partner_id, external_order_id, source,
      converted_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'MANUAL', ?, ?, ?)`)
      .run(id, businessId, branchId, partnerId, id, now, now, now);
  };
  addConversion('va_west', 'biz_scope_a', 'br_west', 'pa_west');
  addConversion('va_cbd', 'biz_scope_a', 'br_cbd', 'pa_cbd');
  addConversion('vb_west', 'biz_scope_b', 'br_west', 'pb_west');
  const addReconciliation = (id: string, businessId: string, branchId: string, partnerId: string) => {
    sqlite.prepare(`INSERT INTO partner_reconciliations (
      id, business_id, branch_id, partner_id, period_ym, statement_ref, created_at, updated_at
    ) VALUES (?, ?, ?, ?, '2026-12', ?, ?, ?)`)
      .run(id, businessId, branchId, partnerId, id, now, now);
  };
  addReconciliation('ra_west', 'biz_scope_a', 'br_west', 'pa_west');
  addReconciliation('ra_cbd', 'biz_scope_a', 'br_cbd', 'pa_cbd');
  addReconciliation('rb_west', 'biz_scope_b', 'br_west', 'pb_west');
  const addReconLine = (id: string, reconId: string, businessId: string, partnerId: string) => {
    sqlite.prepare(`INSERT INTO partner_reconciliation_lines (
      id, reconciliation_id, business_id, partner_id, external_order_id, match_status, created_at
    ) VALUES (?, ?, ?, ?, ?, 'MATCHED', ?)`)
      .run(id, reconId, businessId, partnerId, id, now);
  };
  addReconLine('line_ra_west', 'ra_west', 'biz_scope_a', 'pa_west');
  addReconLine('line_ra_cbd', 'ra_cbd', 'biz_scope_a', 'pa_cbd');
  addReconLine('line_rb_west', 'rb_west', 'biz_scope_b', 'pb_west');

  const ctxA = await requireBusiness(
    new Request('https://wp04.test/api/v2/partners', { headers: { Authorization: 'Bearer tok_scope_a' } }),
    env
  );
  const repoA = createTenantRepository(env, ctxA);

  assert.deepEqual((await repoA.listScoped<{ id: string }>('partners')).map((r) => r.id).sort(), ['pa_cbd', 'pa_west']);
  assert.equal(await repoA.findScopedById('partners', 'pb_west'), null);
  assert.equal(await repoA.updateScopedById('partners', 'pb_west', { name: 'forged' }), 0);
  assert.equal(await repoA.deleteScopedById('partners', 'pb_west'), 0);

  const ownerPartnerRoute = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners',
    token: 'tok_scope_a',
  });
  assert.equal(ownerPartnerRoute.status, 200);
  const ownerPartners = ownerPartnerRoute.json.partners as Array<{ id: string }>;
  assert.ok(ownerPartners.some((row) => row.id === 'pa_west'));
  assert.ok(ownerPartners.some((row) => row.id === 'pa_cbd'));

  const ownerSchedulesRoute = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/schedules',
    token: 'tok_scope_a',
  });
  assert.equal(ownerSchedulesRoute.status, 200);
  const ownerSchedules = ownerSchedulesRoute.json.schedules as Array<{ id: string }>;
  assert.ok(ownerSchedules.some((row) => row.id === 'sa_west'));
  assert.ok(ownerSchedules.some((row) => row.id === 'sa_cbd'));
  assert.ok(!ownerSchedules.some((row) => row.id === 'sb_west'));

  const ownerCatalogRoute = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/catalog',
    token: 'tok_scope_a',
  });
  assert.equal(ownerCatalogRoute.status, 200);
  const ownerCatalog = ownerCatalogRoute.json.items as Array<{ id: string }>;
  assert.ok(ownerCatalog.some((row) => row.id === 'ia_west'));
  assert.ok(ownerCatalog.some((row) => row.id === 'ia_cbd'));
  assert.ok(!ownerCatalog.some((row) => row.id === 'ib_west'));
  assert.ok(!ownerCatalog.some((row) => row.id === 'ia_wrong_branch'));

  const ownerPerformance = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/reports/performance',
    token: 'tok_scope_a',
  });
  assert.equal(ownerPerformance.status, 200);
  const ownerPerformancePartners = (ownerPerformance.json.report as { partners: Array<{ partner_id: string }> }).partners;
  assert.deepEqual(ownerPerformancePartners.map((row) => row.partner_id).sort(), ['pa_cbd', 'pa_west']);

  for (const [path, key, allowedA, allowedB, foreign] of [
    ['/api/v2/partners/clicks', 'clicks', 'ca_west', 'ca_cbd', 'cb_west'],
    ['/api/v2/partners/conversions', 'conversions', 'va_west', 'va_cbd', 'vb_west'],
    ['/api/v2/partners/reconciliations', 'reconciliations', 'ra_west', 'ra_cbd', 'rb_west'],
  ] as const) {
    const ownerList = await apiReq(env, { method: 'GET', path, token: 'tok_scope_a' });
    assert.equal(ownerList.status, 200, path);
    const rows = ownerList.json[key] as Array<{ id: string }>;
    assert.ok(rows.some((row) => row.id === allowedA), path);
    assert.ok(rows.some((row) => row.id === allowedB), path);
    assert.ok(!rows.some((row) => row.id === foreign), path);
  }

  const ownerReconDetail = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/reconciliations/ra_west',
    token: 'tok_scope_a',
  });
  assert.equal(ownerReconDetail.status, 200);
  assert.equal((ownerReconDetail.json.reconciliation as { id: string }).id, 'ra_west');
  assert.deepEqual(
    (ownerReconDetail.json.lines as Array<{ id: string }>).map((row) => row.id),
    ['line_ra_west']
  );
  const foreignReconDetail = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/reconciliations/rb_west',
    token: 'tok_scope_a',
  });
  assert.equal(foreignReconDetail.status, 404);

  await repoA.insertScoped('partners', {
    id: 'pa_inserted',
    business_id: 'biz_scope_b',
    branch_id: 'br_cbd',
    partner_code: 'A_INSERTED',
    name: 'Inserted for A',
    listing_type: 'partner',
    status: 'ACTIVE',
    feed_format: 'NONE',
    created_at: now,
    updated_at: now,
  }, { branchId: 'br_west' });
  const inserted = await repoA.findScopedById<{ business_id: string; branch_id: string }>('partners', 'pa_inserted');
  assert.equal(inserted?.business_id, 'biz_scope_a');
  assert.equal(inserted?.branch_id, 'br_west');

  seedStaff(sqlite, {
    businessId: 'biz_scope_a',
    staffId: 'stf_scope_west',
    name: 'West branch manager',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });
  const staffToken = await signStaffToken(sha256Hex('tok_scope_a'), {
    sid: 'stf_scope_west',
    uid: 'biz_scope_a',
    exp: Math.floor(Date.now() / 1000) + 600,
  });
  const ctxWest = await requireBusiness(
    new Request('https://wp04.test/api/v2/partners', {
      headers: { Authorization: 'Bearer tok_scope_a', 'x-staff-token': staffToken },
    }),
    env
  );
  const repoWest = createTenantRepository(env, ctxWest);
  assert.deepEqual((await repoWest.listScoped<{ id: string }>('partners')).map((r) => r.id).sort(), ['pa_inserted', 'pa_west']);
  assert.equal(await repoWest.findScopedById('partners', 'pa_cbd'), null);
  assert.equal(await repoWest.updateScopedById('partners', 'pa_cbd', { name: 'cross-branch' }), 0);
  assert.equal(await repoWest.deleteScopedById('partners', 'pa_cbd'), 0);

  const allowedPartnerRoute = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(allowedPartnerRoute.status, 200);
  const westPartners = allowedPartnerRoute.json.partners as Array<{ id: string }>;
  assert.ok(westPartners.some((row) => row.id === 'pa_west'));
  assert.ok(!westPartners.some((row) => row.id === 'pa_cbd'));

  const allowedSchedulesRoute = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/schedules',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(allowedSchedulesRoute.status, 200);
  const westSchedules = allowedSchedulesRoute.json.schedules as Array<{ id: string }>;
  assert.ok(westSchedules.some((row) => row.id === 'sa_west'));
  assert.ok(!westSchedules.some((row) => row.id === 'sa_cbd'));

  const staffCatalogRoute = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/catalog',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(staffCatalogRoute.status, 200);
  const westCatalog = staffCatalogRoute.json.items as Array<{ id: string }>;
  assert.ok(westCatalog.some((row) => row.id === 'ia_west'));
  assert.ok(!westCatalog.some((row) => row.id === 'ia_cbd'));

  const staffPerformance = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/reports/performance',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(staffPerformance.status, 200);
  const staffPerformancePartners = (staffPerformance.json.report as { partners: Array<{ partner_id: string }> }).partners;
  assert.deepEqual(staffPerformancePartners.map((row) => row.partner_id).sort(), ['pa_inserted', 'pa_west']);
  const deniedStaffPerformance = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/reports/performance?branch_id=br_cbd',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(deniedStaffPerformance.status, 403);

  const staffReconDetail = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/reconciliations/ra_west',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(staffReconDetail.status, 200);
  const deniedStaffReconDetail = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/reconciliations/ra_cbd',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(deniedStaffReconDetail.status, 404);

  for (const [path, key, allowedId, deniedId] of [
    ['/api/v2/partners/clicks', 'clicks', 'ca_west', 'ca_cbd'],
    ['/api/v2/partners/conversions', 'conversions', 'va_west', 'va_cbd'],
    ['/api/v2/partners/reconciliations', 'reconciliations', 'ra_west', 'ra_cbd'],
  ] as const) {
    const staffList = await apiReq(env, {
      method: 'GET',
      path,
      token: 'tok_scope_a',
      headers: { 'x-staff-id': 'stf_scope_west' },
    });
    assert.equal(staffList.status, 200, path);
    const rows = staffList.json[key] as Array<{ id: string }>;
    assert.ok(rows.some((row) => row.id === allowedId), path);
    assert.ok(!rows.some((row) => row.id === deniedId), path);
  }

  const deniedPartnerRoute = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners?branch_id=br_cbd',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(deniedPartnerRoute.status, 403);
  const deniedSchedulesRoute = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/schedules?branch_id=br_cbd',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(deniedSchedulesRoute.status, 403);
  const deniedCatalogRoute = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/catalog?branch_id=br_cbd',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(deniedCatalogRoute.status, 403);
  for (const path of [
    '/api/v2/partners/clicks?branch_id=br_cbd',
    '/api/v2/partners/conversions?branch_id=br_cbd',
    '/api/v2/partners/reconciliations?branch_id=br_cbd',
  ]) {
    const denied = await apiReq(env, {
      method: 'GET',
      path,
      token: 'tok_scope_a',
      headers: { 'x-staff-id': 'stf_scope_west' },
    });
    assert.equal(denied.status, 403, path);
  }

  const addFeedRun = (id: string, businessId: string, branchId: string, partnerId: string) => {
    sqlite.prepare(`INSERT INTO partner_feed_runs (
      id, business_id, branch_id, partner_id, format, trigger_kind, status, started_at
    ) VALUES (?, ?, ?, ?, 'JSON', 'MANUAL_UPLOAD', 'COMPLETED', ?)`)
      .run(id, businessId, branchId, partnerId, now);
  };
  addFeedRun('run_a_west', 'biz_scope_a', 'br_west', 'pa_west');
  addFeedRun('run_a_cbd', 'biz_scope_a', 'br_cbd', 'pa_cbd');
  addFeedRun('run_b_west', 'biz_scope_b', 'br_west', 'pb_west');
  addFeedRun('run_a_wrong_branch', 'biz_scope_a', 'br_cbd', 'pa_west');

  const ownerFeedRuns = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/pa_west/feeds/runs',
    token: 'tok_scope_a',
  });
  assert.equal(ownerFeedRuns.status, 200);
  const ownerRuns = ownerFeedRuns.json.runs as Array<{ id: string }>;
  assert.ok(ownerRuns.some((row) => row.id === 'run_a_west'));
  assert.ok(!ownerRuns.some((row) => row.id === 'run_a_wrong_branch'));
  assert.ok(!ownerRuns.some((row) => row.id === 'run_b_west'));

  const staffFeedRuns = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/pa_west/feeds/runs',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(staffFeedRuns.status, 200);
  assert.deepEqual(
    (staffFeedRuns.json.runs as Array<{ id: string }>).map((row) => row.id),
    ['run_a_west']
  );

  const deniedBranchFeedRuns = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/partners/pa_cbd/feeds/runs',
    token: 'tok_scope_a',
    headers: { 'x-staff-id': 'stf_scope_west' },
  });
  assert.equal(deniedBranchFeedRuns.status, 404);

  assert.equal(
    (await repoA.findRelatedScopedById<{ id: string }>('partner_feed_runs', 'run_a_west', 'partners', 'pa_west', 'partner_id'))?.id,
    'run_a_west'
  );
  assert.equal(
    await repoA.findRelatedScopedById('partner_feed_runs', 'run_b_west', 'partners', 'pb_west', 'partner_id'),
    null
  );
  assert.equal(
    await repoA.findRelatedScopedById('partner_feed_runs', 'run_a_wrong_branch', 'partners', 'pa_west', 'partner_id'),
    null
  );
  assert.equal(
    await repoWest.findRelatedScopedById('partner_feed_runs', 'run_a_cbd', 'partners', 'pa_cbd', 'partner_id'),
    null
  );
  await assert.rejects(
    () => repoA.listScoped('users'),
    (err: unknown) => err instanceof Error && /not registered for tenant-scoped access/i.test(err.message)
  );
});

test('WP04: a vendor created after the RBAC backfill gets its business hierarchy on first access', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const uid = 'biz_registered_after_0023';
  seedAccount(sqlite, {
    uid,
    username: 'new_vendor',
    token: 'tok_new_vendor',
  });

  // Simulate a vendor registered after migration 0023 had already completed.
  // Remove the migration-time hierarchy while retaining the verified user and vendor state.
  const deleteTargets: Array<[string, string, string]> = [
    ['terminals', 'business_id', uid],
    ['departments', 'business_id', uid],
    ['warehouses', 'business_id', uid],
    ['branches', 'business_id', uid],
    ['role_assignments', 'business_id', uid],
    ['legal_entities', 'id', `ent_${uid}`],
    ['businesses', 'id', uid],
    ['organisations', 'id', `org_${uid}`],
  ];
  for (const [table, column, value] of deleteTargets) {
    sqlite.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(value);
  }

  const response = await apiReq(env, {
    method: 'GET',
    path: '/api/v2/business/me/permissions',
    token: 'tok_new_vendor',
  });
  assert.equal(response.status, 200, JSON.stringify(response.json));

  const business = sqlite.prepare('SELECT id, organisation_id, legal_entity_id FROM businesses WHERE id = ?').get(uid) as
    | { id: string; organisation_id: string; legal_entity_id: string }
    | undefined;
  assert.ok(business, 'business row should be repaired');
  assert.equal(business.organisation_id, `org_${uid}`);
  assert.equal(business.legal_entity_id, `ent_${uid}`);

  const ownerAssignment = sqlite.prepare(
    "SELECT id FROM role_assignments WHERE business_id = ? AND subject_uid = ? AND role_id = 'owner'"
  ).get(uid, uid);
  assert.ok(ownerAssignment, 'owner assignment should be repaired');

  const branch = sqlite.prepare("SELECT id FROM branches WHERE business_id = ? AND id = 'main'").get(uid);
  assert.ok(branch, 'default branch should be repaired');
});

test('WP04: legacy action permissions are enforced against the requested branch', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedAccount(sqlite, {
    uid: 'biz_branch_action',
    username: 'branch_action',
    token: 'tok_branch_action',
    branches: ['main', 'br_west'],
  });
  seedStaff(sqlite, {
    businessId: 'biz_branch_action',
    staffId: 'stf_branch_manager',
    name: 'West Branch Manager',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });

  const allowed = await apiReq(env, {
    method: 'POST',
    path: '/api/business/shifts/open',
    token: 'tok_branch_action',
    headers: { 'x-staff-id': 'stf_branch_manager' },
    body: {
      branch_id: 'br_west',
      register_name: 'West Till',
      opening_float_kes: 0,
      opened_by_id: 'stf_branch_manager',
    },
  });
  assert.equal(allowed.status, 200, JSON.stringify(allowed.json));

  const denied = await apiReq(env, {
    method: 'POST',
    path: '/api/business/shifts/open',
    token: 'tok_branch_action',
    headers: { 'x-staff-id': 'stf_branch_manager' },
    body: {
      branch_id: 'main',
      register_name: 'Main Till',
      opening_float_kes: 0,
      opened_by_id: 'stf_branch_manager',
    },
  });
  assert.equal(denied.status, 403, JSON.stringify(denied.json));
});
