import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { GuardError, authorizeRoute } from '../worker/modules/_shared/guards.ts';
import { signStaffToken } from '../worker/modules/_shared/staffToken.ts';
import { ROUTE_POLICIES, type RoutePolicy } from '../worker/modules/_shared/routePolicies.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

// WP04 / 04B gateway matrix: every route in ROUTE_POLICIES is exercised through authorizeRoute
// (the single entry point used by ModuleRouter.handle) for:
//   - same-tenant allow (owner session, own branch)
//   - cross-tenant deny (business_id in query and JSON body, and the '*' wildcard)
//   - cross-branch deny (branch-restricted staff, signed token, other branch / consolidated)
//   - anonymous deny (401) and non-admin deny on platform_admin routes
// This proves the gateway layer for each route. Handler SQL (direct IDs, nested rows, exports) is
// covered by resource-level tests listed in docs/maze/authz-routes.md.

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
      const row = sqlite.prepare(sql).get(...(bound as never[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite
        .prepare(sql)
        .run(...((Array.isArray(bound) ? bound : []) as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> =
        [];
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

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
    JWT_SECRET: 'test-04a4a-jwt-secret',
    R2_SIGNING_SECRET: 'test-04a4a-r2-secret',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedAccount(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    role?: 'vendor' | 'consumer';
    isAdmin?: boolean;
    branches?: string[];
    expiresOffsetSec?: number;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const branches = opts.branches || ['main', 'br_west', 'br_cbd'];
  const vendorProfile =
    role === 'vendor'
      ? JSON.stringify({
          shop_name: `${opts.username} Shop`,
          county: 'Nairobi',
          town: 'Westlands',
          business_type: 'Retail & Wholesale',
          branch_ids: branches,
        })
      : null;

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', ?, ?, 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      opts.isAdmin ? 1 : 0,
      role,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'task-04a4a', ?, ?)`
    )
    .run(
      sha256Hex(opts.token),
      `sess_${opts.uid}`,
      opts.uid,
      nowSec + (opts.expiresOffsetSec ?? 86_400),
      nowIso,
      nowIso
    );

  if (role === 'vendor') {
    sqlite
      .prepare(
        `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
         VALUES (?, ?, ?, 'dual', 1)`
      )
      .run(
        opts.uid,
        JSON.stringify({
          skus: [{ id: `sku_${opts.uid}_1`, name: 'Test Sugar', price: 150, cost: 100, stock: 25 }],
          sales: [],
          restocks: [],
          dispatches: [],
          subscription_tier: 'enterprise',
          subscription_paid_until: new Date(Date.now() + 90 * 86_400_000).toISOString(),
        }),
        nowIso
      );

    sqlite
      .prepare(
        `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(`org_${opts.uid}`, opts.uid, `${opts.username} Org`, nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.username} Ltd`, nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`
      )
      .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, `${opts.username} Shop`, nowIso, nowIso);

    for (let i = 0; i < branches.length; i += 1) {
      const brId = branches[i];
      sqlite
        .prepare(
          `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          opts.uid,
          brId,
          `ent_${opts.uid}`,
          brId.toUpperCase(),
          `Branch ${brId}`,
          i === 0 ? 1 : 0,
          nowIso,
          nowIso
        );
    }
  }
}

function seedStaff(
  sqlite: DatabaseSync,
  opts: {
    businessId: string;
    staffId: string;
    name: string;
    role: 'cashier' | 'manager' | 'accountant' | 'auditor';
    scopeType?: 'business' | 'branch';
    scopeId?: string;
  }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run(opts.staffId, opts.businessId, opts.name, opts.role, nowIso);

  sqlite
    .prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      `ra_${opts.businessId}_${opts.staffId}`,
      opts.businessId,
      opts.staffId,
      opts.staffId,
      opts.role,
      opts.scopeType || 'business',
      opts.scopeId || opts.businessId,
      opts.businessId,
      nowIso,
      nowIso
    );
}


const BASE = 'https://matrix.test';

async function expectDenied(run: () => Promise<unknown>, status: number, label: string) {
  try {
    await run();
  } catch (err) {
    assert.ok(err instanceof GuardError, `${label}: expected GuardError, got ${String(err)}`);
    assert.equal(err.status, status, `${label}: expected ${status}, got ${err.status} ${err.code}`);
    return;
  }
  assert.fail(`${label}: expected denial ${status} but request was authorized`);
}

function concrete(pattern: string): string {
  return pattern.replace(/:[A-Za-z0-9_]+/g, 'id_matrix');
}

function entries(kind: RoutePolicy['kind']) {
  return Object.entries(ROUTE_POLICIES)
    .filter(([, p]) => p.kind === kind)
    .map(([key, policy]) => {
      const sp = key.indexOf(' ');
      return { key, method: key.slice(0, sp), pattern: key.slice(sp + 1), policy };
    });
}

function mk(method: string, pattern: string, query: string, headers: Record<string, string>, body?: unknown) {
  const url = new URL(`${BASE}${concrete(pattern)}${query}`);
  const h: Record<string, string> = { ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const req = new Request(url, {
    method,
    headers: h,
    body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined,
  });
  return { req, route: { method, path: pattern, url } };
}

async function setup() {
  const { sqlite, env } = createTestEnv();
  seedAccount(sqlite, { uid: 'biz_mx_a', username: 'mx_a', token: 'tok_mx_a' });
  seedAccount(sqlite, { uid: 'biz_mx_b', username: 'mx_b', token: 'tok_mx_b' });
  seedAccount(sqlite, { uid: 'usr_mx_consumer', username: 'mx_c', token: 'tok_mx_c', role: 'consumer' });
  seedStaff(sqlite, {
    businessId: 'biz_mx_a',
    staffId: 'stf_mx_west',
    name: 'West manager',
    role: 'manager',
    scopeType: 'branch',
    scopeId: 'br_west',
  });
  const staffToken = await signStaffToken(sha256Hex('tok_mx_a'), {
    sid: 'stf_mx_west',
    uid: 'biz_mx_a',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  const owner = { Authorization: 'Bearer tok_mx_a', 'X-Requested-With': 'maze-web' };
  const west = { ...owner, 'x-staff-token': staffToken };
  return { sqlite, env, owner, west };
}

test('04B matrix: every business route allows same-tenant owner and denies cross-tenant requests', async () => {
  const { env, owner } = await setup();
  const routes = entries('business');
  assert.ok(routes.length > 800, `expected the full business route set, got ${routes.length}`);
  const failures: string[] = [];
  for (const { key, method, pattern, policy } of routes) {
    try {
      // same-tenant allow
      const ok = mk(method, pattern, '?branch_id=br_west', owner);
      const res = await authorizeRoute(ok.req, env, ok.route);
      assert.ok(res.kind === 'business' || res.kind === 'delegated', `${key}: allow kind ${res.kind}`);
      if (res.kind === 'business') {
        assert.equal(res.business.business_id, 'biz_mx_a', `${key}: bound to own business`);
      }
      // cross-tenant deny: query
      const q = mk(method, pattern, '?business_id=biz_mx_b', owner);
      await expectDenied(() => authorizeRoute(q.req, env, q.route), 403, `${key} cross-tenant query`);
      // cross-tenant deny: body (non-GET)
      if (method !== 'GET') {
        const b = mk(method, pattern, '', owner, { business_id: 'biz_mx_b' });
        await expectDenied(() => authorizeRoute(b.req, env, b.route), 403, `${key} cross-tenant body`);
      }
      // wildcard business scope is platform-admin only
      const w = mk(method, pattern, '?business_id=*', owner);
      await expectDenied(() => authorizeRoute(w.req, env, w.route), 403, `${key} wildcard business`);
      void policy;
    } catch (err) {
      failures.push(`${key}: ${(err as Error).message}`);
    }
  }
  assert.deepEqual(failures, [], `${failures.length} route(s) failed:\n${failures.slice(0, 25).join('\n')}`);
});

test('04B matrix: branch-restricted staff are denied other branches and consolidated scope on every business route', async () => {
  const { env, west } = await setup();
  const failures: string[] = [];
  let allowedOnOwnBranch = 0;
  let deniedByPermissionOnly = 0;
  for (const { key, method, pattern } of entries('business')) {
    try {
      // Positive control: does this staff token reach the route on its own branch at all?
      const own = mk(method, pattern, '?branch_id=br_west', west);
      let reachable = true;
      try {
        await authorizeRoute(own.req, env, own.route);
      } catch (err) {
        assert.ok(err instanceof GuardError && err.status === 403, `${key}: own-branch control ${String(err)}`);
        reachable = false;
      }
      if (reachable) {
        allowedOnOwnBranch += 1;
        const other = mk(method, pattern, '?branch_id=br_cbd', west);
        await expectDenied(() => authorizeRoute(other.req, env, other.route), 403, `${key} cross-branch`);
        const cons = mk(method, pattern, '?branch_id=__consolidated__', west);
        await expectDenied(() => authorizeRoute(cons.req, env, cons.route), 403, `${key} consolidated`);
        if (method !== 'GET') {
          const b = mk(method, pattern, '', west, { branch_id: 'br_cbd' });
          await expectDenied(() => authorizeRoute(b.req, env, b.route), 403, `${key} cross-branch body`);
        }
      } else {
        deniedByPermissionOnly += 1;
      }
      const xt = mk(method, pattern, '?business_id=biz_mx_b&branch_id=br_west', west);
      await expectDenied(() => authorizeRoute(xt.req, env, xt.route), 403, `${key} staff cross-tenant`);
    } catch (err) {
      failures.push(`${key}: ${(err as Error).message}`);
    }
  }
  assert.deepEqual(failures, [], `${failures.length} route(s) failed:\n${failures.slice(0, 25).join('\n')}`);
  console.log(`# branch matrix: ${allowedOnOwnBranch} routes reachable on own branch (cross-branch denial proven); ${deniedByPermissionOnly} routes denied by permission`);
  assert.ok(allowedOnOwnBranch >= 100, `branch-isolation evidence too thin: only ${allowedOnOwnBranch} routes reachable`);
});

test('04B matrix: anonymous callers are denied on every protected route and non-admins on platform_admin routes', async () => {
  const { env, owner } = await setup();
  const failures: string[] = [];
  for (const kind of ['session', 'business', 'platform_admin'] as const) {
    for (const { key, method, pattern } of entries(kind)) {
      try {
        const anon = mk(method, pattern, '', {});
        await expectDenied(() => authorizeRoute(anon.req, env, anon.route), 401, `${key} anonymous`);
        if (kind === 'platform_admin') {
          const biz = mk(method, pattern, '', owner);
          await expectDenied(() => authorizeRoute(biz.req, env, biz.route), 403, `${key} tenant owner`);
        }
      } catch (err) {
        failures.push(`${key}: ${(err as Error).message}`);
      }
    }
  }
  assert.deepEqual(failures, [], `${failures.length} route(s) failed:\n${failures.slice(0, 25).join('\n')}`);
});

test('04B matrix: unsigned x-staff headers are rejected on every business route', async () => {
  const { env, owner } = await setup();
  const failures: string[] = [];
  for (const { key, method, pattern } of entries('business')) {
    try {
      const r = mk(method, pattern, '', { ...owner, 'x-staff-id': 'stf_mx_west', 'x-staff-role': 'manager' });
      await expectDenied(() => authorizeRoute(r.req, env, r.route), 401, `${key} unsigned staff headers`);
    } catch (err) {
      failures.push(`${key}: ${(err as Error).message}`);
    }
  }
  assert.deepEqual(failures, [], `${failures.length} route(s) failed:\n${failures.slice(0, 25).join('\n')}`);
});


test('04B resource authorization: Simulation Lab isolates rules, digital twins and scenarios by branch', async () => {
  const { sqlite, env, owner, west } = await setup();
  const nowIso = new Date().toISOString();

  const rulesBootstrap = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/rules`, { headers: owner }),
    env
  );
  assert.equal(rulesBootstrap.status, 200);

  for (const [id, branchId, value] of [
    ['slr_main_scope', 'main', 91],
    ['slr_west_scope', 'br_west', 45],
    ['slr_cbd_scope', 'br_cbd', 60],
  ]) {
    sqlite.prepare(
      `INSERT INTO simulation_lab_rules (
         id, business_id, branch_id, rule_key, value_int, unit, effective_from,
         verification_status, active, note, created_by, created_at, updated_at
       ) VALUES (?, 'biz_mx_a', ?, 'SIM_DEFAULT_HORIZON_DAYS', ?, 'days',
                 '2025-01-01', 'VERIFIED', 1, NULL, 'biz_mx_a', ?, ?)`
    ).run(id, branchId, value, nowIso, nowIso);
  }

  for (const [id, branchId, name] of [
    ['simscen_west', 'br_west', 'West Scenario'],
    ['simscen_cbd', 'br_cbd', 'CBD Scenario'],
  ]) {
    sqlite.prepare(
      `INSERT INTO simulation_scenarios (
         id, business_id, branch_id, name, scenario_preset, notes, seed,
         run_count, horizon_days, levers_json, twin_snapshot_json,
         baseline_summary_json, scenario_summary_json, delta_summary_json,
         idempotency_key, created_by, created_at, updated_at
       ) VALUES (?, 'biz_mx_a', ?, ?, 'custom', NULL, 20260401,
                 500, 30, '{}', '{}', '{}', '{}', '{}', ?, 'biz_mx_a', ?, ?)`
    ).run(id, branchId, name, `idem_${id}`, nowIso, nowIso);
  }

  const inputsOwner = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/inputs`, { headers: owner }),
    env
  );
  assert.equal(inputsOwner.status, 200);
  const ownerInputs = (await inputsOwner.json()) as { twin: Record<string, unknown> };
  const twin = ownerInputs.twin;
  assert.ok(twin.inventory && twin.staff);

  const saveConsolidatedTwin = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/twin`, {
      method: 'POST',
      headers: { ...owner, 'Content-Type': 'application/json', 'Idempotency-Key': 'sim-twin-shared-key' },
      body: JSON.stringify({ twin }),
    }),
    env
  );
  assert.equal(saveConsolidatedTwin.status, 200);

  const saveWestTwin = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/twin`, {
      method: 'POST',
      headers: { ...owner, 'Content-Type': 'application/json', 'Idempotency-Key': 'sim-twin-shared-key' },
      body: JSON.stringify({ branch_id: 'br_west', twin: { ...twin, branch_id: 'br_west' } }),
    }),
    env
  );
  assert.equal(saveWestTwin.status, 200);
  const westTwinJson = (await saveWestTwin.json()) as { twin: { branch_id: string } };
  assert.equal(westTwinJson.twin.branch_id, 'br_west');

  sqlite.prepare(
    `INSERT INTO role_assignments (
       id, business_id, subject_uid, subject_type, staff_id, role_id,
       scope_type, scope_id, active, created_by, created_at, updated_at
     ) VALUES ('ra_sim_branch_owner', 'biz_mx_a', 'biz_mx_a', 'user', NULL,
               'owner', 'branch', 'br_west', 1, 'biz_mx_a', ?, ?)`
  ).run(nowIso, nowIso);
  const branchOwner = owner;

  const westRulesRes = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/rules`, { headers: branchOwner }),
    env
  );
  assert.equal(westRulesRes.status, 200);
  const westRulesJson = (await westRulesRes.json()) as { rules: Array<{ branch_id: string }> };
  assert.ok(westRulesJson.rules.every((rule) => rule.branch_id === '*' || rule.branch_id === 'br_west'));
  assert.ok(!westRulesJson.rules.some((rule) => rule.branch_id === 'main' || rule.branch_id === 'br_cbd'));

  const westInputsRes = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/inputs`, { headers: branchOwner }),
    env
  );
  assert.equal(westInputsRes.status, 200);
  const westInputsJson = (await westInputsRes.json()) as {
    branches: Array<{ id: string }>;
    twin: { branch_id: string };
    has_saved_twin: boolean;
  };
  assert.deepEqual(westInputsJson.branches.map((row) => row.id), ['br_west']);
  assert.equal(westInputsJson.twin.branch_id, 'br_west');
  assert.equal(westInputsJson.has_saved_twin, true);

  const westScenariosRes = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/scenarios`, { headers: branchOwner }),
    env
  );
  assert.equal(westScenariosRes.status, 200);
  const westScenariosJson = (await westScenariosRes.json()) as {
    scenarios: Array<{ id: string; branch_id: string }>;
  };
  assert.deepEqual(westScenariosJson.scenarios.map((row) => row.id), ['simscen_west']);
  assert.equal(westScenariosJson.scenarios[0].branch_id, 'br_west');

  const denyGlobalRule = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/rules`, {
      method: 'POST',
      headers: { ...branchOwner, 'Content-Type': 'application/json', 'Idempotency-Key': 'west-global-rule-denied' },
      body: JSON.stringify({ branch_id: '*', rule_key: 'SIM_DEFAULT_HORIZON_DAYS', value_int: 30 }),
    }),
    env
  );
  assert.equal(denyGlobalRule.status, 403);

  const denyOtherScenario = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/scenarios/simscen_cbd`, {
      method: 'DELETE',
      headers: branchOwner,
    }),
    env
  );
  assert.equal(denyOtherScenario.status, 403);

  const deleteOwnScenario = await workerApp.fetch(
    new Request(`${BASE}/api/v2/simulation-lab/scenarios/simscen_west`, {
      method: 'DELETE',
      headers: branchOwner,
    }),
    env
  );
  assert.equal(deleteOwnScenario.status, 200);
});


test('04B resource authorization: Price Intelligence alerts and deliveries are isolated by session owner', async () => {
  const { sqlite, env } = await setup();
  seedAccount(sqlite, { uid: 'usr_mx_other', username: 'mx_other', token: 'tok_mx_other', role: 'consumer' });
  const nowIso = new Date().toISOString();
  sqlite.prepare(
    `INSERT INTO canonical_catalog (id, name, canonical_key, department, category, unit, ref_price)
     VALUES ('can_alert_scope', 'Scope Test Sugar', 'scope_test_sugar', 'Food', 'Sugar', '1kg', 100)`
  ).run();

  const ownerHeaders = { Authorization: 'Bearer tok_mx_c', 'X-Requested-With': 'maze-web' };
  const otherHeaders = { Authorization: 'Bearer tok_mx_other', 'X-Requested-With': 'maze-web' };
  const create = await workerApp.fetch(
    new Request(`${BASE}/api/v2/price-intelligence/alerts`, {
      method: 'POST',
      headers: { ...ownerHeaders, 'Content-Type': 'application/json', 'Idempotency-Key': 'alert-owner-scope-create' },
      body: JSON.stringify({
        canonical_id: 'can_alert_scope',
        product_name_snapshot: 'Scope Test Sugar',
        alert_type: 'TARGET_PRICE',
        target_price_minor: 9000,
      }),
    }),
    env
  );
  assert.equal(create.status, 201);
  const created = (await create.json()) as { alert: { id: string; owner_uid: string } };
  assert.equal(created.alert.owner_uid, 'usr_mx_consumer');

  const ownerList = await workerApp.fetch(
    new Request(`${BASE}/api/v2/price-intelligence/alerts`, { headers: ownerHeaders }),
    env
  );
  assert.equal(ownerList.status, 200);
  const ownerListJson = (await ownerList.json()) as { alerts: Array<{ id: string }> };
  assert.ok(ownerListJson.alerts.some((row) => row.id === created.alert.id));

  const otherList = await workerApp.fetch(
    new Request(`${BASE}/api/v2/price-intelligence/alerts`, { headers: otherHeaders }),
    env
  );
  assert.equal(otherList.status, 200);
  const otherListJson = (await otherList.json()) as { alerts: Array<{ id: string }> };
  assert.ok(!otherListJson.alerts.some((row) => row.id === created.alert.id));

  const otherPatch = await workerApp.fetch(
    new Request(`${BASE}/api/v2/price-intelligence/alerts/${created.alert.id}`, {
      method: 'PATCH',
      headers: { ...otherHeaders, 'Content-Type': 'application/json', 'Idempotency-Key': 'alert-other-owner-patch' },
      body: JSON.stringify({ status: 'PAUSED' }),
    }),
    env
  );
  assert.equal(otherPatch.status, 404);

  sqlite.prepare(
    `INSERT INTO price_alert_deliveries (
       id, alert_id, owner_uid, canonical_id, shop_name, triggered_price_minor,
       message, idempotency_key, created_at
     ) VALUES ('delivery_owner_scope', ?, 'usr_mx_consumer', 'can_alert_scope',
               'Scope Test Shop', 8500, 'Test delivery', 'delivery-owner-scope', ?)`
  ).run(created.alert.id, nowIso);

  const otherRead = await workerApp.fetch(
    new Request(`${BASE}/api/v2/price-intelligence/alerts/deliveries/delivery_owner_scope/read`, {
      method: 'POST',
      headers: otherHeaders,
    }),
    env
  );
  assert.equal(otherRead.status, 200);
  const stillUnread = sqlite.prepare(
    'SELECT read_at FROM price_alert_deliveries WHERE id = ?'
  ).get('delivery_owner_scope') as { read_at: string | null };
  assert.equal(stillUnread.read_at, null);

  const ownerRead = await workerApp.fetch(
    new Request(`${BASE}/api/v2/price-intelligence/alerts/deliveries/delivery_owner_scope/read`, {
      method: 'POST',
      headers: ownerHeaders,
    }),
    env
  );
  assert.equal(ownerRead.status, 200);
  const markedRead = sqlite.prepare(
    'SELECT read_at FROM price_alert_deliveries WHERE id = ?'
  ).get('delivery_owner_scope') as { read_at: string | null };
  assert.ok(markedRead.read_at);

  const otherEvaluate = await workerApp.fetch(
    new Request(`${BASE}/api/v2/price-intelligence/alerts/evaluate`, {
      method: 'POST',
      headers: { ...otherHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ canonical_id: 'can_alert_scope' }),
    }),
    env
  );
  assert.equal(otherEvaluate.status, 200);
  const evaluation = (await otherEvaluate.json()) as { evaluated_alerts: number };
  assert.equal(evaluation.evaluated_alerts, 0);
});
