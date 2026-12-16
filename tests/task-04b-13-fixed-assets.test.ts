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
    assert.deepEqual(protectedRow, {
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

    const response = await requestJson(env, {
      token: 'token_config',
      staffId: 'staff_config',
      method: 'POST',
      path: '/api/v2/fixed-assets/settings',
      body: { deferred_tax_enabled: true, idempotency_key: 'branch-settings' },
    });
    assert.equal(response.status, 403);
  } finally {
    sqlite.close();
  }
});

test('fixed-asset branch-sensitive routes declare gateway scope', () => {
  const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');
  assert.match(policies, /"GET \/api\/v2\/fixed-assets\/overview": \{"kind":"business","permission":"reports\.view","branchScope":"consolidated"\}/);
  assert.match(policies, /"POST \/api\/v2\/fixed-assets\/assets\/:id\/revalue": \{"kind":"business","permission":"ledger\.post","branchScope":"branch"\}/);
  assert.match(policies, /"POST \/api\/v2\/fixed-assets\/leases\/:id\/post-period": \{"kind":"business","permission":"ledger\.post","branchScope":"branch"\}/);
});
