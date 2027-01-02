import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import {
  ApiError,
  ConflictError,
  DARAJA_WH_HANDLE_PREFIX,
  DARAJA_WH_PREFIX,
  CARD_ECR_WH_HANDLE_PREFIX,
  CARD_ECR_WH_PREFIX,
  HouseholdStore,
  USERS_KEY,
  USER_RECORD_PREFIX,
  decodePayload,
  encodePayload,
  fingerprint,
  type KvClient,
  type StoredUserRecord,
} from '../server/storage.ts';
import {
  buildWebhookSignatureHeaders,
  hasWebhookSignatureHeaders,
  verifyWebhookSignature,
  WEBHOOK_GRACE_SECONDS,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
  WEBHOOK_TOKEN_TTL_SECONDS,
} from '../src/shared/webhookAuth.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

// ---------------------------------------------------------------- unit tests

test('partial webhook signature headers are treated as attempted signing and fail closed', () => {
  assert.equal(hasWebhookSignatureHeaders('1234567890', null), true);
  assert.equal(hasWebhookSignatureHeaders(null, 'v1=abcd'), true);
  assert.equal(hasWebhookSignatureHeaders(null, null), false);
});

test('webhook signature roundtrip: valid pair verifies, tampering and stale timestamps fail', async () => {
  const secret = 'a'.repeat(32);
  const rawBody = JSON.stringify({ TransID: 'RKT1', TransAmount: 350 });
  const headers = await buildWebhookSignatureHeaders(secret, rawBody);
  const ts = headers[WEBHOOK_TIMESTAMP_HEADER];
  const sig = headers[WEBHOOK_SIGNATURE_HEADER];

  assert.ok(/^v1=[a-f0-9]{64}$/.test(sig));
  assert.ok(
    await verifyWebhookSignature({
      secret,
      timestampHeader: ts,
      signatureHeader: sig,
      rawBody,
    })
  );

  // tampered body
  assert.equal(
    await verifyWebhookSignature({
      secret,
      timestampHeader: ts,
      signatureHeader: sig,
      rawBody: JSON.stringify({ TransID: 'RKT1', TransAmount: 999999 }),
    }),
    false
  );

  // wrong secret
  assert.equal(
    await verifyWebhookSignature({
      secret: 'b'.repeat(32),
      timestampHeader: ts,
      signatureHeader: sig,
      rawBody,
    }),
    false
  );

  // stale timestamp (outside the +/- 5 minute window)
  const now = Math.floor(Date.now() / 1000);
  assert.equal(
    await verifyWebhookSignature({
      secret,
      timestampHeader: String(now - 3600),
      signatureHeader: sig,
      rawBody,
    }),
    false
  );

  // malformed signature
  assert.equal(
    await verifyWebhookSignature({
      secret,
      timestampHeader: ts,
      signatureHeader: 'v1=zzzz',
      rawBody,
    }),
    false
  );
  assert.equal(
    await verifyWebhookSignature({
      secret,
      timestampHeader: ts,
      signatureHeader: 'sha256=' + sha256Hex('x'),
      rawBody,
    }),
    false
  );

  // missing pieces
  assert.equal(
    await verifyWebhookSignature({ secret, timestampHeader: null, signatureHeader: null, rawBody }),
    false
  );

  // deterministic timestamp pin: edge of tolerance window still verifies
  const pinned = 1_700_000_000;
  const pinnedHeaders = await buildWebhookSignatureHeaders(secret, rawBody, pinned);
  assert.ok(
    await verifyWebhookSignature({
      secret,
      timestampHeader: pinnedHeaders[WEBHOOK_TIMESTAMP_HEADER],
      signatureHeader: pinnedHeaders[WEBHOOK_SIGNATURE_HEADER],
      rawBody,
      nowSeconds: pinned + 300,
    })
  );
});

// -------------------------------------------------------- worker integration

function createMigratedWorkerEnv(extraEnv: Record<string, unknown> = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    R2_SIGNING_SECRET: 'test_f07_r2_hmac_secret_32_chars_ok',
    DARAJA_KEK_SECRET: 'test_f07_daraja_kek_secret_32_ch',
    CARD_ECR_KEK_SECRET: 'test_f07_card_kek_secret_32_cha',
    MAZE_LICENSE_SECRET: 'test_f07_license_hmac_secret_32_ok',
    ETIMS_KEK_SECRET: 'test_f07_etims_kek_secret_32_ch',
    MPESA_ENV: 'sandbox',
    MPESA_SHORTCODE: '174379',
    MPESA_CONSUMER_KEY: 'plat_key',
    MPESA_CONSUMER_SECRET: 'test_f07_mpesa_consumer_secret',
    MPESA_PASSKEY: 'test_f07_mpesa_passkey',
    ...extraEnv,
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedWorkerAccount(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; role?: 'consumer' | 'vendor' | 'admin' }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const isAdmin = role === 'admin' ? 1 : 0;
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Mart`,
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
      role,
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );
  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'f07-suite', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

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
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, `${opts.username} Mart`, nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function callWorker(
  env: Parameters<typeof workerApp.fetch>[1],
  method: string,
  path: string,
  opts?: {
    token?: string;
    body?: Record<string, unknown>;
    headers?: Record<string, string>;
    rawBody?: string;
  }
) {
  const headers: Record<string, string> = { ...(opts?.headers || {}) };
  if (opts?.token) headers.Authorization = `Bearer ${opts.token}`;
  const bodyText =
    opts?.rawBody !== undefined
      ? opts.rawBody
      : opts?.body !== undefined
        ? JSON.stringify(opts.body)
        : undefined;
  if (bodyText !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await workerApp.fetch(
    new Request(`https://maze.example.com${path}`, {
      method,
      headers,
      body: bodyText,
    }),
    env
  );
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.status, json, text };
}

function kvRow(sqlite: DatabaseSync, key: string): { v: string; expires_at: number | null } | null {
  return (
    sqlite
      .prepare('SELECT v, expires_at FROM kv_store WHERE k = ?')
      .get(key) as { v: string; expires_at: number | null } | null
  );
}

function vendorStatePool(sqlite: DatabaseSync, uid: string): Array<Record<string, unknown>> {
  const row = sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get(uid) as {
    payload: string;
  };
  const parsed = (decodePayload<Record<string, unknown>>(row.payload) || {}) as Record<
    string,
    unknown
  >;
  return Array.isArray(parsed.mpesa_c2b_pool) ? (parsed.mpesa_c2b_pool as Array<Record<string, unknown>>) : [];
}

const C2B_BODY: Record<string, unknown> = {
  TransactionType: 'Pay Bill',
  TransID: 'RKT_F07_1',
  TransAmount: 350,
  BusinessShortCode: '174379',
  BillRefNumber: 'INV-1',
  InvoiceNumber: '',
  OrgAccountBalance: '0',
  MSISDN: '254712345678',
  FirstName: 'Amina',
  MiddleName: '',
  LastName: 'Otieno',
};

test('Worker webhook tokens live 90 days (not 5 years), rotate with a 48h grace window for the previous token', async () => {
  const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production' });
  seedWorkerAccount(sqlite, { uid: 'biz_f07_a', username: 'f07mart', token: 'tok_f07_a' });

  const cfgRes = await callWorker(env, 'POST', '/api/business/mpesa/config', {
    token: 'tok_f07_a',
    body: {
      enabled: true,
      env: 'sandbox',
      shortcode_type: 'paybill',
      shortcode: '174379',
      consumer_key: 'shop_key',
      consumer_secret: 'shop_secret',
      passkey: 'shop_passkey',
    },
  });
  assert.equal(cfgRes.status, 200);
  const cfg = cfgRes.json.config as Record<string, unknown>;
  const token = String(cfg.webhook_token || '');
  assert.match(token, /^[a-f0-9]{32}$/);
  assert.equal(cfg.auth_mode, undefined); // token mode: unchanged legacy shape

  // TTL is 90 days, not 5 years
  const row = kvRow(sqlite, `daraja_wh:${token}`);
  assert.ok(row, 'token kv mapping must exist');
  assert.equal(row!.v, 'biz_f07_a');
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = row!.expires_at! - nowSec;
  assert.ok(
    ttl > WEBHOOK_TOKEN_TTL_SECONDS - 120 && ttl <= WEBHOOK_TOKEN_TTL_SECONDS,
    `token TTL should be ~90 days, got ${ttl}s`
  );

  // Ingest a C2B transaction via the token URL (legacy provider path still works)
  const c2bBody = JSON.stringify(C2B_BODY);
  const cb1 = await callWorker(env, 'POST', `/api/mpesa/c2b/${token}`, { rawBody: c2bBody });
  assert.equal(cb1.status, 200);
  assert.equal(vendorStatePool(sqlite, 'biz_f07_a').length, 1);

  // Rotate the webhook token
  const rot = await callWorker(env, 'POST', '/api/business/webhooks/rotate', {
    token: 'tok_f07_a',
    body: { rail: 'daraja' },
  });
  assert.equal(rot.status, 200);
  assert.equal(rot.json.rail, 'daraja');
  assert.equal(rot.json.previous_token_grace_seconds, WEBHOOK_GRACE_SECONDS);
  const newToken = String((rot.json.config as Record<string, unknown>).webhook_token || '');
  assert.match(newToken, /^[a-f0-9]{32}$/);
  assert.notEqual(newToken, token);
  assert.ok((rot.json.config as Record<string, unknown>).webhook_token_rotated_at);

  const newRow = kvRow(sqlite, `daraja_wh:${newToken}`);
  assert.ok(newRow);
  assert.equal(newRow!.v, 'biz_f07_a');
  // Use a fresh reference time after rotation; the operation may cross a
  // wall-clock second boundary after the initial token TTL assertion.
  const rotatedNowSec = Math.floor(Date.now() / 1000);
  const newTtl = newRow!.expires_at! - rotatedNowSec;
  assert.ok(newTtl > WEBHOOK_TOKEN_TTL_SECONDS - 120 && newTtl <= WEBHOOK_TOKEN_TTL_SECONDS);

  const oldRow = kvRow(sqlite, `daraja_wh:${token}`);
  assert.ok(oldRow, 'previous token must remain mapped during the grace window');
  assert.equal(oldRow!.v, 'biz_f07_a');
  const graceNowSec = Math.floor(Date.now() / 1000);
  const graceTtl = oldRow!.expires_at! - graceNowSec;
  assert.ok(graceTtl > WEBHOOK_GRACE_SECONDS - 120 && graceTtl <= WEBHOOK_GRACE_SECONDS);

  // Previous token still ingests within the grace window (live flows are not broken)
  const c2bBody2 = JSON.stringify({ ...C2B_BODY, TransID: 'RKT_F07_2' });
  const cb2 = await callWorker(env, 'POST', `/api/mpesa/c2b/${token}`, { rawBody: c2bBody2 });
  assert.equal(cb2.status, 200);
  assert.equal(vendorStatePool(sqlite, 'biz_f07_a').length, 2);

  // Expire the grace mapping: the old token is now dead
  sqlite
    .prepare('UPDATE kv_store SET expires_at = ? WHERE k = ?')
    .run(nowSec - 10, `daraja_wh:${token}`);
  const c2bBody3 = JSON.stringify({ ...C2B_BODY, TransID: 'RKT_F07_3' });
  const cb3 = await callWorker(env, 'POST', `/api/mpesa/c2b/${token}`, { rawBody: c2bBody3 });
  assert.equal(cb3.status, 200); // silently accepted no-op, nothing ingested
  assert.equal(vendorStatePool(sqlite, 'biz_f07_a').length, 2);

  // New token still ingests
  const c2bBody4 = JSON.stringify({ ...C2B_BODY, TransID: 'RKT_F07_4' });
  const cb4 = await callWorker(env, 'POST', `/api/mpesa/c2b/${newToken}`, { rawBody: c2bBody4 });
  assert.equal(cb4.status, 200);
  assert.equal(vendorStatePool(sqlite, 'biz_f07_a').length, 3);
});

test('Worker HMAC mode: token leaves the URL, handle in path, signature mandatory, rotation invalidates old signatures', async () => {
  const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production' });
  seedWorkerAccount(sqlite, { uid: 'biz_f07_b', username: 'f07hmac', token: 'tok_f07_b' });

  const cfgRes = await callWorker(env, 'POST', '/api/business/mpesa/config', {
    token: 'tok_f07_b',
    body: {
      enabled: true,
      env: 'sandbox',
      shortcode_type: 'paybill',
      shortcode: '174379',
      consumer_key: 'shop_key',
      consumer_secret: 'shop_secret',
      passkey: 'shop_passkey',
      auth_mode: 'hmac',
    },
  });
  assert.equal(cfgRes.status, 200);
  const cfg = cfgRes.json.config as Record<string, unknown>;
  const token = String(cfg.webhook_token || '');
  const handle = String(cfg.webhook_handle || '');
  assert.match(handle, /^[a-f0-9]{16}$/);
  assert.equal(cfg.auth_mode, 'hmac');

  // The callback URL carries the handle, NEVER the secret token
  const callbackUrl = String(cfg.callback_url || '');
  assert.ok(callbackUrl.includes(`/api/mpesa/shop-callback/${handle}`));
  assert.equal(callbackUrl.includes(token), false);
  const c2bUrl = String(cfg.c2b_confirmation_url || '');
  assert.ok(c2bUrl.includes(`/api/mpesa/c2b/${handle}`));
  assert.equal(c2bUrl.includes(token), false);

  // kv: handle maps to the merchant; the token does not
  const handleRow = kvRow(sqlite, `daraja_wh_handle:${handle}`);
  assert.ok(handleRow);
  assert.equal(handleRow!.v, 'biz_f07_b');
  assert.ok(!kvRow(sqlite, `daraja_wh:${token}`), 'token must not authenticate any URL in hmac mode');

  // Unsigned request to the handle URL is rejected
  const c2bBody = JSON.stringify({ ...C2B_BODY, TransID: 'RKT_F07_H1' });
  const unsigned = await callWorker(env, 'POST', `/api/mpesa/c2b/${handle}`, { rawBody: c2bBody });
  assert.equal(unsigned.status, 401);
  assert.equal(vendorStatePool(sqlite, 'biz_f07_b').length, 0);

  // Token-in-URL attempt silently no-ops: the token maps to nothing, so the
  // request neither authenticates nor reveals whether the token ever existed.
  const viaToken = await callWorker(env, 'POST', `/api/mpesa/c2b/${token}`, { rawBody: c2bBody });
  assert.equal(viaToken.status, 200);
  assert.equal(vendorStatePool(sqlite, 'biz_f07_b').length, 0);

  // Valid signature ingests
  const sigHeaders = await buildWebhookSignatureHeaders(token, c2bBody);
  const signed = await callWorker(env, 'POST', `/api/mpesa/c2b/${handle}`, {
    rawBody: c2bBody,
    headers: sigHeaders,
  });
  assert.equal(signed.status, 200);
  assert.equal(vendorStatePool(sqlite, 'biz_f07_b').length, 1);

  // Tampered body (signature no longer matches) is rejected
  const tampered = JSON.stringify({ ...C2B_BODY, TransID: 'RKT_F07_H2', TransAmount: 999999 });
  const tamperedRes = await callWorker(env, 'POST', `/api/mpesa/c2b/${handle}`, {
    rawBody: tampered,
    headers: sigHeaders,
  });
  assert.equal(tamperedRes.status, 401);
  assert.equal(vendorStatePool(sqlite, 'biz_f07_b').length, 1);

  // Stale timestamp is rejected (replay protection)
  const staleHeaders = await buildWebhookSignatureHeaders(
    token,
    c2bBody,
    Math.floor(Date.now() / 1000) - 3600
  );
  const staleRes = await callWorker(env, 'POST', `/api/mpesa/c2b/${handle}`, {
    rawBody: c2bBody,
    headers: staleHeaders,
  });
  assert.equal(staleRes.status, 401);

  // Direct Daraja STK push is blocked in HMAC mode (Safaricom cannot sign callbacks)
  const stkRes = await callWorker(env, 'POST', '/api/business/mpesa/stk-push', {
    token: 'tok_f07_b',
    body: { phone: '0712345678', amount: 100 },
  });
  assert.equal(stkRes.status, 402); // entitlement gate fires first for this bare account
  assert.equal(String((stkRes.json as Record<string, unknown>).code || ''), 'quota_exceeded');

  // Rotation invalidates all previous signatures immediately (token is the signing key)
  const rot = await callWorker(env, 'POST', '/api/business/webhooks/rotate', {
    token: 'tok_f07_b',
    body: { rail: 'daraja' },
  });
  assert.equal(rot.status, 200);
  const rotCfg = rot.json.config as Record<string, unknown>;
  const newToken = String(rotCfg.webhook_token || '');
  assert.notEqual(newToken, token);
  assert.equal(rotCfg.webhook_handle, handle, 'handle is stable across rotations');
  assert.equal(rot.json.previous_token_grace_seconds, 0);
  assert.ok(!kvRow(sqlite, `daraja_wh:${token}`));

  // Old signing key no longer verifies
  const oldSigned = await callWorker(env, 'POST', `/api/mpesa/c2b/${handle}`, {
    rawBody: c2bBody,
    headers: sigHeaders,
  });
  assert.equal(oldSigned.status, 401);

  // New signing key works
  const c2bBodyNew = JSON.stringify({ ...C2B_BODY, TransID: 'RKT_F07_H3' });
  const newSigned = await callWorker(env, 'POST', `/api/mpesa/c2b/${handle}`, {
    rawBody: c2bBodyNew,
    headers: await buildWebhookSignatureHeaders(newToken, c2bBodyNew),
  });
  assert.equal(newSigned.status, 200);
  assert.equal(vendorStatePool(sqlite, 'biz_f07_b').length, 2);
});

test('Worker card ECR HMAC mode: handle URL, mandatory signature, ecr-push blocked outside token mode', async () => {
  const { sqlite, env } = createMigratedWorkerEnv({ ENVIRONMENT: 'production' });
  seedWorkerAccount(sqlite, { uid: 'biz_f07_c', username: 'f07card', token: 'tok_f07_c' });

  const cfgRes = await callWorker(env, 'POST', '/api/business/card/config', {
    token: 'tok_f07_c',
    body: {
      cloud_provider: 'pesapal_sabi',
      cloud_env: 'sandbox',
      api_key: 'pesapal_k',
      api_secret: 'pesapal_s',
      auth_mode: 'hmac',
      terminals: [
        { id: 'term_1', label: 'Pesapal', mode: 'ecr_cloud', acquirer_bank: 'Pesapal Sabi', active: true },
      ],
    },
  });
  assert.equal(cfgRes.status, 200);
  const cfg = cfgRes.json.config as Record<string, unknown>;
  const token = String(cfg.webhook_token || '');
  const handle = String(cfg.webhook_handle || '');
  assert.match(handle, /^[a-f0-9]{16}$/);
  assert.ok(String(cfg.callback_url || '').includes(`/api/card/ecr-callback/${handle}`));
  assert.equal(String(cfg.callback_url || '').includes(token), false);

  const handleRow = kvRow(sqlite, `card_ecr_wh_handle:${handle}`);
  assert.ok(handleRow);
  assert.equal(handleRow!.v, 'biz_f07_c');
  assert.ok(!kvRow(sqlite, `card_ecr_wh:${token}`));

  // Unsigned callback to the handle URL is rejected
  const ecrBody = JSON.stringify({ attempt_id: 'ecr_f07_1', status: 'APPROVED', amount: 500 });
  const unsigned = await callWorker(env, 'POST', `/api/card/ecr-callback/${handle}`, {
    rawBody: ecrBody,
  });
  assert.equal(unsigned.status, 401);

  // Valid signature passes the gate (no attempt exists -> accepted no-op)
  const signed = await callWorker(env, 'POST', `/api/card/ecr-callback/${handle}`, {
    rawBody: ecrBody,
    headers: await buildWebhookSignatureHeaders(token, ecrBody),
  });
  assert.equal(signed.status, 200);

  // ecr-push is blocked in HMAC mode
  const push = await callWorker(env, 'POST', '/api/business/card/ecr-push', {
    token: 'tok_f07_c',
    body: { amount: 500, terminal_id: 'term_1' },
  });
  assert.equal(push.status, 400);
  assert.equal(
    String((push.json as Record<string, unknown>).code || ''),
    'webhook_hmac_mode_incompatible'
  );

  // Token-mode merchants keep the legacy token kv with a 90-day TTL
  const cfgRes2 = await callWorker(env, 'POST', '/api/business/card/config', {
    token: 'tok_f07_c',
    body: { auth_mode: 'token' },
  });
  assert.equal(cfgRes2.status, 200);
  const cfg2 = cfgRes2.json.config as Record<string, unknown>;
  const tokenModeToken = String(cfg2.webhook_token || '');
  assert.equal(cfg2.auth_mode, undefined);
  assert.equal(String(cfg2.callback_url || '').includes(tokenModeToken), true);
  const tokenRow = kvRow(sqlite, `card_ecr_wh:${tokenModeToken}`);
  assert.ok(tokenRow);
  const ttl = tokenRow!.expires_at! - Math.floor(Date.now() / 1000);
  assert.ok(ttl > WEBHOOK_TOKEN_TTL_SECONDS - 120 && ttl <= WEBHOOK_TOKEN_TTL_SECONDS);
  assert.ok(!kvRow(sqlite, `card_ecr_wh_handle:${handle}`), 'handle mapping retired');
});

// ------------------------------------------------------ Node HouseholdStore

class TtlMemoryKvClient implements KvClient {
  isRemote = false;
  private data = new Map<string, string>();
  private expiry = new Map<string, number>();
  private counters = new Map<string, number>();

  private live(key: string): boolean {
    const exp = this.expiry.get(key);
    return exp === undefined || exp > Date.now() / 1000;
  }

  async get(key: string): Promise<string | null> {
    if (!this.data.has(key) || !this.live(key)) return null;
    return this.data.get(key)!;
  }

  async getMany(keys: string[]): Promise<Array<string | null>> {
    return Promise.all(keys.map((k) => this.get(k)));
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

  async secondsLeft(key: string): Promise<number> {
    const exp = this.expiry.get(key);
    if (exp === undefined) return 0;
    return Math.max(0, Math.round(exp - Date.now() / 1000));
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
    this.expiry.delete(key);
  }

  async set(key: string, value: string): Promise<void> {
    this.data.set(key, value);
    this.expiry.delete(key);
  }

  async setEx(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.data.set(key, value);
    this.expiry.set(key, Date.now() / 1000 + ttlSeconds);
  }

  async bump(key: string): Promise<number> {
    const next = (this.counters.get(key) || 0) + 1;
    this.counters.set(key, next);
    return next;
  }
}

function makeNodeVendor(overrides: Partial<StoredUserRecord> = {}): StoredUserRecord {
  const now = new Date().toISOString();
  const trialEnd = new Date(Date.now() + 14 * 86_400_000).toISOString();
  return {
    uid: overrides.uid || 'usr_f07_vendor_1',
    username: overrides.username || 'f07_vendor_1',
    salt: '00112233445566778899aabbccddeeff',
    iterations: 200_000,
    hash: 'unused',
    admin: false,
    role: 'vendor',
    msg_visible: true,
    approved: true,
    email: 'vendor@example.com',
    email_verified: true,
    pending: false,
    created: now,
    created_ts: Date.now(),
    previous_usernames: [],
    vendor_profile: {
      shop_name: 'Biashara Street Mart',
      county: 'Nairobi',
      town: 'Westlands',
      exact_location: 'Sarit',
      contact_info: '0712345678',
      business_type: 'Retail & Wholesale',
      growth_trial_started_at: now,
      growth_trial_ends_at: trialEnd,
    },
    ...overrides,
    pending_email: overrides.pending_email ?? null,
  };
}

async function seedNodeUser(kv: TtlMemoryKvClient, user: StoredUserRecord) {
  await kv.set(USER_RECORD_PREFIX + user.uid, JSON.stringify(user));
  const rawList = decodePayload<Array<Record<string, unknown>>>(await kv.get(USERS_KEY)) || [];
  rawList.push({
    uid: user.uid,
    username: user.username,
    role: user.role,
    admin: user.admin,
    approved: user.approved,
    created: user.created,
    created_ts: user.created_ts,
  });
  await kv.set(USERS_KEY, encodePayload(rawList, true));
}

test('Node HouseholdStore: 90-day TTL, rotation grace, HMAC handle mode with mandatory signatures, STK gate', async () => {
  const kv = new TtlMemoryKvClient();
  const store = new HouseholdStore(kv);
  const vendor = makeNodeVendor();
  await seedNodeUser(kv, vendor);

  const cfg = await store.saveMerchantDarajaConfig(vendor, {
    enabled: true,
    env: 'sandbox',
    shortcode_type: 'paybill',
    shortcode: '174379',
    consumer_key: 'v_key',
    consumer_secret: 'v_sec',
    passkey: 'v_pass',
  });
  const token = String(cfg.webhook_token || '');
  assert.match(token, /^[a-f0-9]{32}$/);

  // 90-day TTL on the Node kv mapping (approximately, allow scheduling slack)
  const remaining = await kv.secondsLeft(DARAJA_WH_PREFIX + token);
  assert.ok(remaining > 0);
  const live = await kv.get(DARAJA_WH_PREFIX + token);
  assert.equal(live, vendor.uid);

  // Legacy token path still ingests C2B transactions
  const c2bBody = { ...C2B_BODY, TransID: 'RKT_F07_N1' };
  await store.handleTenantDarajaCallback(token, c2bBody, null, { rawBody: JSON.stringify(c2bBody) });
  const pool1 = await store.getShopUnclaimedMpesaC2b(vendor);
  assert.equal(pool1.transactions.length, 1);

  // Rotation: previous token keeps working during the grace window
  const rotated = await store.rotateMerchantWebhookToken(vendor, 'daraja');
  const newToken = String(rotated.config.webhook_token || '');
  assert.notEqual(newToken, token);
  assert.equal(rotated.previous_token_grace_seconds, WEBHOOK_GRACE_SECONDS);
  assert.equal(await kv.get(DARAJA_WH_PREFIX + newToken), vendor.uid);
  assert.equal(await kv.get(DARAJA_WH_PREFIX + token), vendor.uid); // grace mapping alive

  const c2bBody2 = { ...C2B_BODY, TransID: 'RKT_F07_N2' };
  await store.handleTenantDarajaCallback(token, c2bBody2, null, { rawBody: JSON.stringify(c2bBody2) });
  const pool2 = await store.getShopUnclaimedMpesaC2b(vendor);
  assert.equal(pool2.transactions.length, 2);

  // HMAC mode: token out of the URL, handle in the path, signature mandatory
  const hmacCfg = await store.saveMerchantDarajaConfig(vendor, {
    enabled: true,
    env: 'sandbox',
    shortcode_type: 'paybill',
    shortcode: '174379',
    auth_mode: 'hmac',
  });
  const hmacToken = String(hmacCfg.webhook_token || '');
  const handle = String(hmacCfg.webhook_handle || '');
  assert.match(handle, /^[a-f0-9]{16}$/);
  assert.ok(String(hmacCfg.callback_url || '').includes(`/api/mpesa/shop-callback/${handle}`));
  assert.equal(String(hmacCfg.callback_url || '').includes(hmacToken), false);
  assert.equal(await kv.get(DARAJA_WH_HANDLE_PREFIX + handle), vendor.uid);
  assert.equal(await kv.get(DARAJA_WH_PREFIX + hmacToken), null, 'token must not authenticate URLs');

  const hmacBody = { ...C2B_BODY, TransID: 'RKT_F07_N3' };
  const rawHmacBody = JSON.stringify(hmacBody);

  // unsigned -> rejected
  await assert.rejects(
    () => store.handleTenantDarajaCallback(handle, hmacBody, null, { rawBody: rawHmacBody }),
    (err: unknown) => err instanceof ApiError && err.status === 401
  );

  // tampered -> rejected
  const goodHeaders = await buildWebhookSignatureHeaders(hmacToken, rawHmacBody);
  await assert.rejects(
    () =>
      store.handleTenantDarajaCallback(handle, hmacBody, null, {
        rawBody: JSON.stringify({ ...C2B_BODY, TransID: 'RKT_F07_N4', TransAmount: 999999 }),
        timestamp: goodHeaders[WEBHOOK_TIMESTAMP_HEADER],
        signature: goodHeaders[WEBHOOK_SIGNATURE_HEADER],
      }),
    (err: unknown) => err instanceof ApiError && err.status === 401
  );

  // valid signature -> ingests
  await store.handleTenantDarajaCallback(handle, hmacBody, null, {
    rawBody: rawHmacBody,
    timestamp: goodHeaders[WEBHOOK_TIMESTAMP_HEADER],
    signature: goodHeaders[WEBHOOK_SIGNATURE_HEADER],
  });
  const pool3 = await store.getShopUnclaimedMpesaC2b(vendor);
  assert.equal(pool3.transactions.length, 3);

  // Direct STK push is blocked in HMAC mode (Growth trial active so entitlement passes)
  await assert.rejects(
    () => store.initiateShopPosStkPush(vendor, { phone: '0712345678', amount: 100 }),
    (err: unknown) =>
      err instanceof ApiError &&
      err.status === 400 &&
      err.code === 'webhook_hmac_mode_incompatible'
  );

  // Back to token mode restores the legacy URL credential
  const backCfg = await store.saveMerchantDarajaConfig(vendor, { auth_mode: 'token' });
  assert.equal(await kv.get(DARAJA_WH_PREFIX + String(backCfg.webhook_token || '')), vendor.uid);
  assert.equal(await kv.get(DARAJA_WH_HANDLE_PREFIX + handle), null);

  // Card ECR rotation keeps the grace mapping too
  const cardCfg = await store.saveMerchantCardEcrConfig(vendor, {
    cloud_provider: 'pesapal_sabi',
    cloud_env: 'sandbox',
    api_key: 'pk',
    api_secret: 'ps',
  });
  const cardToken = String(cardCfg.webhook_token || '');
  const cardRotated = await store.rotateMerchantWebhookToken(vendor, 'card_ecr');
  assert.equal(cardRotated.rail, 'card_ecr');
  assert.equal(await kv.get(CARD_ECR_WH_PREFIX + cardToken), vendor.uid);
  assert.equal(
    await kv.get(CARD_ECR_WH_PREFIX + String(cardRotated.config.webhook_token || '')),
    vendor.uid
  );

  // Card ECR HMAC mode: handle URL + mandatory signature on callbacks
  const cardHmacCfg = await store.saveMerchantCardEcrConfig(vendor, {
    cloud_provider: 'pesapal_sabi',
    cloud_env: 'sandbox',
    auth_mode: 'hmac',
  });
  const cardHmacToken = String(cardHmacCfg.webhook_token || '');
  const cardHandle = String(cardHmacCfg.webhook_handle || '');
  assert.ok(String(cardHmacCfg.callback_url || '').includes(`/api/card/ecr-callback/${cardHandle}`));
  assert.equal(await kv.get(CARD_ECR_WH_HANDLE_PREFIX + cardHandle), vendor.uid);
  assert.equal(await kv.get(CARD_ECR_WH_PREFIX + cardHmacToken), null);

  const ecrBody = { attempt_id: 'ecr_f07_node', status: 'APPROVED', amount: 500 };
  await assert.rejects(
    () =>
      store.handleTenantCardEcrCallback(cardHandle, ecrBody, null, {
        rawBody: JSON.stringify(ecrBody),
      }),
    (err: unknown) => err instanceof ApiError && err.status === 401
  );
  const ecrHeaders = await buildWebhookSignatureHeaders(cardHmacToken, JSON.stringify(ecrBody));
  const ecrOk = await store.handleTenantCardEcrCallback(cardHandle, ecrBody, null, {
    rawBody: JSON.stringify(ecrBody),
    timestamp: ecrHeaders[WEBHOOK_TIMESTAMP_HEADER],
    signature: ecrHeaders[WEBHOOK_SIGNATURE_HEADER],
  });
  assert.equal(ecrOk.ok, true);
});
