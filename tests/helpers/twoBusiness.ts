import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import workerApp from '../../worker/index.ts';
import { createSqliteD1Adapter } from './testDb.ts';
import { applySqliteMigrations } from './sqliteMigrations.ts';

export type TestEnv = Parameters<typeof workerApp.fetch>[1];

export function sha256Hex(v: string): string {
  return createHash('sha256').update(v).digest('hex');
}

export function createTwoBusinessEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256Hex('maze-g4-two-business-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

/** Seed one owner business (user, session, state, organisation, entity, business, main branch). */
export function seedOwnerBusiness(sqlite: DatabaseSync, o: { uid: string; token: string }) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: `${o.uid} Shop`, county: 'Nairobi', town: 'Westlands',
    business_type: 'Retail & Wholesale', tax_regime: 'vat_registered', branch_ids: ['main'],
  });
  sqlite.prepare(`INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible,
    vendor_profile, approved, email, email_verified, pending, created, created_ts)
    VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`)
    .run(o.uid, o.uid, profile, `${o.uid}@example.test`, nowIso, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'g4-test', ?, ?)`)
    .run(sha256Hex(o.token), `session_${o.uid}`, o.uid, nowSec + 3600, nowIso, nowIso);
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'tables', 1)`)
    .run(o.uid, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [], subscription_tier: 'enterprise',
      subscription_billing: 'monthly', subscription_paid_until: new Date(Date.now() + 90 * 86_400_000).toISOString() }), nowIso);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run(`org_${o.uid}`, o.uid, `${o.uid} Shop`, nowIso, nowIso);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)`).run(`ent_${o.uid}`, `org_${o.uid}`, o.uid, `${o.uid} Shop`, nowIso, nowIso);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`)
    .run(o.uid, o.uid, `org_${o.uid}`, `ent_${o.uid}`, `${o.uid} Shop`, nowIso, nowIso);
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'main', ?, 'MAIN', 'Branch main', 1, 1, ?, ?)`).run(o.uid, `ent_${o.uid}`, nowIso, nowIso);
}

/**
 * Insert one row into `table`, filling every NOT NULL column that has no default from its declared
 * type, then applying `values` on top. Used only to plant a marker row for a tenant.
 */
export function plantRow(sqlite: DatabaseSync, table: string, values: Record<string, unknown>) {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string; type: string; notnull: number; dflt_value: unknown; pk: number;
  }>;
  const row: Record<string, unknown> = {};
  for (const c of cols) {
    if (c.name in values) { row[c.name] = values[c.name]; continue; }
    if (c.notnull && c.dflt_value === null) {
      const t = (c.type || '').toUpperCase();
      row[c.name] = /INT|REAL|NUM|BOOL/.test(t) ? 0 : (c.name.endsWith('_at') || c.name.includes('date') ? '2026-12-01T00:00:00.000Z' : 'x');
    }
  }
  const names = Object.keys(row);
  sqlite.prepare(`INSERT INTO ${table} (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`)
    .run(...(names.map((n) => row[n]) as never[]));
}

export async function ownerGet(env: TestEnv, token: string, path: string) {
  const res = await workerApp.fetch(new Request(`https://maze-g4.test${path}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'X-Requested-With': 'maze-web' },
  }), env);
  const raw = await res.text();
  return { status: res.status, raw };
}
