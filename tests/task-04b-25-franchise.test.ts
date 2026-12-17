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
    JWT_SECRET: hash('maze-task-04b-25-franchise-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, id: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: id, county: 'Nairobi', town: 'Nairobi',
    business_type: 'retail_duka', branch_ids: ['branch_a', 'branch_b'],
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
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a' WHERE id = ? AND business_id = ?")
    .run(`ra_${businessId}_${staffId}`, businessId);
}

function seedNetwork(sqlite: DatabaseSync, businessId: string, id: string, code = id) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO franchise_networks (id, business_id, network_code, name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, businessId, code, `Network ${id}`, businessId, now, now);
}

function seedFranchisee(sqlite: DatabaseSync, businessId: string, id: string, networkId: string, branchId: string, code = id) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO franchisees (
    id, business_id, network_id, branch_id, franchisee_code, franchisee_name, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, businessId, networkId, branchId, code, `Franchisee ${id}`, businessId, now, now);
}

function seedInvoice(sqlite: DatabaseSync, businessId: string, id: string, franchiseeId: string, networkId: string, branchId: string, status: 'DRAFT' | 'ISSUED') {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO franchise_royalty_invoices (
    id, business_id, branch_id, network_id, franchisee_id, invoice_no, period_ym, invoice_date,
    reported_sales_minor, subtotal_minor, tax_minor, total_minor, paid_minor, status,
    idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, '2026-01', '2026-01-31', 10000, 1000, 0, 1000, 0, ?, ?, ?, ?, ?)`).run(
    id, businessId, branchId, networkId, franchiseeId, `INV-${id}`, status, `seed_${id}`, businessId, now, now
  );
}

function seedDocument(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO documents (
    id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size, uploaded_by,
    linked_entity, filename, storage_backend, inline_fallback, created_at, updated_at
  ) VALUES (?, ?, ?, 'uploaded_document', ?, ?, 'application/pdf', 8, ?, NULL, ?, 'inline_d1', 'test', ?, ?)`).run(
    id, businessId, branchId, `test/${id}`, hash(id), businessId, `${id}.pdf`, now, now
  );
}

function seedReplay(sqlite: DatabaseSync, businessId: string, key: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO sync_idempotency (
    business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
  ) VALUES (?, ?, 'franchise_royalty_invoices', 'foreign-row', 'applied', ?, ?, ?)`).run(
    businessId, key, JSON.stringify({ ok: true, secret: 'must-not-replay' }), now, Math.floor(Date.now() / 1000) + 3600
  );
}

async function call(env: TestEnv, token: string, method: string, path: string, body?: Record<string, unknown>, staffId?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`, Accept: 'application/json',
    'Content-Type': 'application/json', 'X-Requested-With': 'maze-web',
  };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-25.test${path}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

test('franchise invoice operations authorize the stored franchisee branch before replay', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_franchise_scope', 'token_franchise_scope');
    seedNetwork(sqlite, 'biz_franchise_scope', 'network_scope');
    seedFranchisee(sqlite, 'biz_franchise_scope', 'franchisee_b', 'network_scope', 'branch_b');
    seedInvoice(sqlite, 'biz_franchise_scope', 'invoice_issue_b', 'franchisee_b', 'network_scope', 'branch_b', 'DRAFT');
    seedInvoice(sqlite, 'biz_franchise_scope', 'invoice_pay_b', 'franchisee_b', 'network_scope', 'branch_b', 'ISSUED');
    seedBranchManager(sqlite, 'biz_franchise_scope', 'staff_franchise_a');

    seedReplay(sqlite, 'biz_franchise_scope', 'branch_b:franchise:invoice-generate:franchisee_b:foreign-generate');
    seedReplay(sqlite, 'biz_franchise_scope', 'branch_b:franchise:invoice:invoice_issue_b:issue:foreign-issue');
    seedReplay(sqlite, 'biz_franchise_scope', 'branch_b:franchise:invoice:invoice_pay_b:pay:foreign-pay');

    const franchiseeCreate = await call(env, 'token_franchise_scope', 'POST', '/api/v2/franchise/franchisees', {
      branch_id: 'branch_b', network_id: 'network_scope', franchisee_code: 'DENIED',
      franchisee_name: 'Foreign branch franchisee', idempotency_key: 'foreign-franchisee-create',
    }, 'staff_franchise_a');
    assert.equal(franchiseeCreate.status, 403);

    const generate = await call(env, 'token_franchise_scope', 'POST', '/api/v2/franchise/invoices/generate', {
      franchisee_id: 'franchisee_b', reported_sales_minor: 10000, idempotency_key: 'foreign-generate',
    }, 'staff_franchise_a');
    assert.equal(generate.status, 403);
    assert.notEqual(generate.json.secret, 'must-not-replay');

    const issue = await call(env, 'token_franchise_scope', 'POST', '/api/v2/franchise/invoices/invoice_issue_b/issue', {
      idempotency_key: 'foreign-issue',
    }, 'staff_franchise_a');
    assert.equal(issue.status, 403);
    assert.notEqual(issue.json.secret, 'must-not-replay');

    const pay = await call(env, 'token_franchise_scope', 'POST', '/api/v2/franchise/invoices/invoice_pay_b/pay', {
      paid_minor: 1000, idempotency_key: 'foreign-pay',
    }, 'staff_franchise_a');
    assert.equal(pay.status, 403);
    assert.notEqual(pay.json.secret, 'must-not-replay');

    assert.equal((sqlite.prepare('SELECT status FROM franchise_royalty_invoices WHERE id = ?').get('invoice_issue_b') as {status:string}).status, 'DRAFT');
    assert.equal((sqlite.prepare('SELECT paid_minor FROM franchise_royalty_invoices WHERE id = ?').get('invoice_pay_b') as {paid_minor:number}).paid_minor, 0);
    assert.equal((await call(env, 'token_franchise_scope', 'GET', '/api/v2/franchise/overview', undefined, 'staff_franchise_a')).status, 403);
    assert.equal((await call(env, 'token_franchise_scope', 'GET', '/api/v2/franchise/reports/consolidated', undefined, 'staff_franchise_a')).status, 403);
  } finally {
    sqlite.close();
  }
});

test('franchise resource IDs and linked schedule/document references cannot cross tenants or networks', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_franchise_owner', 'token_franchise_owner');
    seedBusiness(sqlite, 'biz_franchise_foreign', 'token_franchise_foreign');
    seedNetwork(sqlite, 'biz_franchise_owner', 'network_owner');
    seedNetwork(sqlite, 'biz_franchise_owner', 'network_owner_two');
    seedNetwork(sqlite, 'biz_franchise_foreign', 'network_shared');
    seedFranchisee(sqlite, 'biz_franchise_owner', 'franchisee_owner', 'network_owner', 'branch_a');
    seedFranchisee(sqlite, 'biz_franchise_foreign', 'franchisee_shared', 'network_shared', 'branch_b');
    seedInvoice(sqlite, 'biz_franchise_foreign', 'invoice_foreign', 'franchisee_shared', 'network_shared', 'branch_b', 'ISSUED');
    const now = new Date().toISOString();
    sqlite.prepare(`INSERT INTO franchise_fee_schedules (
      id, business_id, network_id, schedule_code, name, fee_type, effective_from, created_by, created_at, updated_at
    ) VALUES ('schedule_shared', 'biz_franchise_foreign', 'network_shared', 'SHARED', 'Shared', 'ROYALTY_PCT_REVENUE', '2026-01-01', 'biz_franchise_foreign', ?, ?)`).run(now, now);
    seedDocument(sqlite, 'biz_franchise_owner', 'document_branch_b', 'branch_b');

    const networkCollision = await call(env, 'token_franchise_owner', 'POST', '/api/v2/franchise/networks', {
      id: 'network_shared', network_code: 'ATTACK', name: 'Overwritten network', idempotency_key: 'network-collision',
    });
    assert.equal(networkCollision.status, 409);
    assert.equal((sqlite.prepare('SELECT name FROM franchise_networks WHERE id = ?').get('network_shared') as {name:string}).name, 'Network network_shared');

    const franchiseeCollision = await call(env, 'token_franchise_owner', 'POST', '/api/v2/franchise/franchisees', {
      id: 'franchisee_shared', branch_id: 'branch_a', network_id: 'network_owner',
      franchisee_code: 'ATTACK', franchisee_name: 'Overwritten franchisee', idempotency_key: 'franchisee-collision',
    });
    assert.equal(franchiseeCollision.status, 409);
    assert.equal((sqlite.prepare('SELECT franchisee_name FROM franchisees WHERE id = ?').get('franchisee_shared') as {franchisee_name:string}).franchisee_name, 'Franchisee franchisee_shared');

    const docMismatch = await call(env, 'token_franchise_owner', 'POST', '/api/v2/franchise/franchisees', {
      branch_id: 'branch_a', network_id: 'network_owner', franchisee_code: 'DOC-MISMATCH',
      franchisee_name: 'Document mismatch', contract_document_id: 'document_branch_b', idempotency_key: 'doc-mismatch',
    });
    assert.equal(docMismatch.status, 404);

    const scheduleCollision = await call(env, 'token_franchise_owner', 'POST', '/api/v2/franchise/fee-schedules', {
      id: 'schedule_shared', network_id: 'network_owner', schedule_code: 'ATTACK', name: 'Overwritten schedule',
      fee_type: 'ROYALTY_PCT_REVENUE', effective_from: '2026-01-01', idempotency_key: 'schedule-collision',
    });
    assert.equal(scheduleCollision.status, 409);

    const scheduleMismatch = await call(env, 'token_franchise_owner', 'POST', '/api/v2/franchise/fee-schedules', {
      network_id: 'network_owner_two', franchisee_id: 'franchisee_owner',
      schedule_code: 'WRONG-NETWORK', name: 'Wrong network schedule',
      fee_type: 'ROYALTY_PCT_REVENUE', effective_from: '2026-01-01', idempotency_key: 'schedule-network-mismatch',
    });
    assert.equal(scheduleMismatch.status, 409);

    const foreignInvoice = await call(env, 'token_franchise_owner', 'POST', '/api/v2/franchise/invoices/invoice_foreign/issue', {
      idempotency_key: 'foreign-invoice-id',
    });
    assert.equal(foreignInvoice.status, 404);
    const foreignPayment = await call(env, 'token_franchise_owner', 'POST', '/api/v2/franchise/invoices/invoice_foreign/pay', {
      paid_minor: 100, idempotency_key: 'foreign-invoice-payment-id',
    });
    assert.equal(foreignPayment.status, 404);
  } finally {
    sqlite.close();
  }
});
