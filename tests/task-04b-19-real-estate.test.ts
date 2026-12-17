import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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
    JWT_SECRET: hash('maze-task-04b-19-real-estate-test'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, businessId: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: 'Real Estate Isolation Test',
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'Real Estate',
    tax_regime: 'vat_registered',
    branch_ids: ['main', 'branch_b'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const state = JSON.stringify({
    skus: [], sales: [], restocks: [], dispatches: [],
    subscription_tier: 'enterprise', subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`)
    .run(businessId, businessId, profile, `${businessId}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'real-estate-test', ?, ?)`)
    .run(hash(token), `session_${businessId}`, businessId, nowSec + 86_400, now, now);
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'dual', 1)`).run(businessId, state, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, 'Real Estate Isolation Test', ?, ?)`).run(`org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, 'Real Estate Isolation Test', 1, ?, ?)`)
    .run(`entity_${businessId}`, `org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Real Estate', 'Real Estate Isolation Test', 'ACTIVE', ?, ?)`)
    .run(businessId, businessId, `org_${businessId}`, `entity_${businessId}`, now, now);
  for (const [i, branchId] of ['main', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`)
      .run(businessId, branchId, `entity_${businessId}`, branchId.toUpperCase(), branchId, i === 0 ? 1 : 0, now, now);
  }
  seedRealEstateRows(sqlite, businessId, now);
}

function seedRealEstateRows(sqlite: DatabaseSync, businessId: string, now: string) {
  for (const branchId of ['main', 'branch_b']) {
    const suffix = branchId === 'main' ? 'main' : 'b';
    const landlordId = `landlord_${suffix}`;
    const propertyId = `property_${suffix}`;
    const unitId = `unit_${suffix}`;
    const tenantId = `tenant_${suffix}`;
    const leaseId = `lease_${suffix}`;
    const invoiceId = `invoice_${suffix}`;
    sqlite.prepare(`INSERT INTO re_landlords (
      id, business_id, branch_id, landlord_code, full_name, payout_method,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'bank', ?, ?)`)
      .run(landlordId, businessId, branchId, `LL-${suffix}`, `Landlord ${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO re_properties (
      id, business_id, branch_id, landlord_id, property_code, name, property_type,
      listing_mode, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'RESIDENTIAL', 'MANAGED_RENTAL', ?, ?)`)
      .run(propertyId, businessId, branchId, landlordId, `PR-${suffix}`, `Property ${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO re_units (
      id, business_id, branch_id, property_id, unit_code, unit_name,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(unitId, businessId, branchId, propertyId, `U-${suffix}`, `Unit ${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO re_tenants (
      id, business_id, branch_id, tenant_code, full_name, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(tenantId, businessId, branchId, `T-${suffix}`, `Tenant ${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO re_leases (
      id, business_id, branch_id, lease_no, property_id, unit_id, tenant_id,
      start_date, end_date, billing_day, monthly_rent_minor, service_charge_minor,
      deposit_required_minor, deposit_held_minor, tax_ty_cd, escalation_pct_bps,
      status, idempotency_key, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, '2026-01-01', '2027-12-31', 1, 100000, 0, 0, 0, 'D', 0, 'ACTIVE', ?, 'seed', ?, ?)`)
      .run(leaseId, businessId, branchId, `L-${suffix}`, propertyId, unitId, tenantId, `lease-seed-${suffix}`, now, now);
    sqlite.prepare(`INSERT INTO re_invoices (
      id, business_id, branch_id, invoice_no, property_id, unit_id, lease_id, tenant_id,
      period_ym, issue_date, due_date, invoice_kind, source, rent_minor, service_charge_minor,
      utility_minor, tax_minor, total_minor, paid_minor, balance_minor, status,
      idempotency_key, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-12', '2026-12-01', '2026-12-05', 'RENT', 'MANUAL',
      100000, 0, 0, 0, 100000, 0, 100000, 'OPEN', ?, 'seed', ?, ?)`)
      .run(invoiceId, businessId, branchId, `INV-${suffix}`, propertyId, unitId, leaseId, tenantId, `invoice-seed-${suffix}`, now, now);
  }
}

async function call(
  env: TestEnv,
  token: string,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  staffId?: string,
  idempotencyKey?: string
) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (staffId) {
    headers['x-staff-id'] = staffId;
    Object.assign(headers, await signStaffHeaders(env, headers));
  }
  const response = await workerApp.fetch(new Request(`https://maze-real-estate.test${path}`, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
  }), env);
  const raw = await response.text();
  return { status: response.status, data: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('Real Estate resource access is branch-filtered and cross-branch references fail before replay or writes', async () => {
  const { sqlite, env } = setup();
  const businessId = 'biz_real_estate_19';
  const token = 'real-estate-owner-token';
  const staffId = 'real_estate_manager';
  seedBusiness(sqlite, businessId, token);
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main' WHERE id = ? AND business_id = ?")
    .run(`ra_${businessId}_${staffId}`, businessId);

  try {
    const bootstrap = await call(env, token, 'GET', '/api/v2/real-estate/bootstrap?branch_id=main', undefined, staffId);
    assert.equal(bootstrap.status, 200);
    for (const key of [
      'landlords', 'properties', 'units', 'tenants', 'leases', 'deposit_movements',
      'invoices', 'payments', 'meter_readings', 'service_charge_pools', 'reminders',
      'maintenance_requests', 'landlord_statements', 'tax_assessments', 'rent_jobs',
    ]) {
      const rows = bootstrap.data[key] as Array<{ branch_id?: string }>;
      assert.ok(Array.isArray(rows), key);
      assert.ok(rows.every((row) => !row.branch_id || row.branch_id === 'main'), `${key} leaked a foreign branch`);
    }
    assert.deepEqual((bootstrap.data.properties as Array<{ id: string }>).map((row) => row.id), ['property_main']);
    assert.deepEqual((bootstrap.data.invoices as Array<{ id: string }>).map((row) => row.id), ['invoice_main']);

    const foreignLandlordUpdate = await call(env, token, 'POST', '/api/v2/real-estate/landlords', {
      id: 'landlord_b', full_name: 'Attempted cross-branch edit', branch_id: 'main',
    }, staffId, 'real-estate-foreign-landlord');
    assert.equal(foreignLandlordUpdate.status, 403);
    const landlord = sqlite.prepare('SELECT full_name, branch_id FROM re_landlords WHERE id = ?')
      .get('landlord_b') as { full_name: string; branch_id: string };
    assert.equal(landlord.full_name, 'Landlord b');
    assert.equal(landlord.branch_id, 'branch_b');

    const foreignLease = await call(env, token, 'POST', '/api/v2/real-estate/leases', {
      branch_id: 'main', unit_id: 'unit_b', tenant_id: 'tenant_b',
      start_date: '2026-12-01', end_date: '2027-12-01', monthly_rent_minor: 50000,
    }, staffId, 'real-estate-foreign-lease');
    assert.equal(foreignLease.status, 403);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM re_leases WHERE business_id = ?')
      .get(businessId) as { n: number }).n, 2);

    const foreignPayment = await call(env, token, 'POST', '/api/v2/real-estate/payments', {
      branch_id: 'main', invoice_id: 'invoice_b', amount_minor: 1000, payment_date: '2026-12-17',
    }, staffId, 'real-estate-foreign-payment');
    assert.equal(foreignPayment.status, 403);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM re_payments WHERE business_id = ?')
      .get(businessId) as { n: number }).n, 0);

    const mainCreate = await call(env, token, 'POST', '/api/v2/real-estate/landlords', {
      branch_id: 'main', full_name: 'Main replay scope landlord', landlord_code: 'LL-MAIN-IDEM',
    }, undefined, 'same-real-estate-idempotency-key');
    const branchCreate = await call(env, token, 'POST', '/api/v2/real-estate/landlords', {
      branch_id: 'branch_b', full_name: 'Branch B replay scope landlord', landlord_code: 'LL-B-IDEM',
    }, undefined, 'same-real-estate-idempotency-key');
    assert.equal(mainCreate.status, 201);
    assert.equal(branchCreate.status, 201);
    assert.notEqual((mainCreate.data.landlord as { id: string }).id, (branchCreate.data.landlord as { id: string }).id);
    const sameBranchReplay = await call(env, token, 'POST', '/api/v2/real-estate/landlords', {
      branch_id: 'main', full_name: 'Main replay scope landlord', landlord_code: 'LL-MAIN-IDEM',
    }, undefined, 'same-real-estate-idempotency-key');
    assert.equal(sameBranchReplay.status, 200);
    assert.equal((sameBranchReplay.data.landlord as { id: string }).id, (mainCreate.data.landlord as { id: string }).id);

    const mainCreate = await call(env, token, 'POST', '/api/v2/real-estate/landlords', {
      branch_id: 'main', full_name: 'Main replay scope landlord', landlord_code: 'LL-MAIN-IDEM',
    }, undefined, 'same-real-estate-idempotency-key');
    const branchCreate = await call(env, token, 'POST', '/api/v2/real-estate/landlords', {
      branch_id: 'branch_b', full_name: 'Branch B replay scope landlord', landlord_code: 'LL-B-IDEM',
    }, undefined, 'same-real-estate-idempotency-key');
    assert.equal(mainCreate.status, 201);
    assert.equal(branchCreate.status, 201);
    assert.notEqual((mainCreate.data.landlord as { id: string }).id, (branchCreate.data.landlord as { id: string }).id);
    const sameBranchReplay = await call(env, token, 'POST', '/api/v2/real-estate/landlords', {
      branch_id: 'main', full_name: 'Main replay scope landlord', landlord_code: 'LL-MAIN-IDEM',
    }, undefined, 'same-real-estate-idempotency-key');
    assert.equal(sameBranchReplay.status, 200);
    assert.equal((sameBranchReplay.data.landlord as { id: string }).id, (mainCreate.data.landlord as { id: string }).id);
  } finally {
    sqlite.close();
  }
});

test('All 20 Real Estate routes retain explicit gateway policies and branch-aware resource guards', () => {
  const source = readFileSync('worker/modules/realEstate/routes.ts', 'utf8');
  const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');
  const expected = [
    'GET /api/v2/real-estate/bootstrap',
    'POST /api/v2/real-estate/landlords',
    'POST /api/v2/real-estate/properties',
    'POST /api/v2/real-estate/units',
    'POST /api/v2/real-estate/tenants',
    'POST /api/v2/real-estate/leases',
    'POST /api/v2/real-estate/leases/:id/terminate',
    'POST /api/v2/real-estate/deposits',
    'POST /api/v2/real-estate/jobs/rent-invoicing',
    'POST /api/v2/real-estate/invoices',
    'POST /api/v2/real-estate/payments',
    'POST /api/v2/real-estate/meters',
    'POST /api/v2/real-estate/meters/:id/bill',
    'POST /api/v2/real-estate/service-charges/allocate',
    'POST /api/v2/real-estate/arrears/remind',
    'POST /api/v2/real-estate/maintenance',
    'POST /api/v2/real-estate/landlord-statements',
    'POST /api/v2/real-estate/landlord-statements/:id/settle',
    'POST /api/v2/real-estate/tax/assess',
    'POST /api/v2/real-estate/policies',
  ];
  for (const route of expected) {
    assert.ok(policies.includes(`"${route}"`), `missing gateway policy: ${route}`);
    assert.ok(source.includes(route.slice(route.indexOf('/api/v2/'))), `missing handler path: ${route}`);
  }
  assert.match(source, /function scopeRealEstateIdempotencyKey\\(branchId: string, operation: string, key: string\\)/);
  assert.equal((source.match(/scopeRealEstateIdempotencyKey\\(branchId,/g) || []).length, 19);
  assert.match(policies, /POST \/api\/v2\/real-estate\/leases\/:id\/terminate.*branchScope":"branch"/);
  assert.match(source, /function scopeRealEstateIdempotencyKey\(branchId: string, operation: string, key: string\)/);
  assert.match(source, /scopeRealEstateIdempotencyKey\(branchId, 'landlords'/);
  assert.match(source, /scopeRealEstateIdempotencyKey\(branchId, 'lease-terminate'/);
  assert.match(source, /assertRealEstateResourceBranch\(env\.DB, businessId, 're_units', cleanText\(body\.unit_id, 64\), branchId, 'Unit', new Set\(\), true\)/);
  assert.match(source, /assertRealEstateResourceBranch\(env\.DB, businessId, 're_invoices', cleanText\(body\.invoice_id, 64\), branchId, 'Invoice', new Set\(\), true\)/);
});
