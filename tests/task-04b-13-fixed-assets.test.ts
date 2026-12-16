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
    JWT_SECRET: sha256Hex('maze-task-04b-13-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, businessId: string, token: string): void {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: `${businessId} Shop`,
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'retail_duka',
    branch_ids: ['branch_a', 'branch_b'],
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(
    businessId, businessId, profile, `${businessId}@example.test`, now, nowSec
  );
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'task-04b-13', ?, ?)`).run(
    sha256Hex(token), `session_${businessId}`, businessId, nowSec + 3600, now, now
  );
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(`org_${businessId}`, businessId, `${businessId} Org`, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)`).run(
    `entity_${businessId}`, `org_${businessId}`, businessId, `${businessId} Legal`, now, now
  );
  sqlite.prepare(`INSERT INTO businesses (
    id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`).run(
    businessId, businessId, `org_${businessId}`, `entity_${businessId}`, `${businessId} Shop`, now, now
  );
  for (const [index, branchId] of ['branch_a', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (
      business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(
      businessId, branchId, `entity_${businessId}`, branchId.toUpperCase(),
      `Branch ${branchId}`, index === 0 ? 1 : 0, now, now
    );
  }
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'tables', 1)`).run(
    businessId, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now
  );
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string, branchId: string): void {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare(`UPDATE role_assignments
    SET scope_type = 'branch', scope_id = ?
    WHERE id = ? AND business_id = ?`).run(
    branchId, `ra_${businessId}_${staffId}`, businessId
  );
}

function seedAsset(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO fixed_assets (
    id, business_id, branch_id, name, asset_category, purchase_date,
    cost_kes, salvage_value_kes, useful_life_months, accumulated_dep_kes,
    cost_minor, salvage_value_minor, accumulated_dep_minor, carrying_amount_minor,
    tax_wdv_minor, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Equipment', '2026-01-01', 100, 0, 48, 0, 10000, 0, 0, 10000, 10000, ?, ?)`).run(
    id, businessId, branchId, id, now, now
  );
}


function seedLocation(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, code: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO fixed_asset_locations (
    id, business_id, branch_id, code, name, active, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`).run(id, businessId, branchId, code, id, now, now);
}

function seedLease(sqlite: DatabaseSync, businessId: string, id: string, branchId: string): void {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO fixed_asset_leases (
    id, business_id, branch_id, lease_code, lessor_name, asset_description,
    start_date, term_months, payment_frequency, payment_minor, discount_rate_bps,
    initial_direct_costs_minor, initial_rou_minor, initial_liability_minor,
    rou_accum_dep_minor, liability_balance_minor, status, verification_status,
    idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Protected Lessor', 'Protected Lease', '2026-01-01', 12,
    'monthly', 10000, 0, 0, 10000, 10000, 0, 10000, 'ACTIVE',
    'VERIFIED', ?, ?, ?, ?)`).run(
    id, businessId, branchId, `lease_${id}`, `lease_${id}`, businessId, now, now
  );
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
  const response = await workerApp.fetch(new Request(`https://maze-04b-13.test${opts.path}`, {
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

test('fixed-asset rule IDs cannot overwrite another business', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, 'biz_a', 'token_a');
    seedBusiness(sqlite, 'biz_b', 'token_b');

    const created = await requestJson(env, {
      token: 'token_b',
      method: 'POST',
      path: '/api/v2/fixed-assets/rules',
      body: {
        id: 'shared_fixed_asset_rule',
        rule_code: 'TEST_RATE',
        rule_name: 'Business B protected rule',
        numeric_value: 125,
        effective_from: '2026-01-01',
        idempotency_key: 'create-rule-b',
      },
    });
    assert.equal(created.status, 200);

    const attack = await requestJson(env, {
      token: 'token_a',
      method: 'POST',
      path: '/api/v2/fixed-assets/rules',
      body: {
        id: 'shared_fixed_asset_rule',
        rule_code: 'ATTACK_RATE',
        rule_name: 'Business A overwrite attempt',
        numeric_value: 999,
        effective_from: '2026-01-01',
        idempotency_key: 'create-rule-a',
      },
    });
    assert.equal(attack.status, 409);

    const protectedRow = sqlite.prepare(
      'SELECT business_id, rule_code, rule_name, numeric_value FROM fixed_asset_rules WHERE id = ?'
    ).get('shared_fixed_asset_rule') as {
      business_id: string; rule_code: string; rule_name: string; numeric_value: number;
    };
    assert.deepEqual({ ...protectedRow }, {
      business_id: 'biz_b',
      rule_code: 'TEST_RATE',
      rule_name: 'Business B protected rule',
      numeric_value: 125,
    });
  } finally {
    sqlite.close();
  }
});

test('fixed-asset views and actions respect assigned branch and branch-scoped replay keys', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, 'biz_scope', 'token_scope');
    seedBranchManager(sqlite, 'biz_scope', 'staff_a', 'branch_a');
    seedBranchManager(sqlite, 'biz_scope', 'staff_b', 'branch_b');
    seedAsset(sqlite, 'biz_scope', 'asset_a', 'branch_a');
    seedAsset(sqlite, 'biz_scope', 'asset_b', 'branch_b');

    const overview = await requestJson(env, {
      token: 'token_scope',
      staffId: 'staff_a',
      method: 'GET',
      path: '/api/v2/fixed-assets/overview',
    });
    assert.equal(overview.status, 200);
    const overviewAssets = overview.json.assets as Array<{ id: string }>;
    assert.deepEqual(overviewAssets.map((asset) => asset.id), ['asset_a']);

    const register = await requestJson(env, {
      token: 'token_scope',
      staffId: 'staff_a',
      method: 'GET',
      path: '/api/v2/fixed-assets/reports/register',
    });
    assert.equal(register.status, 200);
    const registerAssets = register.json.register as Array<{ id: string }>;
    assert.deepEqual(registerAssets.map((asset) => asset.id), ['asset_a']);

    const branchBRevalue = await requestJson(env, {
      token: 'token_scope',
      staffId: 'staff_b',
      method: 'POST',
      path: '/api/v2/fixed-assets/assets/asset_b/revalue',
      body: { fair_value_minor: 10000, idempotency_key: 'same-key' },
    });
    assert.equal(branchBRevalue.status, 200);
    assert.equal(branchBRevalue.json.asset_id, 'asset_b');

    const branchARevalue = await requestJson(env, {
      token: 'token_scope',
      staffId: 'staff_a',
      method: 'POST',
      path: '/api/v2/fixed-assets/assets/asset_a/revalue',
      body: { fair_value_minor: 10000, idempotency_key: 'same-key' },
    });
    assert.equal(branchARevalue.status, 200);
    assert.equal(branchARevalue.json.asset_id, 'asset_a');

    const denied = await requestJson(env, {
      token: 'token_scope',
      staffId: 'staff_a',
      method: 'POST',
      path: '/api/v2/fixed-assets/assets/asset_b/revalue',
      body: { fair_value_minor: 10000, idempotency_key: 'same-key' },
    });
    assert.equal(denied.status, 403);

    const impairmentDenied = await requestJson(env, {
      token: 'token_scope',
      staffId: 'staff_a',
      method: 'POST',
      path: '/api/v2/fixed-assets/assets/asset_b/impair',
      body: { recoverable_amount_minor: 5000, idempotency_key: 'cross-branch-impair' },
    });
    assert.equal(impairmentDenied.status, 403);

    const disposalDenied = await requestJson(env, {
      token: 'token_scope',
      staffId: 'staff_a',
      method: 'POST',
      path: '/api/v2/fixed-assets/assets/asset_b/dispose',
      body: { disposal_date: '2026-12-16', proceeds_minor: 5000, idempotency_key: 'cross-branch-dispose' },
    });
    assert.equal(disposalDenied.status, 403);

    const protectedAsset = sqlite.prepare(
      'SELECT branch_id, carrying_amount_minor FROM fixed_assets WHERE business_id = ? AND id = ?'
    ).get('biz_scope', 'asset_b') as { branch_id: string; carrying_amount_minor: number };
    assert.equal(protectedAsset.branch_id, 'branch_b');
    assert.equal(protectedAsset.carrying_amount_minor, 10000);
  } finally {
    sqlite.close();
  }
});

test('fixed-asset global configuration routes require consolidated scope', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, 'biz_config', 'token_config');
    seedBranchManager(sqlite, 'biz_config', 'staff_config', 'branch_a');

    const deniedRoutes: Array<{ path: string; body: Record<string, unknown> }> = [
      { path: '/api/v2/fixed-assets/categories', body: { code: 'BRANCH-CAT', name: 'Branch Category', idempotency_key: 'branch-category' } },
      { path: '/api/v2/fixed-assets/settings', body: { deferred_tax_enabled: true, idempotency_key: 'branch-settings' } },
      { path: '/api/v2/fixed-assets/rules', body: { rule_code: 'BRANCH-RULE', idempotency_key: 'branch-rule' } },
    ];
    for (const route of deniedRoutes) {
      const response = await requestJson(env, {
        token: 'token_config',
        staffId: 'staff_config',
        method: 'POST',
        path: route.path,
        body: route.body,
      });
      assert.equal(response.status, 403, `expected consolidated-only denial for ${route.path}`);
    }
  } finally {
    sqlite.close();
  }
});

test('fixed-asset branch-sensitive routes declare gateway scope', () => {
  const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');
  assert.match(policies, /"GET \/api\/v2\/fixed-assets\/overview": \{"kind":"business","permission":"reports\.view","branchScope":"consolidated"\}/);
  assert.match(policies, /"POST \/api\/v2\/fixed-assets\/assets\/:id\/revalue": \{"kind":"business","permission":"ledger\.post","branchScope":"branch"\}/);
  assert.match(policies, /"POST \/api\/v2\/fixed-assets\/leases\/:id\/post-period": \{"kind":"business","permission":"ledger\.post","branchScope":"branch"\}/);
  assert.match(policies, /"POST \/api\/v2\/fixed-assets\/categories": \{"kind":"business","permission":"ledger\.post","branchScope":"consolidated"\}/);
  assert.match(policies, /"POST \/api\/v2\/fixed-assets\/depreciation\/run": \{"kind":"business","permission":"ledger\.post","branchScope":"branch"\}/);
});

test('fixed-asset depreciation selects, deduplicates and updates only the requested branch', () => {
  const source = readFileSync('worker/modules/fixedAssets/routes.ts', 'utf8');
  assert.match(source, /WHERE business_id = \\? AND branch_id = \\? AND status IN \\('ACTIVE', 'IMPAIRED'\\)/);
  assert.match(source, /FROM fixed_asset_depreciation_lines l\\s+INNER JOIN fixed_assets a ON a\\.id = l\\.asset_id AND a\\.business_id = l\\.business_id\\s+WHERE l\\.business_id = \\? AND l\\.period_ym = \\? AND a\\.branch_id = \\?/);
});


test('fixed-asset location upserts cannot move a location across branches', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, 'biz_location', 'token_location');
    const created = await requestJson(env, {
      token: 'token_location',
      method: 'POST',
      path: '/api/v2/fixed-assets/locations',
      body: {
        id: 'location_main',
        branch_id: 'branch_a',
        code: 'HQ',
        name: 'Main Location',
        idempotency_key: 'location-a',
      },
    });
    assert.equal(created.status, 200);

    const move = await requestJson(env, {
      token: 'token_location',
      method: 'POST',
      path: '/api/v2/fixed-assets/locations',
      body: {
        id: 'location_main',
        branch_id: 'branch_b',
        code: 'HQ',
        name: 'Moved Location',
        idempotency_key: 'location-b',
      },
    });
    assert.equal(move.status, 409);
    const row = sqlite.prepare(
      'SELECT branch_id, name FROM fixed_asset_locations WHERE business_id = ? AND code = ?'
    ).get('biz_location', 'HQ') as { branch_id: string; name: string };
    assert.deepEqual({ ...row }, { branch_id: 'branch_a', name: 'Main Location' });
  } finally {
    sqlite.close();
  }
});

test('asset and lease creation reject locations owned by another branch', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, 'biz_refs', 'token_refs');
    seedBranchManager(sqlite, 'biz_refs', 'staff_refs_a', 'branch_a');
    seedLocation(sqlite, 'biz_refs', 'location_b', 'branch_b', 'BR-B');

    const assetCountBefore = (sqlite.prepare(
      'SELECT COUNT(*) AS c FROM fixed_assets WHERE business_id = ?'
    ).get('biz_refs') as { c: number }).c;
    const asset = await requestJson(env, {
      token: 'token_refs',
      staffId: 'staff_refs_a',
      method: 'POST',
      path: '/api/v2/fixed-assets/assets',
      body: {
        branch_id: 'branch_a',
        location_id: 'location_b',
        name: 'Attempted Foreign-Branch Asset',
        cost_minor: 10000,
        idempotency_key: 'asset-foreign-location',
      },
    });
    assert.equal(asset.status, 404);
    const assetCountAfter = (sqlite.prepare(
      'SELECT COUNT(*) AS c FROM fixed_assets WHERE business_id = ?'
    ).get('biz_refs') as { c: number }).c;
    assert.equal(assetCountAfter, assetCountBefore);

    const lease = await requestJson(env, {
      token: 'token_refs',
      staffId: 'staff_refs_a',
      method: 'POST',
      path: '/api/v2/fixed-assets/leases',
      body: {
        branch_id: 'branch_a',
        location_id: 'location_b',
        lessor_name: 'Lessor',
        asset_description: 'Lease with foreign location',
        payment_minor: 10000,
        term_months: 12,
        idempotency_key: 'lease-foreign-location',
      },
    });
    assert.equal(lease.status, 404);
    const leaseCount = (sqlite.prepare(
      'SELECT COUNT(*) AS c FROM fixed_asset_leases WHERE business_id = ?'
    ).get('biz_refs') as { c: number }).c;
    assert.equal(leaseCount, 0);
  } finally {
    sqlite.close();
  }
});

test('lease schedule posting checks stored lease branch before replay or line access', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, 'biz_lease_scope', 'token_lease_scope');
    seedBranchManager(sqlite, 'biz_lease_scope', 'staff_lease_a', 'branch_a');
    seedLease(sqlite, 'biz_lease_scope', 'lease_branch_b', 'branch_b');

    const response = await requestJson(env, {
      token: 'token_lease_scope',
      staffId: 'staff_lease_a',
      method: 'POST',
      path: '/api/v2/fixed-assets/leases/lease_branch_b/post-period',
      body: { idempotency_key: 'lease-post-shared-key' },
    });
    assert.equal(response.status, 403);
    const row = sqlite.prepare(
      'SELECT branch_id, status FROM fixed_asset_leases WHERE business_id = ? AND id = ?'
    ).get('biz_lease_scope', 'lease_branch_b') as { branch_id: string; status: string };
    assert.deepEqual({ ...row }, { branch_id: 'branch_b', status: 'ACTIVE' });
  } finally {
    sqlite.close();
  }
});

test('branch-restricted staff cannot run business-wide deferred tax computation', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, 'biz_tax_scope', 'token_tax_scope');
    seedBranchManager(sqlite, 'biz_tax_scope', 'staff_tax_scope', 'branch_a');

    const response = await requestJson(env, {
      token: 'token_tax_scope',
      staffId: 'staff_tax_scope',
      method: 'POST',
      path: '/api/v2/fixed-assets/deferred-tax/compute',
      body: { branch_id: 'branch_a', period_ym: '2026-06', idempotency_key: 'branch-tax' },
    });
    assert.equal(response.status, 403);
    const count = (sqlite.prepare(
      'SELECT COUNT(*) AS c FROM deferred_tax_snapshots WHERE business_id = ?'
    ).get('biz_tax_scope') as { c: number }).c;
    assert.equal(count, 0);
  } finally {
    sqlite.close();
  }
});
