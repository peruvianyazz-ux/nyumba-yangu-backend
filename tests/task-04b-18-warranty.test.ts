import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];
const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256('maze-04b-18-warranty-test-secret'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedWarrantyBusiness(sqlite: DatabaseSync, businessId: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: 'Warranty Isolation Test',
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'Electronics, Mobile & Appliances',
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
    VALUES (?, ?, ?, ?, 'warranty-04b18-test', ?, ?)`)
    .run(sha256(token), `sess_${businessId}`, businessId, nowSec + 86_400, now, now);
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'dual', 1)`).run(businessId, state, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, 'Warranty Isolation Test', ?, ?)`).run(`org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, 'Warranty Isolation Test', 1, ?, ?)`)
    .run(`entity_${businessId}`, `org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Electronics, Mobile & Appliances', 'Warranty Isolation Test', 'ACTIVE', ?, ?)`)
    .run(businessId, businessId, `org_${businessId}`, `entity_${businessId}`, now, now);
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`)
    .run(businessId, `entity_${businessId}`, now, now);
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'branch_b', ?, 'B', 'Branch B', 0, 1, ?, ?)`)
    .run(businessId, `entity_${businessId}`, now, now);

  sqlite.prepare(`INSERT INTO vendor_skus (
    business_id, id, branch_id, sku_code, barcode, name, category, unit,
    cost_price_minor, sell_price_minor, updated_at
  ) VALUES
    (?, 'sku_main', 'main', 'MAIN-001', '990001', 'Main device', 'Phones', 'pcs', 10000, 15000, ?),
    (?, 'sku_b', 'branch_b', 'BR-B-001', '990002', 'Branch B device', 'Phones', 'pcs', 10000, 15000, ?),
    (?, 'sku_b_accessory', 'branch_b', 'BR-B-ACC', '990003', 'Branch B accessory', 'Accessories', 'pcs', 1000, 2000, ?)`)
    .run(businessId, now, businessId, now, businessId, now);
}

function seedMainBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string) {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main' WHERE id = ? AND business_id = ?")
    .run(`ra_${businessId}_${staffId}`, businessId);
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
  const response = await workerApp.fetch(new Request(`https://worker.test${path}`, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  }), env);
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) as Record<string, any> : {} };
}

test('Warranty datasets and every direct-resource workflow stay within the authorized branch', async () => {
  const { sqlite, env } = setup();
  const businessId = 'biz_warranty_04b18';
  const token = 'token_warranty_04b18';
  const staffId = 'staff_warranty_main';
  try {
    seedWarrantyBusiness(sqlite, businessId, token);
    seedMainBranchManager(sqlite, businessId, staffId);

    const serialB = await call(env, token, 'POST', '/api/v2/warranty/serials/capture', {
      branch_id: 'branch_b', capture_mode: 'RECEIPT', sku_id: 'sku_b',
      serial_no: 'SERIAL-B-001', item_name: 'Branch B device', warranty_months: 12,
    }, undefined, 'seed-serial-b1');
    assert.equal(serialB.status, 201);
    const serialBId = String(serialB.data.serial_unit_id);

    const serialB2 = await call(env, token, 'POST', '/api/v2/warranty/serials/capture', {
      branch_id: 'branch_b', capture_mode: 'RECEIPT', sku_id: 'sku_b',
      serial_no: 'SERIAL-B-002', item_name: 'Branch B replacement device', warranty_months: 12,
    }, undefined, 'seed-serial-b2');
    assert.equal(serialB2.status, 201);
    const serialB2Id = String(serialB2.data.serial_unit_id);

    const warrantyB = await call(env, token, 'POST', '/api/v2/warranty/registrations', {
      branch_id: 'branch_b', serial_unit_id: serialBId,
      customer_name: 'Branch B Customer', warranty_months: 12,
    }, undefined, 'seed-warranty-b');
    assert.equal(warrantyB.status, 201);
    const warrantyBId = String(warrantyB.data.warranty_registration_id);

    const accessoryB = await call(env, token, 'POST', '/api/v2/warranty/accessories', {
      branch_id: 'branch_b', primary_sku_id: 'sku_b',
      accessory_sku_id: 'sku_b_accessory', primary_sku_name: 'Branch B device',
      accessory_sku_name: 'Branch B accessory', compatibility_type: 'RECOMMENDED',
    }, undefined, 'seed-accessory-b');
    assert.equal(accessoryB.status, 201);
    const accessoryBId = String(accessoryB.data.link_id);

    const repairB = await call(env, token, 'POST', '/api/v2/warranty/repairs', {
      branch_id: 'branch_b', serial_unit_id: serialBId,
      warranty_registration_id: warrantyBId, item_name: 'Branch B device',
      fault_description: 'Screen not responding',
    }, undefined, 'seed-repair-b');
    assert.equal(repairB.status, 201);
    const repairBId = String(repairB.data.repair_order_id);

    const claimB = await call(env, token, 'POST', '/api/v2/warranty/supplier-claims', {
      branch_id: 'branch_b', supplier_name: 'Branch B Supplier',
      item_name: 'Branch B device', defect_summary: 'Factory defect',
      serial_unit_id: serialBId, warranty_registration_id: warrantyBId,
      recognize_receivable: false, expected_recovery_minor: 5000,
    }, undefined, 'seed-claim-b');
    assert.equal(claimB.status, 201);
    const claimBId = String(claimB.data.claim_id);
    const warrantyStatusBefore = (sqlite.prepare('SELECT status FROM warranty_registrations WHERE business_id = ? AND id = ?').get(businessId, warrantyBId) as { status: string }).status;

    const provisionB = await call(env, token, 'POST', '/api/v2/warranty/provisions/sync', {
      branch_id: 'branch_b', amount_minor: 5000, effective_date: '2026-12-17',
      title: 'Branch B warranty provision',
    }, undefined, 'seed-provision-b');
    assert.equal(provisionB.status, 201);
    const provisionBId = String(provisionB.data.provision_id);
    const provisionBefore = sqlite.prepare('SELECT remaining_minor, branch_id FROM provisions WHERE business_id = ? AND id = ?')
      .get(businessId, provisionBId) as { remaining_minor: number; branch_id: string };

    const ruleB = await call(env, token, 'POST', '/api/v2/warranty/rules', {
      branch_id: 'branch_b', id: 'rule_branch_b_only', rule_key: 'DEFAULT_WARRANTY_MONTHS',
      value_int: 24, unit: 'months', effective_from: '2026-12-17',
    }, undefined, 'seed-rule-b');
    assert.equal(ruleB.status, 201);

    const bootstrapMain = await call(env, token, 'GET', '/api/v2/warranty/bootstrap?branch_id=main&as_of_date=2026-12-17');
    assert.equal(bootstrapMain.status, 200);
    assert.equal(bootstrapMain.data.serial_units.some((row: any) => row.id === serialBId), false);
    assert.equal(bootstrapMain.data.warranties.some((row: any) => row.id === warrantyBId), false);
    assert.equal(bootstrapMain.data.accessory_links.some((row: any) => row.id === accessoryBId), false);
    assert.equal(bootstrapMain.data.repair_orders.some((row: any) => row.id === repairBId), false);
    assert.equal(bootstrapMain.data.supplier_claims.some((row: any) => row.id === claimBId), false);
    assert.equal(bootstrapMain.data.provisions.some((row: any) => row.id === provisionBId), false);
    assert.equal(bootstrapMain.data.rules.some((row: any) => row.id === 'rule_branch_b_only'), false);

    const reportsMain = await call(env, token, 'GET', '/api/v2/warranty/reports?branch_id=main&as_of_date=2026-12-17');
    assert.equal(reportsMain.status, 200);
    const accessoriesMain = await call(env, token, 'GET', '/api/v2/warranty/accessories?branch_id=main&sku_id=sku_b');
    assert.equal(accessoriesMain.status, 200);
    assert.equal((accessoriesMain.data.links as unknown[]).length, 0);

    const foreignCapture = await call(env, token, 'POST', '/api/v2/warranty/serials/capture', {
      branch_id: 'main', capture_mode: 'RECEIPT', sku_id: 'sku_main',
      serial_no: 'SERIAL-B-001', item_name: 'Attempted branch reassignment',
    }, staffId, 'foreign-serial-capture');
    assert.equal(foreignCapture.status, 404);

    const foreignRegistration = await call(env, token, 'POST', '/api/v2/warranty/registrations', {
      branch_id: 'main', warranty_id: warrantyBId, status: 'VOIDED',
    }, staffId, 'foreign-registration-update');
    assert.equal(foreignRegistration.status, 404);

    const foreignAccessoryCreate = await call(env, token, 'POST', '/api/v2/warranty/accessories', {
      branch_id: 'main', primary_sku_id: 'sku_main', accessory_sku_id: 'sku_b',
      primary_sku_name: 'Main device', accessory_sku_name: 'Foreign accessory',
    }, staffId, 'foreign-accessory-create');
    assert.equal(foreignAccessoryCreate.status, 404);

    const foreignAccessoryRemove = await call(env, token, 'POST', '/api/v2/warranty/accessories/remove', {
      id: accessoryBId,
    }, staffId, 'foreign-accessory-remove');
    assert.ok(foreignAccessoryRemove.status === 403 || foreignAccessoryRemove.status === 404);

    const foreignRepairCreate = await call(env, token, 'POST', '/api/v2/warranty/repairs', {
      branch_id: 'main', serial_unit_id: serialBId, warranty_registration_id: warrantyBId,
      item_name: 'Foreign device', fault_description: 'Cross-branch attempt',
    }, staffId, 'foreign-repair-create');
    assert.equal(foreignRepairCreate.status, 404);

    const foreignRepairStatus = await call(env, token, 'POST', `/api/v2/warranty/repairs/${repairBId}/status`, {
      status: 'COMPLETED',
    }, staffId, 'foreign-repair-status');
    assert.ok(foreignRepairStatus.status === 403 || foreignRepairStatus.status === 404);

    const foreignRefurb = await call(env, token, 'POST', '/api/v2/warranty/refurbish', {
      branch_id: 'main', serial_unit_id: serialB2Id, condition_grade: 'GRADE_A',
      original_cost_minor: 10000, refurb_cost_minor: 0, assessed_value_minor: 10000,
      resale_price_minor: 10000,
    }, staffId, 'foreign-refurbish');
    assert.equal(foreignRefurb.status, 404);

    const foreignReplacement = await call(env, token, 'POST', '/api/v2/warranty/replacements', {
      branch_id: 'main', original_serial_unit_id: serialBId,
      replacement_serial_unit_id: serialB2Id, replacement_cost_minor: 0,
    }, staffId, 'foreign-replacement');
    assert.equal(foreignReplacement.status, 404);

    const foreignClaimCreate = await call(env, token, 'POST', '/api/v2/warranty/supplier-claims', {
      branch_id: 'main', supplier_name: 'Foreign Supplier', item_name: 'Foreign device',
      defect_summary: 'Cross-branch claim', serial_unit_id: serialBId,
      recognize_receivable: false,
    }, staffId, 'foreign-claim-create');
    assert.equal(foreignClaimCreate.status, 404);

    const foreignClaimSettle = await call(env, token, 'POST', `/api/v2/warranty/supplier-claims/${claimBId}/settle`, {
      settlement_method: 'CREDIT_NOTE', recovered_minor: 1000,
    }, staffId, 'foreign-claim-settle');
    assert.ok(foreignClaimSettle.status === 403 || foreignClaimSettle.status === 404);

    const foreignRuleCollision = await call(env, token, 'POST', '/api/v2/warranty/rules', {
      branch_id: 'main', id: 'rule_branch_b_only', rule_key: 'DEFAULT_WARRANTY_MONTHS',
      value_int: 6, unit: 'months', effective_from: '2026-12-17',
    }, staffId, 'foreign-rule-collision');
    assert.equal(foreignRuleCollision.status, 404);

    const globalRuleDenied = await call(env, token, 'POST', '/api/v2/warranty/rules', {
      branch_id: '*', rule_key: 'DEFAULT_WARRANTY_MONTHS', value_int: 6,
      unit: 'months', effective_from: '2026-12-17',
    }, staffId, 'branch-global-rule');
    assert.ok(globalRuleDenied.status === 403 || globalRuleDenied.status === 404);

    const releaseFromWrongBranch = await call(env, token, 'POST', '/api/v2/warranty/provisions/sync', {
      branch_id: 'main', amount_minor: -1000, effective_date: '2026-12-17',
    }, staffId, 'foreign-provision-release');
    assert.equal(releaseFromWrongBranch.status, 409);
    const provisionAfter = sqlite.prepare('SELECT remaining_minor, branch_id FROM provisions WHERE business_id = ? AND id = ?')
      .get(businessId, provisionBId) as { remaining_minor: number; branch_id: string };
    assert.equal(provisionAfter.branch_id, 'branch_b');
    assert.equal(provisionAfter.remaining_minor, provisionBefore.remaining_minor);

    const sharedKeyMain = await call(env, token, 'POST', '/api/v2/warranty/serials/capture', {
      branch_id: 'main', capture_mode: 'RECEIPT', sku_id: 'sku_main',
      serial_no: 'SERIAL-IDEM-MAIN', item_name: 'Main branch item',
    }, undefined, 'shared-warranty-serial-key');
    const sharedKeyBranchB = await call(env, token, 'POST', '/api/v2/warranty/serials/capture', {
      branch_id: 'branch_b', capture_mode: 'RECEIPT', sku_id: 'sku_b',
      serial_no: 'SERIAL-IDEM-B', item_name: 'Branch B item',
    }, undefined, 'shared-warranty-serial-key');
    assert.equal(sharedKeyMain.status, 201);
    assert.equal(sharedKeyBranchB.status, 201);
    assert.notEqual(sharedKeyMain.data.serial_unit_id, sharedKeyBranchB.data.serial_unit_id);
    const replayMain = await call(env, token, 'POST', '/api/v2/warranty/serials/capture', {
      branch_id: 'main', capture_mode: 'RECEIPT', sku_id: 'sku_main',
      serial_no: 'SERIAL-IDEM-MAIN', item_name: 'Main branch item',
    }, undefined, 'shared-warranty-serial-key');
    assert.equal(replayMain.status, 200);
    assert.equal(replayMain.data.serial_unit_id, sharedKeyMain.data.serial_unit_id);

    assert.equal((sqlite.prepare('SELECT branch_id FROM item_serial_units WHERE business_id = ? AND id = ?').get(businessId, serialBId) as {branch_id:string}).branch_id, 'branch_b');
    assert.equal((sqlite.prepare('SELECT status FROM warranty_registrations WHERE business_id = ? AND id = ?').get(businessId, warrantyBId) as {status:string}).status, warrantyStatusBefore);
    assert.equal((sqlite.prepare('SELECT active FROM accessory_compatibility_links WHERE business_id = ? AND id = ?').get(businessId, accessoryBId) as {active:number}).active, 1);
    assert.equal((sqlite.prepare('SELECT status FROM repair_orders WHERE business_id = ? AND id = ?').get(businessId, repairBId) as {status:string}).status, 'INTAKE');
    assert.equal((sqlite.prepare('SELECT status FROM supplier_warranty_claims WHERE business_id = ? AND id = ?').get(businessId, claimBId) as {status:string}).status, 'SUBMITTED');
  } finally {
    sqlite.close();
  }
});
