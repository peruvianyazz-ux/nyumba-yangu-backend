import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { signStaffToken } from '../worker/modules/_shared/staffToken.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

// Task 04A-3: server.ts mirrors 04A-1 staff token issuance, verification, rate limiting,
// and error codes/messages identically to the Worker.

const CASHIER_PIN = '4821';
const ACCOUNTANT_PIN = '5932';
const OWNER_PASSWORD = 'OwnerPass!2026';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createWorkerEnv(extra: Record<string, string> = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: 'test-04a3-jwt-secret',
    R2_SIGNING_SECRET: 'test-04a3-r2-secret',
    ...extra,
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedWorkerAccount(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    passwordHash?: { salt: string; iterations: number; hash: string };
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Shop`,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const salt = opts.passwordHash?.salt || 'salt';
  const iterations = opts.passwordHash?.iterations || 100_000;
  const hash = opts.passwordHash?.hash || 'hash';

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, ?, ?, ?, 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, salt, iterations, hash, vendorProfile, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, '04a3-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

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
    .run(`org_${opts.uid}`, opts.uid, `${opts.username} Shop`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.username} Shop`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, `${opts.username} Shop`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

function seedWorkerStaff(
  sqlite: DatabaseSync,
  opts: {
    businessId: string;
    staffId: string;
    name: string;
    role: 'cashier' | 'manager' | 'accountant' | 'auditor' | 'owner' | 'hr_manager';
    pin: string;
    active?: boolean;
  }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', ?, ?, ?, ?)`
    )
    .run(
      opts.staffId,
      opts.businessId,
      opts.name,
      opts.role,
      sha256Hex(`maze-staff:salt:${opts.pin}`),
      opts.active === false ? 0 : 1,
      opts.active === false ? 'inactive' : 'active',
      nowIso
    );

  sqlite
    .prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, ?, 'business', ?, ?, ?, ?, ?)`
    )
    .run(
      `ra_${opts.businessId}_${opts.staffId}`,
      opts.businessId,
      opts.staffId,
      opts.staffId,
      opts.role,
      opts.businessId,
      opts.active === false ? 0 : 1,
      opts.businessId,
      nowIso,
      nowIso
    );
}

async function workerReq(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST';
    path: string;
    token?: string;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
  }
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(opts.headers || {}),
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const req = new Request(`https://04a3.test${opts.path}`, {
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

async function nodeHttpReq(opts: {
  port: number;
  method: 'GET' | 'POST';
  path: string;
  token?: string;
  headers?: Record<string, string>;
  body?: Record<string, unknown>;
}) {
  const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(opts.headers || {}),
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(payload));
  }

  return await new Promise<{ status: number; json: Record<string, unknown> }>((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: opts.port,
        path: opts.path,
        method: opts.method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            json = { raw: text };
          }
          resolve({ status: res.statusCode || 0, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

test('04A-3: server.ts and Worker return identical answers for valid, forged, expired, cross-session, mismatched, and legacy staff tokens', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-04a3-node-'));
  const prevEnv = {
    HOUSEHOLD_DATA_DIR: process.env.HOUSEHOLD_DATA_DIR,
    MAZE_NO_LISTEN: process.env.MAZE_NO_LISTEN,
    ENVIRONMENT: process.env.ENVIRONMENT,
    NODE_ENV: process.env.NODE_ENV,
    REQUIRE_STAFF_TOKEN: process.env.REQUIRE_STAFF_TOKEN,
    VERCEL: process.env.VERCEL,
  };

  process.env.HOUSEHOLD_DATA_DIR = tmpDir;
  process.env.MAZE_NO_LISTEN = '1';
  process.env.ENVIRONMENT = 'local';
  process.env.NODE_ENV = 'development';
  delete process.env.REQUIRE_STAFF_TOKEN;
  delete process.env.VERCEL;

  const {
    encodePayload,
    hashPassword,
    HouseholdStore,
    TOKEN_KEY_PREFIX,
    tokenDigest,
    USER_RECORD_PREFIX,
    VENDOR_STATE_PREFIX,
  } = await import('../server/storage.ts');
  const serverMod = await import('../server.ts');
  const nodeApp = serverMod.default;
  const httpServer = http.createServer(nodeApp);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = httpServer.address();
  assert.ok(addr && typeof addr === 'object');
  const port = addr.port;

  try {
    const store = HouseholdStore.create();
    const { sqlite, env } = createWorkerEnv();

    const pwSalt = crypto.randomBytes(16).toString('hex');
    const pwHash = hashPassword(OWNER_PASSWORD, pwSalt, 100_000);

    const seedBothAccounts = async (uid: string, username: string, token: string, extraToken?: string) => {
      seedWorkerAccount(sqlite, {
        uid,
        username,
        token,
        passwordHash: { salt: pwSalt, iterations: 100_000, hash: pwHash },
      });
      const nowIso = new Date().toISOString();
      const nowSec = Math.floor(Date.now() / 1000);
      if (extraToken) {
        sqlite
          .prepare(
            `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
             VALUES (?, ?, ?, ?, '04a3-test-2', ?, ?)`
          )
          .run(sha256Hex(extraToken), `sess_${uid}_2`, uid, nowSec + 86_400, nowIso, nowIso);
      }

      const userRecord = {
        uid,
        username,
        salt: pwSalt,
        iterations: 100_000,
        hash: pwHash,
        admin: false,
        role: 'vendor' as const,
        msg_visible: true,
        vendor_profile: {
          shop_name: `${username} Shop`,
          county: 'Nairobi',
          town: 'Westlands',
          business_type: 'Retail & Wholesale',
          tax_regime: 'vat_registered' as const,
          branch_ids: ['main'],
        },
        approved: true,
        email: `${uid}@example.com`,
        email_verified: true,
        pending: false,
        pending_email: null,
        created: nowIso,
        created_ts: nowSec,
      };
      await store.kv.set(USER_RECORD_PREFIX + uid, JSON.stringify(userRecord));

      for (const tok of extraToken ? [token, extraToken] : [token]) {
        await store.kv.setEx(
          TOKEN_KEY_PREFIX + tokenDigest(tok),
          JSON.stringify({
            id: `sess_${uid}_${tok}`,
            uid,
            user: username,
            scope: 'full',
            expires: Math.floor(Date.now() / 1000) + 86_400,
            device_label: '04a3-test',
            created: nowIso,
            last_seen: nowIso,
          }),
          86_400
        );
      }
    };

    const seedBothVendorStaff = async (
      uid: string,
      members: Array<{
        id: string;
        name: string;
        role: 'cashier' | 'manager' | 'accountant' | 'auditor' | 'owner' | 'hr_manager';
        pin: string;
        active?: boolean;
      }>
    ) => {
      const nowIso = new Date().toISOString();
      for (const m of members) {
        seedWorkerStaff(sqlite, {
          businessId: uid,
          staffId: m.id,
          name: m.name,
          role: m.role,
          pin: m.pin,
          active: m.active,
        });
      }
      const nodeStaff = members.map((m) => ({
        id: m.id,
        shop_uid: uid,
        name: m.name,
        role: m.role,
        active: m.active !== false,
        status: m.active === false ? ('paused_by_downgrade' as const) : ('active' as const),
        created: nowIso,
        pin_salt: 'salt',
        pin_hash: crypto.createHash('sha256').update(`salt:${m.pin}`).digest('hex'),
      }));
      await store.kv.set(
        VENDOR_STATE_PREFIX + uid,
        encodePayload({
          skus: [],
          restocks: [],
          sales: [],
          pos_events: [],
          staff: nodeStaff,
          // This parity test exercises staff-token revocation, not free-tier staff limits.
          subscription_tier: 'enterprise',
          subscription_billing: 'monthly',
          subscription_paid_until: new Date(Date.now() + 90 * 86_400_000).toISOString(),
        })
      );
    };

    await seedBothAccounts('biz_a', 'owner_a', 'tok_a', 'tok_a2');
    await seedBothAccounts('biz_b', 'owner_b', 'tok_b');
    await seedBothVendorStaff('biz_a', [
      { id: 'stf_cash_a', name: 'Cashier A', role: 'cashier', pin: CASHIER_PIN, active: true },
      { id: 'stf_mgr_a', name: 'Manager A', role: 'manager', pin: '2222', active: true },
      { id: 'stf_hr_a', name: 'HR Manager A', role: 'hr_manager', pin: '3333', active: true },
      { id: 'stf_acct_a', name: 'Accountant A', role: 'accountant', pin: ACCOUNTANT_PIN, active: true },
      { id: 'stf_dead_a', name: 'Inactive A', role: 'cashier', pin: '7777', active: false },
    ]);
    await seedBothVendorStaff('biz_b', [
      { id: 'stf_cash_b', name: 'Cashier B', role: 'cashier', pin: '1111', active: true },
    ]);

    await seedBothAccounts('biz_c', 'household_c', 'tok_c');
    sqlite.prepare("UPDATE users SET role = 'consumer', vendor_profile = NULL WHERE uid = 'biz_c'").run();
    const householdRecord = JSON.parse((await store.kv.get(USER_RECORD_PREFIX + 'biz_c')) || '{}') as Record<string, unknown>;
    householdRecord.role = 'consumer';
    householdRecord.vendor_profile = null;
    await store.kv.set(USER_RECORD_PREFIX + 'biz_c', JSON.stringify(householdRecord));

    const both = async (opts: {
      method: 'GET' | 'POST';
      path: string;
      token?: string;
      headers?: Record<string, string>;
      body?: Record<string, unknown>;
    }) => {
      const [worker, node] = await Promise.all([
        workerReq(env, opts),
        nodeHttpReq({ port, ...opts }),
      ]);
      return { worker, node };
    };

    const householdPromotion = await both({
      method: 'POST',
      path: '/api/profile/settings',
      token: 'tok_c',
      body: {
        enable_vendor: true,
        vendor_profile: {
          shop_name: 'Unauthorised Shop',
          county: 'Nairobi',
          town: 'Westlands',
          exact_location: 'Test location',
          business_type: 'Retail & Wholesale',
        },
      },
    });
    assert.equal(householdPromotion.worker.status, 403);
    assert.equal(householdPromotion.node.status, 403);
    assert.deepEqual(householdPromotion.node.json, householdPromotion.worker.json);
    assert.equal((sqlite.prepare("SELECT role FROM users WHERE uid = 'biz_c'").get() as { role: string }).role, 'consumer');
    const householdAfter = JSON.parse((await store.kv.get(USER_RECORD_PREFIX + 'biz_c')) || '{}') as Record<string, unknown>;
    assert.equal(householdAfter.role, 'consumer');
    assert.equal(householdAfter.vendor_profile, null);

    // 1. PIN verification parity (bad format, wrong PIN, owner password, valid PIN)
    const badPin = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_a',
      body: { pin: '12' },
    });
    assert.equal(badPin.worker.status, 400);
    assert.equal(badPin.node.status, badPin.worker.status);
    assert.deepEqual(badPin.node.json, badPin.worker.json);

    const wrongPin = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_a',
      body: { pin: '0000' },
    });
    assert.equal(wrongPin.worker.status, 401);
    assert.equal(wrongPin.node.status, wrongPin.worker.status);
    assert.deepEqual(wrongPin.node.json, wrongPin.worker.json);
    assert.equal(wrongPin.node.json.staff_token, undefined);

    const wrongPw = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_a',
      body: { password: 'wrong-password' },
    });
    assert.equal(wrongPw.worker.status, 401);
    assert.equal(wrongPw.node.status, wrongPw.worker.status);
    assert.deepEqual(wrongPw.node.json, wrongPw.worker.json);

    const okPw = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_a',
      body: { password: OWNER_PASSWORD },
    });
    assert.equal(okPw.worker.status, 200);
    assert.equal(okPw.node.status, okPw.worker.status);
    assert.deepEqual(okPw.node.json, okPw.worker.json);
    assert.equal(okPw.node.json.staff_token, undefined);

    const okCashier = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_a',
      body: { pin: CASHIER_PIN },
    });
    assert.equal(okCashier.worker.status, 200);
    assert.equal(okCashier.node.status, 200);
    const workerCashierToken = String(okCashier.worker.json.staff_token || '');
    const nodeCashierToken = String(okCashier.node.json.staff_token || '');
    assert.match(workerCashierToken, /^stf1\./);
    assert.match(nodeCashierToken, /^stf1\./);
    assert.equal(okCashier.node.json.unlocked_owner, okCashier.worker.json.unlocked_owner);
    assert.equal(
      (okCashier.node.json.staff as { id?: string }).id,
      (okCashier.worker.json.staff as { id?: string }).id
    );
    assert.equal(
      (okCashier.node.json.staff as { role?: string }).role,
      (okCashier.worker.json.staff as { role?: string }).role
    );

    const okAccountant = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_a',
      body: { pin: ACCOUNTANT_PIN },
    });
    assert.equal(okAccountant.worker.status, 200);
    assert.equal(okAccountant.node.status, 200);
    const workerAcctToken = String(okAccountant.worker.json.staff_token || '');
    const nodeAcctToken = String(okAccountant.node.json.staff_token || '');

    const okManager = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_a',
      body: { pin: '2222' },
    });
    assert.equal(okManager.worker.status, 200);
    assert.equal(okManager.node.status, 200);
    const nodeManagerToken = String(okManager.node.json.staff_token || '');
    assert.match(nodeManagerToken, /^stf1\./);

    const managerCanReadStaff = await both({
      method: 'GET',
      path: '/api/business/staff',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeManagerToken },
    });
    assert.equal(managerCanReadStaff.worker.status, 403);
    assert.equal(managerCanReadStaff.node.status, 403);

    const cashierCannotReadStaff = await both({
      method: 'GET',
      path: '/api/business/staff',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeCashierToken },
    });
    assert.equal(cashierCannotReadStaff.worker.status, 403);
    assert.equal(cashierCannotReadStaff.node.status, 403);

    const okHr = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_a',
      body: { pin: '3333' },
    });
    assert.equal(okHr.worker.status, 200);
    assert.equal(okHr.node.status, 200);
    const hrToken = String(okHr.worker.json.staff_token || '');
    assert.match(hrToken, /^stf1\./);

    const hrCanCreateSupervisor = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      headers: { 'x-staff-token': hrToken },
      body: { id: 'stf_new_supervisor', name: 'New Supervisor', role: 'supervisor', active: true },
    });
    assert.equal(hrCanCreateSupervisor.worker.status, 200, JSON.stringify(hrCanCreateSupervisor.worker.json));
    assert.equal(hrCanCreateSupervisor.node.status, 200, JSON.stringify(hrCanCreateSupervisor.node.json));
    assert.equal((sqlite.prepare("SELECT role FROM shop_staff WHERE id = 'stf_new_supervisor'").get() as { role: string }).role, 'supervisor');

    const firstHrIdentity = sqlite.prepare(
      "SELECT id, employee_code, full_name, staff_id FROM hr_employees WHERE business_id = 'biz_a' AND staff_id = 'stf_new_supervisor'"
    ).get() as { id: string; employee_code: string; full_name: string; staff_id: string } | undefined;
    assert.ok(firstHrIdentity, 'saving operational staff must provision a linked ERP employee');
    assert.equal(firstHrIdentity.full_name, 'New Supervisor');
    assert.equal(firstHrIdentity.staff_id, 'stf_new_supervisor');
    assert.match(firstHrIdentity.employee_code, /^EMP-[A-F0-9]{16}$/);
    sqlite.prepare(
      "UPDATE hr_employees SET department = 'Finance', job_title = 'Finance Supervisor', verification_status = 'VERIFIED' WHERE id = ?"
    ).run(firstHrIdentity.id);

    const hrStaffRename = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      headers: { 'x-staff-token': hrToken },
      body: { id: 'stf_new_supervisor', name: 'Updated Supervisor', role: 'supervisor', active: true },
    });
    assert.equal(hrStaffRename.worker.status, 200, JSON.stringify(hrStaffRename.worker.json));
    assert.equal(hrStaffRename.node.status, 200, JSON.stringify(hrStaffRename.node.json));
    const linkedAfterRename = sqlite.prepare(
      "SELECT id, employee_code, full_name, department, job_title, verification_status FROM hr_employees WHERE business_id = 'biz_a' AND staff_id = 'stf_new_supervisor'"
    ).get() as { id: string; employee_code: string; full_name: string; department: string; job_title: string; verification_status: string };
    assert.equal(linkedAfterRename.id, firstHrIdentity.id);
    assert.equal(linkedAfterRename.employee_code, firstHrIdentity.employee_code);
    assert.equal(linkedAfterRename.full_name, 'Updated Supervisor');
    assert.equal(linkedAfterRename.department, 'Finance');
    assert.equal(linkedAfterRename.job_title, 'Finance Supervisor');
    assert.equal(linkedAfterRename.verification_status, 'VERIFIED');
    assert.equal(
      (sqlite.prepare("SELECT COUNT(*) AS count FROM hr_employees WHERE business_id = 'biz_a' AND staff_id = 'stf_new_supervisor'").get() as { count: number }).count,
      1
    );

    const hrCannotPostManualJournal = await both({
      method: 'POST',
      path: '/api/business/erp/manual-journal',
      token: 'tok_a',
      headers: { 'x-staff-token': hrToken },
      body: { date: '2026-06-15', description: 'HR must not post', lines: [] },
    });
    assert.equal(hrCannotPostManualJournal.worker.status, 403);
    assert.equal(hrCannotPostManualJournal.node.status, 403);

    const hrCannotAssignLegacyManager = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      headers: { 'x-staff-token': hrToken },
      body: { id: 'stf_new_legacy_manager', name: 'Legacy Manager', role: 'manager', active: true },
    });
    assert.equal(hrCannotAssignLegacyManager.worker.status, 403);
    assert.equal(hrCannotAssignLegacyManager.node.status, 403);

    const hrCannotDemoteAnotherHr = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      headers: { 'x-staff-token': hrToken },
      body: { id: 'stf_hr_a', name: 'HR Manager A', role: 'cashier', active: true },
    });
    assert.equal(hrCannotDemoteAnotherHr.worker.status, 403);
    assert.equal(hrCannotDemoteAnotherHr.node.status, 403);

    const managerSubscriptionDenied = await both({
      method: 'GET',
      path: '/api/business/subscription/payments',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeManagerToken },
    });
    assert.equal(managerSubscriptionDenied.worker.status, 403);
    assert.equal(managerSubscriptionDenied.node.status, 403);

    // Sensitive settings and employee administration are owner/authorised-HR only.
    const managerSettingsDenied = await both({
      method: 'GET',
      path: '/api/business/mpesa/config',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeManagerToken },
    });
    assert.equal(managerSettingsDenied.worker.status, 403);
    assert.equal(managerSettingsDenied.node.status, 403);

    const managerCannotAssignOwner = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeManagerToken },
      body: { name: 'Forbidden Owner', role: 'owner', active: false },
    });
    assert.equal(managerCannotAssignOwner.worker.status, 403);
    assert.equal(managerCannotAssignOwner.node.status, 403);

    const managerCanManageStaff = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeManagerToken },
      body: { id: 'stf_new_cash', name: 'New Cashier', role: 'cashier', active: false },
    });
    assert.equal(managerCanManageStaff.worker.status, 403, JSON.stringify(managerCanManageStaff.worker.json));
    assert.equal(managerCanManageStaff.node.status, 403, JSON.stringify(managerCanManageStaff.node.json));

    const managerCanCreateAuditor = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeManagerToken },
      body: { id: 'stf_new_auditor', name: 'New Auditor', role: 'auditor', active: false },
    });
    assert.equal(managerCanCreateAuditor.worker.status, 403);
    assert.equal(managerCanCreateAuditor.node.status, 403);
    assert.equal(sqlite.prepare("SELECT 1 FROM shop_staff WHERE id = 'stf_new_auditor'").get(), undefined);

    const cashierCannotManageStaff = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeCashierToken },
      body: { id: 'stf_new_cash_2', name: 'Forbidden Cashier', role: 'cashier', pin: '3334' },
    });
    assert.equal(cashierCannotManageStaff.worker.status, 403);
    assert.equal(cashierCannotManageStaff.node.status, 403);

    const cashierCannotCreateRestock = await both({
      method: 'POST',
      path: '/api/business/restocks/manage',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeCashierToken },
      body: { id: 'missing_restock' },
    });
    assert.equal(cashierCannotCreateRestock.worker.status, 403);
    assert.equal(cashierCannotCreateRestock.node.status, 403);

    const cashierCannotAdjustInventory = await both({
      method: 'POST',
      path: '/api/business/skus/bulk',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeCashierToken },
      body: { upserts: [], delete_ids: [] },
    });
    assert.equal(cashierCannotAdjustInventory.worker.status, 403);
    assert.equal(cashierCannotAdjustInventory.node.status, 403);

    const cashierCanOpenShift = await both({
      method: 'POST',
      path: '/api/business/shifts/open',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeCashierToken },
      body: { register_name: 'Cashier Till', opening_float_kes: 0, opened_by_id: 'stf_cash_a' },
    });
    assert.equal(cashierCanOpenShift.worker.status, 200, JSON.stringify(cashierCanOpenShift.worker.json));
    assert.equal(cashierCanOpenShift.node.status, 200, JSON.stringify(cashierCanOpenShift.node.json));

    // Changing the manager's assigned role invalidates the previous signed staff token on both runtimes.
    const managerRoleChanged = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      body: { id: 'stf_mgr_a', name: 'Manager A', role: 'accountant', active: true },
    });
    assert.equal(managerRoleChanged.worker.status, 200);
    assert.equal(managerRoleChanged.node.status, 200);

    const revokedManagerToken = await both({
      method: 'POST',
      path: '/api/business/staff/save',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeManagerToken },
      body: { id: 'stf_new_cash_3', name: 'Stale Token Cashier', role: 'cashier', active: false },
    });
    // The stale token is rejected as revoked, identically on both runtimes.
    assert.equal(revokedManagerToken.worker.status, 401);
    assert.equal(revokedManagerToken.node.status, 401);
    assert.deepEqual(revokedManagerToken.node.json, revokedManagerToken.worker.json);
    assert.equal((revokedManagerToken.node.json as { code?: string }).code, 'STAFF_TOKEN_REVOKED');

    // 2. Valid tokens (including cross-issued Worker<->server.ts tokens and spoofed x-staff-role)
    for (const tokenLabel of [
      ['worker-minted cashier', workerCashierToken],
      ['server.ts-minted cashier', nodeCashierToken],
    ] as const) {
      const validCashier = await both({
        method: 'POST',
        path: '/api/business/sales/manage',
        token: 'tok_a',
        headers: { 'x-staff-token': tokenLabel[1] },
        body: { id: 'missing_sale' },
      });
      assert.equal(validCashier.worker.status, 404, `${tokenLabel[0]} passes staff guard on worker`);
      assert.equal(validCashier.node.status, validCashier.worker.status, `${tokenLabel[0]} status parity`);
      assert.deepEqual(validCashier.node.json, validCashier.worker.json, `${tokenLabel[0]} body parity`);

      // Spoofed x-staff-role header must be ignored when x-staff-token is present.
      const spoofedRole = await both({
        method: 'POST',
        path: '/api/business/sales/manage',
        token: 'tok_a',
        headers: { 'x-staff-token': tokenLabel[1], 'x-staff-role': 'accountant' },
        body: { id: 'missing_sale' },
      });
      assert.equal(spoofedRole.worker.status, 404);
      assert.equal(spoofedRole.node.status, spoofedRole.worker.status);
      assert.deepEqual(spoofedRole.node.json, spoofedRole.worker.json);
    }

    // Valid accountant token (and spoofed manager role) must be rejected with identical 403.
    for (const acctTok of [workerAcctToken, nodeAcctToken]) {
      const acctBlocked = await both({
        method: 'POST',
        path: '/api/business/restocks/manage',
        token: 'tok_a',
        headers: { 'x-staff-token': acctTok, 'x-staff-role': 'manager' },
        body: { id: 'missing_restock' },
      });
      assert.equal(acctBlocked.worker.status, 403);
      assert.equal(acctBlocked.node.status, acctBlocked.worker.status);
      assert.deepEqual(acctBlocked.node.json, acctBlocked.worker.json);
    }

    // 3. Forged, tampered, expired, cross-session, and cross-business tokens -> identical 401
    const [prefix, payloadPart, macPart] = nodeCashierToken.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        sid: 'stf_cash_a',
        uid: 'biz_a',
        exp: Math.floor(Date.now() / 1000) + 9999,
      })
    ).toString('base64url');
    // Always change the MAC, even when its original suffix already happens to be AA.
    const forgedMac = `${macPart.startsWith('A') ? 'B' : 'A'}${macPart.slice(1)}`;
    const expiredToken = await signStaffToken(sha256Hex('tok_a'), {
      sid: 'stf_cash_a',
      uid: 'biz_a',
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    const wrongOwnerToken = await signStaffToken(sha256Hex('tok_a'), {
      sid: 'stf_cash_b',
      uid: 'biz_b',
      exp: Math.floor(Date.now() / 1000) + 600,
    });

    const invalidCases: Array<{ name: string; sessionToken: string; staffToken: string }> = [
      { name: 'forged literal', sessionToken: 'tok_a', staffToken: 'stf1.e30.AAAA' },
      { name: 'tampered payload', sessionToken: 'tok_a', staffToken: `${prefix}.${tamperedPayload}.${macPart}` },
      { name: 'bad mac', sessionToken: 'tok_a', staffToken: `${prefix}.${payloadPart}.${forgedMac}` },
      { name: 'malformed', sessionToken: 'tok_a', staffToken: 'not-a-staff-token' },
      { name: 'expired', sessionToken: 'tok_a', staffToken: expiredToken },
      { name: 'cross-session same owner', sessionToken: 'tok_a2', staffToken: nodeCashierToken },
      { name: 'cross-session other owner', sessionToken: 'tok_b', staffToken: nodeCashierToken },
      { name: 'wrong owner claim', sessionToken: 'tok_a', staffToken: wrongOwnerToken },
    ];

    for (const c of invalidCases) {
      const res = await both({
        method: 'POST',
        path: '/api/business/restocks/manage',
        token: c.sessionToken,
        headers: { 'x-staff-token': c.staffToken },
        body: { id: 'missing_restock' },
      });
      assert.equal(res.worker.status, 401, `${c.name}: worker status`);
      assert.equal(res.node.status, res.worker.status, `${c.name}: node status matches worker`);
      assert.deepEqual(res.node.json, res.worker.json, `${c.name}: node json matches worker`);
      assert.equal((res.node.json as { code?: string }).code, 'STAFF_TOKEN_INVALID');
    }

    // 4. Mismatched header, inactive staff, and unknown staff -> identical 403 + code
    const mismatch = await both({
      method: 'POST',
      path: '/api/business/restocks/manage',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeCashierToken, 'x-staff-id': 'stf_acct_a' },
      body: { id: 'missing_restock' },
    });
    assert.equal(mismatch.worker.status, 403);
    assert.equal(mismatch.node.status, mismatch.worker.status);
    assert.deepEqual(mismatch.node.json, mismatch.worker.json);

    const inactiveToken = await signStaffToken(sha256Hex('tok_a'), {
      sid: 'stf_dead_a',
      uid: 'biz_a',
      exp: Math.floor(Date.now() / 1000) + 600,
    });
    const inactiveRes = await both({
      method: 'POST',
      path: '/api/business/restocks/manage',
      token: 'tok_a',
      headers: { 'x-staff-token': inactiveToken },
      body: { id: 'missing_restock' },
    });
    assert.equal(inactiveRes.worker.status, 403);
    assert.equal(inactiveRes.node.status, inactiveRes.worker.status);
    assert.deepEqual(inactiveRes.node.json, inactiveRes.worker.json);

    const ghostToken = await signStaffToken(sha256Hex('tok_a'), {
      sid: 'stf_ghost',
      uid: 'biz_a',
      exp: Math.floor(Date.now() / 1000) + 600,
    });
    const ghostRes = await both({
      method: 'POST',
      path: '/api/business/restocks/manage',
      token: 'tok_a',
      headers: { 'x-staff-token': ghostToken },
      body: { id: 'missing_restock' },
    });
    assert.equal(ghostRes.worker.status, 403);
    assert.equal(ghostRes.node.status, ghostRes.worker.status);
    assert.deepEqual(ghostRes.node.json, ghostRes.worker.json);

    // 5. Unsigned staff headers are rejected on both backends whether or not REQUIRE_STAFF_TOKEN is set
    const legacyAcct = await both({
      method: 'POST',
      path: '/api/business/restocks/manage',
      token: 'tok_a',
      headers: { 'x-staff-id': 'stf_acct_a' },
      body: { id: 'missing_restock' },
    });
    assert.equal(legacyAcct.worker.status, 401);
    assert.equal((legacyAcct.worker.json as { code?: string }).code, 'STAFF_TOKEN_REQUIRED');
    assert.equal(legacyAcct.node.status, legacyAcct.worker.status);
    assert.deepEqual(legacyAcct.node.json, legacyAcct.worker.json);

    const legacyEscalation = await both({
      method: 'POST',
      path: '/api/business/restocks/manage',
      token: 'tok_a',
      headers: { 'x-staff-id': 'stf_cash_a', 'x-staff-role': 'manager' },
      body: { id: 'missing_restock' },
    });
    assert.equal(legacyEscalation.worker.status, 401);
    assert.equal((legacyEscalation.worker.json as { code?: string }).code, 'STAFF_TOKEN_REQUIRED');
    assert.equal(legacyEscalation.node.status, legacyEscalation.worker.status);
    assert.deepEqual(legacyEscalation.node.json, legacyEscalation.worker.json);

    const legacyDisallowedRole = await both({
      method: 'POST',
      path: '/api/business/restocks/manage',
      token: 'tok_a',
      headers: { 'x-staff-role': 'owner' },
      body: { id: 'missing_restock' },
    });
    assert.equal(legacyDisallowedRole.worker.status, 401);
    assert.equal((legacyDisallowedRole.worker.json as { code?: string }).code, 'STAFF_TOKEN_REQUIRED');
    assert.equal(legacyDisallowedRole.node.status, legacyDisallowedRole.worker.status);
    assert.deepEqual(legacyDisallowedRole.node.json, legacyDisallowedRole.worker.json);

    // Enable REQUIRE_STAFF_TOKEN=true on both backends
    process.env.REQUIRE_STAFF_TOKEN = 'true';
    (env as unknown as { REQUIRE_STAFF_TOKEN?: string }).REQUIRE_STAFF_TOKEN = 'true';

    const strictHeaderCases: Array<Record<string, string>> = [
      { 'x-staff-id': 'stf_cash_a' },
      { 'x-staff-role': 'manager' },
      { 'x-staff-id': 'stf_acct_a', 'x-staff-role': 'accountant' },
    ];
    for (const hdrs of strictHeaderCases) {
      const strictRes = await both({
        method: 'POST',
        path: '/api/business/restocks/manage',
        token: 'tok_a',
        headers: hdrs,
        body: { id: 'missing_restock' },
      });
      assert.equal(strictRes.worker.status, 401);
      assert.equal(strictRes.node.status, strictRes.worker.status);
      assert.deepEqual(strictRes.node.json, strictRes.worker.json);
      assert.equal((strictRes.node.json as { code?: string }).code, 'STAFF_TOKEN_REQUIRED');
    }

    // Valid x-staff-token still works when REQUIRE_STAFF_TOKEN=true
    const strictValid = await both({
      method: 'POST',
      path: '/api/business/sales/manage',
      token: 'tok_a',
      headers: { 'x-staff-token': nodeCashierToken },
      body: { id: 'missing_sale' },
    });
    assert.equal(strictValid.worker.status, 404, JSON.stringify(strictValid.worker.json));
    assert.equal(strictValid.node.status, strictValid.worker.status);
    assert.deepEqual(strictValid.node.json, strictValid.worker.json);

    // 6. PIN rate limiting parity (10 wrong attempts -> 429; correct PIN resets before limit)
    for (let i = 0; i < 3; i += 1) {
      const r = await both({
        method: 'POST',
        path: '/api/business/staff/verify-pin',
        token: 'tok_b',
        body: { pin: '0000' },
      });
      assert.equal(r.worker.status, 401);
      assert.equal(r.node.status, 401);
    }
    const resetRes = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_b',
      body: { pin: '1111' },
    });
    assert.equal(resetRes.worker.status, 200);
    assert.equal(resetRes.node.status, 200);

    for (let i = 0; i < 10; i += 1) {
      const r = await both({
        method: 'POST',
        path: '/api/business/staff/verify-pin',
        token: 'tok_b',
        body: { pin: '0000' },
      });
      assert.equal(r.worker.status, 401);
      assert.equal(r.node.status, 401);
    }
    const locked = await both({
      method: 'POST',
      path: '/api/business/staff/verify-pin',
      token: 'tok_b',
      body: { pin: '1111' },
    });
    assert.equal(locked.worker.status, 429);
    assert.equal(locked.node.status, locked.worker.status);
    assert.match(
      String(locked.worker.json.error),
      /^Too many wrong PIN attempts\. Try again in about [56] min\.$/
    );
    assert.match(
      String(locked.node.json.error),
      /^Too many wrong PIN attempts\. Try again in about [56] min\.$/
    );
    assert.equal(locked.node.json.staff_token, undefined);
  } finally {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const key of [
      'HOUSEHOLD_DATA_DIR',
      'MAZE_NO_LISTEN',
      'ENVIRONMENT',
      'NODE_ENV',
      'REQUIRE_STAFF_TOKEN',
      'VERCEL',
    ] as const) {
      if (prevEnv[key] === undefined) delete process.env[key];
      else process.env[key] = prevEnv[key];
    }
  }
});
