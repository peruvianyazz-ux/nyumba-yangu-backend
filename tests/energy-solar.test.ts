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



test('Energy Solar route handlers retain branch predicates, parent checks, and scoped replay guards', () => {
  const source = readFileSync('worker/modules/energySolar/routes.ts', 'utf8');
  const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');
  const routeBlock = (start: string, end: string) => {
    const startAt = source.indexOf(start);
    const endAt = source.indexOf(end, startAt + start.length);
    assert.ok(startAt >= 0 && endAt > startAt, `missing Energy Solar handler ${start}`);
    return source.slice(startAt, endAt);
  };

  const bootstrap = routeBlock(
    "router.get('/api/v2/energy-solar/bootstrap'",
    "router.post('/api/v2/energy-solar/quotes'"
  );
  assert.ok(bootstrap.includes("requirePermission(auth, 'reports.view', branchId)"));
  assert.ok((bootstrap.match(/branch_id = \?/g) || []).length >= 18);
  assert.ok(bootstrap.includes("rule.branch_id === branchId || rule.branch_id === 'main' || rule.branch_id === '*'"));

  const branchWrites: Array<[string, string, string]> = [
    ["router.post('/api/v2/energy-solar/quotes'", "router.post('/api/v2/energy-solar/quotes/:id/convert-to-project'", "inventory.adjust"],
    ["router.post('/api/v2/energy-solar/quotes/:id/convert-to-project'", "router.post('/api/v2/energy-solar/projects'", "inventory.adjust"],
    ["router.post('/api/v2/energy-solar/projects'", "router.post('/api/v2/energy-solar/projects/:id/milestones'", "inventory.adjust"],
    ["router.post('/api/v2/energy-solar/projects/:id/milestones'", "router.post('/api/v2/energy-solar/projects/:id/labour'", "inventory.adjust"],
    ["router.post('/api/v2/energy-solar/projects/:id/labour'", "router.post('/api/v2/energy-solar/projects/:id/milestones/:milestoneId/bill'", "ledger.post"],
    ["router.post('/api/v2/energy-solar/projects/:id/milestones/:milestoneId/bill'", "router.post('/api/v2/energy-solar/equipment'", "ledger.post"],
    ["router.post('/api/v2/energy-solar/equipment'", "router.post('/api/v2/energy-solar/equipment/:id/claims'", "inventory.adjust"],
    ["router.post('/api/v2/energy-solar/equipment/:id/claims'", "router.post('/api/v2/energy-solar/maintenance'", "ledger.post"],
    ["router.post('/api/v2/energy-solar/maintenance'", "router.post('/api/v2/energy-solar/maintenance/:id/visits'", "inventory.adjust"],
    ["router.post('/api/v2/energy-solar/maintenance/:id/visits'", "router.post('/api/v2/energy-solar/payg/plans'", "ledger.post"],
    ["router.post('/api/v2/energy-solar/payg/plans'", "router.post('/api/v2/energy-solar/payg/payments'", "ledger.post"],
    ["router.post('/api/v2/energy-solar/payg/payments'", "router.post('/api/v2/energy-solar/payg/evaluate-arrears'", "ledger.post"],
    ["router.post('/api/v2/energy-solar/lpg/cylinders'", "router.post('/api/v2/energy-solar/lpg/transactions'", "inventory.adjust"],
    ["router.post('/api/v2/energy-solar/lpg/transactions'", "router.post('/api/v2/energy-solar/fuel/pumps'", "ledger.post"],
    ["router.post('/api/v2/energy-solar/fuel/pumps'", "router.post('/api/v2/energy-solar/fuel/reconcile'", "inventory.adjust"],
    ["router.post('/api/v2/energy-solar/fuel/reconcile'", "router.post('/api/v2/energy-solar/lcoe-scenarios'", "ledger.post"],
    ["router.post('/api/v2/energy-solar/lcoe-scenarios'", "router.post('/api/v2/energy-solar/licences'", "reports.view"],
    ["router.post('/api/v2/energy-solar/licences'", "router.post('/api/v2/energy-solar/policies'", "branches.manage"],
    ["router.post('/api/v2/energy-solar/policies'", "return router;", "branches.manage"],
  ];
  for (const [start, end, permission] of branchWrites) {
    const block = routeBlock(start, end);
    assert.ok(block.includes(`requirePermission(auth, '${permission}', branchId)`), `missing branch permission in ${start}`);
    assert.ok(block.includes('checkEnergySolarBranchReplay'), `missing branch-scoped replay in ${start}`);
    assert.ok(block.includes('${branchId}:${requestIdempotencyKey}'), `missing branch idempotency key in ${start}`);
  }

  const parentChecks: Array<[string, string, string[]]> = [
    ["router.post('/api/v2/energy-solar/quotes/:id/convert-to-project'", "router.post('/api/v2/energy-solar/projects'", ["resolveBranchId(auth, quote.branch_id)", "AND branch_id = ?"]],
    ["router.post('/api/v2/energy-solar/projects/:id/milestones'", "router.post('/api/v2/energy-solar/projects/:id/labour'", ["resolveBranchId(auth, project.branch_id)", "AND branch_id = ?"]],
    ["router.post('/api/v2/energy-solar/projects/:id/labour'", "router.post('/api/v2/energy-solar/projects/:id/milestones/:milestoneId/bill'", ["resolveBranchId(auth, project.branch_id)", "AND branch_id = ?"]],
    ["router.post('/api/v2/energy-solar/projects/:id/milestones/:milestoneId/bill'", "router.post('/api/v2/energy-solar/equipment'", ["resolveBranchId(auth, project.branch_id)", "AND branch_id = ?"]],
    ["router.post('/api/v2/energy-solar/equipment/:id/claims'", "router.post('/api/v2/energy-solar/maintenance'", ["resolveBranchId(auth, equip.branch_id)", "AND branch_id = ?"]],
    ["router.post('/api/v2/energy-solar/maintenance/:id/visits'", "router.post('/api/v2/energy-solar/payg/plans'", ["resolveBranchId(auth, contract.branch_id)", "AND branch_id = ?"]],
    ["router.post('/api/v2/energy-solar/payg/payments'", "router.post('/api/v2/energy-solar/payg/evaluate-arrears'", ["resolveBranchId(auth, plan.branch_id)", "AND branch_id = ?"]],
    ["router.post('/api/v2/energy-solar/lpg/transactions'", "router.post('/api/v2/energy-solar/fuel/pumps'", ["resolveBranchId(auth, cyl.branch_id)", "AND branch_id = ?"]],
    ["router.post('/api/v2/energy-solar/fuel/reconcile'", "router.post('/api/v2/energy-solar/lcoe-scenarios'", ["resolveBranchId(auth, pump.branch_id)", "AND branch_id = ?"]],
  ];
  for (const [start, end, needles] of parentChecks) {
    const block = routeBlock(start, end);
    for (const needle of needles) assert.ok(block.includes(needle), `missing parent branch guard "${needle}" in ${start}`);
  }

  assert.ok(source.includes("project.branch_id !== branchId"), 'project links must remain in the requested branch');
  assert.ok(source.includes("equipment.branch_id !== branchId"), 'PAYG equipment serial links must remain in the requested branch');
  assert.ok(source.includes("existingSerial.branch_id !== branchId"), 'equipment serials cannot move between branches');
  assert.ok(source.includes("rule.branch_id === branchId || rule.branch_id === 'main' || rule.branch_id === '*'"));
  const arrearsPolicy = policies.split('\n').find((line) => line.includes('"POST /api/v2/energy-solar/payg/evaluate-arrears"'));
  assert.ok(arrearsPolicy?.includes('"branchScope":"consolidated"'), 'arrears evaluation must be consolidated-only');
  assert.ok(source.includes('checkEnergySolarConsolidatedReplay'));
});


test('Energy & Solar branch isolation protects bootstrap, parent resources, and idempotency replays', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const token = 'tok_energy_branches';
  const businessId = 'biz_energy_branches';
  try {
    seedEnergyTenant(sqlite, { uid: businessId, username: 'branch_solar', token });
    seedEnergyBranches(sqlite, businessId);

    const quotePayload = (branch_id: string, customer_name: string) => ({
      branch_id,
      customer_name,
      system_type: 'HYBRID',
      bom_lines: [
        { component_type: 'PANEL', item_name: 'Branch Solar Panel', qty: 1, unit_cost_minor: 1000, unit_price_minor: 2000 },
      ],
    });
    const quoteA = await staffApiCall(env, token, 'staff_energy_a', 'POST', '/api/v2/energy-solar/quotes',
      quotePayload('branch_a', 'Branch A Customer'), 'shared-energy-quote-key');
    const quoteB = await staffApiCall(env, token, 'staff_energy_b', 'POST', '/api/v2/energy-solar/quotes',
      quotePayload('branch_b', 'Branch B Customer'), 'shared-energy-quote-key');
    assert.equal(quoteA.status, 201);
    assert.equal(quoteB.status, 201);
    const quoteAId = (quoteA.data.quote as { id: string }).id;
    const quoteBId = (quoteB.data.quote as { id: string }).id;
    assert.notEqual(quoteAId, quoteBId);

    const replayA = await staffApiCall(env, token, 'staff_energy_a', 'POST', '/api/v2/energy-solar/quotes',
      quotePayload('branch_a', 'Branch A Customer'), 'shared-energy-quote-key');
    const replayB = await staffApiCall(env, token, 'staff_energy_b', 'POST', '/api/v2/energy-solar/quotes',
      quotePayload('branch_b', 'Branch B Customer'), 'shared-energy-quote-key');
    assert.equal(replayA.status, 200);
    assert.equal(replayB.status, 200);
    assert.equal((replayA.data.quote as { id: string }).id, quoteAId);
    assert.equal((replayB.data.quote as { id: string }).id, quoteBId);

    const nowIso = new Date().toISOString();
    sqlite.prepare(`
      INSERT INTO energy_policy_rules (
        id, business_id, branch_id, rule_key, value_int, effective_from,
        verification_status, active, created_at, updated_at
      ) VALUES ('branch_b_energy_rule', ?, 'branch_b', 'ENERGY_SOLAR_VAT_RATE_BPS',
        1600, '2026-01-01', 'VERIFIED', 1, ?, ?)
    `).run(businessId, nowIso, nowIso);

    const bootA = await staffApiCall(env, token, 'staff_energy_a', 'GET',
      '/api/v2/energy-solar/bootstrap?branch_id=branch_a');
    assert.equal(bootA.status, 200);
    const bootQuotesA = bootA.data.quotes as Array<{ id: string; branch_id: string }>;
    assert.ok(bootQuotesA.some((row) => row.id === quoteAId));
    assert.ok(!bootQuotesA.some((row) => row.id === quoteBId));
    const bootPoliciesA = bootA.data.policies as Array<{ id: string; branch_id: string }>;
    assert.ok(!bootPoliciesA.some((row) => row.id === 'branch_b_energy_rule'));

    const bootB = await staffApiCall(env, token, 'staff_energy_b', 'GET',
      '/api/v2/energy-solar/bootstrap?branch_id=branch_b');
    assert.equal(bootB.status, 200);
    const bootPoliciesB = bootB.data.policies as Array<{ id: string; branch_id: string }>;
    assert.ok(bootPoliciesB.some((row) => row.id === 'branch_b_energy_rule'));

    const convB = await apiCall(env, token, 'POST', `/api/v2/energy-solar/quotes/${quoteBId}/convert-to-project`,
      { branch_id: 'branch_b', lead_technician: 'Branch B Technician' }, 'convert-branch-b-quote');
    assert.equal(convB.status, 201);
    const projectBId = (convB.data.project as { id: string }).id;
    const milestonesB = convB.data.milestones as Array<{ id: string }>;
    assert.ok(milestonesB.length > 0);
    const milestoneBId = milestonesB[0].id;

    const crossQuoteConvert = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      `/api/v2/energy-solar/quotes/${quoteBId}/convert-to-project`,
      { branch_id: 'branch_a', lead_technician: 'Unauthorized' }, 'cross-branch-quote-convert');
    assert.equal(crossQuoteConvert.status, 403);

    const crossMilestone = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      `/api/v2/energy-solar/projects/${projectBId}/milestones`,
      { branch_id: 'branch_a', title: 'Unauthorized milestone', amount_minor: 1000 }, 'cross-branch-milestone');
    assert.equal(crossMilestone.status, 403);

    const crossLabour = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      `/api/v2/energy-solar/projects/${projectBId}/labour`,
      { branch_id: 'branch_a', technician_name: 'Unauthorized', hours: 1, hourly_rate_minor: 100 }, 'cross-branch-labour');
    assert.equal(crossLabour.status, 403);

    const crossBill = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      `/api/v2/energy-solar/projects/${projectBId}/milestones/${milestoneBId}/bill`,
      { branch_id: 'branch_a', wip_cost_release_minor: 100 }, 'cross-branch-milestone-bill');
    assert.equal(crossBill.status, 403);

    const crossProjectLink = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      '/api/v2/energy-solar/projects',
      { branch_id: 'branch_a', quote_id: quoteBId, project_name: 'Wrong Branch Project', customer_name: 'Customer' },
      'cross-branch-project-quote');
    assert.equal(crossProjectLink.status, 404);

    const equipmentB = await apiCall(env, token, 'POST', '/api/v2/energy-solar/equipment', {
      branch_id: 'branch_b',
      serial_no: 'EQ-BRANCH-B-001',
      equipment_type: 'INVERTER',
      brand_model: 'Branch B Inverter',
      project_id: projectBId,
      warranty_months: 60,
    }, 'equipment-branch-b');
    assert.equal(equipmentB.status, 201);
    const equipmentBId = (equipmentB.data.equipment as { id: string }).id;

    const crossClaim = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      `/api/v2/energy-solar/equipment/${equipmentBId}/claims`,
      { branch_id: 'branch_a', issue_summary: 'Unauthorized claim', resolution_type: 'REPAIR', claim_cost_minor: 1000 },
      'cross-branch-claim');
    assert.equal(crossClaim.status, 403);

    const crossSerialMove = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      '/api/v2/energy-solar/equipment',
      { branch_id: 'branch_a', serial_no: 'EQ-BRANCH-B-001', equipment_type: 'INVERTER', brand_model: 'Move Attempt' },
      'cross-branch-equipment-move');
    assert.equal(crossSerialMove.status, 403);

    const crossEquipmentProject = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      '/api/v2/energy-solar/equipment',
      { branch_id: 'branch_a', serial_no: 'EQ-A-UNLINKED-001', equipment_type: 'INVERTER', brand_model: 'Wrong Project', project_id: projectBId },
      'cross-branch-equipment-project');
    assert.equal(crossEquipmentProject.status, 404);

    const maintenanceB = await apiCall(env, token, 'POST', '/api/v2/energy-solar/maintenance', {
      branch_id: 'branch_b',
      project_id: projectBId,
      site_name: 'Branch B Site',
      customer_name: 'Branch B Customer',
      frequency: 'QUARTERLY',
      fee_minor: 1000,
    }, 'maintenance-branch-b');
    assert.equal(maintenanceB.status, 201);
    const contractBId = (maintenanceB.data.contract as { id: string }).id;

    const crossVisit = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      `/api/v2/energy-solar/maintenance/${contractBId}/visits`,
      { branch_id: 'branch_a', technician_name: 'Unauthorized', findings: 'Wrong branch', payment_method: 'cash', billed_minor: 1000 },
      'cross-branch-maintenance-visit');
    assert.equal(crossVisit.status, 403);

    const crossMaintenanceProject = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      '/api/v2/energy-solar/maintenance',
      { branch_id: 'branch_a', project_id: projectBId, site_name: 'Wrong Branch', customer_name: 'Customer', frequency: 'QUARTERLY', fee_minor: 1000 },
      'cross-branch-maintenance-project');
    assert.equal(crossMaintenanceProject.status, 404);

    const paygB = await apiCall(env, token, 'POST', '/api/v2/energy-solar/payg/plans', {
      branch_id: 'branch_b',
      customer_name: 'Branch B PAYG Customer',
      equipment_serial: 'EQ-BRANCH-B-001',
      principal_minor: 600000,
      deposit_minor: 100000,
      cost_minor: 500000,
      installment_count: 2,
      interval_days: 30,
    }, 'payg-branch-b');
    assert.equal(paygB.status, 201);
    const paygBId = (paygB.data.plan as { id: string }).id;

    const crossPaygPayment = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      '/api/v2/energy-solar/payg/payments',
      { branch_id: 'branch_a', plan_id: paygBId, amount_minor: 100000, payment_method: 'cash', payment_date: '2026-12-17' },
      'cross-branch-payg-payment');
    assert.equal(crossPaygPayment.status, 403);

    const crossPaygEquipment = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      '/api/v2/energy-solar/payg/plans',
      { branch_id: 'branch_a', customer_name: 'Wrong Branch', equipment_serial: 'EQ-BRANCH-B-001', principal_minor: 600000, deposit_minor: 100000, cost_minor: 500000, installment_count: 2, interval_days: 30 },
      'cross-branch-payg-equipment');
    assert.equal(crossPaygEquipment.status, 403);

    const cylinderB = await apiCall(env, token, 'POST', '/api/v2/energy-solar/lpg/cylinders', {
      branch_id: 'branch_b',
      brand_name: 'ProGas',
      size_kg: 13,
      full_qty: 5,
      empty_qty: 0,
      deposit_per_cylinder_minor: 350000,
      refill_price_minor: 280000,
      refill_cost_minor: 220000,
    }, 'lpg-branch-b');
    assert.equal(cylinderB.status, 201);
    const cylinderBId = (cylinderB.data.cylinder as { id: string }).id;
    const cylinderA = await staffApiCall(env, token, 'staff_energy_a', 'POST', '/api/v2/energy-solar/lpg/cylinders', {
      branch_id: 'branch_a',
      brand_name: 'ProGas',
      size_kg: 13,
      full_qty: 2,
      empty_qty: 0,
      deposit_per_cylinder_minor: 350000,
      refill_price_minor: 280000,
      refill_cost_minor: 220000,
    }, 'lpg-branch-a-same-cylinder-key');
    assert.equal(cylinderA.status, 201);
    const cylinderBranches = sqlite.prepare(
      "SELECT branch_id FROM energy_lpg_cylinders WHERE business_id = ? AND brand_name = 'ProGas' ORDER BY branch_id"
    ).all(businessId) as Array<{ branch_id: string }>;
    assert.deepEqual(cylinderBranches.map((row) => row.branch_id), ['branch_a', 'branch_b']);

    const crossLpg = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      '/api/v2/energy-solar/lpg/transactions',
      { branch_id: 'branch_a', cylinder_id: cylinderBId, tx_type: 'ISSUE_DEPOSIT', qty: 1, include_gas: true, payment_method: 'cash' },
      'cross-branch-lpg-transaction');
    assert.equal(crossLpg.status, 403);

    const pumpB = await apiCall(env, token, 'POST', '/api/v2/energy-solar/fuel/pumps', {
      branch_id: 'branch_b',
      pump_code: 'PB',
      nozzle_code: 'NB',
      fuel_grade: 'PMS',
      current_meter_litres: 1000,
      unit_price_minor: 18500,
      cost_price_minor: 16000,
    }, 'fuel-pump-branch-b');
    assert.equal(pumpB.status, 201);
    const pumpBId = (pumpB.data.pump as { id: string }).id;
    const pumpA = await staffApiCall(env, token, 'staff_energy_a', 'POST', '/api/v2/energy-solar/fuel/pumps', {
      branch_id: 'branch_a',
      pump_code: 'PB',
      nozzle_code: 'NB',
      fuel_grade: 'PMS',
      current_meter_litres: 500,
      unit_price_minor: 18500,
      cost_price_minor: 16000,
    }, 'fuel-pump-branch-a-same-code');
    assert.equal(pumpA.status, 201);
    const pumpBranches = sqlite.prepare(
      "SELECT branch_id FROM energy_fuel_pumps WHERE business_id = ? AND pump_code = 'PB' AND nozzle_code = 'NB' ORDER BY branch_id"
    ).all(businessId) as Array<{ branch_id: string }>;
    assert.deepEqual(pumpBranches.map((row) => row.branch_id), ['branch_a', 'branch_b']);

    const crossFuel = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      '/api/v2/energy-solar/fuel/reconcile',
      { branch_id: 'branch_a', pump_id: pumpBId, attendant_name: 'Unauthorized', opening_meter_litres: 1000, closing_meter_litres: 1010, test_return_litres: 0, cash_collected_minor: 185000, mpesa_collected_minor: 0, card_collected_minor: 0, credit_collected_minor: 0 },
      'cross-branch-fuel-reconcile');
    assert.equal(crossFuel.status, 403);

    const arrearsDenied = await staffApiCall(env, token, 'staff_energy_a', 'POST',
      '/api/v2/energy-solar/payg/evaluate-arrears',
      { as_of_date: '2026-12-17' }, 'branch-payg-arrears-denied');
    assert.equal(arrearsDenied.status, 403);
  } finally {
    sqlite.close();
  }
});

