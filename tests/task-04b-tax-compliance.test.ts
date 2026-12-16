import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { signStaffHeaders } from './helpers/staffHeaders.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';


type TestEnv = Parameters<typeof workerApp.fetch>[1];

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256Hex('maze-04b-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function seedBusiness(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; branches?: string[] }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Shop`;
  const branches = opts.branches || ['main'];
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered',
    branch_ids: branches,
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible,
    vendor_profile, approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(
    opts.uid, opts.username, vendorProfile, `${opts.uid}@example.test`, nowIso, nowSec
  );
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, '04b-7-test', ?, ?)`).run(
    sha256Hex(opts.token), `session_${opts.uid}`, opts.uid, nowSec + 3600, nowIso, nowIso
  );
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'tables', 1)`).run(
    opts.uid,
    JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [], subscription_tier: 'enterprise', subscription_billing: 'monthly', subscription_paid_until: paidUntil }),
    nowIso
  );
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)`).run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`).run(
    opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso
  );
  for (let index = 0; index < branches.length; index += 1) {
    const branchId = branches[index];
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(
      opts.uid, branchId, `ent_${opts.uid}`, branchId.toUpperCase(), `Branch ${branchId}`,
      index === 0 ? 1 : 0, nowIso, nowIso
    );
  }
}


function seedBranchAuditor(sqlite: DatabaseSync, businessId: string, staffId: string, branchId: string) {
  const nowIso = new Date().toISOString();
  sqlite.prepare(`INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
    VALUES (?, ?, ?, 'auditor', 'salt', 'hash', 1, 'active', ?)`).run(
    staffId, businessId, `Auditor ${staffId}`, nowIso
  );
  sqlite.prepare(`INSERT INTO role_assignments (
    id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id,
    active, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, 'staff', ?, 'auditor', 'branch', ?, 1, ?, ?, ?)`).run(
    `ra_${staffId}`, businessId, staffId, staffId, branchId, businessId, nowIso, nowIso
  );
}

async function requestGet(
  env: TestEnv,
  opts: { token: string; staffId: string; path: string }
) {
  const headers = await signStaffHeaders(env, {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    'x-staff-id': opts.staffId,
  });
  const response = await workerApp.fetch(new Request(`https://maze-04b.test${opts.path}`, {
    method: 'GET',
    headers,
  }), env);
  const raw = await response.text();
  let json: Record<string, unknown> = {};
  try { json = raw ? JSON.parse(raw) as Record<string, unknown> : {}; } catch { json = { raw }; }
  return { status: response.status, json };
}

function seedJurisdiction(sqlite: DatabaseSync, businessId: string, id: string) {
  const nowIso = new Date().toISOString();
  sqlite.prepare(`INSERT INTO jurisdictions (
    id, business_id, code, name, country_code, currency, effective_from,
    verification_status, active, created_at, updated_at
  ) VALUES (?, ?, 'KE', 'Kenya', 'KE', 'KES', '2026-01-01', 'VERIFIED', 1, ?, ?)`).run(
    id, businessId, nowIso, nowIso
  );
}

function seedSale(sqlite: DatabaseSync, businessId: string, id: string) {
  const nowIso = new Date().toISOString();
  sqlite.prepare(`INSERT INTO vendor_sales (business_id, id, branch_id, receipt_no, sale_date, payment_method, updated_at)
    VALUES (?, ?, 'main', ?, '2026-12-15', 'cash', ?)`).run(businessId, id, `R-${id}`, nowIso);
}

async function requestJson(
  env: TestEnv,
  opts: { token: string; path: string; body: Record<string, unknown>; idempotencyKey: string }
) {
  const response = await workerApp.fetch(new Request(`https://maze-04b.test${opts.path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'maze-web',
      'Idempotency-Key': opts.idempotencyKey,
    },
    body: JSON.stringify(opts.body),
  }), env);
  const raw = await response.text();
  let json: Record<string, unknown> = {};
  try { json = raw ? JSON.parse(raw) as Record<string, unknown> : {}; } catch { json = { raw }; }
  return { status: response.status, json };
}

test('04B-7 tax exemption IDs cannot update another business and same-business creation still works', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, { uid: 'tax_business_a', username: 'taxa', token: 'tax-token-a' });
    seedBusiness(sqlite, { uid: 'tax_business_b', username: 'taxb', token: 'tax-token-b' });
    seedJurisdiction(sqlite, 'tax_business_a', 'jur_tax_a');
    seedJurisdiction(sqlite, 'tax_business_b', 'jur_tax_b');
    const nowIso = new Date().toISOString();
    sqlite.prepare(`INSERT INTO exemptions (
      id, business_id, branch_id, jurisdiction_id, exemption_type, subject_id, certificate_ref,
      exemption_rate_bps, effective_from, verification_status, active, created_at, updated_at
    ) VALUES ('ex_shared', 'tax_business_a', 'main', 'jur_tax_a', 'CERTIFICATE', 'cert-a', 'cert-a',
      10000, '2026-01-01', 'VERIFIED', 1, ?, ?)`).run(nowIso, nowIso);

    const allowed = await requestJson(env, {
      token: 'tax-token-b',
      path: '/api/v2/tax/exemptions',
      idempotencyKey: 'tax-b-create',
      body: {
        business_id: 'tax_business_b',
        branch_id: 'main',
        id: 'ex_tax_b',
        jurisdiction_id: 'jur_tax_b',
        exemption_type: 'CERTIFICATE',
        subject_id: 'cert-b',
        certificate_ref: 'cert-b',
        exemption_rate_bps: 10000,
        effective_from: '2026-01-01',
      },
    });
    assert.equal(allowed.status, 201);

    const before = sqlite.prepare('SELECT business_id, branch_id, subject_id, certificate_ref FROM exemptions WHERE id = ?')
      .get('ex_shared') as { business_id: string; branch_id: string; subject_id: string; certificate_ref: string };
    const denied = await requestJson(env, {
      token: 'tax-token-b',
      path: '/api/v2/tax/exemptions',
      idempotencyKey: 'tax-b-foreign-id',
      body: {
        business_id: 'tax_business_b',
        branch_id: 'main',
        id: 'ex_shared',
        jurisdiction_id: 'jur_tax_b',
        exemption_type: 'CERTIFICATE',
        subject_id: 'cert-b',
        certificate_ref: 'cert-b',
        exemption_rate_bps: 10000,
        effective_from: '2026-01-01',
      },
    });
    assert.equal(denied.status, 404);
    const after = sqlite.prepare('SELECT business_id, branch_id, subject_id, certificate_ref FROM exemptions WHERE id = ?')
      .get('ex_shared');
    assert.deepEqual(after, before);
  } finally {
    sqlite.close();
  }
});


test('04B-7 fraud POS audit inputs are isolated by the owning register branch', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, {
      uid: 'fraud_business',
      username: 'fraud',
      token: 'fraud-token',
      branches: ['main', 'branch_a', 'branch_b'],
    });
    seedBranchAuditor(sqlite, 'fraud_business', 'fraud_auditor_a', 'branch_a');
    const nowIso = new Date().toISOString();
    sqlite.prepare(`INSERT INTO register_shifts (
      id, tenant_id, register_name, z_report_seq, status, opened_by_name, opened_at,
      opening_float_kes, branch_id
    ) VALUES (?, ?, 'Counter A', 'ZA', 'CLOSED', 'Auditor A', ?, 0, ?)`).run(
      'shift_branch_a', 'fraud_business', nowIso, 'branch_a'
    );
    sqlite.prepare(`INSERT INTO register_shifts (
      id, tenant_id, register_name, z_report_seq, status, opened_by_name, opened_at,
      opening_float_kes, branch_id
    ) VALUES (?, ?, 'Counter B', 'ZB', 'CLOSED', 'Auditor B', ?, 0, ?)`).run(
      'shift_branch_b', 'fraud_business', nowIso, 'branch_b'
    );
    sqlite.prepare(`INSERT INTO pos_audit_events (
      id, tenant_id, shift_id, event_type, staff_name, created_at
    ) VALUES (?, ?, ?, 'PRICE_OVERRIDE', 'Auditor A', ?)`).run(
      'audit_branch_a', 'fraud_business', 'shift_branch_a', nowIso
    );
    sqlite.prepare(`INSERT INTO pos_audit_events (
      id, tenant_id, shift_id, event_type, staff_name, created_at
    ) VALUES (?, ?, ?, 'PRICE_OVERRIDE', 'Auditor B', ?)`).run(
      'audit_branch_b', 'fraud_business', 'shift_branch_b', nowIso
    );

    const asOfDate = nowIso.slice(0, 10);
    const ownBranch = await requestGet(env, {
      token: 'fraud-token',
      staffId: 'fraud_auditor_a',
      path: `/api/v2/fraud/inputs?business_id=fraud_business&branch_id=branch_a&as_of_date=${asOfDate}`,
    });
    assert.equal(ownBranch.status, 200);
    const dataset = ownBranch.json.dataset as { pos_audit_events: Array<{ id: string }> };
    assert.ok(dataset.pos_audit_events.some((event) => event.id === 'audit_branch_a'));
    assert.equal(dataset.pos_audit_events.some((event) => event.id === 'audit_branch_b'), false);

    const otherBranch = await requestGet(env, {
      token: 'fraud-token',
      staffId: 'fraud_auditor_a',
      path: `/api/v2/fraud/inputs?business_id=fraud_business&branch_id=branch_b&as_of_date=${asOfDate}`,
    });
    assert.equal(otherBranch.status, 403);
  } finally {
    sqlite.close();
  }
});

test('04B-7 eTIMS refuses a receipt owned by another business without creating a submission', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    seedBusiness(sqlite, { uid: 'etims_business_a', username: 'etimsa', token: 'etims-token-a' });
    seedBusiness(sqlite, { uid: 'etims_business_b', username: 'etimsb', token: 'etims-token-b' });
    seedSale(sqlite, 'etims_business_a', 'sale_foreign_a');
    seedSale(sqlite, 'etims_business_b', 'sale_owned_b');

    const allowed = await requestJson(env, {
      token: 'etims-token-b',
      path: '/api/v2/etims/submissions/track',
      idempotencyKey: 'etims-b-owned-sale',
      body: {
        business_id: 'etims_business_b',
        branch_id: 'main',
        receipt_id: 'sale_owned_b',
        receipt_no: 'R-sale_owned_b',
        sales_date: '2026-12-15',
        status: 'queued',
      },
    });
    assert.equal(allowed.status, 201);
    const beforeSubmissions = Number((sqlite.prepare(
      'SELECT COUNT(*) AS count FROM etims_submissions WHERE business_id = ?'
    ).get('etims_business_b') as { count: number }).count);
    const beforeEvents = Number((sqlite.prepare(
      'SELECT COUNT(*) AS count FROM etims_submission_events WHERE business_id = ?'
    ).get('etims_business_b') as { count: number }).count);

    const denied = await requestJson(env, {
      token: 'etims-token-b',
      path: '/api/v2/etims/submissions/track',
      idempotencyKey: 'etims-b-foreign-sale',
      body: {
        business_id: 'etims_business_b',
        branch_id: 'main',
        receipt_id: 'sale_foreign_a',
        receipt_no: 'R-sale_foreign_a',
        sales_date: '2026-12-15',
        status: 'queued',
      },
    });
    assert.equal(denied.status, 404);
    assert.equal(Number((sqlite.prepare(
      'SELECT COUNT(*) AS count FROM etims_submissions WHERE business_id = ?'
    ).get('etims_business_b') as { count: number }).count), beforeSubmissions);
    assert.equal(Number((sqlite.prepare(
      'SELECT COUNT(*) AS count FROM etims_submission_events WHERE business_id = ?'
    ).get('etims_business_b') as { count: number }).count), beforeEvents);
  } finally {
    sqlite.close();
  }
});

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

function routeCount(text: string): number {
  return [...text.matchAll(/router\.(?:get|post|put|patch|delete)\(/g)].length;
}

test('04B-7 tax, eTIMS, compliance and fraud handlers retain tenant and branch resource guards', () => {
  const tax = source('../worker/modules/tax/routes.ts');
  const etims = source('../worker/modules/etims/routes.ts');
  const compliance = source('../worker/modules/compliance/routes.ts');
  const fraud = source('../worker/modules/fraud/routes.ts');

  assert.equal(routeCount(tax), 14, 'tax route inventory changed; review every route');
  assert.equal(routeCount(etims), 12, 'eTIMS route inventory changed; review every route');
  assert.equal(routeCount(compliance), 11, 'compliance route inventory changed; review every route');
  assert.equal(routeCount(fraud), 9, 'fraud route inventory changed; review every route');

  // Tax direct identifiers and related SKU/category references remain tenant-qualified.
  assert.match(tax, /WHERE business_id = \? AND id = \? LIMIT 1/);
  assert.match(tax, /FROM vendor_skus WHERE business_id = \? AND id = \? LIMIT 1/);
  assert.match(tax, /FROM tax_categories WHERE business_id = \? AND id = \? LIMIT 1/);

  assert.match(tax, /SELECT business_id, branch_id FROM exemptions WHERE id = \? LIMIT 1/);
  assert.match(tax, /WHERE exemptions.business_id = excluded.business_id/);
  assert.match(tax, /requirePermission\(ctx, 'ledger\.post', skuRow\.branch_id\)/);
  assert.match(tax, /SELECT id, branch_id FROM ar_customers WHERE business_id = \? AND id = \? LIMIT 1/);

  // eTIMS transitions and reverse-invoice inputs remain tied to the active business.
  assert.match(etims, /WHERE id = \? AND business_id = \?/);
  assert.match(etims, /WHERE business_id = \? AND branch_id = \? AND id = \? AND deleted_at IS NULL/);
  assert.match(etims, /WHERE business_id = \? AND branch_id = \? AND sku_id = \?/);

  assert.match(etims, /FROM vendor_sales[\s\S]*WHERE business_id = \? AND branch_id = \? AND id = \? AND deleted_at IS NULL/);
  assert.match(etims, /FROM journal_entries WHERE business_id = \? AND branch_id = \? AND id = \?/);
  assert.match(etims, /cleanText\(sale\.receipt_no, 80\)/);
  assert.match(etims, /cleanText\(sale\.sale_date, 10\)/);
  assert.match(etims, /WHERE s.business_id = \? AND s.branch_id = \?/);

  // Compliance direct-ID actions authorize the stored branch, not a client-supplied branch.
  assert.ok((compliance.match(/requirePermission\(ctx, 'reports\.view', existing\.branch_id\)/g) || []).length >= 2);
  assert.match(compliance, /requirePermission\(ctx, 'reports\.view', pack\.branch_id\)/);
  assert.match(compliance, /requirePermission\(ctx, 'reports\.view', row\.branch_id\)/);
  assert.match(
    compliance,
    /WHERE business_id = \? AND branch_id = \? AND pack_id = \? AND id = \?/
  );
  assert.match(compliance, /SELECT id FROM compliance_packs WHERE business_id = \? AND branch_id = \? AND id = \? LIMIT 1/);
  assert.match(compliance, /SELECT id FROM documents WHERE business_id = \? AND branch_id = \? AND id = \? LIMIT 1/);

  // POS audit events have no branch column; branch scope is derived from the owning shift.
  assert.match(
    fraud,
    /JOIN register_shifts rs ON rs\.tenant_id = pae\.tenant_id AND rs\.id = pae\.shift_id/
  );
  assert.match(fraud, /WHERE pae\.tenant_id = \? AND rs\.branch_id = \? AND pae\.created_at >= \?/);
  assert.match(fraud, /Fraud alert branch is outside the requested branch scope/);
  assert.match(fraud, /Fraud evidence branch does not match its alert branch/);
  assert.match(fraud, /function requireFraudAlertBranchAccess/);
  assert.match(fraud, /Fraud alert not found for this business and branch/);
  assert.match(fraud, /alertBranchScope \? 'AND branch_id = \?'/);
  assert.match(fraud, /WHERE business_id = \? AND branch_id = \?/);
});
