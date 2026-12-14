import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import {
  ConflictError,
  HouseholdStore,
  MARKETPLACE_ORDERS_KEY,
  USERS_KEY,
  USER_RECORD_PREFIX,
  decodePayload,
  encodePayload,
  fingerprint,
  type KvClient,
  type StoredUserRecord,
} from '../server/storage.ts';
import type {
  BusinessSubscriptionPayment,
  MarketplaceOrder,
  UnifiedCardPaymentResult,
} from '../src/shared/types.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function boundOrEmpty(bound: unknown[]): unknown[] {
  return Array.isArray(bound) ? bound : [];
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
            const info = sqlite.prepare(st.sql).run(...(boundOrEmpty(st.bound) as never[])) as {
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
    R2_SIGNING_SECRET: 'test_h1_r2_hmac_secret_32_chars_ok',
    DARAJA_KEK_SECRET: 'test_h1_daraja_kek_secret_32_chars',
    MAZE_LICENSE_SECRET: 'test_h1_license_hmac_secret_32_ok',
    MPESA_ENV: 'sandbox',
    MPESA_SHORTCODE: '174379',
    MPESA_CONSUMER_KEY: 'plat_key',
    MPESA_CONSUMER_SECRET: 'test_h1_mpesa_consumer_secret',
    MPESA_PASSKEY: 'test_h1_mpesa_passkey',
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
       VALUES (?, ?, ?, ?, 'h1-suite', ?, ?)`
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

class MemoryKvClient implements KvClient {
  isRemote = false;
  private data = new Map<string, string>();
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

function makeNodeVendor(overrides: Partial<StoredUserRecord> = {}): StoredUserRecord {
  const now = new Date().toISOString();
  return {
    uid: overrides.uid || 'usr_node_vendor_1',
    username: overrides.username || 'node_vendor_1',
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
      shop_name: 'Kenyatta Avenue Mart',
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

async function seedNodeUser(kv: MemoryKvClient, user: StoredUserRecord) {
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

test('Worker subscription & eTIMS callbacks reject forged tokens, wrong amounts, wrong purpose, query disagreements, replays, and success-after-failure', async () => {
  const { sqlite, env } = createMigratedWorkerEnv();
  seedWorkerAccount(sqlite, { uid: 'biz_sub_1', username: 'submart', token: 'tok_sub_1' });

  const origFetch = globalThis.fetch;
  let nextCheckoutId = 'ws_CO_H1_SUB_1';
  let capturedCallBackUrl = '';
  let queryBehavior: { ResponseCode?: string; ResultCode?: string; ResultDesc?: string; errorCode?: string } = {
    errorCode: '500.001.1001', // awaiting user PIN
  };
  let queryCallCount = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    if (urlStr.includes('/oauth/v1/generate')) {
      return new Response(JSON.stringify({ access_token: 'mock_oauth_tok', expires_in: '3599' }), {
        status: 200,
      });
    }
    if (urlStr.includes('/mpesa/stkpush/v1/processrequest')) {
      const reqBody = JSON.parse(String(init?.body || '{}')) as { CallBackURL?: string };
      capturedCallBackUrl = String(reqBody.CallBackURL || '');
      return new Response(
        JSON.stringify({
          ResponseCode: '0',
          MerchantRequestID: `MR_${nextCheckoutId}`,
          CheckoutRequestID: nextCheckoutId,
          CustomerMessage: 'Confirm PIN',
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('/mpesa/stkpushquery/v1/query')) {
      queryCallCount += 1;
      return new Response(JSON.stringify(queryBehavior), { status: 200 });
    }
    throw new Error(`Unexpected fetch in Worker subscription test: ${urlStr}`);
  }) as typeof fetch;

  try {
    // 1. Checkout Starter monthly subscription (KES 500)
    const chk = await callWorker(env, 'POST', '/api/business/subscription/checkout', {
      token: 'tok_sub_1',
      body: { tier: 'starter', billing: 'monthly', method: 'mpesa_stk', phone: '0712345678' },
    });
    assert.equal(chk.status, 200);
    assert.equal(chk.json.pending, true);
    const payObj = chk.json.payment as BusinessSubscriptionPayment;
    assert.equal('callback_token_hash' in payObj, false, 'callback_token_hash must never be returned');

    const cbParsed = new URL(capturedCallBackUrl);
    assert.equal(cbParsed.pathname, '/api/mpesa/platform-callback/subscriptions');
    const cbToken = cbParsed.searchParams.get('cb_token');
    assert.ok(cbToken && cbToken.length >= 16);

    // 2. Spoofed callback WITHOUT cb_token -> ignored, no activation, still Safaricom Accepted
    const noTokRes = await callWorker(env, 'POST', '/api/mpesa/platform-callback/subscriptions', {
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: nextCheckoutId,
            ResultCode: 0,
            CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FAKE111' }, { Name: 'Amount', Value: 500 }] },
          },
        },
      },
    });
    assert.equal(noTokRes.status, 200);
    assert.equal(noTokRes.json.ResultCode, 0);
    assert.equal(queryCallCount, 0, 'Missing token should short-circuit before activation');

    // 3. Wrong cb_token -> ignored
    const badTokRes = await callWorker(
      env,
      'POST',
      '/api/mpesa/platform-callback/subscriptions?cb_token=wrongtoken123',
      {
        body: {
          Body: {
            stkCallback: {
              CheckoutRequestID: nextCheckoutId,
              ResultCode: 0,
              CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FAKE222' }, { Name: 'Amount', Value: 500 }] },
            },
          },
        },
      }
    );
    assert.equal(badTokRes.status, 200);
    assert.equal(queryCallCount, 0);

    // 4. Wrong purpose route even with valid token & amount -> ignored
    const wrongPurposeRes = await callWorker(
      env,
      'POST',
      `/api/mpesa/platform-callback/ads?cb_token=${encodeURIComponent(cbToken)}`,
      {
        body: {
          Body: {
            stkCallback: {
              CheckoutRequestID: nextCheckoutId,
              ResultCode: 0,
              CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FAKE333' }, { Name: 'Amount', Value: 500 }] },
            },
          },
        },
      }
    );
    assert.equal(wrongPurposeRes.status, 200);
    assert.equal(queryCallCount, 0);

    // 5. Wrong callback amount even with valid token & purpose -> ignored
    const wrongAmtRes = await callWorker(
      env,
      'POST',
      `/api/mpesa/platform-callback/subscriptions?cb_token=${encodeURIComponent(cbToken)}`,
      {
        body: {
          Body: {
            stkCallback: {
              CheckoutRequestID: nextCheckoutId,
              ResultCode: 0,
              CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FAKE444' }, { Name: 'Amount', Value: 1 }] },
            },
          },
        },
      }
    );
    assert.equal(wrongAmtRes.status, 200);
    assert.equal(queryCallCount, 0);

    // 6. Forged callback with valid token + amount when STK Query still pending -> NOT activated!
    const queryPendingRes = await callWorker(
      env,
      'POST',
      `/api/mpesa/platform-callback/subscriptions?cb_token=${encodeURIComponent(cbToken)}`,
      {
        body: {
          Body: {
            stkCallback: {
              CheckoutRequestID: nextCheckoutId,
              ResultCode: 0,
              CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FAKE555' }, { Name: 'Amount', Value: 500 }] },
            },
          },
        },
      }
    );
    assert.equal(queryPendingRes.status, 200);
    assert.equal(queryCallCount, 1);

    const statusStillPending = await callWorker(
      env,
      'GET',
      `/api/business/subscription/payment-status/${encodeURIComponent(payObj.id)}`,
      { token: 'tok_sub_1' }
    );
    assert.equal((statusStillPending.json.payment as BusinessSubscriptionPayment).status, 'pending');
    assert.equal(
      (statusStillPending.json.entitlements as { effective_tier: string }).effective_tier,
      'free'
    );

    // 7. Forged success callback when STK Query says 1032 (failed) -> settles FAILED, NOT paid!
    queryBehavior = { ResponseCode: '0', ResultCode: '1032', ResultDesc: 'Request cancelled by user' };
    await callWorker(
      env,
      'POST',
      `/api/mpesa/platform-callback/subscriptions?cb_token=${encodeURIComponent(cbToken)}`,
      {
        body: {
          Body: {
            stkCallback: {
              CheckoutRequestID: nextCheckoutId,
              ResultCode: 0,
              CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'FAKE666' }, { Name: 'Amount', Value: 500 }] },
            },
          },
        },
      }
    );
    const afterFailed = await callWorker(
      env,
      'GET',
      `/api/business/subscription/payment-status/${encodeURIComponent(payObj.id)}`,
      { token: 'tok_sub_1' }
    );
    assert.equal((afterFailed.json.payment as BusinessSubscriptionPayment).status, 'failed');
    assert.equal((afterFailed.json.entitlements as { is_paid_active: boolean }).is_paid_active, false);

    // 8. Success-after-failure MUST change nothing even if STK query were positive later
    queryBehavior = { ResponseCode: '0', ResultCode: '0', ResultDesc: 'Success' };
    const callsBeforeSuccessAfterFail = queryCallCount;
    await callWorker(
      env,
      'POST',
      `/api/mpesa/platform-callback/subscriptions?cb_token=${encodeURIComponent(cbToken)}`,
      {
        body: {
          Body: {
            stkCallback: {
              CheckoutRequestID: nextCheckoutId,
              ResultCode: 0,
              CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'LATE777' }, { Name: 'Amount', Value: 500 }] },
            },
          },
        },
      }
    );
    assert.equal(queryCallCount, callsBeforeSuccessAfterFail, 'Final failed payment should be immutable no-op');
    const stateAfterFail = await callWorker(env, 'GET', '/api/business/state', { token: 'tok_sub_1' });
    assert.equal(stateAfterFail.json.subscription_tier, 'free');

    // 9. Second checkout: confirmed via query -> activates ONCE, and replay does NOT extend paid_until
    nextCheckoutId = 'ws_CO_H1_SUB_2';
    const chk2 = await callWorker(env, 'POST', '/api/business/subscription/checkout', {
      token: 'tok_sub_1',
      body: { tier: 'starter', billing: 'monthly', method: 'mpesa_stk', phone: '0712345678' },
    });
    const payObj2 = chk2.json.payment as BusinessSubscriptionPayment;
    const cbToken2 = new URL(capturedCallBackUrl).searchParams.get('cb_token')!;

    await callWorker(
      env,
      'POST',
      `/api/mpesa/platform-callback/subscriptions?cb_token=${encodeURIComponent(cbToken2)}`,
      {
        body: {
          Body: {
            stkCallback: {
              CheckoutRequestID: nextCheckoutId,
              ResultCode: 0,
              CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'REAL888' }, { Name: 'Amount', Value: 500 }] },
            },
          },
        },
      }
    );
    const paidStatus1 = await callWorker(
      env,
      'GET',
      `/api/business/subscription/payment-status/${encodeURIComponent(payObj2.id)}`,
      { token: 'tok_sub_1' }
    );
    assert.equal((paidStatus1.json.payment as BusinessSubscriptionPayment).status, 'paid');
    const paidUntilFirst = paidStatus1.json.entitlements
      ? (paidStatus1.json.entitlements as { paid_until: string }).paid_until
      : null;
    assert.ok(paidUntilFirst);

    // Replay callback AND failure-after-success callback: paid_until and status remain unchanged
    await callWorker(
      env,
      'POST',
      `/api/mpesa/platform-callback/subscriptions?cb_token=${encodeURIComponent(cbToken2)}`,
      {
        body: {
          Body: {
            stkCallback: {
              CheckoutRequestID: nextCheckoutId,
              ResultCode: 0,
              CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'REPLAY' }, { Name: 'Amount', Value: 500 }] },
            },
          },
        },
      }
    );
    await callWorker(
      env,
      'POST',
      `/api/mpesa/platform-callback/subscriptions?cb_token=${encodeURIComponent(cbToken2)}`,
      {
        body: { Body: { stkCallback: { CheckoutRequestID: nextCheckoutId, ResultCode: 1032 } } },
      }
    );
    const paidStatusAfterReplay = await callWorker(
      env,
      'GET',
      `/api/business/subscription/payment-status/${encodeURIComponent(payObj2.id)}`,
      { token: 'tok_sub_1' }
    );
    assert.equal((paidStatusAfterReplay.json.payment as BusinessSubscriptionPayment).status, 'paid');
    assert.equal((paidStatusAfterReplay.json.payment as BusinessSubscriptionPayment).mpesa_receipt, 'REAL888');
    assert.equal(
      (paidStatusAfterReplay.json.entitlements as { paid_until: string }).paid_until,
      paidUntilFirst
    );

    // 10. Lost callback: third checkout settles solely through polling payment-status!
    nextCheckoutId = 'ws_CO_H1_SUB_LOSTCB';
    const chkLost = await callWorker(env, 'POST', '/api/business/subscription/checkout', {
      token: 'tok_sub_1',
      body: { tier: 'growth', billing: 'monthly', method: 'mpesa_stk', phone: '0712345678' },
    });
    const payLost = chkLost.json.payment as BusinessSubscriptionPayment;
    const pollRes = await callWorker(
      env,
      'GET',
      `/api/business/subscription/payment-status/${encodeURIComponent(payLost.id)}`,
      { token: 'tok_sub_1' }
    );
    assert.equal((pollRes.json.payment as BusinessSubscriptionPayment).status, 'paid');
    assert.equal((pollRes.json.entitlements as { effective_tier: string }).effective_tier, 'growth');

    // 11. Legacy in-flight row without callback_token_hash settles via /api/mpesa/callback ONLY through query
    const nowIso = new Date().toISOString();
    sqlite
      .prepare(
        `INSERT INTO mpesa_payments (
          checkout_request_id, ad_id, owner_uid, phone, amount, payment_purpose, status, created, updated, callback_token_hash
        ) VALUES ('ws_CO_LEGACY_AD_1', 'ad_legacy_1', 'biz_sub_1', '254712345678', 300, 'AD_PROMOTION', 'pending', ?, ?, NULL)`
      )
      .run(nowIso, nowIso);
    sqlite
      .prepare(
        `INSERT INTO ads (
          id, owner_uid, owner_username, shop_name, county, title, description,
          status, active, amount_kes, updated, ad_tier, duration_days, priority_rank
        ) VALUES ('ad_legacy_1', 'biz_sub_1', 'submart', 'submart Mart', 'Nairobi', 'Legacy Ad', 'Body', 'unpaid', 0, 300, ?, 'boost', 7, 1)`
      )
      .run(nowIso);

    // Legacy forged callback while query says pending -> still unpaid
    queryBehavior = { errorCode: '500.001.1001' };
    await callWorker(env, 'POST', '/api/mpesa/callback', {
      body: { Body: { stkCallback: { CheckoutRequestID: 'ws_CO_LEGACY_AD_1', ResultCode: 0 } } },
    });
    let adRow = sqlite.prepare('SELECT status, active FROM ads WHERE id = ?').get('ad_legacy_1') as {
      status: string;
      active: number;
    };
    assert.equal(adRow.status, 'unpaid');
    assert.equal(adRow.active, 0);

    // Legacy settles once query returns ResultCode '0'
    queryBehavior = { ResponseCode: '0', ResultCode: '0', ResultDesc: 'Success' };
    await callWorker(env, 'POST', '/api/mpesa/callback', {
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: 'ws_CO_LEGACY_AD_1',
            ResultCode: 0,
            CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'LEG123OK' }, { Name: 'Amount', Value: 300 }] },
          },
        },
      },
    });
    adRow = sqlite.prepare('SELECT status, active FROM ads WHERE id = ?').get('ad_legacy_1') as {
      status: string;
      active: number;
    };
    assert.equal(adRow.status, 'published');
    assert.equal(adRow.active, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker V2 Ad Marketplace wallet topup prevents spoofing, double-crediting, and non-admin confirm bypass', async () => {
  const { sqlite, env } = createMigratedWorkerEnv();
  seedWorkerAccount(sqlite, { uid: 'biz_v2_1', username: 'v2biz', token: 'tok_v2_1' });

  const origFetch = globalThis.fetch;
  let capturedUrl = '';
  let queryBehavior: { ResponseCode?: string; ResultCode?: string; ResultDesc?: string; errorCode?: string } = {
    ResponseCode: '0',
    ResultCode: '1032',
    ResultDesc: 'Cancelled',
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    if (urlStr.includes('/oauth/v1/generate')) {
      return new Response(JSON.stringify({ access_token: 'v2_tok' }), { status: 200 });
    }
    if (urlStr.includes('/mpesa/stkpush/v1/processrequest')) {
      const b = JSON.parse(String(init?.body || '{}')) as { CallBackURL?: string };
      capturedUrl = String(b.CallBackURL || '');
      return new Response(
        JSON.stringify({ CheckoutRequestID: 'ws_CO_V2_TOPUP_1', MerchantRequestID: 'MR_V2_1', ResponseCode: '0' }),
        { status: 200 }
      );
    }
    if (urlStr.includes('/mpesa/stkpushquery/v1/query')) {
      return new Response(JSON.stringify(queryBehavior), { status: 200 });
    }
    throw new Error(`Unexpected fetch in V2 ads test: ${urlStr}`);
  }) as typeof fetch;

  try {
    // Non-admin mpesa_receipt override must NOT credit immediately
    const topup = await callWorker(env, 'POST', '/api/v2/ads/wallet/topup', {
      token: 'tok_v2_1',
      headers: { 'Idempotency-Key': 'h1_v2_topup_1' },
      body: { phone: '0712345678', amount_minor: 100_000, channel: 'mpesa', mpesa_receipt: 'FAKE_RECEIPT' },
    });
    assert.equal(topup.status, 201);
    const tx = topup.json.transaction as { id: string; status: string; checkout_request_id: string };
    assert.equal(tx.status, 'PENDING');
    assert.equal('callback_token_hash' in (tx as Record<string, unknown>), false);

    const cbToken = new URL(capturedUrl).searchParams.get('cb_token')!;
    assert.ok(cbToken);

    // Non-admin manual /confirm bypass attempt with result_code: 0 while query says 1032 settles FAILED with 0 balance!
    const bypass = await callWorker(env, 'POST', `/api/v2/ads/wallet/topup/${encodeURIComponent(tx.id)}/confirm`, {
      token: 'tok_v2_1',
      body: { result_code: 0, mpesa_receipt: 'FAKE_BYPASS' },
    });
    assert.equal(bypass.status, 200);
    assert.equal((bypass.json.wallet as { balance_minor: number }).balance_minor, 0);
    assert.equal((bypass.json.transaction as { status: string }).status, 'FAILED');

    // Subsequent callback with positive query MUST NOT resurrect failed transaction
    queryBehavior = { ResponseCode: '0', ResultCode: '0', ResultDesc: 'Success' };
    await callWorker(env, 'POST', `/api/v2/ads/mpesa/callback?cb_token=${encodeURIComponent(cbToken)}`, {
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: 'ws_CO_V2_TOPUP_1',
            ResultCode: 0,
            CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'LATE_CREDIT' }, { Name: 'Amount', Value: 1000 }] },
          },
        },
      },
    });
    const walletCheck = await callWorker(env, 'GET', '/api/v2/ads/wallet', { token: 'tok_v2_1' });
    assert.equal((walletCheck.json.wallet as { balance_minor: number }).balance_minor, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Worker marketplace order STK uses merchant shop-callback token, Card ECR verifies Pesapal query, and production blocks sandbox simulate', async () => {
  const { sqlite, env } = createMigratedWorkerEnv({
    ENVIRONMENT: 'production',
    ETIMS_KEK_SECRET: 'test_h1_etims_kek_secret_32_chars',
  });
  seedWorkerAccount(sqlite, { uid: 'biz_shop_1', username: 'kiosk', token: 'tok_shop_1' });

  // Enable Growth entitlements so shop Daraja STK is allowed, then save shop Daraja + Card ECR configs
  await callWorker(env, 'POST', '/api/business/mpesa/config', {
    token: 'tok_shop_1',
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
  await callWorker(env, 'POST', '/api/business/card/config', {
    token: 'tok_shop_1',
    body: {
      cloud_provider: 'pesapal_sabi',
      cloud_env: 'sandbox',
      api_key: 'pesapal_k',
      api_secret: 'pesapal_s',
      terminals: [{ id: 'term_1', label: 'Pesapal', mode: 'ecr_cloud', acquirer_bank: 'Pesapal Sabi', active: true }],
    },
  });

  // Seed SKU into vendor state
  const stRow = sqlite.prepare('SELECT payload FROM vendor_states WHERE uid = ?').get('biz_shop_1') as {
    payload: string;
  };
  const stParsed = (decodePayload<Record<string, unknown>>(stRow.payload) || {}) as Record<string, unknown>;
  stParsed.skus = [
    {
      id: 'sku_sugar_1',
      name: 'Sugar 2kg',
      category: 'Groceries',
      unit: 'pack',
      stock: 20,
      cost_price: 280,
      sell_price: 350,
      reorder_level: 5,
      created: '2026-12-01',
    },
  ];
  sqlite.prepare('UPDATE vendor_states SET payload = ? WHERE uid = ?').run(encodePayload(stParsed, true), 'biz_shop_1');

  // Production environment MUST reject C2B simulate & Card ECR sandbox_simulate
  const simC2bRes = await callWorker(env, 'POST', '/api/business/mpesa/c2b-simulate', {
    token: 'tok_shop_1',
    body: { amount: 500 },
  });
  assert.equal(simC2bRes.status, 403);

  const simEcrRes = await callWorker(env, 'POST', '/api/business/card/ecr-push', {
    token: 'tok_shop_1',
    body: { amount: 500, terminal_id: 'term_1', sandbox_simulate: true },
  });
  assert.equal(simEcrRes.status, 403);

  // Place public marketplace order with VENDOR_MPESA_STK
  const origFetch = globalThis.fetch;
  let capturedOrderCbUrl = '';
  let capturedEcrCbUrl = '';
  let tenantQueryResult = { ResponseCode: '0', ResultCode: '0', ResultDesc: 'Paid' };
  let pesapalStatusPayload: Record<string, unknown> = {
    payment_status_description: 'PENDING',
    amount: 700,
  };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    if (urlStr.includes('/oauth/v1/generate')) {
      return new Response(JSON.stringify({ access_token: 'shop_tok' }), { status: 200 });
    }
    if (urlStr.includes('/mpesa/stkpush/v1/processrequest')) {
      const b = JSON.parse(String(init?.body || '{}')) as { CallBackURL?: string };
      capturedOrderCbUrl = String(b.CallBackURL || '');
      return new Response(
        JSON.stringify({ CheckoutRequestID: 'ws_CO_ORD_H1', MerchantRequestID: 'MR_ORD_H1', ResponseCode: '0' }),
        { status: 200 }
      );
    }
    if (urlStr.includes('/mpesa/stkpushquery/v1/query')) {
      return new Response(JSON.stringify(tenantQueryResult), { status: 200 });
    }
    if (urlStr.includes('/Auth/RequestToken')) {
      return new Response(JSON.stringify({ token: 'pesapal_bearer' }), { status: 200 });
    }
    if (urlStr.includes('/Transactions/SubmitOrderRequest')) {
      const b = JSON.parse(String(init?.body || '{}')) as { callback_url?: string };
      capturedEcrCbUrl = String(b.callback_url || '');
      return new Response(JSON.stringify({ order_tracking_id: 'pesapal_trk_h1' }), { status: 200 });
    }
    if (urlStr.includes('/Transactions/GetTransactionStatus')) {
      return new Response(JSON.stringify(pesapalStatusPayload), { status: 200 });
    }
    throw new Error(`Unexpected fetch in shop test: ${urlStr}`);
  }) as typeof fetch;

  try {
    const ordRes = await callWorker(env, 'POST', '/api/marketplace/orders', {
      body: {
        shopper_name: 'Amina',
        shopper_phone: '0712345678',
        payment_method: 'VENDOR_MPESA_STK',
        groups: [{ business_id: 'biz_shop_1', items: [{ sku_id: 'sku_sugar_1', qty: 2 }] }],
      },
    });
    assert.equal(ordRes.status, 200);
    const createdOrders = ordRes.json.orders as MarketplaceOrder[];
    assert.equal(createdOrders.length, 1);
    assert.equal('callback_token_hash' in (createdOrders[0] as unknown as Record<string, unknown>), false);

    // Callback URL MUST use /api/mpesa/shop-callback/<webhookToken>?cb_token=..., NEVER /api/business/mpesa/c2b/<uid>
    const parsedOrdCb = new URL(capturedOrderCbUrl);
    assert.ok(parsedOrdCb.pathname.startsWith('/api/mpesa/shop-callback/'));
    assert.equal(parsedOrdCb.pathname.includes('/api/business/mpesa/c2b/'), false);
    assert.ok(parsedOrdCb.searchParams.get('cb_token'));

    // Forged callback with wrong amount does NOT mark order paid
    await callWorker(env, 'POST', `${parsedOrdCb.pathname}${parsedOrdCb.search}`, {
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: 'ws_CO_ORD_H1',
            ResultCode: 0,
            CallbackMetadata: { Item: [{ Name: 'Amount', Value: 1 }] },
          },
        },
      },
    });
    const ordRowBefore = sqlite
      .prepare('SELECT payment_status FROM marketplace_orders WHERE vendor_mpesa_ref = ?')
      .get('ws_CO_ORD_H1') as { payment_status: string };
    assert.equal(ordRowBefore.payment_status, 'STK_PENDING_VENDOR_DIRECT');

    // Polling stk-status settles order via tenant STK query -> PAID_VENDOR_DIRECT
    const pollOrd = await callWorker(env, 'GET', '/api/business/mpesa/stk-status/ws_CO_ORD_H1', {
      token: 'tok_shop_1',
    });
    assert.equal((pollOrd.json.attempt as { status: string }).status, 'completed');

    // Card ECR charge + Pesapal status confirmation
    const ecrPush = await callWorker(env, 'POST', '/api/business/card/ecr-push', {
      token: 'tok_shop_1',
      body: { amount: 700, terminal_id: 'term_1' },
    });
    assert.equal(ecrPush.status, 200);
    const ecrAttempt = ecrPush.json.result as UnifiedCardPaymentResult;
    assert.equal('callback_token_hash' in (ecrAttempt as unknown as Record<string, unknown>), false);
    const parsedEcrCb = new URL(capturedEcrCbUrl);
    assert.ok(parsedEcrCb.searchParams.get('cb_token'));

    // Forged card callback while Pesapal GetTransactionStatus still PENDING leaves attempt PENDING
    await callWorker(env, 'POST', `${parsedEcrCb.pathname}${parsedEcrCb.search}`, {
      body: { OrderTrackingId: 'pesapal_trk_h1', status: 'APPROVED', amount: 700 },
    });
    const ecrPendingCheck = await callWorker(env, 'GET', '/api/business/card/ecr-status/pesapal_trk_h1', {
      token: 'tok_shop_1',
    });
    assert.equal((ecrPendingCheck.json.result as UnifiedCardPaymentResult).status, 'PENDING');

    // Pesapal query approves once + subsequent failure callback cannot overwrite APPROVED
    pesapalStatusPayload = {
      payment_status_description: 'COMPLETED',
      amount: 700,
      confirmation_code: 'PSL888999',
      payment_method: 'Visa',
    };
    await callWorker(env, 'POST', `${parsedEcrCb.pathname}${parsedEcrCb.search}`, {
      body: { OrderTrackingId: 'pesapal_trk_h1', status: 'APPROVED', amount: 700 },
    });
    pesapalStatusPayload = { payment_status_description: 'FAILED', amount: 700 };
    await callWorker(env, 'POST', `${parsedEcrCb.pathname}${parsedEcrCb.search}`, {
      body: { OrderTrackingId: 'pesapal_trk_h1', status: 'DECLINED', amount: 700 },
    });
    const ecrFinal = await callWorker(env, 'GET', '/api/business/card/ecr-status/pesapal_trk_h1', {
      token: 'tok_shop_1',
    });
    assert.equal((ecrFinal.json.result as UnifiedCardPaymentResult).status, 'APPROVED');
    assert.equal((ecrFinal.json.result as UnifiedCardPaymentResult).rrn, 'PSL888999');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Node HouseholdStore enforces callback verification, STK query confirmation, strict immutability, and fixed order callback route', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const vendor = makeNodeVendor();
  await seedNodeUser(kv, vendor);

  // Configure platform STK profiles for subscriptions, ads, events, etims_addon
  const admin = makeNodeVendor({ uid: 'usr_admin_h1', username: 'admin_h1', admin: true });
  await seedNodeUser(kv, admin);
  for (const purpose of ['subscriptions', 'etims_addon', 'ads', 'events'] as const) {
    await store.adminSavePlatformStkProfile(admin, {
      purpose,
      enabled: true,
      env: 'sandbox',
      shortcode_type: 'paybill',
      shortcode: '174379',
      consumer_key: 'plat_key',
      consumer_secret: 'plat_sec',
      passkey: 'plat_pass',
    });
  }

  // Configure vendor shop Daraja
  const shopDaraja = await store.saveMerchantDarajaConfig(vendor, {
    enabled: true,
    env: 'sandbox',
    shortcode_type: 'paybill',
    shortcode: '174379',
    consumer_key: 'v_key',
    consumer_secret: 'v_sec',
    passkey: 'v_pass',
  });

  // Save a SKU in vendor state
  await store.bulkSaveVendorSkus(
    vendor,
    [
      {
        id: 'sku_node_1',
        name: 'Maize Flour 2kg',
        category: 'Groceries',
        unit: 'pack',
        stock: 15,
        cost_price: 120,
        sell_price: 180,
        reorder_level: 3,
      },
    ],
    []
  );

  const origFetch = globalThis.fetch;
  let capturedPlatformCb = '';
  let capturedOrderCb = '';
  let nextStkId = 'ws_CO_NODE_EVT_1';
  let stkQueryResp: Record<string, unknown> = { errorCode: '500.001.1001' };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input);
    if (urlStr.includes('/oauth/v1/generate')) {
      return new Response(JSON.stringify({ access_token: 'node_tok' }), { status: 200 });
    }
    if (urlStr.includes('/mpesa/stkpush/v1/processrequest')) {
      const b = JSON.parse(String(init?.body || '{}')) as { CallBackURL?: string };
      const cb = String(b.CallBackURL || '');
      if (cb.includes('/shop-callback/')) capturedOrderCb = cb;
      else capturedPlatformCb = cb;
      return new Response(
        JSON.stringify({ CheckoutRequestID: nextStkId, MerchantRequestID: `MR_${nextStkId}`, ResponseCode: '0' }),
        { status: 200 }
      );
    }
    if (urlStr.includes('/mpesa/stkpushquery/v1/query')) {
      return new Response(JSON.stringify(stkQueryResp), { status: 200 });
    }
    throw new Error(`Unexpected fetch in Node store test: ${urlStr}`);
  }) as typeof fetch;

  try {
    // 1. Event boost feature request: forged callback when pending/wrong token does not feature event; polling settles
    const evtReq = await store.requestEventFeature(
      vendor,
      {
        title: 'Node Community Market',
        category: 'Community & Charity',
        county: 'Nairobi',
        venue: 'Uhuru Gardens',
        event_date: '2026-12-28',
        phone: '0712345678',
      },
      'https://node.example.com'
    );
    const evtCbTok = new URL(capturedPlatformCb).searchParams.get('cb_token')!;
    assert.ok(evtCbTok);

    // Wrong token & wrong purpose & pending query keep event unfeatured
    await store.handleMpesaCallback(
      { Body: { stkCallback: { CheckoutRequestID: nextStkId, ResultCode: 0 } } },
      { purpose: 'events', callbackToken: 'forged_tok' }
    );
    await store.handleMpesaCallback(
      { Body: { stkCallback: { CheckoutRequestID: nextStkId, ResultCode: 0 } } },
      { purpose: 'ads', callbackToken: evtCbTok }
    );
    await store.handleMpesaCallback(
      { Body: { stkCallback: { CheckoutRequestID: nextStkId, ResultCode: 0 } } },
      { purpose: 'events', callbackToken: evtCbTok }
    );
    let evtStat = await store.getEventStatus(vendor, evtReq.event.id, 'https://node.example.com');
    assert.equal(evtStat.event.is_featured, false);

    // Lost callback: query confirms -> getEventStatus settles & features event!
    stkQueryResp = { ResponseCode: '0', ResultCode: '0', ResultDesc: 'Confirmed' };
    evtStat = await store.getEventStatus(vendor, evtReq.event.id, 'https://node.example.com');
    assert.equal(evtStat.event.is_featured, true);
    assert.equal(evtStat.payment?.status, 'completed');
    assert.equal('callback_token_hash' in (evtStat.payment as unknown as Record<string, unknown>), false);

    // 2. Public marketplace order in Node HouseholdStore uses merchant shop-callback + cb_token + query
    nextStkId = 'ws_CO_NODE_ORD_1';
    const ordCreated = await store.createMarketplaceOrders(
      {
        shopper_name: 'Kiprop',
        shopper_phone: '0712345678',
        payment_method: 'VENDOR_MPESA_STK',
        groups: [{ business_id: vendor.uid, items: [{ sku_id: 'sku_node_1', qty: 1 }] }],
      },
      'https://node.example.com'
    );
    assert.equal(ordCreated.orders.length, 1);
    assert.equal('callback_token_hash' in (ordCreated.orders[0] as unknown as Record<string, unknown>), false);
    const parsedNodeOrdCb = new URL(capturedOrderCb);
    assert.equal(
      parsedNodeOrdCb.pathname,
      `/api/mpesa/shop-callback/${shopDaraja.webhook_token}`
    );
    const ordCbTok = parsedNodeOrdCb.searchParams.get('cb_token')!;
    assert.ok(ordCbTok);

    // Wrong callback amount leaves pending
    await store.handleTenantDarajaCallback(
      shopDaraja.webhook_token!,
      {
        Body: {
          stkCallback: {
            CheckoutRequestID: nextStkId,
            ResultCode: 0,
            CallbackMetadata: { Item: [{ Name: 'Amount', Value: 9999 }] },
          },
        },
      },
      ordCbTok
    );
    const ordBefore = (decodePayload<MarketplaceOrder[]>(await kv.get(MARKETPLACE_ORDERS_KEY)) || [])[0];
    assert.equal(ordBefore.payment_status, 'STK_PENDING_VENDOR_DIRECT');

    // Valid callback with matching amount settles via query
    await store.handleTenantDarajaCallback(
      shopDaraja.webhook_token!,
      {
        Body: {
          stkCallback: {
            CheckoutRequestID: nextStkId,
            ResultCode: 0,
            CallbackMetadata: { Item: [{ Name: 'Amount', Value: 180 }] },
          },
        },
      },
      ordCbTok
    );
    const ordAfter = (decodePayload<MarketplaceOrder[]>(await kv.get(MARKETPLACE_ORDERS_KEY)) || [])[0];
    assert.equal(ordAfter.payment_status, 'PAID_VENDOR_DIRECT');
  } finally {
    globalThis.fetch = origFetch;
  }
});
