import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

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
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as { changes?: number };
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

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const r2Objects = new Map<string, Uint8Array>();
  const mockR2 = {
    async put(key: string, val: ArrayBuffer | Uint8Array) {
      const bytes = val instanceof Uint8Array ? val : new Uint8Array(val);
      r2Objects.set(key, bytes);
    },
    async get(key: string) {
      const found = r2Objects.get(key);
      if (!found) return null;
      return {
        body: found,
        httpMetadata: { contentType: 'application/octet-stream' },
        async arrayBuffer() {
          return found.buffer.slice(found.byteOffset, found.byteOffset + found.byteLength);
        },
      };
    },
  };
  const env = {
    DB: db,
    VAULT_R2: mockR2,
    R2_SIGNING_SECRET: 'test-pharmacy-signing-secret',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env, r2Objects };
}

function seedEquipmentRentalTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Tool Rental`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Utilities & Tools',
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, vendorProfile, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'test-suite', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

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
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Utilities & Tools', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Dispensary', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function apiCall(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  opts?: { idemKey?: string | null; staffId?: string; staffRole?: string }
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (opts?.staffId) headers['x-staff-id'] = opts.staffId;
  if (opts?.staffRole) headers['x-staff-role'] = opts.staffRole;
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (opts?.idemKey !== null) {
      headers['Idempotency-Key'] = opts?.idemKey || `idem_${crypto.randomUUID()}`;
    }
  }
  await signStaffHeaders(env, headers);
  const req = new Request(`https://maze.local${pathname}`, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}


test('equipment rental routes enforce branch ownership, linked resources and scoped replay', async () => {
  const { env, sqlite } = createMigratedTestEnv();
  try {
    const token = 'tok_equipment_rental_authz';
    const businessId = 'biz_equipment_rental_authz';
    seedEquipmentRentalTenant(sqlite, { uid: businessId, username: 'equipment_rental_authz', token });
    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    sqlite.prepare(`
      INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)
    `).run(businessId, 'branch_b', `ent_${businessId}`, 'BR-B', 'Branch B', now, now);
    const userProfile = JSON.parse(
      (sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get(businessId) as { vendor_profile: string }).vendor_profile
    ) as Record<string, unknown>;
    userProfile.branch_ids = ['main', 'branch_b'];
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
      .run(JSON.stringify(userProfile), businessId);

    const mainEquipment = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/equipment', {
      id: 'eq_main',
      branch_id: 'main',
      equipment_code: 'EQ-MAIN',
      serial_no: 'SER-MAIN',
      name: 'Main Branch Drill',
      category: 'OTHER',
      daily_rate_minor: 1500,
      deposit_minor: 500,
      purchase_cost_minor: 10000,
    }, { idemKey: 'same-equipment-key' });
    assert.equal(mainEquipment.status, 201);

    const branchBEquipment = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/equipment', {
      id: 'eq_branch_b',
      branch_id: 'branch_b',
      equipment_code: 'EQ-B',
      serial_no: 'SER-B',
      name: 'Branch B Generator',
      category: 'OTHER',
      daily_rate_minor: 2500,
      deposit_minor: 1000,
      purchase_cost_minor: 25000,
    }, { idemKey: 'same-equipment-key' });
    assert.equal(branchBEquipment.status, 201);
    const mainEquipmentId = (mainEquipment.json.equipment as { id: string }).id;
    const branchBEquipmentId = (branchBEquipment.json.equipment as { id: string }).id;

    const mainPolicy = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/policies', {
      branch_id: 'main',
      id: 'rpol_main_custom',
      rule_key: 'DEFAULT_DEPOSIT_PCT_BPS',
      value_int: 4500,
      effective_from: today,
    }, { idemKey: 'same-policy-key' });
    assert.equal(mainPolicy.status, 201);

    const branchBPolicy = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/policies', {
      branch_id: 'branch_b',
      id: 'rpol_branch_b_custom',
      rule_key: 'DEFAULT_DEPOSIT_PCT_BPS',
      value_int: 3500,
      effective_from: today,
    }, { idemKey: 'same-policy-key' });
    assert.equal(branchBPolicy.status, 201);

    const policyIdCollision = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/policies', {
      branch_id: 'main',
      id: 'rpol_branch_b_custom',
      rule_key: 'DEFAULT_DEPOSIT_PCT_BPS',
      value_int: 1000,
      effective_from: today,
    }, { idemKey: 'policy-cross-branch-id' });
    assert.equal(policyIdCollision.status, 409);

    const storedBranchBEquipmentBeforeContract = sqlite.prepare(
      'SELECT id, business_id, branch_id, status FROM rental_equipment WHERE id = ?'
    ).get(branchBEquipmentId) as { id: string; business_id: string; branch_id: string; status: string } | undefined;
    assert.ok(
      storedBranchBEquipmentBeforeContract,
      `Branch B equipment must exist before contract creation; response=${JSON.stringify(branchBEquipment.json)}; id=${String(branchBEquipmentId)}; rows=${JSON.stringify(sqlite.prepare('SELECT id, business_id, branch_id, serial_no FROM rental_equipment').all())}`
    );
    assert.equal(storedBranchBEquipmentBeforeContract.business_id, businessId);
    assert.equal(storedBranchBEquipmentBeforeContract.branch_id, 'branch_b');

    const contractB = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/contracts', {
      equipment_id: branchBEquipmentId,
      customer_name: 'Branch B Customer',
      rate_unit: 'DAY',
      rate_qty: 1,
      unit_rate_minor: 2500,
      start_at: now,
      due_return_at: tomorrow,
      deposit_required_minor: 0,
      deposit_held_minor: 0,
      status: 'RESERVED',
    }, { idemKey: 'branch-b-contract' });
    assert.equal(contractB.status, 201, JSON.stringify(contractB.json));
    const contractBId = (contractB.json.contract as { id: string }).id;

    const mainBootstrap = await apiCall(env, token, 'GET', '/api/v2/equipment-rental/bootstrap?branch_id=main');
    assert.equal(mainBootstrap.status, 200);
    assert.deepEqual((mainBootstrap.json.equipment as Array<{ id: string }>).map((x) => x.id), [mainEquipmentId]);
    assert.deepEqual((mainBootstrap.json.contracts as Array<{ id: string }>).map((x) => x.id), []);
    assert.ok((mainBootstrap.json.policies as Array<{ id: string }>).some((x) => x.id === 'rpol_main_custom'));
    assert.ok(!(mainBootstrap.json.policies as Array<{ id: string }>).some((x) => x.id === 'rpol_branch_b_custom'));

    const branchBBootstrap = await apiCall(env, token, 'GET', '/api/v2/equipment-rental/bootstrap?branch_id=branch_b');
    assert.equal(branchBBootstrap.status, 200);
    assert.deepEqual((branchBBootstrap.json.equipment as Array<{ id: string }>).map((x) => x.id), [branchBEquipmentId]);
    assert.deepEqual((branchBBootstrap.json.contracts as Array<{ id: string }>).map((x) => x.id), [contractBId]);
    assert.ok((branchBBootstrap.json.policies as Array<{ id: string }>).some((x) => x.id === 'rpol_branch_b_custom'));
    assert.ok((branchBBootstrap.json.policies as Array<{ id: string }>).some((x) => x.id === 'rpol_main_custom'));

    seedTestStaff(sqlite, { businessId, staffId: 'stf_rental_manager_main', role: 'manager' });
    seedTestStaff(sqlite, { businessId, staffId: 'stf_rental_accountant_main', role: 'accountant' });
    sqlite.prepare(`UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main'
      WHERE business_id = ? AND staff_id IN (?, ?)`).run(
        businessId, 'stf_rental_manager_main', 'stf_rental_accountant_main'
      );

    const staffBootstrap = await apiCall(env, token, 'GET', '/api/v2/equipment-rental/bootstrap?branch_id=main', undefined,
      { staffId: 'stf_rental_manager_main', staffRole: 'manager' });
    assert.equal(staffBootstrap.status, 200);
    assert.deepEqual((staffBootstrap.json.equipment as Array<{ id: string }>).map((x) => x.id), [mainEquipmentId]);

    const foreignEquipmentUpdate = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/equipment', {
      id: branchBEquipmentId, branch_id: 'main', equipment_code: 'EQ-B', serial_no: 'SER-B',
      name: 'Attempted Cross-Branch Move', category: 'OTHER',
    }, { idemKey: 'foreign-equipment-update', staffId: 'stf_rental_manager_main', staffRole: 'manager' });
    assert.equal(foreignEquipmentUpdate.status, 404);

    const ownerEquipmentMove = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/equipment', {
      id: branchBEquipmentId, branch_id: 'main', equipment_code: 'EQ-B', serial_no: 'SER-B',
      name: 'Attempted Owner Cross-Branch Move', category: 'OTHER',
    }, { idemKey: 'owner-equipment-update' });
    assert.equal(ownerEquipmentMove.status, 409);

    const foreignPolicyWrite = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/policies', {
      branch_id: 'branch_b', rule_key: 'DEFAULT_DEPOSIT_PCT_BPS', value_int: 2500,
      effective_from: today,
    }, { idemKey: 'foreign-policy-write', staffId: 'stf_rental_manager_main', staffRole: 'manager' });
    assert.equal(foreignPolicyWrite.status, 403);

    const foreignContractCreate = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/contracts', {
      equipment_id: branchBEquipmentId, customer_name: 'Unauthorized Customer',
      rate_unit: 'DAY', rate_qty: 1, start_at: now, due_return_at: tomorrow,
      deposit_required_minor: 0, deposit_held_minor: 0, status: 'RESERVED',
    }, { idemKey: 'foreign-contract-create', staffId: 'stf_rental_manager_main', staffRole: 'manager' });
    assert.equal(foreignContractCreate.status, 403);

    const foreignLinkFixedAsset = await apiCall(env, token, 'POST',
      `/api/v2/equipment-rental/equipment/${branchBEquipmentId}/link-fixed-asset`, {},
      { idemKey: 'foreign-fixed-asset-link', staffId: 'stf_rental_accountant_main', staffRole: 'accountant' });
    assert.equal(foreignLinkFixedAsset.status, 403);

    const foreignContractActions = [
      ['dispatch', { checkout_meter_reading: 0 }],
      ['extend', { new_due_return_at: tomorrow }],
      ['consumables', { item_name: 'Fuel', qty: 1, unit_price_minor: 100 }],
      ['return', { actual_return_at: now }],
      ['cancel', {}],
    ] as const;
    for (const [action, payload] of foreignContractActions) {
      const response = await apiCall(env, token, 'POST',
        `/api/v2/equipment-rental/contracts/${contractBId}/${action}`,
        payload, {
          idemKey: `foreign-contract-${action}`,
          staffId: 'stf_rental_manager_main',
          staffRole: 'manager',
        });
      assert.equal(response.status, 403, `Expected cross-branch ${action} to be denied`);
    }

    const foreignMeterLog = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/meter-logs', {
      equipment_id: branchBEquipmentId, reading_value: 12,
    }, { idemKey: 'foreign-meter-log', staffId: 'stf_rental_manager_main', staffRole: 'manager' });
    assert.equal(foreignMeterLog.status, 403);

    const foreignMaintenance = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/maintenance', {
      equipment_id: branchBEquipmentId, maintenance_type: 'PREVENTIVE', status: 'SCHEDULED',
      description: 'Unauthorized branch maintenance',
    }, { idemKey: 'foreign-maintenance', staffId: 'stf_rental_manager_main', staffRole: 'manager' });
    assert.equal(foreignMaintenance.status, 403);

    const localMeterLog = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/meter-logs', {
      equipment_id: mainEquipmentId, reading_value: 5,
    }, { idemKey: 'shared-meter-key', staffId: 'stf_rental_manager_main', staffRole: 'manager' });
    assert.equal(localMeterLog.status, 201);

    const branchBMeterLog = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/meter-logs', {
      equipment_id: branchBEquipmentId, reading_value: 12,
    }, { idemKey: 'shared-meter-key' });
    assert.equal(branchBMeterLog.status, 201, 'same raw meter idempotency key must be isolated by branch');

    const localMaintenance = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/maintenance', {
      equipment_id: mainEquipmentId, maintenance_type: 'PREVENTIVE', status: 'SCHEDULED',
      description: 'Routine branch maintenance', parts_cost_minor: 0, labor_cost_minor: 0,
    }, { idemKey: 'local-maintenance', staffId: 'stf_rental_manager_main', staffRole: 'manager' });
    assert.equal(localMaintenance.status, 201);
    const localMaintenanceId = (localMaintenance.json.maintenance as { id: string }).id;

    const crossBranchMaintenanceIdReuse = await apiCall(env, token, 'POST', '/api/v2/equipment-rental/maintenance', {
      id: localMaintenanceId,
      equipment_id: branchBEquipmentId,
      maintenance_type: 'PREVENTIVE',
      status: 'SCHEDULED',
      description: 'Attempted cross-branch maintenance reassignment',
    }, { idemKey: 'cross-branch-maintenance-id' });
    assert.equal(crossBranchMaintenanceIdReuse.status, 409);

    const storedContract = sqlite.prepare(
      'SELECT branch_id, status FROM rental_contracts WHERE business_id = ? AND id = ?'
    ).get(businessId, contractBId) as { branch_id: string; status: string };
    assert.equal(storedContract.branch_id, 'branch_b');
    assert.equal(storedContract.status, 'RESERVED');
    const storedEquipment = sqlite.prepare(
      'SELECT branch_id, status FROM rental_equipment WHERE business_id = ? AND id = ?'
    ).get(businessId, branchBEquipmentId) as { branch_id: string; status: string };
    assert.equal(storedEquipment.branch_id, 'branch_b');
    assert.equal(storedEquipment.status, 'RESERVED');
    assert.equal(sqlite.prepare(
      'SELECT COUNT(*) AS n FROM rental_meter_logs WHERE business_id = ? AND equipment_id = ?'
    ).get(businessId, branchBEquipmentId)?.n, 1);
    assert.equal(sqlite.prepare(
      'SELECT COUNT(*) AS n FROM rental_maintenance_logs WHERE business_id = ? AND equipment_id = ?'
    ).get(businessId, branchBEquipmentId)?.n, 0);
  } finally {
    sqlite.close();
  }
});
