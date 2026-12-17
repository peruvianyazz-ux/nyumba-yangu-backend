import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import {
  applyScenarioToDigitalTwin,
  DEFAULT_MOBILE_MAX_RUNS,
  DEFAULT_MONTE_CARLO_RUNS,
  runMonteCarloSimulation,
  runWhatIfComparison,
} from '../src/analytics/montecarlo.ts';
import { handleMonteCarloWorkerMessage } from '../src/analytics/montecarloWorker.ts';
import {
  createDefaultWhatIfLevers,
  createFallbackDigitalTwin,
} from '../src/shared/simulationLab/engine.ts';
import type { SimulationLabDatasetResponse } from '../src/shared/simulationLab/types.ts';
import workerApp from '../worker/index.ts';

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
            const rows = sqlite
              .prepare(st.sql)
              .all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as {
              changes?: number;
            };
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

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Traders`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'retail_duka',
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
      `INSERT OR IGNORE INTO organisations (id, owner_uid, name, status, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO legal_entities (
        id, organisation_id, business_id, legal_name, kra_pin, registration_no,
        tax_regime, verification_status, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, 'vat_registered', 'NEEDS_VERIFICATION', 1, ?, ?)`
    )
    .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO businesses (
        id, owner_uid, organisation_id, legal_entity_id, business_type,
        display_name, default_branch_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'main', 'active', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `le_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO branches (
        business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
      ) VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `le_${opts.uid}`, nowIso, nowIso);
}

test('Monte Carlo engine: seeded determinism, default 5000 desktop runs, mobile run cap & percentile ordering', () => {
  const twin = createFallbackDigitalTwin({
    business_id: 'biz_sim_1',
    name: 'Test Retail Twin',
  });

  const deskA = runMonteCarloSimulation(twin, { seed: 424242, isMobile: false });
  const deskB = runMonteCarloSimulation(twin, { seed: 424242, isMobile: false });
  assert.equal(deskA.effective_runs, DEFAULT_MONTE_CARLO_RUNS);
  assert.equal(deskA.capped_for_mobile, false);
  assert.equal(deskA.profit_distribution.p50_minor, deskB.profit_distribution.p50_minor);
  assert.equal(deskA.ending_cash_distribution.p10_minor, deskB.ending_cash_distribution.p10_minor);

  // Percentile monotonicity
  const p = deskA.profit_distribution;
  assert.ok(p.min_minor <= p.p5_minor);
  assert.ok(p.p5_minor <= p.p10_minor);
  assert.ok(p.p10_minor <= p.p25_minor);
  assert.ok(p.p25_minor <= p.p50_minor);
  assert.ok(p.p50_minor <= p.p75_minor);
  assert.ok(p.p75_minor <= p.p90_minor);
  assert.ok(p.p90_minor <= p.p95_minor);
  assert.ok(p.p95_minor <= p.max_minor);
  assert.equal(p.histogram.length, 12);

  // Mobile cap enforcement
  const mobile = runMonteCarloSimulation(twin, {
    seed: 424242,
    runs: 5000,
    isMobile: true,
    maxMobileRuns: DEFAULT_MOBILE_MAX_RUNS,
  });
  assert.equal(mobile.requested_runs, 5000);
  assert.equal(mobile.effective_runs, DEFAULT_MOBILE_MAX_RUNS);
  assert.equal(mobile.capped_for_mobile, true);
});

test('What-If presets mutate BusinessDigitalTwin and compute cash flow, profit, break-even, working capital & risk', () => {
  const twin = createFallbackDigitalTwin({
    business_id: 'biz_sim_2',
    name: 'Scenario Twin',
  });

  // 1. Price change
  const priceRes = runWhatIfComparison(twin, createDefaultWhatIfLevers('price_change'), {
    seed: 1001,
    runs: 600,
    isMobile: false,
  });
  assert.ok(priceRes.scenario_twin.inventory.avg_unit_price_minor > twin.inventory.avg_unit_price_minor);
  assert.ok(priceRes.scenario_twin.inventory.daily_demand_units_mean < twin.inventory.daily_demand_units_mean);

  // 2. Supplier cost rise
  const supRes = runWhatIfComparison(twin, createDefaultWhatIfLevers('supplier_cost_rise'), {
    seed: 1001,
    runs: 600,
    isMobile: false,
  });
  assert.ok(supRes.scenario_twin.inventory.avg_unit_cost_minor > twin.inventory.avg_unit_cost_minor);
  assert.ok(supRes.scenario_twin.suppliers.mean_lead_time_days > twin.suppliers.mean_lead_time_days);
  assert.ok(supRes.deltas.profit_p50_delta_minor < 0);

  // 3. Sales fall
  const fallRes = runWhatIfComparison(twin, createDefaultWhatIfLevers('sales_fall'), {
    seed: 1001,
    runs: 600,
    isMobile: false,
  });
  assert.ok(fallRes.deltas.profit_p50_delta_minor < 0);
  assert.ok(fallRes.deltas.ending_cash_p50_delta_minor < 0);

  // 4. New branch
  const branchMut = applyScenarioToDigitalTwin(twin, createDefaultWhatIfLevers('new_branch'));
  assert.equal(branchMut.scenarioTwin.branches.branch_count, twin.branches.branch_count + 1);
  assert.ok(branchMut.upfrontCapexMinor > 0);
  assert.ok(branchMut.scenarioTwin.staff.headcount > twin.staff.headcount);

  // 5. New hires
  const hireMut = applyScenarioToDigitalTwin(twin, createDefaultWhatIfLevers('new_hires'));
  assert.equal(hireMut.scenarioTwin.staff.headcount, twin.staff.headcount + 2);
  assert.ok(hireMut.scenarioTwin.staff.monthly_payroll_minor > twin.staff.monthly_payroll_minor);

  // 6. New vehicle
  const vehMut = applyScenarioToDigitalTwin(twin, createDefaultWhatIfLevers('new_vehicle'));
  assert.equal(vehMut.scenarioTwin.equipment.vehicles_count, twin.equipment.vehicles_count + 1);
  assert.ok(vehMut.scenarioTwin.capacity.max_delivery_trips_per_day > twin.capacity.max_delivery_trips_per_day);
  assert.ok(vehMut.upfrontCapexMinor > 0);

  // 7. Discount offer
  const discRes = runWhatIfComparison(twin, createDefaultWhatIfLevers('discount_offer'), {
    seed: 1001,
    runs: 600,
    isMobile: false,
  });
  assert.ok(discRes.scenario_twin.inventory.avg_unit_price_minor < twin.inventory.avg_unit_price_minor);
  assert.ok(discRes.scenario_twin.inventory.daily_demand_units_mean > twin.inventory.daily_demand_units_mean);
  assert.ok(discRes.scenario.break_even.monthly_break_even_revenue_minor > 0);
  assert.ok(Number.isFinite(discRes.scenario.working_capital.cash_conversion_cycle_days));
});

test('Web Worker message handler processes RUN_MONTE_CARLO and RUN_WHAT_IF_COMPARISON', () => {
  const twin = createFallbackDigitalTwin({ business_id: 'biz_worker' });
  const mcResp = handleMonteCarloWorkerMessage({
    id: 'msg_1',
    type: 'RUN_MONTE_CARLO',
    twin,
    options: { seed: 77, runs: 300, isMobile: false },
  });
  assert.equal(mcResp.ok, true);
  if (mcResp.ok && mcResp.type === 'RUN_MONTE_CARLO') {
    assert.equal(mcResp.result.effective_runs, 300);
  }

  const wiResp = handleMonteCarloWorkerMessage({
    id: 'msg_2',
    type: 'RUN_WHAT_IF_COMPARISON',
    twin,
    levers: createDefaultWhatIfLevers('sales_fall'),
    options: { seed: 77, runs: 300, isMobile: false },
  });
  assert.equal(wiResp.ok, true);
  if (wiResp.ok && wiResp.type === 'RUN_WHAT_IF_COMPARISON') {
    assert.ok(wiResp.result.deltas.profit_p50_delta_minor < 0);
  }
});

test('Worker routes: bounded twin hydration, NEEDS_VERIFICATION rules, save/compare scenarios, idempotency & tenancy', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const tokenA = 'sim-token-a';
  const tokenB = 'sim-token-b';
  seedVendorTenant(sqlite, { uid: 'biz_alpha', username: 'alpha_sim', token: tokenA });
  seedVendorTenant(sqlite, { uid: 'biz_beta', username: 'beta_sim', token: tokenB });

  // 1. Hydrate Simulation Lab inputs for Alpha
  const inputsRes = await workerApp.fetch(
    new Request('https://example.test/api/v2/simulation-lab/inputs?horizon_days=90', {
      headers: { Authorization: `Bearer ${tokenA}` },
    }),
    env
  );
  assert.equal(inputsRes.status, 200);
  const inputsData = (await inputsRes.json()) as SimulationLabDatasetResponse;
  assert.equal(inputsData.twin.business_id, 'biz_alpha');
  assert.equal(inputsData.policy.default_runs_desktop, 5000);
  assert.equal(inputsData.policy.max_runs_mobile, 1500);
  assert.ok(inputsData.rules.some((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Save customized Business Digital Twin with Idempotency-Key
  const customTwin = {
    ...inputsData.twin,
    opening_cash_minor: 95000000,
    staff: { ...inputsData.twin.staff, headcount: 7 },
  };
  const saveTwinRes = await workerApp.fetch(
    new Request('https://example.test/api/v2/simulation-lab/twin', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'twin-save-1',
      },
      body: JSON.stringify({ branch_id: '__consolidated__', twin: customTwin }),
    }),
    env
  );
  assert.equal(saveTwinRes.status, 200);

  // Verify saved twin returns on next GET /inputs
  const reloadedInputs = await workerApp.fetch(
    new Request('https://example.test/api/v2/simulation-lab/inputs', {
      headers: { Authorization: `Bearer ${tokenA}` },
    }),
    env
  );
  const reloadedJson = (await reloadedInputs.json()) as SimulationLabDatasetResponse;
  assert.equal(reloadedJson.has_saved_twin, true);
  assert.equal(reloadedJson.twin.opening_cash_minor, 95000000);
  assert.equal(reloadedJson.twin.staff.headcount, 7);

  // 3. Save a computed What-If Scenario & verify idempotent replay
  const levers = createDefaultWhatIfLevers('new_vehicle');
  const computed = runWhatIfComparison(reloadedJson.twin, levers, {
    seed: 909,
    runs: 400,
    isMobile: false,
  });

  const saveScenReq = () =>
    new Request('https://example.test/api/v2/simulation-lab/scenarios', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'scen-save-1',
      },
      body: JSON.stringify({
        branch_id: '__consolidated__',
        name: 'Fleet Van Expansion Q2',
        scenario_preset: 'new_vehicle',
        seed: 909,
        run_count: 400,
        horizon_days: 90,
        levers,
        twin_snapshot: computed.scenario_twin,
        baseline_summary: computed.baseline,
        scenario_summary: computed.scenario,
        delta_summary: computed.deltas,
      }),
    });

  const scenRes1 = await workerApp.fetch(saveScenReq(), env);
  assert.equal(scenRes1.status, 201);
  const scenBody1 = (await scenRes1.json()) as { scenario: { id: string; name: string } };
  assert.equal(scenBody1.scenario.name, 'Fleet Van Expansion Q2');

  const scenResReplay = await workerApp.fetch(saveScenReq(), env);
  assert.equal(scenResReplay.status, 200);
  const scenBodyReplay = (await scenResReplay.json()) as { scenario: { id: string } };
  assert.equal(scenBodyReplay.scenario.id, scenBody1.scenario.id);

  // 4. Cross-business tenancy isolation check: Beta cannot delete Alpha's scenario or read Alpha's inputs
  const crossInputs = await workerApp.fetch(
    new Request('https://example.test/api/v2/simulation-lab/inputs?business_id=biz_alpha', {
      headers: { Authorization: `Bearer ${tokenB}` },
    }),
    env
  );
  assert.equal(crossInputs.status, 403);

  const crossDelete = await workerApp.fetch(
    new Request(`https://example.test/api/v2/simulation-lab/scenarios/${scenBody1.scenario.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}`, 'Idempotency-Key': 'del-cross-1' },
    }),
    env
  );
  assert.equal(crossDelete.status, 404);

  // Alpha deletes own scenario cleanly
  const alphaDelete = await workerApp.fetch(
    new Request(`https://example.test/api/v2/simulation-lab/scenarios/${scenBody1.scenario.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}`, 'Idempotency-Key': 'del-alpha-1' },
    }),
    env
  );
  assert.equal(alphaDelete.status, 200);
});


test('Simulation Lab rules enforce branch-scoped reads, writes, and idempotency scope', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const token = 'sim-rules-scope-token';
  seedVendorTenant(sqlite, { uid: 'biz_sim_rules', username: 'sim_rules', token });
  const nowIso = new Date().toISOString();
  sqlite.prepare(
    `INSERT INTO branches (
       business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
     ) VALUES ('biz_sim_rules', 'branch_b', 'le_biz_sim_rules', 'BR-B', 'Branch B', 0, 1, ?, ?)`
  ).run(nowIso, nowIso);
  const user = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
    .get('biz_sim_rules') as { vendor_profile: string };
  const profile = JSON.parse(user.vendor_profile) as Record<string, unknown>;
  profile.branch_ids = ['main', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
    .run(JSON.stringify(profile), 'biz_sim_rules');

  const request = (method: 'GET' | 'POST', path: string, body?: Record<string, unknown>, key?: string) =>
    new Request(`https://example.test${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  for (const [branchId, value] of [['main', 90], ['branch_b', 45]] as const) {
    const write = await workerApp.fetch(
      request('POST', '/api/v2/simulation-lab/rules', {
        branch_id: branchId,
        rule_key: 'SIM_DEFAULT_HORIZON_DAYS',
        value_int: value,
        effective_from: '2026-01-01',
      }, `sim-rule-${branchId}`),
      env
    );
    assert.equal(write.status, 200);
  }

  const mainRead = await workerApp.fetch(
    request('GET', '/api/v2/simulation-lab/rules?branch_id=main'),
    env
  );
  assert.equal(mainRead.status, 200);
  const mainJson = (await mainRead.json()) as { rules: Array<{ branch_id: string; rule_key: string; value_int: number }> };
  assert.ok(mainJson.rules.some((r) => r.branch_id === 'main' && r.rule_key === 'SIM_DEFAULT_HORIZON_DAYS' && r.value_int === 90));
  assert.ok(!mainJson.rules.some((r) => r.branch_id === 'branch_b'));

  const branchRead = await workerApp.fetch(
    request('GET', '/api/v2/simulation-lab/rules?branch_id=branch_b'),
    env
  );
  assert.equal(branchRead.status, 200);
  const branchJson = (await branchRead.json()) as { rules: Array<{ branch_id: string; rule_key: string; value_int: number }> };
  assert.ok(branchJson.rules.some((r) => r.branch_id === 'branch_b' && r.rule_key === 'SIM_DEFAULT_HORIZON_DAYS' && r.value_int === 45));
  assert.ok(!branchJson.rules.some((r) => r.branch_id === 'main'));

  const rows = sqlite.prepare(
    'SELECT branch_id, value_int FROM simulation_lab_rules WHERE business_id = ? AND rule_key = ? AND branch_id != '*' ORDER BY branch_id'
  ).all('biz_sim_rules', 'SIM_DEFAULT_HORIZON_DAYS') as Array<{ branch_id: string; value_int: number }>;
  assert.deepEqual(rows.map((r) => ({ ...r })), [
    { branch_id: 'branch_b', value_int: 45 },
    { branch_id: 'main', value_int: 90 },
  ]);
});
