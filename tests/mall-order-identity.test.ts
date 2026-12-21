import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import test from 'node:test';
import {
  ConflictError,
  fingerprint,
  HouseholdStore,
  KvClient,
  USER_RECORD_PREFIX,
  type StoredUserRecord,
} from '../server/storage.ts';
import {
  assertBalancedJournalLines,
  buildJournalForPosSalesBatch,
} from '../src/shared/erpAccounting.ts';
import { BUSINESS_VERTICALS } from '../src/shared/businessVerticals.ts';
import { decodeZ, encodeZ } from '../src/lib/compress.ts';
import workerApp from '../worker/index.ts';

class MemoryKvClient implements KvClient {
  isRemote = false;
  private readonly data = new Map<string, string>();
  private readonly counters = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  async getMany(keys: string[]): Promise<Array<string | null>> {
    return keys.map((k) => (this.data.has(k) ? (this.data.get(k) as string) : null));
  }
  async saveIfUnchanged(key: string, expectedFingerprint: string, nextRaw: string): Promise<void> {
    const cur = this.data.has(key) ? (this.data.get(key) as string) : null;
    if (fingerprint(cur) !== expectedFingerprint) {
      throw new ConflictError('Concurrent modification');
    }
    this.data.set(key, nextRaw);
  }
  async countFailure(key: string, _windowSeconds: number): Promise<number> {
    const next = (this.counters.get(key) || 0) + 1;
    this.counters.set(key, next);
    return next;
  }
  async secondsLeft(_key: string): Promise<number> {
    return 0;
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
  async set(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
  async setEx(key: string, value: string, _ttlSeconds: number): Promise<void> {
    this.data.set(key, value);
  }
  async bump(key: string): Promise<number> {
    const next = (this.counters.get(key) || 0) + 1;
    this.counters.set(key, next);
    return next;
  }
}

function makeVendorUser(overrides: Partial<StoredUserRecord>): StoredUserRecord {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    uid: 'usr_test',
    username: 'shop_test',
    salt: 's',
    iterations: 100000,
    hash: 'h',
    admin: false,
    role: 'vendor',
    msg_visible: true,
    approved: true,
    email: 'shop@example.com',
    email_verified: true,
    pending: false,
    pending_email: null,
    created: now,
    created_ts: 1767225600,
    ...overrides,
  };
}

function updateSeedVendorState(
  sqlite: DatabaseSync,
  uid: string,
  mutate: (state: Record<string, unknown>) => void
): void {
  const row = sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get(uid) as { payload: string };
  const state = decodeZ<Record<string, unknown>>(row.payload);
  mutate(state);
  sqlite.prepare('UPDATE vendor_states SET payload = ? WHERE uid = ?').run(encodeZ(state), uid);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}


function boundOrEmpty(vals: unknown[]): unknown[] {
  return Array.isArray(vals) ? vals : [];
}

function createMigratedWorkerEnv(opts?: { dropGovernanceTables?: boolean }) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  if (opts?.dropGovernanceTables) {
    sqlite.exec('DROP TABLE IF EXISTS audit_events;');
    sqlite.exec('DROP TABLE IF EXISTS approvals;');
    sqlite.exec('DROP TABLE IF EXISTS business_rules;');
  }
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedWorkerVendor(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    pricesTaxInclusive?: boolean;
    businessType?: string;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const bizType = opts.businessType || 'Shopping';
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Mart`,
    county: 'Nairobi',
    town: 'Westlands',
    exact_location: 'Parklands Rd',
    business_type: bizType,
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [
      {
        id: `sku_${opts.uid}_1`,
        name: 'Item 100',
        category: bizType,
        unit: 'unit',
        cost_price: 50,
        sell_price: 100,
        units_remaining: 40,
        reorder_level: 5,
        published: true,
        tax_ty_cd: 'B',
        updated: nowIso,
      },
      {
        id: `sku_${opts.uid}_2`,
        name: 'Item 33',
        category: bizType,
        unit: 'unit',
        cost_price: 15,
        sell_price: 33.33,
        units_remaining: 40,
        reorder_level: 5,
        published: true,
        tax_ty_cd: 'B',
        updated: nowIso,
      },
    ],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
    etims_config: {
      mode: 'disabled',
      tax_regime: 'vat_registered',
      tin: '',
      bhf_id: '00',
      dvc_srl_no: '',
      env: 'sandbox',
      has_cmc_key: false,
      vscu_endpoint_url: 'http://127.0.0.1:8088',
      default_tax_ty_cd: 'B',
      prices_tax_inclusive: opts.pricesTaxInclusive !== false,
      catering_or_levy_pct: 0,
      auto_fiscalize_pos: false,
      last_invc_no: 0,
      last_synced_at: null,
    },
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
       VALUES (?, ?, ?, ?, 'pos-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, 'dual', 1)`
    )
    .run(opts.uid, statePayload, nowIso);
}


async function placeOrder(env: unknown, body: Record<string, unknown>) {
  const res = await workerApp.fetch(
    new Request('https://maze.test/api/marketplace/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    env as never
  );
  return { status: res.status, json: (await res.json()) as { orders?: Array<{ order_code: string }>; error?: string } };
}

test('mall orders need a real name and phone, and the code only matches at the issuing business', async () => {
  const { sqlite, env } = createMigratedWorkerEnv();
  (env as unknown as { DARAJA_KEK_SECRET: string }).DARAJA_KEK_SECRET = 'test_daraja_kek_secret_32_bytes_long';
  try {
    seedWorkerVendor(sqlite, { uid: 'mall_biz_a', username: 'mallbiza', token: 'mall_tok_a' });
    seedWorkerVendor(sqlite, { uid: 'mall_biz_b', username: 'mallbizb', token: 'mall_tok_b' });
    const groups = [{ business_id: 'mall_biz_a', items: [{ sku_id: 'sku_mall_biz_a_1', qty: 1 }] }];

    const noName = await placeOrder(env, { shopper_phone: '0712345678', groups });
    assert.equal(noName.status, 400, JSON.stringify(noName.json));
    const placeholder = await placeOrder(env, { shopper_name: 'Walk-in Shopper', shopper_phone: '0712345678', groups });
    assert.equal(placeholder.status, 400);
    const badPhone = await placeOrder(env, { shopper_name: 'Amina Hassan', shopper_phone: '12345', groups });
    assert.equal(badPhone.status, 400);

    const ok = await placeOrder(env, { shopper_name: 'Amina Hassan', shopper_phone: '+254712345678', groups });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    const code = ok.json.orders![0].order_code;
    const stored = sqlite.prepare('SELECT shopper_name, shopper_phone FROM marketplace_orders WHERE order_code = ?').get(code) as { shopper_name: string; shopper_phone: string };
    assert.equal(stored.shopper_name, 'Amina Hassan');
    assert.equal(stored.shopper_phone, '0712345678');

    const redeem = (token: string) =>
      workerApp.fetch(
        new Request('https://maze.test/api/business/pos/redeem-code', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ code }),
        }),
        env
      );
    const issuer = await redeem('mall_tok_a');
    assert.equal(issuer.status, 200);
    const issuerJson = (await issuer.json()) as { order: { shopper_name: string; shopper_phone: string } };
    assert.equal(issuerJson.order.shopper_name, 'Amina Hassan');
    const other = await redeem('mall_tok_b');
    assert.equal(other.status, 404, 'another business must not match this code');
  } finally {
    sqlite.close();
  }
});
