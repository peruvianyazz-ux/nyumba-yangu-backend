import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function createTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256Hex('maze-task-04b-12-fleet-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, businessId: string, token: string): void {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: `${businessId} Transport`,
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'Travelling & Transport',
    branch_ids: ['branch_a', 'branch_b'],
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`).run(
    businessId, businessId, profile, `${businessId}@example.test`, now, nowSec
  );
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'task-04b-12', ?, ?)`).run(
    sha256Hex(token), `session_${businessId}`, businessId, nowSec + 3600, now, now
  );
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)`).run(`org_${businessId}`, businessId, `${businessId} Org`, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)`).run(
    `entity_${businessId}`, `org_${businessId}`, businessId, `${businessId} Legal`, now, now
  );
  sqlite.prepare(`INSERT INTO businesses (
    id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Travelling & Transport', ?, 'ACTIVE', ?, ?)`).run(
    businessId, businessId, `org_${businessId}`, `entity_${businessId}`, `${businessId} Transport`, now, now
  );
  for (const [index, branchId] of ['branch_a', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (
      business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(
      businessId, branchId, `entity_${businessId}`, branchId.toUpperCase(),
      `Branch ${branchId}`, index === 0 ? 1 : 0, now, now
    );
  }
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'tables', 1)`).run(
    businessId, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now
  );
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string, branchId: string): void {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare(`UPDATE role_assignments
    SET scope_type = 'branch', scope_id = ?
    WHERE id = ? AND business_id = ?`).run(
    branchId, `ra_${businessId}_${staffId}`, businessId
  );
}

async function requestJson(
  env: TestEnv,
  opts: {
    token: string;
    method: 'GET' | 'POST';
    path: string;
    body?: Record<string, unknown>;
    staffId?: string;
    idemKey?: string;
  }
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (opts.method === 'POST') headers['Idempotency-Key'] = opts.idemKey || `fleet-test-${randomUUID()}`;
  if (opts.staffId) {
    Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': opts.staffId }));
  }
  const response = await workerApp.fetch(new Request(`https://maze-04b-12.test${opts.path}`, {
    method: opts.method,
    headers,
    body: opts.method === 'POST' ? JSON.stringify(opts.body ?? {}) : undefined,
  }), env);
  const raw = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = raw ? JSON.parse(raw) as Record<string, unknown> : {};
  } catch {
    json = { raw };
  }
  return { status: response.status, json };
}

test('04B-12 fleet bootstrap, direct IDs and ticket actions are restricted to the assigned branch', async () => {
  const { sqlite, env } = createTestEnv();
  try {
    const businessId = 'authz_fleet_branch_scope';
    const token = 'authz-fleet-branch-scope-token';
    const staffId = 'authz_fleet_branch_a_manager';
    seedBusiness(sqlite, businessId, token);
    seedBranchManager(sqlite, businessId, staffId, 'branch_a');

    const vehicleB = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/fleet/vehicles',
      body: {
        business_id: businessId, branch_id: 'branch_b', id: 'fleet_vehicle_b',
        reg_plate: 'BRANCH-B-001', vehicle_class: 'MATATU_14',
        make_model: 'Toyota Hiace', seat_capacity: 14, fuel_type: 'DIESEL',
      },
    });
    assert.equal(vehicleB.status, 201);

    const vehicleA = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/fleet/vehicles',
      body: {
        business_id: businessId, branch_id: 'branch_a', id: 'fleet_vehicle_a',
        reg_plate: 'BRANCH-A-001', vehicle_class: 'MATATU_14',
        make_model: 'Toyota Hiace', seat_capacity: 14, fuel_type: 'DIESEL',
      },
    });
    assert.equal(vehicleA.status, 201);

    const routeB = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/fleet/routes/import-corridors',
      body: { business_id: businessId, branch_id: 'branch_b', corridor_ids: ['rt-nbo-thika'] },
    });
    assert.equal(routeB.status, 201);
    const routeId = `frt_${businessId}_rt-nbo-thika`;

    const bootstrap = await requestJson(env, {
      token, method: 'GET', path: '/api/v2/fleet/bootstrap?branch_id=branch_a',
    });
    assert.equal(bootstrap.status, 200, JSON.stringify(bootstrap.json));
    const vehicles = bootstrap.json.vehicles as Array<{ id: string; branch_id: string }>;
    assert.ok(vehicles.some((v) => v.id === 'fleet_vehicle_a'));
    assert.equal(vehicles.some((v) => v.id === 'fleet_vehicle_b'), false);
    assert.ok(vehicles.every((v) => v.branch_id === 'branch_a'));

    const crossBranchUpsert = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/fleet/vehicles', staffId,
      body: {
        business_id: businessId, branch_id: 'branch_a', id: 'fleet_vehicle_b',
        reg_plate: 'OVERWRITE-ATTEMPT', vehicle_class: 'MATATU_14',
        make_model: 'Unauthorized overwrite', seat_capacity: 14, fuel_type: 'DIESEL',
      },
    });
    assert.ok(crossBranchUpsert.status === 403 || crossBranchUpsert.status === 404);
    const storedVehicle = sqlite.prepare(
      'SELECT branch_id, reg_plate FROM fleet_vehicles WHERE business_id = ? AND id = ?'
    ).get(businessId, 'fleet_vehicle_b') as { branch_id: string; reg_plate: string };
    assert.equal(storedVehicle.branch_id, 'branch_b');
    assert.equal(storedVehicle.reg_plate, 'BRANCH-B-001');

    const crossBranchTrip = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/fleet/trips', staffId,
      body: {
        business_id: businessId, branch_id: 'branch_a',
        route_id: routeId, vehicle_id: 'fleet_vehicle_b',
        trip_date: '2026-12-16', departure_time: '08:00',
      },
    });
    assert.ok(crossBranchTrip.status === 403 || crossBranchTrip.status === 404);
    const trips = sqlite.prepare(
      'SELECT COUNT(*) AS count FROM fleet_trips WHERE business_id = ? AND branch_id = ?'
    ).get(businessId, 'branch_a') as { count: number };
    assert.equal(trips.count, 0);

    const tripB = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/fleet/trips',
      body: {
        business_id: businessId, branch_id: 'branch_b',
        route_id: routeId, vehicle_id: 'fleet_vehicle_b',
        trip_date: '2026-12-16', departure_time: '08:00',
      },
    });
    assert.equal(tripB.status, 201);
    const tripId = (tripB.json.trip as { id: string }).id;
    const ticketB = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/fleet/tickets',
      body: {
        business_id: businessId, branch_id: 'branch_b', trip_id: tripId,
        seat_no: '1', passenger_name: 'Test Passenger', payment_method: 'cash',
      },
    });
    assert.equal(ticketB.status, 201);
    const ticketId = (ticketB.json.ticket as { id: string }).id;

    const boarding = await requestJson(env, {
      token, method: 'POST', path: '/api/v2/fleet/tickets/boarding', staffId,
      body: { business_id: businessId, ticket_id: ticketId, boarding_status: 'BOARDED' },
    });
    assert.ok(boarding.status === 403 || boarding.status === 404);
    const storedTicket = sqlite.prepare(
      'SELECT branch_id, boarding_status FROM fleet_tickets WHERE business_id = ? AND id = ?'
    ).get(businessId, ticketId) as { branch_id: string; boarding_status: string };
    assert.equal(storedTicket.branch_id, 'branch_b');
    assert.notEqual(storedTicket.boarding_status, 'BOARDED');
  } finally {
    sqlite.close();
  }
});

test('04B-12 fleet handlers contain explicit branch-qualified reads and writes for sensitive route families', () => {
  const source = readFileSync(new URL('../worker/modules/fleet/routes.ts', import.meta.url), 'utf8');
  const expected = [
    'loadFleetWorkspaceData(env.DB, businessId, branchId)',
    'assertFleetUpsertBranch(env.DB, ctx, businessId, \'fleet_vehicles\', id, branchId)',
    'assertFleetParentBranch(ctx, branchId, route.branch_id, \'Route\', true)',
    'WHERE business_id = ? AND id = ? AND branch_id = ?',
    'WHERE business_id = ? AND driver_id = ? AND branch_id = ?',
    'WHERE business_id = ? AND ticket_id = ? AND branch_id = ?',
    'requirePermission(ctx, \'sales.create\', branchId)',
  ];
  for (const fragment of expected) assert.ok(source.includes(fragment), `missing fleet authorization guard: ${fragment}`);

  const routePolicies = readFileSync(
    new URL('../worker/modules/_shared/routePolicies.ts', import.meta.url),
    'utf8'
  );
  const fleetRoutes = [
    ['GET', '/api/v2/fleet/bootstrap'],
    ['POST', '/api/v2/fleet/policies'],
    ['POST', '/api/v2/fleet/tax-rules'],
    ['POST', '/api/v2/fleet/vehicles'],
    ['POST', '/api/v2/fleet/drivers'],
    ['POST', '/api/v2/fleet/maintenance-schedules'],
    ['POST', '/api/v2/fleet/service-logs'],
    ['POST', '/api/v2/fleet/tyres'],
    ['POST', '/api/v2/fleet/fuel-logs'],
    ['POST', '/api/v2/fleet/routes'],
    ['POST', '/api/v2/fleet/routes/import-corridors'],
    ['POST', '/api/v2/fleet/fare-tables'],
    ['POST', '/api/v2/fleet/trips'],
    ['POST', '/api/v2/fleet/trips/status'],
    ['POST', '/api/v2/fleet/tickets'],
    ['POST', '/api/v2/fleet/tickets/sync-batch'],
    ['POST', '/api/v2/fleet/tickets/boarding'],
    ['POST', '/api/v2/fleet/tickets/void'],
    ['POST', '/api/v2/fleet/commission-rules'],
    ['POST', '/api/v2/fleet/commissions/payout'],
  ];
  for (const [method, path] of fleetRoutes) {
    const marker = `router.${method.toLowerCase()}('${path}'`;
    const start = source.indexOf(marker);
    assert.notEqual(start, -1, `missing fleet handler: ${method} ${path}`);
    const next = source.indexOf('router.', start + marker.length);
    const handler = source.slice(start, next === -1 ? source.length : next);
    assert.ok(handler.includes('branchId'), `missing resolved branch context: ${path}`);
    assert.ok(routePolicies.includes(`"${method} ${path}"`), `missing route policy: ${path}`);
    if (method === 'POST') {
      assert.ok(
        handler.includes('${branchId}:') || handler.includes('resolveBranchId(ctx, ticket.branch_id)'),
        `mutation lacks branch-scoped idempotency or stored-resource branch resolution: ${path}`
      );
    }
  }
});


test('04B-12 fleet offline ticket sync prefetches existing UUIDs in one tenant-scoped query', () => {
  const source = readFileSync(new URL('../worker/modules/fleet/routes.ts', import.meta.url), 'utf8');
  const marker = "router.post('/api/v2/fleet/tickets/sync-batch'";
  const start = source.indexOf(marker);
  assert.notEqual(start, -1);
  const next = source.indexOf('router.', start + marker.length);
  const handler = source.slice(start, next === -1 ? source.length : next);
  assert.ok(handler.includes('const existingTicketsRes = await env.DB.prepare('));
  assert.ok(handler.includes('ticket_uuid IN ('));
  assert.ok(handler.includes('WHERE business_id = ? AND ticket_uuid IN'));
  assert.ok(handler.includes('existingTicketsByUuid.get(ticketUuid)'));
  assert.ok(handler.includes('existingTicketsByUuid = null'));
  assert.ok(
    handler.includes("SELECT * FROM fleet_tickets WHERE business_id = ? AND ticket_uuid = ? LIMIT 1"),
    'bulk UUID lookup failures must retain the isolated per-ticket fallback'
  );
});


test('04B-12 fleet offline ticket sync prefetches seat occupancy in bounded tenant-scoped batches', () => {
  const source = readFileSync('worker/modules/fleet/routes.ts', 'utf8');
  const marker = "router.post('/api/v2/fleet/tickets/sync-batch'";
  const start = source.indexOf(marker);
  assert.notEqual(start, -1);
  const next = source.indexOf('\n    router.', start + marker.length);
  const handler = source.slice(start, next < 0 ? source.length : next);
  const helperStart = source.indexOf('async function issueTicketStatements');
  const helperEnd = source.indexOf('\n    // ', helperStart);
  const helper = source.slice(helperStart, helperEnd < 0 ? source.length : helperEnd);

  assert.ok(handler.includes('const seatPairs ='));
  assert.ok(handler.includes('for (let i = 0; i < seatPairs.length; i += 40)'));
  assert.ok(handler.includes('WHERE business_id = ? AND branch_id = ? AND boarding_status != \'VOID\''));
  assert.ok(handler.includes('existingSeatsByTripSeat,'));
  assert.ok(handler.includes('existingTicketsByUuid = null'));
  assert.ok(handler.includes('existingSeatsByTripSeat = undefined'));
  assert.ok(
    handler.includes('SELECT * FROM fleet_tickets WHERE business_id = ? AND ticket_uuid = ? LIMIT 1'),
    'UUID prefetch failures must fall back to isolated per-ticket lookup'
  );
  const normalizedItemsLoopStart = [
    handler.indexOf('for (const normalized of normalizedItems)'),
    handler.indexOf('for (let normalizedIndex = 0; normalizedIndex < normalizedItems.length'),
  ].filter((index) => index >= 0).reduce((min, index) => Math.min(min, index), Number.POSITIVE_INFINITY);
  assert.ok(handler.indexOf('let existingSeatsByTripSeat:') < normalizedItemsLoopStart);
  assert.ok(helper.includes('existingSeatsByTripSeat?: Map<string, { id: string; ticket_uuid: string }>'));
  assert.ok(helper.includes('opts.existingSeatsByTripSeat.get(JSON.stringify([opts.trip.id, seatNo]))'));
  assert.ok(
    helper.includes('SELECT id, ticket_uuid FROM fleet_tickets WHERE business_id = ? AND branch_id = ? AND trip_id = ? AND seat_no = ?'),
    'single-ticket issuance retains its direct seat check when no batch prefetch is supplied'
  );
});


test('fleet offline sync prefetches trip metadata set-wise with per-resource fallback', () => {
  const source = readFileSync('worker/modules/fleet/routes.ts', 'utf8');
  const marker = "router.post('/api/v2/fleet/tickets/sync-batch'";
  const start = source.indexOf(marker);
  assert.ok(start >= 0);
  const next = source.indexOf('\n    router.', start + marker.length);
  const handler = source.slice(start, next < 0 ? source.length : next);
  const prefetchEnd = handler.indexOf('const claimedSeatsInBatch');
  const prefetch = handler.slice(0, prefetchEnd);
  assert.ok(prefetch.includes('const tripIds = [...new Set(normalizedItems.map'));
  assert.ok(prefetch.includes('id IN ('));
  assert.ok(prefetch.includes('SELECT * FROM fleet_vehicles'));
  assert.ok(prefetch.includes('SELECT * FROM fleet_routes'));
  assert.ok(prefetch.includes('SELECT fleet_route_stops.*'));
  assert.ok(prefetch.includes('ROW_NUMBER() OVER (PARTITION BY route_id ORDER BY stop_order ASC)'));
  assert.ok(prefetch.includes('WHERE route_stop_row_no <= 50'));
  assert.ok(prefetch.includes('SELECT * FROM fleet_drivers'));
  assert.ok(handler.includes('tripMetadataPrefetchSucceeded'));
  assert.ok(handler.includes('SELECT * FROM fleet_trips WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1'));
  assert.ok(handler.includes('SELECT * FROM fleet_vehicles WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1'));
  assert.ok(handler.includes('SELECT * FROM fleet_routes WHERE business_id = ? AND id = ? AND (branch_id = ? OR branch_id = \'*\') LIMIT 1'));
  assert.ok(handler.includes('SELECT * FROM fleet_route_stops WHERE business_id = ? AND route_id = ? ORDER BY stop_order ASC LIMIT 50'));
  assert.ok(handler.includes('SELECT * FROM fleet_drivers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1'));
});
