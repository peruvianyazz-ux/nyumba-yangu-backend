import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { inflate } from 'pako';
import workerApp from '../worker/index.ts';
import { resolveAdSigningSecret, initiateAdWalletTopupStk } from '../worker/modules/adMarketplace/service.ts';
import { resolvePartnerSigningSecret } from '../worker/modules/partnerAffiliate/service.ts';
import { resolveStorageSigningSecret } from '../worker/modules/storage/service.ts';
import {
  ConflictError,
  HouseholdStore,
  USERS_KEY,
  USER_RECORD_PREFIX,
  VENDOR_STATE_PREFIX,
  decodePayload,
  encodePayload,
  fingerprint,
  type KvClient,
  type StoredUserRecord,
} from '../server/storage.ts';
import {
  classifyRuntimeEnvironment,
  resolveSecretWithKvFallback,
  SecuritySecretError,
} from '../src/shared/runtimeEnv.ts';
import { encryptDarajaSecrets, decryptDarajaSecrets } from '../src/shared/darajaCrypto.ts';
import { encryptCardSecrets, decryptCardSecrets } from '../src/shared/cardEcr.ts';
import { encryptEtimsCmcKey, decryptEtimsCmcKey } from '../src/shared/etimsCrypto.ts';
import {
  isPlatformStkConflictError,
  listPublicPlatformStkProfiles,
  upsertStoredPlatformStkProfile,
  type StoredPlatformStkProfile,
} from '../src/shared/platformStk.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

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
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<
        Record<string, unknown>
      >;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{
        success: boolean;
        results?: unknown[];
        meta?: { changes?: number };
      }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
              Record<string, unknown>
            >;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(st.bound as never[])) as {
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

function createMigratedWorkerEnv(extraEnv: Record<string, unknown> = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    ...extraEnv,
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedWorkerAccount(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    role?: 'consumer' | 'vendor' | 'admin';
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const isAdmin = role === 'admin' ? 1 : 0;
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Store`,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'Retail & Wholesale',
    branch_ids: ['main'],
  });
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
      isAdmin,
      role === 'admin' ? 'vendor' : role,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );
  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'h2-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  if (role !== 'consumer') {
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
      .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.username} Ltd`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, default_branch_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'main', 'ACTIVE', ?, ?)`
      )
      .run(opts.uid, opts.uid, `org_${opts.uid}`, `le_${opts.uid}`, `${opts.username} Store`, nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
      )
      .run(opts.uid, `le_${opts.uid}`, nowIso, nowIso);
  }
}

function seedWorkerKv(sqlite: DatabaseSync, key: string, value: string): void {
  sqlite
    .prepare('INSERT OR REPLACE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
    .run(key, value);
}

function countSysKvRows(sqlite: DatabaseSync): string[] {
  const rows = sqlite.prepare(`SELECT k FROM kv_store WHERE k LIKE 'sys:%'`).all() as Array<{ k: string }>;
  return rows.map((r) => r.k);
}

async function callWorker(
  env: Parameters<typeof workerApp.fetch>[1],
  method: string,
  path: string,
  opts?: { token?: string; body?: Record<string, unknown>; headers?: Record<string, string> }
) {
  const headers: Record<string, string> = { ...(opts?.headers || {}) };
  if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts?.body) headers['Content-Type'] = 'application/json';
  const res = await workerApp.fetch(
    new Request(`https://maze.example.com${path}`, {
      method,
      headers,
      body: opts?.body ? JSON.stringify(opts.body) : undefined,
    }),
    env
  );
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

function extractErrorCode(body: Record<string, unknown>): string | undefined {
  if (body.error && typeof body.error === 'object' && 'code' in body.error) {
    return String((body.error as { code?: unknown }).code || '');
  }
  return typeof body.code === 'string' ? body.code : undefined;
}

class MemoryKvClient implements KvClient {
  isRemote = false;
  readonly data = new Map<string, string>();
  private counters = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    return this.data.has(key) ? this.data.get(key)! : null;
  }

  async getMany(keys: string[]): Promise<Array<string | null>> {
    return keys.map((k) => (this.data.has(k) ? this.data.get(k)! : null));
  }

  async saveIfUnchanged(key: string, expectedFingerprint: string, value: string): Promise<void> {
    const current = this.data.has(key) ? this.data.get(key)! : null;
    if (fingerprint(current) !== expectedFingerprint) {
      throw new ConflictError('Concurrent modification');
    }
    this.data.set(key, value);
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

function makeNodeUser(overrides: Partial<StoredUserRecord> = {}): StoredUserRecord {
  const now = new Date().toISOString();
  return {
    uid: overrides.uid || 'usr_h2_node_1',
    username: overrides.username || 'h2_node_vendor',
    salt: '00112233445566778899aabbccddeeff',
    iterations: 200_000,
    hash: 'unused',
    admin: false,
    role: 'vendor',
    msg_visible: true,
    approved: true,
    email: 'h2node@example.com',
    email_verified: true,
    pending: false,
    created: now,
    created_ts: Date.now(),
    previous_usernames: [],
    vendor_profile: {
      shop_name: 'H2 Node Mart',
      county: 'Nairobi',
      town: 'Westlands',
      exact_location: 'Sarit',
      contact_info: '0712345678',
      business_type: 'Retail & Wholesale',
    },
    ...overrides,
    pending_email: overrides.pending_email ?? null,
  };
}

async function seedNodeUser(kv: MemoryKvClient, user: StoredUserRecord): Promise<void> {
  const existing = decodePayload<Record<string, StoredUserRecord>>(await kv.get(USERS_KEY)) || {};
  existing[user.uid] = user;
  await kv.set(USERS_KEY, encodePayload(existing, true));
  await kv.set(USER_RECORD_PREFIX + user.uid, encodePayload(user, true));
}

async function withProcessEnv<T>(
  patch: Record<string, string | undefined>,
  fn: () => Promise<T>
): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// ============================================================================
// 1. Worker & Service Per-Chain Tests (env chain -> existing sys:* -> 503 / local generate)
// ============================================================================

test('H2.1: Worker Daraja KEK chain uses env -> existing sys:daraja_kek in production -> 503 without generation', async () => {
  // Missing env & missing KV in production -> 503 and no sys:* generated
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production', NODE_ENV: 'production' });
    seedWorkerAccount(sqlite, { uid: 'v_daraja_1', username: 'vdaraja1', token: 'tok_d1', role: 'vendor' });

    const res = await callWorker(env, 'GET', '/api/business/mpesa/config', { token: 'tok_d1' });
    assert.equal(res.status, 503);
    assert.equal(extractErrorCode(res.json), 'MISSING_SECURITY_SECRET');
    assert.deepEqual(countSysKvRows(sqlite), []);
  }

  // Existing sys:daraja_kek in production -> decrypts stored Daraja credentials without env vars
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production', NODE_ENV: 'production' });
    seedWorkerAccount(sqlite, { uid: 'v_daraja_2', username: 'vdaraja2', token: 'tok_d2', role: 'vendor' });
    const legacyDarajaKey = 'legacy_kv_daraja_kek_secret_32_ok';
    seedWorkerKv(sqlite, 'sys:daraja_kek', legacyDarajaKey);

    const enc = encryptDarajaSecrets(
      { consumer_key: 'live_ck_9999', consumer_secret: 'live_cs_9999', passkey: 'live_pk_9999' },
      legacyDarajaKey,
      { requireExplicitKek: true }
    );
    sqlite
      .prepare('INSERT INTO vendor_states (uid, payload, updated) VALUES (?, ?, ?)')
      .run(
        'v_daraja_2',
        JSON.stringify({
          daraja_config: { enabled: true, env: 'production', shortcode: '174379', shortcode_type: 'paybill' },
          daraja_secrets_enc: enc,
        }),
        new Date().toISOString()
      );

    const res = await callWorker(env, 'GET', '/api/business/mpesa/config', { token: 'tok_d2' });
    assert.equal(res.status, 200);
    const cfg = res.json.config as { has_consumer_key?: boolean; has_passkey?: boolean };
    assert.equal(cfg.has_consumer_key, true);
    assert.equal(cfg.has_passkey, true);

    // Env fallback chain order: DARAJA_KEK_SECRET > ETIMS_KEK_SECRET > sys:daraja_kek
    const etimsEnvOverride = { ...env, ETIMS_KEK_SECRET: 'test_etims_kek_2' } as typeof env;
    const wrongByEtimsEnv = await callWorker(etimsEnvOverride, 'GET', '/api/business/mpesa/config', {
      token: 'tok_d2',
    });
    assert.equal((wrongByEtimsEnv.json.config as { has_consumer_key?: boolean }).has_consumer_key, false);

    const darajaWins = {
      ...etimsEnvOverride,
      DARAJA_KEK_SECRET: legacyDarajaKey,
    } as typeof env;
    const recoveredByDaraja = await callWorker(darajaWins, 'GET', '/api/business/mpesa/config', {
      token: 'tok_d2',
    });
    assert.equal((recoveredByDaraja.json.config as { has_consumer_key?: boolean }).has_consumer_key, true);
  }
});

test('H2.2: Worker Card ECR KEK chain uses env -> existing sys:card_ecr_kek in production -> 503 without generation', async () => {
  // Missing env & missing KV -> 503 and no sys:* generated
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'staging', NODE_ENV: 'production' });
    seedWorkerAccount(sqlite, { uid: 'v_card_1', username: 'vcard1', token: 'tok_c1', role: 'vendor' });

    const res = await callWorker(env, 'GET', '/api/business/card/config', { token: 'tok_c1' });
    assert.equal(res.status, 503);
    assert.equal(extractErrorCode(res.json), 'MISSING_SECURITY_SECRET');
    assert.deepEqual(countSysKvRows(sqlite), []);
  }

  // Existing sys:card_ecr_kek in staging/production -> decrypts stored Card ECR credentials
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'staging', NODE_ENV: 'production' });
    seedWorkerAccount(sqlite, { uid: 'v_card_2', username: 'vcard2', token: 'tok_c2', role: 'vendor' });
    const legacyCardKey = 'legacy_kv_card_ecr_kek_secret_32!';
    seedWorkerKv(sqlite, 'sys:card_ecr_kek', legacyCardKey);

    const enc = encryptCardSecrets(
      { api_key: 'card_ak_7777', api_secret: 'card_as_7777' },
      legacyCardKey,
      { requireExplicitKek: true }
    );
    sqlite
      .prepare('INSERT INTO vendor_states (uid, payload, updated) VALUES (?, ?, ?)')
      .run(
        'v_card_2',
        JSON.stringify({
          card_ecr_config: { cloud_provider: 'pesapal', cloud_env: 'sandbox', terminals: [] },
          card_secrets_enc: enc,
        }),
        new Date().toISOString()
      );

    const res = await callWorker(env, 'GET', '/api/business/card/config', { token: 'tok_c2' });
    assert.equal(res.status, 200);
    const cfg = res.json.config as { has_api_key?: boolean; has_api_secret?: boolean };
    assert.equal(cfg.has_api_key, true);
    assert.equal(cfg.has_api_secret, true);

    // Env chain order: CARD_ECR_KEK_SECRET > DARAJA_KEK_SECRET > ETIMS_KEK_SECRET > sys:card_ecr_kek
    const etimsEnv = { ...env, ETIMS_KEK_SECRET: 'test_wrong_etims' } as typeof env;
    assert.equal(
      ((await callWorker(etimsEnv, 'GET', '/api/business/card/config', { token: 'tok_c2' })).json.config as {
        has_api_key?: boolean;
      }).has_api_key,
      false
    );
    const darajaEnv = { ...etimsEnv, DARAJA_KEK_SECRET: legacyCardKey } as typeof env;
    assert.equal(
      ((await callWorker(darajaEnv, 'GET', '/api/business/card/config', { token: 'tok_c2' })).json.config as {
        has_api_key?: boolean;
      }).has_api_key,
      true
    );
    const cardEnv = { ...darajaEnv, CARD_ECR_KEK_SECRET: 'test_wrong_card_overrides' } as typeof env;
    assert.equal(
      ((await callWorker(cardEnv, 'GET', '/api/business/card/config', { token: 'tok_c2' })).json.config as {
        has_api_key?: boolean;
      }).has_api_key,
      false
    );
  }
});

test('H2.3: Worker eTIMS KEK chain uses env -> existing sys:etims_kek -> 503, while KEEP loadEtimsConfigForBusiness reads ONLY ETIMS_KEK_SECRET', async () => {
  // Missing env & missing KV on CMC save in production -> 503 and no sys:etims_kek generated
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production', NODE_ENV: 'production' });
    seedWorkerAccount(sqlite, { uid: 'v_etims_1', username: 'vetims1', token: 'tok_e1', role: 'admin' });

    const res = await callWorker(env, 'POST', '/api/business/etims/config', {
      token: 'tok_e1',
      body: { mode: 'oscu', tin: 'P051234567A', bhf_id: '00', cmc_key: 'KRA_CMC_1' },
    });
    assert.equal(res.status, 503);
    assert.equal(extractErrorCode(res.json), 'MISSING_SECURITY_SECRET');
    assert.deepEqual(countSysKvRows(sqlite), []);
  }

  // Existing sys:etims_kek in production -> config save encrypts & persists under sys:etims_kek
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production', NODE_ENV: 'production' });
    seedWorkerAccount(sqlite, { uid: 'v_etims_2', username: 'vetims2', token: 'tok_e2', role: 'admin' });
    const legacyEtimsKey = 'legacy_kv_etims_kek_secret_32_ok!';
    seedWorkerKv(sqlite, 'sys:etims_kek', legacyEtimsKey);

    const res = await callWorker(env, 'POST', '/api/business/etims/config', {
      token: 'tok_e2',
      body: { mode: 'oscu', tin: 'P051234567B', bhf_id: '00', cmc_key: 'KRA_CMC_STORED' },
    });
    assert.equal(res.status, 200);
    const row = sqlite
      .prepare('SELECT payload FROM vendor_states WHERE uid = ?')
      .get('v_etims_2') as { payload: string };
    const decodedPayload = row.payload.startsWith('Z:')
      ? new TextDecoder().decode(inflate(Buffer.from(row.payload.slice(2), 'base64')))
      : row.payload;
    const doc = JSON.parse(decodedPayload) as { etims_cmc_enc?: string };
    assert.ok(doc.etims_cmc_enc);
    assert.equal(decryptEtimsCmcKey(doc.etims_cmc_enc, legacyEtimsKey, { requireExplicitKek: true }), 'KRA_CMC_STORED');

    // Env chain order for eTIMS config save: ETIMS_KEK_SECRET > DARAJA_KEK_SECRET > sys:etims_kek
    const darajaFallbackKey = 'etims_daraja_fallback_key_32_ok!';
    const withDarajaOnly = { ...env, DARAJA_KEK_SECRET: darajaFallbackKey } as typeof env;
    const clearThenSave = await callWorker(withDarajaOnly, 'POST', '/api/business/etims/config', {
      token: 'tok_e2',
      body: { mode: 'oscu', tin: 'P051234567B', bhf_id: '00', cmc_key: 'KRA_CMC_DAR', clear_credentials: true },
    });
    assert.equal(clearThenSave.status, 200);
    // clear_credentials clears cmc; save again now under DARAJA_KEK_SECRET
    assert.equal(
      (
        await callWorker(withDarajaOnly, 'POST', '/api/business/etims/config', {
          token: 'tok_e2',
          body: { mode: 'oscu', tin: 'P051234567B', bhf_id: '00', cmc_key: 'KRA_CMC_DAR' },
        })
      ).status,
      200
    );
    const row2 = sqlite
      .prepare('SELECT payload FROM vendor_states WHERE uid = ?')
      .get('v_etims_2') as { payload: string };
    const doc2 = JSON.parse(
      row2.payload.startsWith('Z:')
        ? new TextDecoder().decode(inflate(Buffer.from(row2.payload.slice(2), 'base64')))
        : row2.payload
    ) as { etims_cmc_enc?: string };
    assert.equal(
      decryptEtimsCmcKey(doc2.etims_cmc_enc, darajaFallbackKey, { requireExplicitKek: true }),
      'KRA_CMC_DAR'
    );
  }

  // KEEP: loadEtimsConfigForBusiness() in worker/modules/etims/routes.ts reads ONLY ETIMS_KEK_SECRET,
  // even if sys:etims_kek and DARAJA_KEK_SECRET are present!
  {
    const { sqlite, env } = createMigratedWorkerEnv({
      ENVIRONMENT: 'production',
      NODE_ENV: 'production',
      DARAJA_KEK_SECRET: 'test_daraja_only_must_not_be_used_32',
    });
    seedWorkerAccount(sqlite, { uid: 'v_etims_3', username: 'vetims3', token: 'tok_e3', role: 'vendor' });
    seedWorkerKv(sqlite, 'sys:etims_kek', 'kv_etims_must_not_be_used_here');
    const nowIso = new Date().toISOString();
    sqlite
      .prepare(
        `INSERT INTO vendor_skus (
           business_id, id, branch_id, sku_code, name, category, unit,
           cost_price_minor, sell_price_minor, updated_at
         ) VALUES (?, 'sku_e3', 'main', 'SKU3', 'Rice', 'Food', 'kg', 10000, 12000, ?)`
      )
      .run('v_etims_3', nowIso);
    const cmcEnc = encryptEtimsCmcKey('cmc_live', 'real_env_etims_kek_secret_32_ok');
    sqlite
      .prepare('INSERT INTO vendor_states (uid, payload, updated) VALUES (?, ?, ?)')
      .run(
        'v_etims_3',
        JSON.stringify({
          etims_config: { mode: 'oscu', tin: 'P051234567C', bhf_id: '00', cmc_key_encrypted: cmcEnc },
        }),
        nowIso
      );

    const res = await callWorker(env, 'POST', '/api/v2/etims/stock-movements', {
      token: 'tok_e3',
      headers: { 'Idempotency-Key': 'idem_h2_etims_keep_1' },
      body: { sku_id: 'sku_e3', sar_ty_cd: '02', qty: 1 },
    });
    assert.equal(res.status, 503);
    assert.equal(extractErrorCode(res.json), 'MISSING_SECURITY_SECRET');
  }
});

test('H2.4: Worker license HMAC (worker/index.ts & entitlements/service.ts) uses env -> sys:license_hmac_key in production -> 503 without generation', async () => {
  // Missing env & missing KV -> both endpoints 503 and no sys:* generated
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production', NODE_ENV: 'production' });
    seedWorkerAccount(sqlite, { uid: 'v_lic_1', username: 'vlic1', token: 'tok_l1', role: 'vendor' });

    const r1 = await callWorker(env, 'POST', '/api/business/license/refresh', { token: 'tok_l1' });
    assert.equal(r1.status, 503);
    assert.equal(extractErrorCode(r1.json), 'MISSING_SECURITY_SECRET');

    const r2 = await callWorker(env, 'POST', '/api/v2/entitlements/offline-license/refresh', {
      token: 'tok_l1',
      body: {},
    });
    assert.equal(r2.status, 503);
    assert.equal(extractErrorCode(r2.json), 'MISSING_SECURITY_SECRET');
    assert.deepEqual(countSysKvRows(sqlite), []);
  }

  // Existing sys:license_hmac_key in production -> both endpoints succeed and verify with sys:license_hmac_key
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production', NODE_ENV: 'production' });
    seedWorkerAccount(sqlite, { uid: 'v_lic_2', username: 'vlic2', token: 'tok_l2', role: 'vendor' });
    seedWorkerKv(sqlite, 'sys:license_hmac_key', 'legacy_kv_license_hmac_key_32_ok!');

    const r1 = await callWorker(env, 'POST', '/api/business/license/refresh', { token: 'tok_l2' });
    assert.equal(r1.status, 200);
    assert.ok(r1.json.license);

    const r2 = await callWorker(env, 'POST', '/api/v2/entitlements/offline-license/refresh', {
      token: 'tok_l2',
      body: {},
    });
    assert.equal(r2.status, 200);
    assert.ok(r2.json.license);
  }
});

test('H2.5: Storage, Ad Marketplace, Partner Affiliate & Platform STK resolvers honor env chain -> existing sys:* -> 503 / local generate', async () => {
  // 1. Storage R2 signing secret
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'preview' });
    await assert.rejects(
      () => resolveStorageSigningSecret(env),
      (err: unknown) => err instanceof SecuritySecretError && err.status === 503
    );
    assert.deepEqual(countSysKvRows(sqlite), []);

    seedWorkerKv(sqlite, 'sys:r2_signing_hmac_key', 'kv_r2_signing_secret');
    assert.equal(await resolveStorageSigningSecret(env), 'kv_r2_signing_secret');

    const withLicenseEnv = { ...env, MAZE_LICENSE_SECRET: 'test_env_lic_wins_over_kv' } as typeof env;
    assert.equal(await resolveStorageSigningSecret(withLicenseEnv), 'test_env_lic_wins_over_kv');

    const withR2Env = {
      ...withLicenseEnv,
      R2_SIGNING_SECRET: 'test_env_r2_wins_first',
    } as typeof env;
    assert.equal(await resolveStorageSigningSecret(withR2Env), 'test_env_r2_wins_first');
  }

  // 2. Ad Marketplace click signing secret & Platform STK runtime
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production', NODE_ENV: 'production' });
    await assert.rejects(
      () => resolveAdSigningSecret(env),
      (err: unknown) => err instanceof SecuritySecretError && err.status === 503
    );
    assert.deepEqual(countSysKvRows(sqlite), []);

    seedWorkerKv(sqlite, 'sys:ad_click_hmac_key', 'kv_ad_click_secret');
    assert.equal(await resolveAdSigningSecret(env), 'kv_ad_click_secret');

    // Chain order: R2_SIGNING_SECRET -> MAZE_LICENSE_SECRET -> DARAJA_KEK_SECRET -> ETIMS_KEK_SECRET
    assert.equal(
      await resolveAdSigningSecret({ ...env, ETIMS_KEK_SECRET: 'test_etims_4' } as typeof env),
      'test_etims_4'
    );
    assert.equal(
      await resolveAdSigningSecret({
        ...env,
        ETIMS_KEK_SECRET: 'test_etims_4',
        DARAJA_KEK_SECRET: 'test_daraja_3',
      } as typeof env),
      'test_daraja_3'
    );
    assert.equal(
      await resolveAdSigningSecret({
        ...env,
        ETIMS_KEK_SECRET: 'test_etims_4',
        DARAJA_KEK_SECRET: 'test_daraja_3',
        MAZE_LICENSE_SECRET: 'test_lic_2',
      } as typeof env),
      'test_lic_2'
    );
    assert.equal(
      await resolveAdSigningSecret({
        ...env,
        ETIMS_KEK_SECRET: 'test_etims_4',
        DARAJA_KEK_SECRET: 'test_daraja_3',
        MAZE_LICENSE_SECRET: 'test_lic_2',
        R2_SIGNING_SECRET: 'test_r2_1',
      } as typeof env),
      'test_r2_1'
    );
  }

  // Ad Marketplace Platform STK runtime in production: 503 when missing both, works when sys:daraja_kek exists
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production', NODE_ENV: 'production' });
    const nowIso = new Date().toISOString();
    sqlite
      .prepare(
        `INSERT INTO ad_wallets (id, business_id, branch_id, balance_minor, reserved_minor, total_topped_up_minor, total_spent_minor, total_refunded_minor, currency, updated_at)
         VALUES ('wal_1', 'biz_ad_1', 'main', 0, 0, 0, 0, 0, 'KES', ?)`
      )
      .run(nowIso);

    await assert.rejects(
      () =>
        initiateAdWalletTopupStk({
          env,
          businessId: 'biz_ad_1',
          branchId: 'main',
          actorUid: 'biz_ad_1',
          amountMinor: 50_000,
          phone: '254712345678',
          channel: 'mpesa',
          idempotencyKey: 'idem_ad_503_1',
          requestUrl: 'https://maze.example.com/api/v2/ads/wallet/topup',
        }),
      (err: unknown) => err instanceof SecuritySecretError && err.status === 503
    );
    assert.deepEqual(countSysKvRows(sqlite), []);

    // With sys:daraja_kek & encrypted profile in platform_config, STK push attempts using decrypted creds instead of 503 MISSING_SECURITY_SECRET
    const kvKek = 'kv_platform_daraja_kek_secret_32!';
    seedWorkerKv(sqlite, 'sys:daraja_kek', kvKek);
    const enc = encryptDarajaSecrets(
      { consumer_key: 'plat_ck', consumer_secret: 'plat_cs', passkey: 'plat_pk' },
      kvKek,
      { requireExplicitKek: true }
    );
    sqlite
      .prepare('INSERT INTO platform_config (key, value_json, updated) VALUES (?, ?, ?)')
      .run(
        'platform_stk_profiles',
        JSON.stringify({
          ads: {
            purpose: 'ads',
            label: 'Ads STK',
            enabled: true,
            env: 'sandbox',
            shortcode_type: 'paybill',
            shortcode: '174379',
            secrets_enc: enc,
          },
        }),
        nowIso
      );
    const origFetch = globalThis.fetch;
    let sawAuthHeader = false;
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      const s = String(url);
      if (s.includes('/oauth/v1/generate')) {
        sawAuthHeader = true;
        return new Response(JSON.stringify({ access_token: 'ad_tok_kv' }), { status: 200 });
      }
      if (s.includes('/mpesa/stkpush/v1/processrequest')) {
        return new Response(JSON.stringify({ CheckoutRequestID: 'ws_CO_KV_OK', ResponseCode: '0' }), {
          status: 200,
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    try {
      const topupRes = await initiateAdWalletTopupStk({
        env,
        businessId: 'biz_ad_1',
        branchId: 'main',
        actorUid: 'biz_ad_1',
        amountMinor: 50_000,
        phone: '254712345678',
        channel: 'mpesa',
        idempotencyKey: 'idem_ad_kv_ok_1',
        requestUrl: 'https://maze.example.com/api/v2/ads/wallet/topup',
      });
      assert.equal(sawAuthHeader, true);
      assert.equal(topupRes.stk_initiated, true);
    } finally {
      globalThis.fetch = origFetch;
    }
  }

  // 3. Partner Affiliate click signing secret
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production', NODE_ENV: 'production' });
    await assert.rejects(
      () => resolvePartnerSigningSecret(env),
      (err: unknown) => err instanceof SecuritySecretError && err.status === 503
    );
    assert.deepEqual(countSysKvRows(sqlite), []);

    seedWorkerKv(sqlite, 'sys:partner_click_hmac_key', 'kv_partner_click_secret');
    assert.equal(await resolvePartnerSigningSecret(env), 'kv_partner_click_secret');
    assert.equal(
      await resolvePartnerSigningSecret({ ...env, R2_SIGNING_SECRET: 'test_env_partner_r2' } as typeof env),
      'test_env_partner_r2'
    );
  }

  // 4. Local mode DOES generate and persist sys:* when both env and KV are empty
  {
    const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'local', NODE_ENV: 'development' });
    const generated = await resolveStorageSigningSecret(env);
    assert.equal(generated.length, 64);
    assert.deepEqual(countSysKvRows(sqlite), ['sys:r2_signing_hmac_key']);
  }

  // 5. Generic helper order test
  let genCalls = 0;
  const fromKvInProd = await resolveSecretWithKvFallback({
    chain: [{ name: 'PRIMARY', value: '' }, { name: 'SECONDARY', value: undefined }],
    missingLabel: 'PRIMARY',
    input: { ENVIRONMENT: 'production' },
    readExisting: async () => 'stored_in_kv',
    generateAndStore: async () => {
      genCalls += 1;
      return 'generated';
    },
  });
  assert.equal(fromKvInProd, 'stored_in_kv');
  assert.equal(genCalls, 0);
});

// ============================================================================
// 2. Node Server (HouseholdStore & VERCEL unset-ENVIRONMENT strictness)
// ============================================================================

test('H2.6: Node server treats VERCEL set with ENVIRONMENT unset as strict, honors env -> existing KV -> 503 without generation', async () => {
  await withProcessEnv(
    {
      VERCEL: '1',
      ENVIRONMENT: undefined,
      NODE_ENV: undefined,
      DARAJA_KEK_SECRET: undefined,
      CARD_ECR_KEK_SECRET: undefined,
      ETIMS_KEK_SECRET: undefined,
      MAZE_LICENSE_SECRET: undefined,
    },
    async () => {
      // Node (no input passed) is strict when VERCEL=1 and ENVIRONMENT is unset
      const nodeClassified = classifyRuntimeEnvironment();
      assert.equal(nodeClassified.isStrictSecrets, true);
      assert.equal(nodeClassified.isLocalOrTest, false);

      // Worker (explicit env input passed) is NOT affected by process.env.VERCEL
      const workerClassified = classifyRuntimeEnvironment({ ENVIRONMENT: undefined, NODE_ENV: undefined });
      assert.equal(workerClassified.isStrictSecrets, false);

      const kv = new MemoryKvClient();
      const store = new HouseholdStore(kv);
      const vendor = makeNodeUser({ uid: 'node_v_1', username: 'nodev1', role: 'vendor' });
      const admin = makeNodeUser({ uid: 'node_a_1', username: 'nodea1', role: 'vendor', admin: true });
      await seedNodeUser(kv, vendor);
      await seedNodeUser(kv, admin);

      // All Node chains reject 503 and generate NO sys:* keys when neither env nor KV is set
      await assert.rejects(
        () => store.getMerchantDarajaConfig(vendor),
        (err: unknown) => err instanceof SecuritySecretError && err.status === 503
      );
      await assert.rejects(
        () => store.getMerchantCardEcrConfig(vendor),
        (err: unknown) => err instanceof SecuritySecretError && err.status === 503
      );
      await assert.rejects(
        () => store.refreshBusinessLicense(vendor),
        (err: unknown) => err instanceof SecuritySecretError && err.status === 503
      );
      await assert.rejects(
        () => store.saveEtimsConfig(admin, { mode: 'oscu', tin: 'P051234567A', bhf_id: '00', cmc_key: 'CMC1' }),
        (err: unknown) => err instanceof SecuritySecretError && err.status === 503
      );
      await assert.rejects(
        () => store.adminGetPlatformStkProfiles(admin),
        (err: unknown) => err instanceof SecuritySecretError && err.status === 503
      );
      assert.equal(
        Array.from(kv.data.keys()).filter((k) => k.includes('sys:daraja_kek') || k.includes('sys:card_ecr_kek') || k.includes('sys:license_hmac_key') || k.includes('sys:etims_kek')).length,
        0
      );

      // Pre-existing sys:* keys in KV succeed even under Vercel strict mode
      await kv.set('sys:daraja_kek', 'node_kv_daraja_key_32_bytes_ok!');
      await kv.set('sys:card_ecr_kek', 'node_kv_card_key_32_bytes_ok!!');
      await kv.set('sys:license_hmac_key', 'node_kv_lic_key_32_bytes_ok!!!');
      await kv.set('sys:etims_kek', 'node_kv_etims_key_32_bytes_ok!');

      const dSave = await store.saveMerchantDarajaConfig(vendor, {
        enabled: true,
        env: 'sandbox',
        shortcode_type: 'paybill',
        shortcode: '174379',
        consumer_key: 'n_ck',
        consumer_secret: 'n_cs',
        passkey: 'n_pk',
      });
      assert.equal(dSave.has_consumer_key, true);

      const cSave = await store.saveMerchantCardEcrConfig(vendor, {
        cloud_provider: 'pesapal',
        cloud_env: 'sandbox',
        api_key: 'n_ak',
        api_secret: 'n_as',
      });
      assert.equal(cSave.has_api_key, true);

      const licRes = await store.refreshBusinessLicense(vendor);
      assert.equal(licRes.ok, true);

      const eSave = await store.saveEtimsConfig(admin, {
        mode: 'oscu',
        tin: 'P051234567A',
        bhf_id: '00',
        cmc_key: 'NODE_CMC_OK',
      });
      assert.equal(eSave.etims_config.has_cmc_key, true);

      const pSave = await store.adminSavePlatformStkProfile(admin, {
        purpose: 'subscriptions',
        enabled: true,
        env: 'sandbox',
        shortcode_type: 'paybill',
        shortcode: '174379',
        consumer_key: 'p_ck',
        consumer_secret: 'p_cs',
        passkey: 'p_pk',
      });
      assert.equal(pSave.find((p) => p.purpose === 'subscriptions')?.has_consumer_key, true);
    }
  );

  // Explicit ENVIRONMENT='local' overrides VERCEL=1 strictness
  await withProcessEnv({ VERCEL: '1', ENVIRONMENT: 'local', NODE_ENV: 'development' }, async () => {
    assert.equal(classifyRuntimeEnvironment().isStrictSecrets, false);
  });
});

// ============================================================================
// 3. Wrong-Key Save Guards (409 unless clear_credentials is true)
// ============================================================================

test('H2.7: Worker refuses Daraja, Card ECR, eTIMS, and Platform STK saves with 409 when ciphertext fails to decrypt under active key unless clear_credentials is true', async () => {
  const keyA = 'key_A_original_32_bytes_secret!!';
  const keyB = 'key_B_wrong_key_32_bytes_secret!';
  const { sqlite, env: baseEnv } = createMigratedWorkerEnv({
    ENVIRONMENT: 'production',
    NODE_ENV: 'production',
    DARAJA_KEK_SECRET: keyA,
    CARD_ECR_KEK_SECRET: keyA,
    ETIMS_KEK_SECRET: keyA,
  });
  seedWorkerAccount(sqlite, { uid: 'v_409_1', username: 'v409_1', token: 'tok_v409', role: 'admin' });

  // Seed Daraja, Card ECR, eTIMS, and Platform STK under keyA
  assert.equal(
    (
      await callWorker(baseEnv, 'POST', '/api/business/mpesa/config', {
        token: 'tok_v409',
        body: {
          enabled: true,
          env: 'sandbox',
          shortcode_type: 'paybill',
          shortcode: '174379',
          consumer_key: 'orig_d_ck',
          consumer_secret: 'orig_d_cs',
          passkey: 'orig_d_pk',
        },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await callWorker(baseEnv, 'POST', '/api/business/card/config', {
        token: 'tok_v409',
        body: {
          cloud_provider: 'pesapal',
          cloud_env: 'sandbox',
          api_key: 'orig_c_ak',
          api_secret: 'orig_c_as',
        },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await callWorker(baseEnv, 'POST', '/api/business/etims/config', {
        token: 'tok_v409',
        body: {
          mode: 'oscu',
          tin: 'P051234567D',
          bhf_id: '00',
          cmc_key: 'ORIG_CMC_KEY',
        },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await callWorker(baseEnv, 'POST', '/api/admin/platform-stk', {
        token: 'tok_v409',
        body: {
          purpose: 'subscriptions',
          enabled: true,
          env: 'sandbox',
          shortcode_type: 'paybill',
          shortcode: '174379',
          consumer_key: 'orig_plat_ck',
          consumer_secret: 'orig_plat_cs',
          passkey: 'orig_plat_pk',
        },
      })
    ).status,
    200
  );

  // Switch active keys to wrong keyB
  const wrongKeyEnv = {
    ...baseEnv,
    DARAJA_KEK_SECRET: keyB,
    CARD_ECR_KEK_SECRET: keyB,
    ETIMS_KEK_SECRET: keyB,
  } as typeof baseEnv;

  // All 4 save paths must refuse with 409 CREDENTIALS_DECRYPT_FAILED
  const daraja409 = await callWorker(wrongKeyEnv, 'POST', '/api/business/mpesa/config', {
    token: 'tok_v409',
    body: { enabled: true, shortcode: '999999' },
  });
  assert.equal(daraja409.status, 409);
  assert.equal(extractErrorCode(daraja409.json), 'CREDENTIALS_DECRYPT_FAILED');

  const card409 = await callWorker(wrongKeyEnv, 'POST', '/api/business/card/config', {
    token: 'tok_v409',
    body: { cloud_provider: 'pesapal', cloud_env: 'production' },
  });
  assert.equal(card409.status, 409);
  assert.equal(extractErrorCode(card409.json), 'CREDENTIALS_DECRYPT_FAILED');

  const etims409 = await callWorker(wrongKeyEnv, 'POST', '/api/business/etims/config', {
    token: 'tok_v409',
    body: { mode: 'oscu', tin: 'P051234567E', bhf_id: '01' },
  });
  assert.equal(etims409.status, 409);
  assert.equal(extractErrorCode(etims409.json), 'CREDENTIALS_DECRYPT_FAILED');

  const etimsOverwriteAttempt409 = await callWorker(wrongKeyEnv, 'POST', '/api/business/etims/config', {
    token: 'tok_v409',
    body: { mode: 'oscu', tin: 'P051234567E', bhf_id: '01', cmc_key: 'NEW_CMC_WITHOUT_CLEAR' },
  });
  assert.equal(etimsOverwriteAttempt409.status, 409);

  const plat409 = await callWorker(wrongKeyEnv, 'POST', '/api/admin/platform-stk', {
    token: 'tok_v409',
    body: { purpose: 'subscriptions', enabled: true, shortcode: '999999' },
  });
  assert.equal(plat409.status, 409);
  assert.equal(extractErrorCode(plat409.json), 'CREDENTIALS_DECRYPT_FAILED');

  // Verify original encrypted credentials are still intact and readable under keyA!
  const darajaRecovered = await callWorker(baseEnv, 'GET', '/api/business/mpesa/config', { token: 'tok_v409' });
  assert.equal(darajaRecovered.status, 200);
  assert.equal((darajaRecovered.json.config as { has_consumer_key?: boolean }).has_consumer_key, true);
  assert.equal((darajaRecovered.json.config as { shortcode?: string }).shortcode, '174379');

  const cardRecovered = await callWorker(baseEnv, 'GET', '/api/business/card/config', { token: 'tok_v409' });
  assert.equal(cardRecovered.status, 200);
  assert.equal((cardRecovered.json.config as { has_api_key?: boolean }).has_api_key, true);

  const platRecovered = await callWorker(baseEnv, 'GET', '/api/admin/platform-stk', { token: 'tok_v409' });
  assert.equal(platRecovered.status, 200);
  const subProf = (platRecovered.json.profiles as Array<{ purpose: string; has_consumer_key?: boolean }>).find(
    (p) => p.purpose === 'subscriptions'
  );
  assert.equal(subProf?.has_consumer_key, true);

  // Passing clear_credentials: true allows explicit reset under keyB
  assert.equal(
    (
      await callWorker(wrongKeyEnv, 'POST', '/api/business/mpesa/config', {
        token: 'tok_v409',
        body: { enabled: false, shortcode: '174379', clear_credentials: true },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await callWorker(wrongKeyEnv, 'POST', '/api/business/card/config', {
        token: 'tok_v409',
        body: { cloud_provider: 'pesapal', clear_credentials: true },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await callWorker(wrongKeyEnv, 'POST', '/api/business/etims/config', {
        token: 'tok_v409',
        body: { mode: 'disabled', tin: '', clear_credentials: true },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await callWorker(wrongKeyEnv, 'POST', '/api/admin/platform-stk', {
        token: 'tok_v409',
        body: { purpose: 'subscriptions', enabled: false, shortcode: '174379', clear_credentials: true },
      })
    ).status,
    200
  );
});

test('H2.8: Node HouseholdStore and shared upsertStoredPlatformStkProfile refuse wrong-key saves with 409 unless clear_credentials is true', async () => {
  const keyA = 'node_key_A_32_bytes_secret_value';
  const keyB = 'node_key_B_32_bytes_wrong_value!';

  // Direct shared helper check
  const map1 = upsertStoredPlatformStkProfile({
    storedMap: {},
    payload: {
      purpose: 'ads',
      enabled: true,
      shortcode: '174379',
      consumer_key: 'shared_ck',
      consumer_secret: 'shared_cs',
      passkey: 'shared_pk',
    },
    kekSecret: keyA,
    requireExplicitKek: true,
    nowIso: new Date().toISOString(),
  });
  assert.throws(
    () =>
      upsertStoredPlatformStkProfile({
        storedMap: map1,
        payload: { purpose: 'ads', shortcode: '222222' },
        kekSecret: keyB,
        requireExplicitKek: true,
        nowIso: new Date().toISOString(),
      }),
    (err: unknown) => isPlatformStkConflictError(err) && (err as { status: number }).status === 409
  );
  const clearedMap = upsertStoredPlatformStkProfile({
    storedMap: map1,
    payload: { purpose: 'ads', shortcode: '222222', clear_credentials: true },
    kekSecret: keyB,
    requireExplicitKek: true,
    nowIso: new Date().toISOString(),
  });
  const pub = listPublicPlatformStkProfiles({
    storedMap: clearedMap as Record<string, StoredPlatformStkProfile>,
    kekSecret: keyB,
    requireExplicitKek: true,
  });
  assert.equal(pub.find((p) => p.purpose === 'ads')?.has_consumer_key, false);

  // Node HouseholdStore checks
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeNodeUser({ uid: 'node_409_admin', username: 'node409', role: 'vendor', admin: true });
  await seedNodeUser(kv, admin);

  await withProcessEnv(
    {
      ENVIRONMENT: 'production',
      NODE_ENV: 'production',
      DARAJA_KEK_SECRET: keyA,
      CARD_ECR_KEK_SECRET: keyA,
      ETIMS_KEK_SECRET: keyA,
    },
    async () => {
      await store.saveMerchantDarajaConfig(admin, {
        enabled: true,
        env: 'sandbox',
        shortcode_type: 'paybill',
        shortcode: '174379',
        consumer_key: 'nd_ck',
        consumer_secret: 'nd_cs',
        passkey: 'nd_pk',
      });
      await store.saveMerchantCardEcrConfig(admin, {
        cloud_provider: 'pesapal',
        cloud_env: 'sandbox',
        api_key: 'nc_ak',
        api_secret: 'nc_as',
      });
      await store.saveEtimsConfig(admin, {
        mode: 'oscu',
        tin: 'P051234567F',
        bhf_id: '00',
        cmc_key: 'NODE_ORIG_CMC',
      });
      await store.adminSavePlatformStkProfile(admin, {
        purpose: 'subscriptions',
        enabled: true,
        shortcode: '174379',
        consumer_key: 'np_ck',
        consumer_secret: 'np_cs',
        passkey: 'np_pk',
      });
    }
  );

  await withProcessEnv(
    {
      ENVIRONMENT: 'production',
      NODE_ENV: 'production',
      DARAJA_KEK_SECRET: keyB,
      CARD_ECR_KEK_SECRET: keyB,
      ETIMS_KEK_SECRET: keyB,
    },
    async () => {
      await assert.rejects(
        () => store.saveMerchantDarajaConfig(admin, { enabled: true, shortcode: '888888' }),
        (err: unknown) => (err as { status?: number }).status === 409
      );
      await assert.rejects(
        () => store.saveMerchantCardEcrConfig(admin, { cloud_provider: 'pesapal' }),
        (err: unknown) => (err as { status?: number }).status === 409
      );
      await assert.rejects(
        () => store.saveEtimsConfig(admin, { mode: 'oscu', tin: 'P051234567F', bhf_id: '01' }),
        (err: unknown) => (err as { status?: number }).status === 409
      );
      await assert.rejects(
        () => store.adminSavePlatformStkProfile(admin, { purpose: 'subscriptions', shortcode: '888888' }),
        (err: unknown) => (err as { status?: number }).status === 409
      );

      // clear_credentials resets cleanly
      await store.saveMerchantDarajaConfig(admin, { enabled: false, shortcode: '174379', clear_credentials: true });
      await store.saveMerchantCardEcrConfig(admin, { cloud_provider: 'pesapal', clear_credentials: true });
      await store.saveEtimsConfig(admin, { mode: 'disabled', tin: '', clear_credentials: true });
      await store.adminSavePlatformStkProfile(admin, {
        purpose: 'subscriptions',
        enabled: false,
        shortcode: '174379',
        clear_credentials: true,
      });
    }
  );

  // Also test clear_cmc_key works for eTIMS under wrong key
  await withProcessEnv(
    { ENVIRONMENT: 'production', NODE_ENV: 'production', ETIMS_KEK_SECRET: keyA },
    async () => {
      await store.saveEtimsConfig(admin, {
        mode: 'oscu',
        tin: 'P051234567G',
        bhf_id: '00',
        cmc_key: 'ORIG_CMC_2',
      });
    }
  );
  await withProcessEnv(
    { ENVIRONMENT: 'production', NODE_ENV: 'production', ETIMS_KEK_SECRET: keyB },
    async () => {
      await store.saveEtimsConfig(admin, {
        mode: 'disabled',
        tin: '',
        clear_cmc_key: true,
      });
      const rawState = await kv.get(VENDOR_STATE_PREFIX + admin.uid);
      const st = decodePayload<{
        etims_cmc_enc?: string | null;
        daraja_secrets_enc?: string | null;
        card_secrets_enc?: string | null;
      }>(rawState) || {};
      assert.equal(st.etims_cmc_enc, null);
      assert.equal(decryptDarajaSecrets(st.daraja_secrets_enc, keyA), null);
      assert.equal(decryptCardSecrets(st.card_secrets_enc, keyA), null);
    }
  );
});
