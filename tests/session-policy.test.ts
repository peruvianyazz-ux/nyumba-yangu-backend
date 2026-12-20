import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import {
  ACTIVITY_TOUCH_SECONDS,
  DEFAULT_DEVICE_SESSION_HOURS,
  deviceSessionExpiresAt,
  DEVICE_SESSION_HOURS,
  IDLE_LIMIT_SECONDS,
  isDeviceSessionHours,
  riskTierForRole,
} from '../worker/modules/_shared/sessionPolicy.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

// Step 2: idle timeouts by risk tier, and business device session length (migration 0096).

test('risk tier: owner, manager, accountant and IT admin are high risk; others normal', () => {
  assert.equal(riskTierForRole('owner'), 'high');
  assert.equal(riskTierForRole('manager'), 'high');
  assert.equal(riskTierForRole('accountant'), 'high');
  assert.equal(riskTierForRole('it_admin'), 'high');
  assert.equal(riskTierForRole('cashier'), 'normal');
  assert.equal(riskTierForRole('auditor'), 'normal');
});

test('idle limits: 30 minutes for high risk, 1 hour for normal', () => {
  assert.equal(IDLE_LIMIT_SECONDS.high, 30 * 60);
  assert.equal(IDLE_LIMIT_SECONDS.normal, 60 * 60);
  assert.equal(ACTIVITY_TOUCH_SECONDS, 60);
});

test('device session choices are exactly 24 hours, 1 week, 30 days and 90 days, default 30 days', () => {
  assert.deepEqual([...DEVICE_SESSION_HOURS], [24, 168, 720, 2160]);
  assert.equal(DEFAULT_DEVICE_SESSION_HOURS, 720);
  assert.equal(isDeviceSessionHours(720), true);
  assert.equal(isDeviceSessionHours(100), false);
  assert.equal(isDeviceSessionHours('720'), false);
  assert.equal(deviceSessionExpiresAt(1_000, 24), 1_000 + 24 * 3600);
});

// ---- Routes on SQLite. ----

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: 'test-session-policy-jwt',
    R2_SIGNING_SECRET: 'test-session-policy-r2',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, uid: string, token: string) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vendorProfile = JSON.stringify({
    shop_name: `${uid} Shop`, county: 'Nairobi', town: 'Westlands', business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered', branch_ids: ['main'],
  });
  sqlite
    .prepare(
      `INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts)
       VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(uid, uid, vendorProfile, `${uid}@example.com`, nowIso, nowSec);
  sqlite
    .prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, 'test', ?, ?)`)
    .run(sha256Hex(token), `sess_${uid}`, uid, nowSec + 86_400, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'dual', 1)`)
    .run(uid, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [], subscription_tier: 'enterprise', subscription_billing: 'monthly', subscription_paid_until: new Date(Date.now() + 90 * 86_400_000).toISOString() }), nowIso);
  sqlite
    .prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run(`org_${uid}`, uid, `${uid} Shop`, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`)
    .run(`ent_${uid}`, `org_${uid}`, uid, `${uid} Shop`, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`)
    .run(uid, uid, `org_${uid}`, `ent_${uid}`, `${uid} Shop`, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`)
    .run(uid, `ent_${uid}`, nowIso, nowIso);
}

async function call(env: Parameters<typeof workerApp.fetch>[1], method: 'GET' | 'PUT', path: string, token: string, body?: Record<string, unknown>) {
  const req = new Request(`https://session-policy.test${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Requested-With': 'maze-web',
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

function setSession(sqlite: DatabaseSync, token: string, tier: 'high' | 'normal', lastActiveSec: number | null) {
  sqlite
    .prepare('UPDATE sessions SET risk_tier = ?, last_active_sec = ? WHERE digest = ?')
    .run(tier, lastActiveSec, sha256Hex(token));
}

function lastActive(sqlite: DatabaseSync, token: string): number | null {
  const row = sqlite.prepare('SELECT last_active_sec FROM sessions WHERE digest = ?').get(sha256Hex(token)) as { last_active_sec: number | null };
  return row.last_active_sec;
}

test('high risk session is signed out after 30 minutes of inactivity', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a');
  const now = Math.floor(Date.now() / 1000);
  setSession(sqlite, 'tok_a', 'high', now - 31 * 60);
  const res = await call(env, 'GET', '/api/session', 'tok_a');
  assert.equal(res.status, 401);
});

test('high risk session still works at 29 minutes of inactivity', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a');
  const now = Math.floor(Date.now() / 1000);
  setSession(sqlite, 'tok_a', 'high', now - 29 * 60);
  const res = await call(env, 'GET', '/api/session', 'tok_a');
  assert.equal(res.status, 200);
});

test('normal session works at 59 minutes and is signed out at 61 minutes', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a');
  const now = Math.floor(Date.now() / 1000);
  setSession(sqlite, 'tok_a', 'normal', now - 59 * 60);
  assert.equal((await call(env, 'GET', '/api/session', 'tok_a')).status, 200);
  setSession(sqlite, 'tok_a', 'normal', now - 61 * 60);
  assert.equal((await call(env, 'GET', '/api/session', 'tok_a')).status, 401);
});

test('an active request records activity, but not more than once a minute', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a');
  const now = Math.floor(Date.now() / 1000);
  setSession(sqlite, 'tok_a', 'normal', now - 5 * 60);
  await call(env, 'GET', '/api/session', 'tok_a');
  const touched = lastActive(sqlite, 'tok_a') as number;
  assert.ok(touched >= now, 'activity recorded now');
  setSession(sqlite, 'tok_a', 'normal', now - 30);
  await call(env, 'GET', '/api/session', 'tok_a');
  assert.equal(lastActive(sqlite, 'tok_a'), now - 30, 'a recent touch is not rewritten');
});

test('a session with no recorded activity (created before 0096) is not treated as idle', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a');
  setSession(sqlite, 'tok_a', 'high', null);
  assert.equal((await call(env, 'GET', '/api/session', 'tok_a')).status, 200);
});

test('IT admin sets the device session length; invalid values are refused; the default is 30 days', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a');
  const before = await call(env, 'GET', '/api/business/security-settings', 'tok_a');
  assert.equal(before.status, 200);
  assert.equal(before.json.device_session_hours, 720);
  const bad = await call(env, 'PUT', '/api/business/security-settings', 'tok_a', { device_session_hours: 100 });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.code, 'INVALID_DEVICE_SESSION');
  const ok = await call(env, 'PUT', '/api/business/security-settings', 'tok_a', { device_session_hours: 168 });
  assert.equal(ok.status, 200);
  const after = await call(env, 'GET', '/api/business/security-settings', 'tok_a');
  assert.equal(after.json.device_session_hours, 168);
  const row = sqlite.prepare('SELECT device_session_hours, updated_by FROM business_security_settings WHERE business_id = ?').get('biz_a') as { device_session_hours: number; updated_by: string };
  assert.equal(row.device_session_hours, 168);
  assert.equal(row.updated_by, 'biz_a');
});

test('the settings are per business: one business cannot change another', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_a', 'tok_a');
  seedBusiness(sqlite, 'biz_b', 'tok_b');
  await call(env, 'PUT', '/api/business/security-settings', 'tok_a', { device_session_hours: 24 });
  const b = await call(env, 'GET', '/api/business/security-settings', 'tok_b');
  assert.equal(b.json.device_session_hours, 720);
});

test('a database without migration 0096 still finds the session, without the idle clause', async () => {
  const { firstWithSessionScope } = await import('../worker/modules/_shared/sessionScope.ts');
  const { SESSION_IDLE_CLAUSE } = await import('../worker/modules/_shared/sessionPolicy.ts');
  const seen: { sql: string; binds: unknown[] }[] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          seen.push({ sql, binds });
          return {
            async first<R>() {
              if (sql.includes('last_active_sec')) throw new Error('no such column: s.last_active_sec');
              return { uid: 'u1' } as unknown as R;
            },
          };
        },
      };
    },
  };
  const sql = `SELECT u.* FROM sessions s WHERE s.digest = ? AND s.expires > ? ${SESSION_IDLE_CLAUSE}`;
  const row = await firstWithSessionScope<{ uid: string }>(db, sql, ['d', 100, 100]);
  assert.deepEqual(row, { uid: 'u1' });
  assert.equal(seen.length, 2);
  assert.ok(!seen[1].sql.includes('last_active_sec'));
  assert.deepEqual(seen[1].binds, ['d', 100]);
});
