import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function boundOrEmpty(vals: unknown[]): unknown[] {
  return Array.isArray(vals) ? vals : [];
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
            const info = sqlite.prepare(st.sql).run(...(boundOrEmpty(st.bound) as never[])) as { changes?: number };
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
  const migDir = path.join(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
    sqlite.exec(sql);
  }
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedTransportTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Sacco`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Nairobi CBD',
    business_type: 'Travelling & Transport',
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
       VALUES (?, ?, ?, ?, 'Travelling & Transport', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Stage', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function apiCall(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  idemKey?: string
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = idemKey || `idem_${crypto.randomUUID()}`;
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

test('fleet end-to-end: bootstrap, vehicle, driver, corridor import, trip, ticketing, offline sync, fuel, service, commission & tenancy isolation', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const tokA = 'tok_sacco_a_123';
  const tokB = 'tok_sacco_b_456';
  seedTransportTenant(sqlite, { uid: 'biz_sacco_a', username: 'sacco_a', token: tokA });
  seedTransportTenant(sqlite, { uid: 'biz_sacco_b', username: 'sacco_b', token: tokB });

  // 1. Bootstrap seeds NEEDS_VERIFICATION policies & tax rules
  const boot1 = await apiCall(env, tokA, 'GET', '/api/v2/fleet/bootstrap?as_of_date=2025-05-10');
  assert.equal(boot1.status, 200);
  const policies = boot1.data.policies as Array<{ verification_status: string }>;
  assert.ok(policies.length >= 6);
  assert.ok(policies.every((p) => p.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Register Vehicle & Driver (with an expiring licence to trigger alert)
  const vehRes = await apiCall(env, tokA, 'POST', '/api/v2/fleet/vehicles', {
    reg_plate: 'TEST-204B',
    vehicle_class: 'MATATU_14',
    make_model: 'Toyota Hiace',
    seat_capacity: 14,
    fuel_type: 'DIESEL',
    current_odometer_km: 50_000,
    insurance_expiry_date: '2025-05-20',
    ntsa_inspection_expiry_date: '2025-11-01',
    verification_status: 'VERIFIED',
  });
  assert.equal(vehRes.status, 201);
  const vehicle = vehRes.data.vehicle as { id: string; seat_capacity: number };
  assert.equal(vehicle.seat_capacity, 14);

  const drvRes = await apiCall(env, tokA, 'POST', '/api/v2/fleet/drivers', {
    driver_code: 'DRV-10',
    full_name: 'Samuel Mwangi',
    licence_no: 'DL-TEST-10',
    licence_expiry_date: '2025-05-01', // expired relative to 2025-05-10
    assigned_vehicle_id: vehicle.id,
    default_commission_bps: 1000, // 10%
    verification_status: 'VERIFIED',
  });
  assert.equal(drvRes.status, 201);
  const driver = drvRes.data.driver as { id: string };

  // 3. Import curated Kenyan SACCO corridor route (rt-nbo-thika)
  const impRes = await apiCall(env, tokA, 'POST', '/api/v2/fleet/routes/import-corridors', {
    corridor_ids: ['rt-nbo-thika'],
  });
  assert.equal(impRes.status, 201);
  const importedRoutes = impRes.data.routes as Array<{ id: string; base_fare_minor: number }>;
  assert.equal(importedRoutes.length, 1);
  const routeId = importedRoutes[0].id;

  // 4. Create Trip
  const tripRes = await apiCall(env, tokA, 'POST', '/api/v2/fleet/trips', {
    route_id: routeId,
    vehicle_id: vehicle.id,
    driver_id: driver.id,
    trip_date: '2025-05-10',
    departure_time: '08:30',
    fare_band: 'STANDARD',
  });
  assert.equal(tripRes.status, 201);
  const trip = tripRes.data.trip as { id: string; trip_no: string };

  // 5. Issue single ticket + verify idempotency replay + seat conflict guard
  const tktIdem = 'idem_tkt_1';
  const tkt1 = await apiCall(
    env,
    tokA,
    'POST',
    '/api/v2/fleet/tickets',
    {
      trip_id: trip.id,
      seat_no: '1',
      passenger_name: 'Alice Wanjiku',
      passenger_phone: '0712000001',
      payment_method: 'mpesa',
      ticket_uuid: 'offline-uuid-seat-1',
    },
    tktIdem
  );
  assert.equal(tkt1.status, 201);
  const ticket1 = tkt1.data.ticket as { id: string; gross_fare_minor: number; journal_id: string };
  assert.equal(ticket1.gross_fare_minor, 12_000); // KES 120 typical Thika fare

  // Replay exact same idempotency key returns same result without duplicate seat error
  const tktReplay = await apiCall(
    env,
    tokA,
    'POST',
    '/api/v2/fleet/tickets',
    {
      trip_id: trip.id,
      seat_no: '1',
      passenger_name: 'Alice Wanjiku',
      payment_method: 'mpesa',
    },
    tktIdem
  );
  assert.equal(tktReplay.status, 200);
  assert.equal((tktReplay.data.ticket as { id: string }).id, ticket1.id);

  // Different ticket trying seat 1 fails 409 SEAT_TAKEN
  const tktConflict = await apiCall(env, tokA, 'POST', '/api/v2/fleet/tickets', {
    trip_id: trip.id,
    seat_no: '1',
    passenger_name: 'Other Pax',
    payment_method: 'cash',
  });
  assert.equal(tktConflict.status, 409);

  // 6. Offline batch sync (1 valid seat '2' + 1 conflicting seat '1')
  const syncRes = await apiCall(env, tokA, 'POST', '/api/v2/fleet/tickets/sync-batch', {
    tickets: [
      {
        ticket_uuid: 'off-seat-2',
        trip_id: trip.id,
        seat_no: '2',
        passenger_name: 'Brian Ochieng',
        payment_method: 'cash',
        issued_at: '2025-05-10T08:15:00Z',
      },
      {
        ticket_uuid: 'off-seat-1-dup',
        trip_id: trip.id,
        seat_no: '1',
        passenger_name: 'Conflicting Pax',
        payment_method: 'cash',
        issued_at: '2025-05-10T08:16:00Z',
      },
    ],
  });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.data.synced_count, 1);
  assert.equal(syncRes.data.conflict_count, 1);

  // 7. Record Fuel Fill + Maintenance Service + Trip Completion with stage levy
  const fuelRes = await apiCall(env, tokA, 'POST', '/api/v2/fleet/fuel-logs', {
    vehicle_id: vehicle.id,
    fill_date: '2025-05-10',
    litres_milli: 10_000, // 10L
    total_cost_minor: 180_000,
    odometer_km: 50_100,
    prev_odometer_km: 50_000,
    full_tank: true,
    payment_method: 'mpesa',
  });
  assert.equal(fuelRes.status, 201);
  assert.equal((fuelRes.data.fuel_log as { efficiency_x100: number }).efficiency_x100, 1000); // 10.00 km/L

  const svcRes = await apiCall(env, tokA, 'POST', '/api/v2/fleet/service-logs', {
    vehicle_id: vehicle.id,
    service_date: '2025-05-10',
    odometer_km: 50_100,
    service_type: 'Engine Oil Change',
    parts_cost_minor: 30_000,
    labour_cost_minor: 10_000,
    payment_method: 'cash',
  });
  assert.equal(svcRes.status, 201);

  const tripDone = await apiCall(env, tokA, 'POST', '/api/v2/fleet/trips/status', {
    trip_id: trip.id,
    status: 'COMPLETED',
    end_odometer_km: 50_100,
    stage_levy_minor: 20_000,
    payment_method: 'cash',
  });
  assert.equal(tripDone.status, 200);

  // 8. Payout accrued driver commissions
  const payoutRes = await apiCall(env, tokA, 'POST', '/api/v2/fleet/commissions/payout', {
    driver_id: driver.id,
    payment_method: 'mpesa',
    payout_date: '2025-05-10',
  });
  assert.equal(payoutRes.status, 200);
  assert.equal(payoutRes.data.entries_paid, 2); // seat 1 + seat 2
  assert.equal(payoutRes.data.payout_minor, 2_400); // 10% of 24,000

  // 9. Verify double-entry journals all balanced in SQLite
  const unbalanced = sqlite
    .prepare(
      'SELECT COUNT(*) AS cnt FROM journal_entries WHERE business_id = ? AND total_debit_minor != total_credit_minor'
    )
    .get('biz_sacco_a') as { cnt: number };
  assert.equal(unbalanced.cnt, 0);

  const journalCount = sqlite
    .prepare("SELECT COUNT(*) AS cnt FROM journal_entries WHERE business_id = ? AND source_type LIKE 'FLEET_%'")
    .get('biz_sacco_a') as { cnt: number };
  assert.ok(journalCount.cnt >= 6);

  // 10. Verify tenancy isolation: Tenant B cannot read or mutate Tenant A's data
  const tenantBCross = await apiCall(
    env,
    tokB,
    'GET',
    '/api/v2/fleet/bootstrap?business_id=biz_sacco_a'
  );
  assert.equal(tenantBCross.status, 403);

  const tenantBVoidA = await apiCall(env, tokB, 'POST', '/api/v2/fleet/tickets/void', {
    ticket_id: ticket1.id,
  });
  assert.equal(tenantBVoidA.status, 404);
});
