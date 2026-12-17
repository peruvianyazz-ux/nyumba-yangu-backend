import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { signStaffHeaders } from './helpers/staffHeaders.ts';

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

function seedPharmacyTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Chemist`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Pharmacy & Chemists',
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
       VALUES (?, ?, ?, ?, 'Pharmacy & Chemists', ?, ?, ?)`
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

test('Pharmacy E2E: empty interaction table + CSV import, FEFO enforcement, R2 prescriptions & refills, controlled register, role guards, cold-chain, recalls, and tenancy', async () => {
  const { sqlite, env, r2Objects } = createMigratedTestEnv();
  seedPharmacyTenant(sqlite, { uid: 'biz_pharm_a', username: 'afyacare', token: 'tok_pharm_a' });
  seedPharmacyTenant(sqlite, { uid: 'biz_pharm_b', username: 'otherchem', token: 'tok_pharm_b' });
  const ownerProfileRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
    .get('biz_pharm_a') as { vendor_profile: string };
  const ownerProfile = JSON.parse(ownerProfileRow.vendor_profile) as Record<string, unknown>;
  ownerProfile.branch_ids = ['main', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
    .run(JSON.stringify(ownerProfile), 'biz_pharm_a');
  const branchNow = new Date().toISOString();
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'branch_b', ?, 'B', 'Branch B Dispensary', 0, 1, ?, ?)`)
    .run('biz_pharm_a', 'ent_biz_pharm_a', branchNow, branchNow);
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run('cash_1', 'biz_pharm_a', 'Cashier One', 'cashier', new Date().toISOString());

  // 1. Bootstrap verifies interaction table ships empty and policies are NEEDS_VERIFICATION
  const boot0 = await apiCall(env, 'tok_pharm_a', 'GET', '/api/v2/pharmacy/bootstrap');
  assert.equal(boot0.status, 200);
  assert.equal((boot0.json.interactions as unknown[]).length, 0);
  assert.ok((boot0.json.policy_rules as unknown[]).length >= 11);
  assert.equal(
    (boot0.json.resolved_policy as { rule_statuses: Record<string, string> }).rule_statuses
      .PHARMACY_NEAR_EXPIRY_ALERT_DAYS,
    'NEEDS_VERIFICATION'
  );

  // 2. Register empty-number premises licence (verified expiry alerts) & practitioner credentials
  const licRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/licences', {
    licence_type: 'PREMISES_REGISTRATION',
    authority_name: 'Pharmacy and Poisons Board',
    licence_no: '',
    holder_name: 'Dr. Alice Wanjiku',
    expiry_date: '2020-01-01',
    verification_status: 'NEEDS_VERIFICATION',
  });
  assert.equal(licRes.status, 201);
  assert.equal((licRes.json.licence as { licence_no: string }).licence_no, '');

  const phmStaffRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/practitioners', {
    staff_id: 'stf_rph',
    staff_name: 'Dr. Alice Wanjiku RPh',
    role_code: 'pharmacist',
    credential_body: 'PPB',
    licence_no: 'PPB-2026-88',
    expiry_date: '2099-12-31',
    verification_status: 'VERIFIED',
  });
  assert.equal(phmStaffRes.status, 201);

  // 3. Create medicines (OTC, RX_ONLY, CONTROLLED) with empty registration numbers by default
  const otcRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/medicines', {
    generic_name: 'Paracetamol',
    brand_name: 'Panadol Extra',
    strength: '500mg',
    dosage_form: 'TABLET',
    pack_size_label: '1x10 blister',
    base_unit_name: 'strip',
    units_per_pack: 10,
    dispense_schedule: 'OTC',
    default_cost_minor: 5000,
    default_price_minor: 10000,
  });
  assert.equal(otcRes.status, 201);
  const medOtc = otcRes.json.medicine as { id: string; registration_no: string; verification_status: string };
  assert.equal(medOtc.registration_no, '');
  assert.equal(medOtc.verification_status, 'NEEDS_VERIFICATION');

  const rxMedRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/medicines', {
    generic_name: 'Amoxicillin + Clavulanic Acid',
    brand_name: 'Augmentin 625',
    strength: '625mg',
    dosage_form: 'TABLET',
    pack_size_label: '1x14',
    base_unit_name: 'pack',
    units_per_pack: 14,
    therapeutic_class: 'Penicillin Antibiotic',
    dispense_schedule: 'RX_ONLY',
    cold_chain_required: false,
    default_cost_minor: 45000,
    default_price_minor: 75000,
  });
  assert.equal(rxMedRes.status, 201);
  const medRx = rxMedRes.json.medicine as { id: string };

  const ctrlMedRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/medicines', {
    generic_name: 'Morphine Sulfate Oral Solution',
    brand_name: 'Oramorph 10mg/5ml',
    strength: '10mg/5ml',
    dosage_form: 'SYRUP_SUSPENSION',
    pack_size_label: '100ml bottle',
    base_unit_name: 'bottle',
    units_per_pack: 1,
    dispense_schedule: 'CONTROLLED',
    cold_chain_required: true,
    storage_condition: 'COLD_CHAIN_2_8C',
    default_cost_minor: 80000,
    default_price_minor: 120000,
  });
  assert.equal(ctrlMedRes.status, 201);
  const medCtrl = ctrlMedRes.json.medicine as { id: string };

  // 4. Receive two batches for Augmentin (earlier expiry vs later expiry) + controlled batch
  const batEarlyRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/batches', {
    medicine_id: medRx.id,
    batch_no: 'AUG-EARLY-01',
    expiry_date: '2027-02-01',
    initial_qty: 3,
    unit_cost_minor: 45000,
    unit_price_minor: 75000,
    payment_method: 'mpesa',
  });
  assert.equal(batEarlyRes.status, 201);
  const batEarly = batEarlyRes.json.batch as { id: string };

  const batLateRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/batches', {
    medicine_id: medRx.id,
    batch_no: 'AUG-LATE-02',
    expiry_date: '2028-06-01',
    initial_qty: 10,
    unit_cost_minor: 45000,
    unit_price_minor: 75000,
    payment_method: 'mpesa',
  });
  assert.equal(batLateRes.status, 201);
  const batLate = batLateRes.json.batch as { id: string };

  const batCtrlRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/batches', {
    medicine_id: medCtrl.id,
    batch_no: 'MOR-CC-01',
    expiry_date: '2027-09-01',
    storage_condition: 'COLD_CHAIN_2_8C',
    storage_unit_name: 'Main Fridge 1',
    initial_qty: 5,
    unit_cost_minor: 80000,
    unit_price_minor: 120000,
    payment_method: 'bank',
  });
  assert.equal(batCtrlRes.status, 201);
  const batCtrl = batCtrlRes.json.batch as { id: string };

  const batOtcRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/batches', {
    medicine_id: medOtc.id,
    batch_no: 'PCM-01',
    expiry_date: '2028-01-01',
    initial_qty: 10,
    unit_cost_minor: 5000,
    unit_price_minor: 10000,
    payment_method: 'cash',
  });
  assert.equal(batOtcRes.status, 201);

  // 4b. Branch B inventory and patients remain isolated from the main dispensary.
  const branchBBatchRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/batches?branch_id=branch_b', {
    medicine_id: medCtrl.id,
    batch_no: 'MOR-BR-CC-01',
    expiry_date: '2027-09-01',
    storage_condition: 'COLD_CHAIN_2_8C',
    storage_unit_name: 'Branch B Fridge',
    initial_qty: 7,
    unit_cost_minor: 80000,
    unit_price_minor: 120000,
    payment_method: 'bank',
  }, { idemKey: 'pharmacy-same-raw-idem' });
  assert.equal(branchBBatchRes.status, 201);
  const branchBBatch = branchBBatchRes.json.batch as { id: string; status: string };

  const mainSameRawIdemBatch = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/batches?branch_id=main', {
    medicine_id: medOtc.id,
    batch_no: 'MOR-MAIN-CC-02',
    expiry_date: '2027-10-01',
    initial_qty: 2,
    unit_cost_minor: 80000,
    unit_price_minor: 120000,
    payment_method: 'bank',
  }, { idemKey: 'pharmacy-same-raw-idem' });
  assert.equal(mainSameRawIdemBatch.status, 201);
  assert.notEqual((mainSameRawIdemBatch.json.batch as { id: string }).id, branchBBatch.id);

  const branchBPatient = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/patients?branch_id=branch_b', {
    id: 'patient_branch_b',
    full_name: 'Branch B Patient',
  }, { idemKey: 'pharmacy-branch-b-patient' });
  assert.equal(branchBPatient.status, 201);
  const crossBranchPatientOverwrite = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/patients?branch_id=main', {
    id: 'patient_branch_b',
    full_name: 'Attempted Main Branch Overwrite',
  }, { idemKey: 'pharmacy-main-patient-collision' });
  assert.equal(crossBranchPatientOverwrite.status, 404);

  const mainPolicy = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/policies?branch_id=main', {
    id: 'policy_branch_main',
    rule_key: 'PHARMACY_NEAR_EXPIRY_ALERT_DAYS',
    value_int: 45,
  }, { idemKey: 'pharmacy-main-policy' });
  assert.equal(mainPolicy.status, 201);
  const crossBranchPolicyOverwrite = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/policies?branch_id=branch_b', {
    id: 'policy_branch_main',
    rule_key: 'PHARMACY_NEAR_EXPIRY_ALERT_DAYS',
    value_int: 1,
  }, { idemKey: 'pharmacy-branch-policy-collision' });
  assert.equal(crossBranchPolicyOverwrite.status, 404);
  const branchBPolicy = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/policies?branch_id=branch_b', {
    id: 'policy_branch_b',
    rule_key: 'PHARMACY_NEAR_EXPIRY_ALERT_DAYS',
    value_int: 15,
  }, { idemKey: 'pharmacy-branch-b-policy' });
  assert.equal(branchBPolicy.status, 201);

  const branchBColdChain = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/cold-chain?branch_id=branch_b', {
    storage_unit_name: 'Branch B Fridge',
    temperature_c: 12.4,
    quarantine_affected_on_excursion: true,
  }, { idemKey: 'pharmacy-branch-b-cold-chain' });
  assert.equal(branchBColdChain.status, 201);
  assert.deepEqual(branchBColdChain.json.affected_batch_ids, [branchBBatch.id]);
  const branchBColdLog = branchBColdChain.json.log as { id: string };
  const foreignColdChainAck = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/cold-chain/' + branchBColdLog.id + '/ack?branch_id=main', {
    corrective_action: 'Unauthorized main-branch acknowledgement',
  }, { idemKey: 'pharmacy-foreign-cold-chain-ack' });
  assert.equal(foreignColdChainAck.status, 404);
  const branchBColdChainAck = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/cold-chain/' + branchBColdLog.id + '/ack?branch_id=branch_b', {
    corrective_action: 'Branch B fridge checked and quarantined affected stock',
  }, { idemKey: 'pharmacy-branch-b-cold-chain-ack' });
  assert.equal(branchBColdChainAck.status, 200);
  const branchBStatusRestore = await apiCall(env, 'tok_pharm_a', 'POST',
    '/api/v2/pharmacy/batches/' + branchBBatch.id + '/status?branch_id=branch_b',
    { status: 'ACTIVE' },
    { idemKey: 'pharmacy-branch-b-batch-status' });
  assert.equal(branchBStatusRestore.status, 200);
  const branchBWriteoff = await apiCall(env, 'tok_pharm_a', 'POST',
    '/api/v2/pharmacy/batches/' + branchBBatch.id + '/writeoff?branch_id=branch_b',
    { qty: 1, reason_code: 'DAMAGED' },
    { idemKey: 'pharmacy-branch-b-batch-writeoff' });
  assert.equal(branchBWriteoff.status, 201);
  const branchBBatchAfterExcursion = sqlite.prepare(
    'SELECT status FROM pharmacy_batches WHERE id = ? AND business_id = ? AND branch_id = ?'
  ).get(branchBBatch.id, 'biz_pharm_a', 'branch_b') as { status: string };
  assert.equal(branchBBatchAfterExcursion.status, 'ACTIVE');
  assert.equal((branchBWriteoff.json.writeoff as { qty: number }).qty, 1);
  const mainBatchAfterBranchBExcursion = sqlite.prepare(
    'SELECT status FROM pharmacy_batches WHERE id = ? AND business_id = ? AND branch_id = ?'
  ).get(batCtrl.id, 'biz_pharm_a', 'main') as { status: string };
  assert.equal(mainBatchAfterBranchBExcursion.status, 'ACTIVE');

  const mainBootstrapBeforePatientRx = await apiCall(env, 'tok_pharm_a', 'GET', '/api/v2/pharmacy/bootstrap?branch_id=main');
  assert.equal((mainBootstrapBeforePatientRx.json.batches as Array<{ id: string }>).some(x => x.id === branchBBatch.id), false);
  assert.equal((mainBootstrapBeforePatientRx.json.patients as Array<{ id: string }>).some(x => x.id === 'patient_branch_b'), false);
  assert.equal((mainBootstrapBeforePatientRx.json.policy_rules as Array<{ id: string; branch_id: string }>).some(x => x.id === 'policy_branch_b' && x.branch_id === 'branch_b'), false);
  const branchBBootstrapBeforePatientRx = await apiCall(env, 'tok_pharm_a', 'GET', '/api/v2/pharmacy/bootstrap?branch_id=branch_b');
  assert.equal((branchBBootstrapBeforePatientRx.json.policy_rules as Array<{ id: string }>).some(x => x.id === 'policy_branch_b'), true);

  const foreignBatchStatus = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/batches/' + branchBBatch.id + '/status?branch_id=main', {
    status: 'ACTIVE',
  }, { idemKey: 'pharmacy-foreign-batch-status' });
  assert.equal(foreignBatchStatus.status, 404);
  const foreignBatchWriteoff = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/batches/' + branchBBatch.id + '/writeoff?branch_id=main', {
    qty: 1,
    reason_code: 'DAMAGED',
  }, { idemKey: 'pharmacy-foreign-batch-writeoff' });
  assert.equal(foreignBatchWriteoff.status, 404);

  const foreignPatientPrescription = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/prescriptions?branch_id=main', {
    patient_id: 'patient_branch_b',
    prescriber_name: 'Dr. Branch B',
    items: [{ medicine_id: medRx.id, prescribed_qty: 1 }],
  }, { idemKey: 'pharmacy-foreign-patient-rx' });
  assert.equal(foreignPatientPrescription.status, 404);
  const foreignPatientDispense = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/dispense?branch_id=main', {
    patient_id: 'patient_branch_b',
    payment_method: 'cash',
    items: [{ medicine_id: medOtc.id, qty: 1 }],
  }, { idemKey: 'pharmacy-foreign-patient-dispense' });
  assert.equal(foreignPatientDispense.status, 404);

  const branchBOtcBatch = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/batches?branch_id=branch_b', {
    medicine_id: medOtc.id,
    batch_no: 'OTC-BR-REC-01',
    expiry_date: '2028-04-01',
    initial_qty: 5,
    unit_cost_minor: 5000,
    unit_price_minor: 10000,
    payment_method: 'cash',
  }, { idemKey: 'pharmacy-branch-b-otc-batch' });
  assert.equal(branchBOtcBatch.status, 201);
  const branchBOtcBatchId = (branchBOtcBatch.json.batch as { id: string }).id;
  const branchBPreview = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/dispense/preview?branch_id=branch_b', {
    patient_id: 'patient_branch_b',
    items: [{ medicine_id: medOtc.id, qty: 1 }],
  });
  assert.equal(branchBPreview.status, 200);
  const previewAllocations = branchBPreview.json.allocations as Array<{ slices: Array<{ batch_id: string }> }>;
  assert.equal(previewAllocations[0].slices[0].batch_id, branchBOtcBatchId);
  const foreignPatientPreview = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/dispense/preview?branch_id=main', {
    patient_id: 'patient_branch_b',
    items: [{ medicine_id: medOtc.id, qty: 1 }],
  });
  assert.equal(foreignPatientPreview.status, 404);
  const branchBDispense = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/dispense?branch_id=branch_b', {
    patient_id: 'patient_branch_b',
    payment_method: 'cash',
    items: [{ medicine_id: medOtc.id, qty: 1 }],
  }, { idemKey: 'pharmacy-branch-b-dispense' });
  assert.equal(branchBDispense.status, 201);
  const branchBRecall = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/recalls?branch_id=branch_b', {
    batch_id: branchBOtcBatchId,
    recall_reason: 'Branch B supplier recall',
  }, { idemKey: 'pharmacy-branch-b-recall' });
  assert.equal(branchBRecall.status, 201);
  const branchBRecallId = (branchBRecall.json.recall as { id: string }).id;
  const branchBNotif = (branchBRecall.json.affected_notifications as Array<{ id: string }>)[0];
  assert.ok(branchBNotif?.id);
  const foreignRecallNotification = await apiCall(env, 'tok_pharm_a', 'POST',
    '/api/v2/pharmacy/recalls/' + branchBRecallId + '/notifications/' + branchBNotif.id + '?branch_id=main',
    { status: 'CONTACTED' },
    { idemKey: 'pharmacy-foreign-recall-notification' });
  assert.equal(foreignRecallNotification.status, 404);
  const branchBRecallNotification = await apiCall(env, 'tok_pharm_a', 'POST',
    '/api/v2/pharmacy/recalls/' + branchBRecallId + '/notifications/' + branchBNotif.id + '?branch_id=branch_b',
    { status: 'CONTACTED' },
    { idemKey: 'pharmacy-branch-b-recall-notification' });
  assert.equal(branchBRecallNotification.status, 200);

  // 5. Patient with Penicillin Allergy + Prescription with R2 Attachment + Refills
  const patRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/patients', {
    full_name: 'Grace Njeri',
    phone: '0722111222',
    allergy_notes: 'Anaphylaxis history with penicillin',
    allergens_csv: 'penicillin, amoxicillin',
  });
  assert.equal(patRes.status, 201);
  const pat = patRes.json.patient as { id: string };

  const rxAttachmentB64 = Buffer.from('PDF-RX-SCAN-CONTENT').toString('base64');
  const rxRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/prescriptions', {
    patient_id: pat.id,
    prescriber_name: 'Dr. Peter Kariuki',
    prescriber_reg_no: 'A-9912',
    max_refills: 1,
    attachment_base64: rxAttachmentB64,
    attachment_filename: 'grace_rx.pdf',
    attachment_mime_type: 'application/pdf',
    items: [
      { medicine_id: medRx.id, prescribed_qty: 2, dosage_instructions: '1 tab BD x 7d' },
      { medicine_id: medCtrl.id, prescribed_qty: 1, dosage_instructions: '5ml PRN' },
    ],
  });
  assert.equal(rxRes.status, 201);
  const rx = rxRes.json.prescription as { id: string; attachment_doc_id: string; attachment_r2_key: string };
  assert.ok(rx.attachment_doc_id);
  assert.ok(r2Objects.has(rx.attachment_r2_key));

  // 6. Import drug interactions via CSV (only way interactions populate)
  const csvRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/interactions/import-csv', {
    csv_text:
      'molecule_a,molecule_b,severity,clinical_summary,management_note,source_reference\nAmoxicillin,Morphine,MODERATE,Monitor GI absorption,Administer 2h apart,Formulary',
  });
  assert.equal(csvRes.status, 201);
  assert.equal(csvRes.json.imported_count, 1);

  // 7. Restricted-sale role test: cashier cannot dispense RX_ONLY, can dispense OTC
  const cashierRxBlocked = await apiCall(
    env,
    'tok_pharm_a',
    'POST',
    '/api/v2/pharmacy/dispense',
    {
      patient_id: pat.id,
      prescription_id: rx.id,
      payment_method: 'mpesa',
      pharmacist_confirmed: true,
      items: [{ medicine_id: medRx.id, qty: 1 }],
    },
    { staffId: 'cash_1', staffRole: 'cashier' }
  );
  assert.equal(cashierRxBlocked.status, 403);

  const cashierOtcOk = await apiCall(
    env,
    'tok_pharm_a',
    'POST',
    '/api/v2/pharmacy/dispense',
    {
      patient_name: 'Walk-in OTC',
      payment_method: 'cash',
      items: [{ medicine_id: medOtc.id, qty: 2 }],
    },
    { staffId: 'cash_1', staffRole: 'cashier' }
  );
  assert.equal(cashierOtcOk.status, 201);

  // 8. Enforced FEFO rejects manual selection of later-expiry batch AUG-LATE-02
  const nonFefoBlocked = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/dispense', {
    patient_id: pat.id,
    prescription_id: rx.id,
    payment_method: 'mpesa',
    dispensed_by_staff_id: 'stf_rph',
    pharmacist_confirmed: true,
    items: [{ medicine_id: medRx.id, qty: 1, preferred_batch_id: batLate.id }],
  });
  assert.equal(nonFefoBlocked.status, 409);

  // 9. Allergy + Drug Interaction warning without pharmacist_confirmed -> blocked 409
  const warnUnconfirmed = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/dispense', {
    patient_id: pat.id,
    prescription_id: rx.id,
    payment_method: 'mpesa',
    dispensed_by_staff_id: 'stf_rph',
    pharmacist_confirmed: false,
    items: [
      { medicine_id: medRx.id, qty: 1 },
      { medicine_id: medCtrl.id, qty: 1 },
    ],
  });
  assert.equal(warnUnconfirmed.status, 409);

  // 10. Valid Dispense with Pharmacist Confirmation + Idempotency Replay + Refill tracking
  const dispIdem = 'disp_fixed_idem_1';
  const dispOk = await apiCall(
    env,
    'tok_pharm_a',
    'POST',
    '/api/v2/pharmacy/dispense',
    {
      patient_id: pat.id,
      prescription_id: rx.id,
      is_refill: true,
      payment_method: 'mpesa',
      dispensed_by_staff_id: 'stf_rph',
      pharmacist_confirmed: true,
      pharmacist_confirm_staff_id: 'stf_rph',
      pharmacist_confirm_note: 'Patient desensitized; clinical benefit outweighs risk.',
      items: [
        { medicine_id: medRx.id, qty: 4 }, // Splits 3 from AUG-EARLY-01 + 1 from AUG-LATE-02
        { medicine_id: medCtrl.id, qty: 1 },
      ],
    },
    { idemKey: dispIdem }
  );
  assert.equal(dispOk.status, 201);
  const dispRec = dispOk.json.dispense as {
    id: string;
    dispensed_by_staff_name: string;
    refill_number: number;
    lines: Array<{ batch_id: string; batch_no: string; qty: number }>;
  };
  assert.equal(dispRec.dispensed_by_staff_name, 'Dr. Alice Wanjiku RPh');
  assert.equal(dispRec.refill_number, 1);
  // FEFO batch split verified
  assert.equal(dispRec.lines[0].batch_id, batEarly.id);
  assert.equal(dispRec.lines[0].qty, 3);
  assert.equal(dispRec.lines[1].batch_id, batLate.id);
  assert.equal(dispRec.lines[1].qty, 1);

  // Replay with same idempotency key does not duplicate
  const dispReplay = await apiCall(
    env,
    'tok_pharm_a',
    'POST',
    '/api/v2/pharmacy/dispense',
    {},
    { idemKey: dispIdem }
  );
  assert.equal(dispReplay.status, 200);
  assert.equal((dispReplay.json.dispense as { id: string }).id, dispRec.id);

  // 11. Cold-Chain out-of-range log + Recall tracing by batch
  const ccRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/cold-chain', {
    storage_unit_name: 'Main Fridge 1',
    temperature_c: 12.4,
    quarantine_affected_on_excursion: false,
  });
  assert.equal(ccRes.status, 201);
  assert.equal((ccRes.json.log as { out_of_range: number }).out_of_range, 1);
  assert.ok((ccRes.json.affected_batch_ids as string[]).length >= 1);

  const recallRes = await apiCall(env, 'tok_pharm_a', 'POST', '/api/v2/pharmacy/recalls', {
    batch_id: batLate.id,
    recall_reason: 'Manufacturer potency alert',
  });
  assert.equal(recallRes.status, 201);
  assert.equal(recallRes.json.batch_status, 'RECALLED');
  const notifs = recallRes.json.affected_notifications as Array<{ id: string; patient_name: string }>;
  assert.equal(notifs.length, 1);
  assert.equal(notifs[0].patient_name, 'Grace Njeri');

  // 12. Controlled register balance & Cross-tenant isolation check
  const bootA = await apiCall(env, 'tok_pharm_a', 'GET', '/api/v2/pharmacy/bootstrap');
  const ctrlEntries = bootA.json.controlled_register as Array<{ transaction_type: string; balance_after: number }>;
  assert.equal(ctrlEntries.length, 2); // 1 RECEIPT (+5) and 1 DISPENSE (-1 = 4)
  assert.equal(ctrlEntries[0].transaction_type, 'DISPENSE');
  assert.equal(ctrlEntries[0].balance_after, 4);

  const bootB = await apiCall(env, 'tok_pharm_b', 'GET', '/api/v2/pharmacy/bootstrap');
  assert.equal(bootB.status, 200);
  assert.equal((bootB.json.medicines as unknown[]).length, 0);
  assert.equal((bootB.json.patients as unknown[]).length, 0);
  assert.equal((bootB.json.dispenses as unknown[]).length, 0);

  // Verify every created journal entry in D1 balances
  const unbal = sqlite
    .prepare(
      `SELECT je.id
       FROM journal_entries je
       JOIN journal_lines jl ON jl.journal_id = je.id
       WHERE je.business_id = 'biz_pharm_a'
       GROUP BY je.id
       HAVING ABS(SUM(jl.debit_kes) - SUM(jl.credit_kes)) > 0.001`
    )
    .all();
  assert.equal(unbal.length, 0);
});
