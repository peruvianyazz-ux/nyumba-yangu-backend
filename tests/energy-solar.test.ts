import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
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
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedEnergyTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Energy`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nakuru',
    town: 'Naivasha',
    business_type: 'Energy',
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
       VALUES (?, ?, ?, ?, 'Energy', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Depot', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

function seedEnergyBranches(sqlite: DatabaseSync, businessId: string) {
  const nowIso = new Date().toISOString();
  const user = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get(businessId) as { vendor_profile: string };
  const profile = JSON.parse(user.vendor_profile) as Record<string, unknown>;
  profile.branch_ids = ['main', 'branch_a', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?').run(JSON.stringify(profile), businessId);

  sqlite.prepare(`
    INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'branch_a', ?, 'BR-A', 'Solar Branch A', 0, 1, ?, ?)
  `).run(businessId, `ent_${businessId}`, nowIso, nowIso);
  sqlite.prepare(`
    INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'branch_b', ?, 'BR-B', 'Solar Branch B', 0, 1, ?, ?)
  `).run(businessId, `ent_${businessId}`, nowIso, nowIso);

  seedTestStaff(sqlite, { businessId, staffId: 'staff_energy_a', role: 'manager' });
  seedTestStaff(sqlite, { businessId, staffId: 'staff_energy_b', role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_a' WHERE business_id = ? AND staff_id = ?")
    .run(businessId, 'staff_energy_a');
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_b' WHERE business_id = ? AND staff_id = ?")
    .run(businessId, 'staff_energy_b');
}

async function staffApiCall(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  staffId: string,
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  idemKey?: string | null
) {
  const headers = await signStaffHeaders(env, {
    Authorization: `Bearer ${token}`,
    'x-staff-id': staffId,
  });
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (idemKey !== null) {
      headers['Idempotency-Key'] = idemKey || `idem_${crypto.randomUUID()}`;
    }
  }
  const res = await workerApp.fetch(
    new Request(`https://maze.local${pathname}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    }),
    env
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

async function apiCall(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  idemKey?: string | null
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    if (idemKey !== null) {
      headers['Idempotency-Key'] = idemKey || `idem_${crypto.randomUUID()}`;
    }
  }
  const res = await workerApp.fetch(
    new Request(`https://maze.local${pathname}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    }),
    env
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

test('E2E Energy & Solar ERP: quotes BOM, projects, warranty, O&M, PAYG arrears/unlock, LPG deposits (2310), fuel shifts & tenancy', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const tokenA = 'tok_energy_a';
  const tokenB = 'tok_energy_b';
  seedEnergyTenant(sqlite, { uid: 'biz_en_a', username: 'rift_solar', token: tokenA });
  seedEnergyTenant(sqlite, { uid: 'biz_en_b', username: 'coast_lpg', token: tokenB });

  // 1. Bootstrap confirms policy rules default to NEEDS_VERIFICATION
  const boot = await apiCall(env, tokenA, 'GET', '/api/v2/energy-solar/bootstrap');
  assert.equal(boot.status, 200);
  const resolved = boot.data.resolved_policy as {
    has_unverified_rules: boolean;
    has_unverified_tax_rules: boolean;
  };
  assert.equal(resolved.has_unverified_rules, true);
  assert.equal(resolved.has_unverified_tax_rules, true);

  // Missing Idempotency-Key fails 400
  const noIdem = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/quotes',
    {
      customer_name: 'Bad Quote',
      system_type: 'HYBRID',
      bom_lines: [{ component_type: 'PANEL', item_name: 'Panel', qty: 1, unit_cost_minor: 1000, unit_price_minor: 2000 }],
    },
    null
  );
  assert.equal(noIdem.status, 400);

  // 2. Create BOM Quote (with idempotency replay)
  const quotePayload = {
    customer_name: 'Naivasha Flower Farm',
    customer_phone: '0722100200',
    site_location: 'Moi South Lake Rd',
    system_type: 'HYBRID',
    labour_minor: 4_500_000,
    discount_minor: 500_000,
    bom_lines: [
      {
        component_type: 'PANEL',
        item_name: 'Jinko 550W Tiger Neo',
        qty: 10,
        rated_wp: 550,
        unit_cost_minor: 1_100_000,
        unit_price_minor: 1_500_000,
      },
      {
        component_type: 'INVERTER',
        item_name: 'Deye 8kW Hybrid',
        qty: 1,
        inverter_kva: 8,
        unit_cost_minor: 12_000_000,
        unit_price_minor: 15_500_000,
      },
      {
        component_type: 'BATTERY',
        item_name: 'Dyness 10kWh LiFePO4',
        qty: 1,
        battery_kwh: 10,
        unit_cost_minor: 18_000_000,
        unit_price_minor: 23_000_000,
      },
    ],
  };
  const qRes1 = await apiCall(env, tokenA, 'POST', '/api/v2/energy-solar/quotes', quotePayload, 'idem_en_q1');
  assert.equal(qRes1.status, 201);
  const qId = (qRes1.data.quote as { id: string }).id;
  const qReplay = await apiCall(env, tokenA, 'POST', '/api/v2/energy-solar/quotes', quotePayload, 'idem_en_q1');
  assert.equal(qReplay.status, 200);
  assert.equal((qReplay.data.quote as { id: string }).id, qId);

  // 3. Convert Quote to Install Project -> Log Labour -> Bill Milestone
  const convRes = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/energy-solar/quotes/${qId}/convert-to-project`,
    { lead_technician: 'Eng. Mwangi' },
    'idem_en_conv1'
  );
  assert.equal(convRes.status, 201);
  const projId = (convRes.data.project as { id: string }).id;
  const milestones = convRes.data.milestones as Array<{ id: string }>;
  assert.ok(milestones.length >= 1);

  const labRes = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/energy-solar/projects/${projId}/labour`,
    { technician_name: 'Eng. Mwangi', hours: 8, hourly_rate_minor: 150_000, paid_cash: false },
    'idem_en_lab1'
  );
  assert.equal(labRes.status, 201);
  assert.ok(labRes.data.journal_id);

  const billRes = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/energy-solar/projects/${projId}/milestones/${milestones[0].id}/bill`,
    { wip_cost_release_minor: 1_200_000 },
    'idem_en_bill1'
  );
  assert.equal(billRes.status, 200);
  assert.ok(billRes.data.journal_id);

  // 4. Equipment & Warranty Claim + Maintenance Contract & Visit
  const eqRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/equipment',
    {
      serial_no: 'DY-INV-8K-001',
      equipment_type: 'INVERTER',
      brand_model: 'Deye 8kW',
      project_id: projId,
      warranty_months: 60,
    },
    'idem_en_eq1'
  );
  assert.equal(eqRes.status, 201);
  const eqId = (eqRes.data.equipment as { id: string }).id;

  const claimRes = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/energy-solar/equipment/${eqId}/claims`,
    {
      issue_summary: 'MPPT fan replacement',
      resolution_type: 'REPAIR',
      claim_cost_minor: 350_000,
      use_warranty_reserve: true,
    },
    'idem_en_claim1'
  );
  assert.equal(claimRes.status, 201);

  const mcRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/maintenance',
    {
      site_name: 'Naivasha Flower Farm',
      customer_name: 'Naivasha Flower Farm',
      frequency: 'QUARTERLY',
      fee_minor: 1_500_000,
    },
    'idem_en_mc1'
  );
  assert.equal(mcRes.status, 201);
  const mcId = (mcRes.data.contract as { id: string }).id;

  const visRes = await apiCall(
    env,
    tokenA,
    'POST',
    `/api/v2/energy-solar/maintenance/${mcId}/visits`,
    {
      technician_name: 'Tech Otieno',
      findings: 'Cleaned PV array, checked string voltage',
      payment_method: 'mpesa',
      billed_minor: 1_500_000,
    },
    'idem_en_vis1'
  );
  assert.equal(visRes.status, 201);

  // 5. PAYG Plan -> Automatic Arrears Lockout -> Repayment & Unlock Token
  const paygRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/payg/plans',
    {
      customer_name: 'Grace Karanja',
      equipment_serial: 'KIT-500-A',
      principal_minor: 6_000_000,
      deposit_minor: 1_000_000,
      cost_minor: 3_500_000,
      installment_count: 5,
      interval_days: 30,
      start_date: '2026-01-01',
      grace_days: 3,
      lockout_days: 7,
      late_fee_bps: 500,
    },
    'idem_en_payg1'
  );
  assert.equal(paygRes.status, 201);
  const paygId = (paygRes.data.plan as { id: string }).id;

  // Evaluate arrears on 2026-02-15 (past due 2026-01-31 + 7 lockout days) -> locks device & adds late fee
  const evalRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/payg/evaluate-arrears',
    { as_of_date: '2026-02-15' },
    'idem_en_arr1'
  );
  assert.equal(evalRes.status, 200);
  assert.equal(evalRes.data.newly_locked_count, 1);
  assert.ok(Number(evalRes.data.late_fee_total_minor) > 0);

  // Collect sufficient payment to clear overdue installment + late fee -> unlocks kit & issues token
  const payRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/payg/payments',
    {
      plan_id: paygId,
      amount_minor: 1_500_000,
      payment_method: 'mpesa',
      payment_date: '2026-02-15',
    },
    'idem_en_ppay1'
  );
  assert.equal(payRes.status, 201);
  assert.equal(payRes.data.lock_status, 'UNLOCKED');
  assert.ok(typeof payRes.data.generated_token_code === 'string' && payRes.data.generated_token_code.length >= 6);

  // 6. LPG Cylinder Deposit Liability (2310) & Swap/Refund
  const cylRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/lpg/cylinders',
    {
      brand_name: 'ProGas',
      size_kg: 13,
      full_qty: 20,
      empty_qty: 5,
      deposit_per_cylinder_minor: 350_000,
      refill_price_minor: 280_000,
      refill_cost_minor: 220_000,
    },
    'idem_en_cyl1'
  );
  assert.equal(cylRes.status, 201);
  const cylId = (cylRes.data.cylinder as { id: string }).id;

  const lpgIssue = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/lpg/transactions',
    {
      cylinder_id: cylId,
      tx_type: 'ISSUE_DEPOSIT',
      qty: 2,
      include_gas: true,
      payment_method: 'mpesa',
    },
    'idem_en_lpg1'
  );
  assert.equal(lpgIssue.status, 201);
  assert.equal(lpgIssue.data.new_deposit_liability_minor, 700_000);

  const lpgRefund = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/lpg/transactions',
    {
      cylinder_id: cylId,
      tx_type: 'RETURN_REFUND',
      qty: 1,
      payment_method: 'cash',
    },
    'idem_en_lpg2'
  );
  assert.equal(lpgRefund.status, 201);
  assert.equal(lpgRefund.data.new_deposit_liability_minor, 350_000);

  // 7. Fuel Pump Shift Reconciliation + Shortage Variance
  const pumpRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/fuel/pumps',
    {
      pump_code: 'P1',
      nozzle_code: 'N1',
      fuel_grade: 'PMS',
      current_meter_litres: 1000,
      unit_price_minor: 18_500,
      cost_price_minor: 16_000,
    },
    'idem_en_pump1'
  );
  assert.equal(pumpRes.status, 201);
  const pumpId = (pumpRes.data.pump as { id: string }).id;

  const reconRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/fuel/reconcile',
    {
      pump_id: pumpId,
      attendant_name: 'John Njoroge',
      opening_meter_litres: 1000,
      closing_meter_litres: 1205,
      test_return_litres: 5, // net 200L * 185 = KES 37,000 (3_700_000 minor)
      cash_collected_minor: 2_000_000,
      mpesa_collected_minor: 1_650_000,
      card_collected_minor: 0,
      credit_collected_minor: 0,
    },
    'idem_en_recon1'
  );
  assert.equal(reconRes.status, 201);
  const recon = reconRes.data.reconciliation as {
    metered_ml: number;
    variance_minor: number;
    variance_status: string;
  };
  assert.equal(recon.metered_ml, 200_000);
  assert.equal(recon.variance_minor, -50_000);
  assert.equal(recon.variance_status, 'FLAGGED_VARIANCE');

  // 8. Save Regulator Licence defaulting to NEEDS_VERIFICATION + LCOE Scenario
  const licRes = await apiCall(
    env,
    tokenA,
    'POST',
    '/api/v2/energy-solar/licences',
    {
      authority: 'EPRA',
      licence_category: 'SOLAR_T3',
      holder_name: 'Rift Solar Technicians',
    },
    'idem_en_lic1'
  );
  assert.equal(licRes.status, 201);
  const licence = licRes.data.licence as { licence_number: string; verification_status: string };
  assert.equal(licence.licence_number, 'NEEDS_VERIFICATION');
  assert.equal(licence.verification_status, 'NEEDS_VERIFICATION');

  // 9. Strict Tenancy Isolation: Tenant B cannot access Tenant A's quote or project or see Tenant A records
  const bootB = await apiCall(env, tokenB, 'GET', '/api/v2/energy-solar/bootstrap');
  assert.equal(bootB.status, 200);
  assert.equal((bootB.data.quotes as unknown[]).length, 0);
  assert.equal((bootB.data.payg_plans as unknown[]).length, 0);

  const crossTenantConv = await apiCall(
    env,
    tokenB,
    'POST',
    `/api/v2/energy-solar/quotes/${qId}/convert-to-project`,
    { lead_technician: 'Hacker' },
    'idem_cross_1'
  );
  assert.equal(crossTenantConv.status, 404);
});
