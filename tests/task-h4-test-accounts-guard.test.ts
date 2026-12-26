import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { hashPasswordArgon2id } from '../src/shared/passwordHash.ts';
import {
  assertTestAccountProvisioningAllowed,
  assertTestAccountsAllowed,
  TestAccountsDisabledError,
} from '../src/shared/runtimeEnv.ts';
import { assertTestAccountEnabledForAuth } from '../src/shared/testAccounts.ts';

import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

const LOCAL_TEST_ACCOUNT_PASSWORD = 'local-only-test-account-password';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function extractErrorCode(payload: unknown): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const obj = payload as { code?: unknown; error?: unknown };
  if (typeof obj.code === 'string') return obj.code;
  if (obj.error && typeof obj.error === 'object') {
    const nested = (obj.error as { code?: unknown }).code;
    if (typeof nested === 'string') return nested;
  }
  return undefined;
}

function b64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function createFirebaseJwtHarness(projectId: string) {
  const kp = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const pubJwk = (await crypto.subtle.exportKey('jwk', kp.publicKey)) as Record<string, unknown>;
  const kid = `h4_kid_${crypto.randomBytes(4).toString('hex')}`;
  const jwkEntry = { ...pubJwk, kid, use: 'sig', alg: 'RS256' };

  async function signToken(claims: {
    sub: string;
    email?: string;
    email_verified?: boolean;
    phone_number?: string;
    name?: string;
    provider?: string;
  }): Promise<string> {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = b64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
    const payload = b64Url(
      JSON.stringify({
        iss: `https://securetoken.google.com/${projectId}`,
        aud: projectId,
        sub: claims.sub,
        iat: nowSec - 10,
        auth_time: nowSec - 10,
        exp: nowSec + 3600,
        ...(claims.email !== undefined ? { email: claims.email } : {}),
        ...(claims.email_verified !== undefined ? { email_verified: claims.email_verified } : {}),
        ...(claims.phone_number !== undefined ? { phone_number: claims.phone_number } : {}),
        ...(claims.name !== undefined ? { name: claims.name } : {}),
        firebase: { sign_in_provider: claims.provider || 'google.com' },
      })
    );
    const sigBuf = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      kp.privateKey,
      new TextEncoder().encode(`${header}.${payload}`)
    );
    return `${header}.${payload}.${b64Url(Buffer.from(sigBuf))}`;
  }

  return { jwkEntry, signToken };
}

function createWorkerEnv(extraEnv: Record<string, unknown> = {}) {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    ...extraEnv,
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

async function seedWorkerUser(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    password?: string;
    token: string;
    role?: 'consumer' | 'vendor' | 'admin';
    email?: string;
    emailVerified?: number;
    pending?: number;
    pendingEmail?: string | null;
    firebaseUid?: string | null;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const role = opts.role || 'vendor';
  const isAdmin = role === 'admin' ? 1 : 0;
  const hash = await hashPasswordArgon2id(opts.password ?? LOCAL_TEST_ACCOUNT_PASSWORD);
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Store`,
    county: 'Nairobi',
    town: 'Westlands',
    exact_location: 'Test Plaza',
    contact_info: '0700000001',
    business_type: 'Shopping',
    branch_ids: ['main'],
  });
  sqlite
    .prepare(
      `INSERT INTO users (
         uid, username, salt, iterations, hash, admin, role, msg_visible,
         vendor_profile, approved, email, email_verified, pending, pending_email,
         created, created_ts, firebase_uid, auth_provider, has_local_password
       ) VALUES (?, ?, '', 0, ?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, ?, 'password', 1)`
    )
    .run(
      opts.uid,
      opts.username,
      hash,
      isAdmin,
      role === 'admin' ? 'vendor' : role,
      vendorProfile,
      opts.email ?? `${opts.username}@test.maze.local`,
      opts.emailVerified ?? 1,
      opts.pending ?? 0,
      opts.pendingEmail ?? null,
      nowIso,
      nowSec,
      opts.firebaseUid ?? null
    );
  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'h4-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);
}

async function nodeHttpRequest(opts: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: Record<string, unknown> }> {
  const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: opts.port,
        method: opts.method || 'GET',
        path: opts.path,
        headers: {
          ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.headers || {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: Record<string, unknown> = {};
          try {
            parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            parsed = { raw: text };
          }
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            json: parsed,
          });
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

test('H4.1: assertTestAccountProvisioningAllowed & assertTestAccountEnabledForAuth enforce environment matrix', () => {
  assert.throws(
    () => assertTestAccountProvisioningAllowed(LOCAL_TEST_ACCOUNT_PASSWORD, { ENVIRONMENT: 'production' }),
    (err: unknown) => err instanceof TestAccountsDisabledError && err.status === 403
  );
  assert.throws(
    () => assertTestAccountProvisioningAllowed('custom-pass', { NODE_ENV: 'production' }),
    (err: unknown) => err instanceof TestAccountsDisabledError && err.status === 403
  );
  assert.throws(
    () => assertTestAccountEnabledForAuth('test_dev_01', { ENVIRONMENT: 'production' }),
    (err: unknown) => err instanceof TestAccountsDisabledError && err.status === 403
  );

  assert.doesNotThrow(() => assertTestAccountEnabledForAuth('user_normal_1', { ENVIRONMENT: 'production' }));
  assert.doesNotThrow(() => assertTestAccountProvisioningAllowed(LOCAL_TEST_ACCOUNT_PASSWORD, { ENVIRONMENT: 'local' }));
  assert.doesNotThrow(() => assertTestAccountProvisioningAllowed(LOCAL_TEST_ACCOUNT_PASSWORD, { ENVIRONMENT: 'test' }));
  assert.doesNotThrow(() =>
    assertTestAccountProvisioningAllowed(LOCAL_TEST_ACCOUNT_PASSWORD, {
      ENVIRONMENT: 'staging',
      NODE_ENV: 'production',
    })
  );
  assert.doesNotThrow(() =>
    assertTestAccountProvisioningAllowed(LOCAL_TEST_ACCOUNT_PASSWORD, {
      ENVIRONMENT: 'preview',
    })
  );
  const productionPassword = 'a-production-only-secret-at-least-16';
  assert.doesNotThrow(() =>
    assertTestAccountsAllowed({ ENVIRONMENT: 'production', DEV_ACCOUNTS_PASSWORD: productionPassword })
  );
  assert.doesNotThrow(() =>
    assertTestAccountEnabledForAuth('test_dev_01', {
      ENVIRONMENT: 'production',
      DEV_ACCOUNTS_PASSWORD: productionPassword,
    })
  );
  assert.doesNotThrow(() =>
    assertTestAccountProvisioningAllowed(productionPassword, {
      ENVIRONMENT: 'production',
      DEV_ACCOUNTS_PASSWORD: productionPassword,
    })
  );
  assert.throws(
    () =>
      assertTestAccountProvisioningAllowed('different-secret-value', {
        ENVIRONMENT: 'production',
        DEV_ACCOUNTS_PASSWORD: productionPassword,
      }),
    (err: unknown) => err instanceof TestAccountsDisabledError && err.status === 403
  );
  assert.equal(assertTestAccountsAllowed({ ENVIRONMENT: 'local' }).isLocalOrTest, true);
  assert.equal(assertTestAccountsAllowed({ ENVIRONMENT: 'staging' }).isLocalOrTest, false);
});

test('H4.1b: production Dev activation uses only the configured secret and keeps accounts non-admin', async () => {
  const productionPassword = 'a-production-only-secret-at-least-16';
  const { sqlite, env: baseEnv } = createWorkerEnv({
    ENVIRONMENT: 'production',
    NODE_ENV: 'production',
    DEV_ACCOUNTS_PASSWORD: productionPassword,
  });
  await seedWorkerUser(sqlite, {
    uid: 'admin_activation',
    username: 'adminactivation',
    password: 'AdminActivationPass!2026',
    token: 'tok_admin_activation',
    role: 'admin',
  });
  await seedWorkerUser(sqlite, {
    uid: 'test_dev_01',
    username: 'dev1',
    password: LOCAL_TEST_ACCOUNT_PASSWORD,
    token: 'tok_old_dev_session',
    role: 'vendor',
  });
  const oldPosKey = 'maze_pos_activation_oldkey0123456789';
  sqlite.prepare('INSERT INTO pos_keys (key_hash, uid, key_prefix, created) VALUES (?, ?, ?, ?)')
    .run(sha256Hex(oldPosKey), 'test_dev_01', oldPosKey.slice(0, 14), new Date().toISOString());
  const oldAnalyticsKey = 'mza_activation_oldanalyticskey0123456789';
  sqlite.prepare(
    `INSERT INTO analytics_api_keys
       (id, business_id, branch_id, name, key_prefix, key_hash, scopes_json, active, created_by, created_at)
     VALUES (?, ?, 'main', 'Old Dev Key', ?, ?, '["analytics:read"]', 1, ?, ?)`
  ).run(
    'ak_dev_activation_old',
    'test_dev_01',
    oldAnalyticsKey.slice(0, 12),
    sha256Hex(oldAnalyticsKey),
    'test_dev_01',
    new Date().toISOString()
  );

  const preActivationSession = await workerApp.fetch(
    new Request('https://maze.local/api/session', {
      headers: { Authorization: 'Bearer tok_old_dev_session' },
    }),
    baseEnv
  );
  assert.equal(preActivationSession.status, 403);
  assert.equal(extractErrorCode(await preActivationSession.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

  const preActivationPos = await workerApp.fetch(
    new Request('https://maze.local/api/business/pos/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-store-key': oldPosKey },
      body: JSON.stringify({ events: [{ event_id: 'pre-activation', type: 'sale', sku_code: 'X', qty: 1 }] }),
    }),
    baseEnv
  );
  assert.equal(preActivationPos.status, 403);
  assert.equal(extractErrorCode(await preActivationPos.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

  const preActivationAnalytics = await workerApp.fetch(
    new Request('https://maze.local/api/v2/analytics/aggregates', {
      method: 'GET',
      headers: { Authorization: `Bearer ${oldAnalyticsKey}` },
    }),
    baseEnv
  );
  assert.equal(preActivationAnalytics.status, 403);
  assert.equal(extractErrorCode(await preActivationAnalytics.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

  for (const password of [LOCAL_TEST_ACCOUNT_PASSWORD, productionPassword]) {
    const preActivationLogin = await workerApp.fetch(
      new Request('https://maze.local/api/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'dev1', password }),
      }),
      baseEnv
    );
    assert.equal(preActivationLogin.status, 403);
    assert.equal(extractErrorCode(await preActivationLogin.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
  }

  const activation = await workerApp.fetch(
    new Request('https://maze.local/api/admin/test-accounts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_admin_activation',
      },
      body: JSON.stringify({ action: 'launch' }),
    }),
    baseEnv
  );
  assert.equal(activation.status, 200, await activation.clone().text());
  const status = (await activation.json()) as { active_count: number; total_count: number };
  assert.equal(status.active_count, 21);
  assert.equal(status.total_count, 21);

  const devRow = sqlite.prepare('SELECT admin, role FROM users WHERE uid = ?').get('test_dev_01') as {
    admin: number;
    role: string;
  };
  assert.equal(devRow.admin, 0);
  assert.equal(devRow.role, 'vendor');
  const oldSession = sqlite.prepare('SELECT digest FROM sessions WHERE uid = ?').get('test_dev_01');
  assert.equal(oldSession, undefined);
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM pos_keys WHERE uid = ?').get('test_dev_01') as { n: number }).n, 0);
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM analytics_api_keys WHERE business_id = ? OR created_by = ?').get('test_dev_01', 'test_dev_01') as { n: number }).n, 0);

  const revokedPosKey = await workerApp.fetch(
    new Request('https://maze.local/api/business/pos/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-store-key': oldPosKey },
      body: JSON.stringify({ events: [{ event_id: 'after-activation', type: 'sale', sku_code: 'X', qty: 1 }] }),
    }),
    baseEnv
  );
  assert.equal(revokedPosKey.status, 401);

  const revokedAnalyticsKey = await workerApp.fetch(
    new Request('https://maze.local/api/v2/analytics/aggregates', {
      method: 'GET',
      headers: { Authorization: `Bearer ${oldAnalyticsKey}` },
    }),
    baseEnv
  );
  assert.equal(revokedAnalyticsKey.status, 401);

  const validLogin = await workerApp.fetch(
    new Request('https://maze.local/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'dev1', password: productionPassword }),
    }),
    baseEnv
  );
  assert.equal(validLogin.status, 200);

  // A production Dev owner must be able to complete the exact browser flow:
  // account sign-in -> first-time company setup -> company ID/password sign-in -> /api/session restore.
  const dashboardLogin = await workerApp.fetch(
    new Request('https://maze.local/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'dev1', password: productionPassword, dashboard_only: true }),
    }),
    baseEnv
  );
  assert.equal(dashboardLogin.status, 200, await dashboardLogin.clone().text());
  const dashboardLoginBody = (await dashboardLogin.json()) as { token: string };
  const ownerSetup = await workerApp.fetch(
    new Request('https://maze.local/api/business/owner-setup', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dashboardLoginBody.token}`,
        'X-Requested-With': 'maze-web',
      },
      body: JSON.stringify({ password: 'MazeOwner2026', account_password: productionPassword }),
    }),
    baseEnv
  );
  assert.equal(ownerSetup.status, 200, await ownerSetup.clone().text());
  const ownerSetupBody = (await ownerSetup.json()) as { company_id: string };
  const ownerCompanyLogin = await workerApp.fetch(
    new Request('https://maze.local/api/business/staff/company-login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dashboardLoginBody.token}`,
        'X-Requested-With': 'maze-web',
      },
      body: JSON.stringify({ company_id: ownerSetupBody.company_id, password: 'MazeOwner2026' }),
    }),
    baseEnv
  );
  assert.equal(ownerCompanyLogin.status, 200, await ownerCompanyLogin.clone().text());
  const ownerCompanyLoginBody = (await ownerCompanyLogin.json()) as { staff_token: string };
  const restoredOwnerSession = await workerApp.fetch(
    new Request('https://maze.local/api/session', {
      headers: {
        Authorization: `Bearer ${dashboardLoginBody.token}`,
        'x-staff-token': ownerCompanyLoginBody.staff_token,
      },
    }),
    baseEnv
  );
  assert.equal(restoredOwnerSession.status, 200, await restoredOwnerSession.clone().text());
  const restoredOwnerSessionBody = (await restoredOwnerSession.json()) as { signin_only?: boolean; uid?: string };
  assert.equal(restoredOwnerSessionBody.uid, 'test_dev_01');
  assert.notEqual(restoredOwnerSessionBody.signin_only, true);

  const oldPasswordLogin = await workerApp.fetch(
    new Request('https://maze.local/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD }),
    }),
    baseEnv
  );
  assert.equal(oldPasswordLogin.status, 401);

  const validLoginBody = (await validLogin.json()) as { token: string };
  const rotatedEnv = {
    ...(baseEnv as unknown as Record<string, unknown>),
    DEV_ACCOUNTS_PASSWORD: 'a-rotated-production-secret-at-least-16',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  const blockedAfterRotation = await workerApp.fetch(
    new Request('https://maze.local/api/session', {
      headers: { Authorization: `Bearer ${validLoginBody.token}` },
    }),
    rotatedEnv
  );
  assert.equal(blockedAfterRotation.status, 403);
  assert.equal(extractErrorCode(await blockedAfterRotation.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
});

test('H4.2: Worker rejects all sign-in, verification, reset, session, and key auth for existing test_dev_* rows in production without mutating or deleting rows', async () => {
  const projectId = 'maze-h4-worker-test';
  const firebaseHarness = await createFirebaseJwtHarness(projectId);
  const capturedEmails: Array<{ to: string; subject: string; text: string }> = [];
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('googleapis.com/service_accounts/v1/jwk')) {
      return new Response(JSON.stringify({ keys: [firebaseHarness.jwkEntry] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
      });
    }
    if (url.includes('api.brevo.com/v3/smtp/email')) {
      const payload = JSON.parse(String(init?.body || '{}')) as {
        to?: Array<{ email: string }>;
        subject?: string;
        textContent?: string;
      };
      capturedEmails.push({
        to: payload.to?.[0]?.email || '',
        subject: payload.subject || '',
        text: payload.textContent || '',
      });
      return new Response(JSON.stringify({ messageId: 'mock-msg-id' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return prevFetch(input, init);
  }) as typeof fetch;

  try {
    const { sqlite, env: baseEnv } = createWorkerEnv({
      FIREBASE_PROJECT_ID: projectId,
      BREVO_API_KEY: 'test_h4_brevo_api_key',
      SMTP_FROM: 'noreply@test.maze.local',
    });

    await seedWorkerUser(sqlite, {
      uid: 'admin_h4',
      username: 'adminh4',
      password: 'AdminPassword123!',
      token: 'tok_admin_h4',
      role: 'admin',
      email: 'adminh4@example.com',
    });
    await seedWorkerUser(sqlite, {
      uid: 'user_normal_h4',
      username: 'normalh4',
      password: 'NormalPassword123!',
      token: 'tok_normal_h4',
      role: 'vendor',
      email: 'normalh4@example.com',
    });
    await seedWorkerUser(sqlite, {
      uid: 'test_dev_01',
      username: 'dev1',
      password: LOCAL_TEST_ACCOUNT_PASSWORD,
      token: 'tok_test_dev_01',
      role: 'vendor',
      email: 'dev1@test.maze.local',
      emailVerified: 1,
      pending: 0,
      pendingEmail: 'dev1-verify@test.maze.local',
      firebaseUid: 'fb_test_dev_01',
    });

    const posKey = 'maze_pos_h4testkey0123456789abcdef';
    sqlite
      .prepare('INSERT INTO pos_keys (key_hash, uid, key_prefix, created) VALUES (?, ?, ?, ?)')
      .run(sha256Hex(posKey), 'test_dev_01', posKey.slice(0, 14), new Date().toISOString());

    const analyticsKey = 'mza_h4testanalyticskey0123456789';
    sqlite
      .prepare(
        `INSERT INTO analytics_api_keys
           (id, business_id, branch_id, name, key_prefix, key_hash, scopes_json, active, created_by, created_at)
         VALUES (?, ?, 'main', 'H4 Test Key', ?, ?, '["analytics:read"]', 1, ?, ?)`
      )
      .run(
        'ak_h4_01',
        'test_dev_01',
        analyticsKey.slice(0, 12),
        sha256Hex(analyticsKey),
        'test_dev_01',
        new Date().toISOString()
      );

    const prodEnv = {
      ...(baseEnv as unknown as Record<string, unknown>),
      ENVIRONMENT: 'production',
      NODE_ENV: 'production',
    } as unknown as Parameters<typeof workerApp.fetch>[1];

    const beforeUserRow = sqlite.prepare('SELECT * FROM users WHERE uid = ?').get('test_dev_01');
    const beforeSessionRow = sqlite.prepare('SELECT * FROM sessions WHERE uid = ?').get('test_dev_01');
    assert.ok(beforeUserRow);
    assert.ok(beforeSessionRow);

    const fbToken = await firebaseHarness.signToken({
      sub: 'fb_test_dev_01',
      email: 'dev1@test.maze.local',
      email_verified: true,
    });

    // 1. Password sign-in (default and wrong password)
    for (const password of [LOCAL_TEST_ACCOUNT_PASSWORD, 'wrong-password']) {
      const resp = await workerApp.fetch(
        new Request('https://maze.local/api/sign-in', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'dev1', password }),
        }),
        prodEnv
      );
      assert.equal(resp.status, 403);
      assert.equal(extractErrorCode(await resp.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
    }

    // 2. Firebase sign-in
    const fbResp = await workerApp.fetch(
      new Request('https://maze.local/api/auth/firebase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: fbToken }),
      }),
      prodEnv
    );
    assert.equal(fbResp.status, 403);
    assert.equal(extractErrorCode(await fbResp.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

    // 3. Verification endpoints (/api/set-email, /api/resend-code, /api/verify-email)
    for (const [endpoint, body] of [
      ['/api/set-email', { username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD, email: 'new@test.maze.local' }],
      ['/api/resend-code', { username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD }],
      ['/api/verify-email', { username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD, code: '123456' }],
    ] as const) {
      const resp = await workerApp.fetch(
        new Request(`https://maze.local${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
        prodEnv
      );
      assert.equal(resp.status, 403, `${endpoint} should return 403 in production`);
      assert.equal(extractErrorCode(await resp.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
    }

    // 4. Password reset endpoints (/api/forgot-password/{start,envelope,confirm})
    for (const [endpoint, body] of [
      ['/api/forgot-password/start', { identifier: 'dev1' }],
      ['/api/forgot-password/start', { identifier: 'dev1@test.maze.local' }],
      ['/api/forgot-password/envelope', { identifier: 'dev1', code: '123456' }],
      ['/api/forgot-password/confirm', { identifier: 'dev1', code: '123456', new_password: 'NewPassword123!' }],
    ] as const) {
      const resp = await workerApp.fetch(
        new Request(`https://maze.local${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
        prodEnv
      );
      assert.equal(resp.status, 403, `${endpoint} should return 403 in production`);
      assert.equal(extractErrorCode(await resp.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
    }

    // 5. Existing session across GET /api/session, requireSession, guards.ts, planner, personalFinance
    const sessResp = await workerApp.fetch(
      new Request('https://maze.local/api/session', {
        method: 'GET',
        headers: { Cookie: 'maze_session=tok_test_dev_01' },
      }),
      prodEnv
    );
    assert.equal(sessResp.status, 403);
    assert.equal(extractErrorCode(await sessResp.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
    assert.ok((sessResp.headers.get('Set-Cookie') || '').includes('Max-Age=0'));

    for (const [method, endpoint, body] of [
      ['POST', '/api/sync', { changes: [] }],
      ['GET', '/api/v2/storage/quota', undefined],
      ['GET', '/api/v2/planner/plans', undefined],
      ['GET', '/api/v2/personal-finance/workspace', undefined],
    ] as const) {
      const resp = await workerApp.fetch(
        new Request(`https://maze.local${endpoint}`, {
          method,
          headers: {
            Authorization: 'Bearer tok_test_dev_01',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
        prodEnv
      );
      assert.equal(resp.status, 403, `${method} ${endpoint} should reject test_dev_01 session in production`);
      assert.equal(extractErrorCode(await resp.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
    }

    // 6. POS sync & analytics API key
    const posResp = await workerApp.fetch(
      new Request('https://maze.local/api/business/pos/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-store-key': posKey },
        body: JSON.stringify({ events: [{ event_id: 'e1', type: 'sale', sku_code: 'X', qty: 1 }] }),
      }),
      prodEnv
    );
    assert.equal(posResp.status, 403);
    assert.equal(extractErrorCode(await posResp.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

    const analyticsResp = await workerApp.fetch(
      new Request('https://maze.local/api/v2/analytics/aggregates', {
        method: 'GET',
        headers: { Authorization: `Bearer ${analyticsKey}` },
      }),
      prodEnv
    );
    assert.equal(analyticsResp.status, 403);
    assert.equal(extractErrorCode(await analyticsResp.json()), 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

    // 7. Existing rows in DB must remain unedited and undeleted
    const afterUserRow = sqlite.prepare('SELECT * FROM users WHERE uid = ?').get('test_dev_01');
    const afterSessionRow = sqlite.prepare('SELECT * FROM sessions WHERE uid = ?').get('test_dev_01');
    assert.deepEqual(afterUserRow, beforeUserRow);
    assert.deepEqual(afterSessionRow, beforeSessionRow);
    assert.equal(capturedEmails.length, 0);

    // 8. Normal account continues working in production
    const normalSignIn = await workerApp.fetch(
      new Request('https://maze.local/api/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'normalh4', password: 'NormalPassword123!' }),
      }),
      prodEnv
    );
    assert.equal(normalSignIn.status, 200);
    const normalSession = await workerApp.fetch(
      new Request('https://maze.local/api/session', {
        method: 'GET',
        headers: { Authorization: 'Bearer tok_normal_h4' },
      }),
      prodEnv
    );
    assert.equal(normalSession.status, 200);

    // 9. Password hints are never returned in any environment.
    for (const nonLocalExtra of [
      { ENVIRONMENT: 'staging', NODE_ENV: 'production' },
      { ENVIRONMENT: 'preview' },
      { VERCEL: '1' },
    ]) {
      const nonLocalEnv = {
        ...(baseEnv as unknown as Record<string, unknown>),
        ...nonLocalExtra,
      } as unknown as Parameters<typeof workerApp.fetch>[1];
      const statusResp = await workerApp.fetch(
        new Request('https://maze.local/api/admin/test-accounts', {
          method: 'GET',
          headers: { Authorization: 'Bearer tok_admin_h4' },
        }),
        nonLocalEnv
      );
      assert.equal(statusResp.status, 200);
      const statusBody = (await statusResp.json()) as Record<string, unknown>;
      assert.equal('default_password_hint' in statusBody, false);
      assert.equal(statusBody.default_password_hint, undefined);
    }

    // 10. Local & Test environments allow sign-in, Firebase, reset, verification, and existing sessions.
    for (const [envName, nodeEnv] of [
      ['local', 'development'],
      ['test', 'test'],
    ] as const) {
      const allowedEnv = {
        ...(baseEnv as unknown as Record<string, unknown>),
        ENVIRONMENT: envName,
        NODE_ENV: nodeEnv,
      } as unknown as Parameters<typeof workerApp.fetch>[1];

      const statusResp = await workerApp.fetch(
        new Request('https://maze.local/api/admin/test-accounts', {
          method: 'GET',
          headers: { Authorization: 'Bearer tok_admin_h4' },
        }),
        allowedEnv
      );
      assert.equal(statusResp.status, 200);
      const statusBody = (await statusResp.json()) as Record<string, unknown>;
      assert.equal('default_password_hint' in statusBody, false);

      const okSignIn = await workerApp.fetch(
        new Request('https://maze.local/api/sign-in', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD }),
        }),
        allowedEnv
      );
      assert.equal(okSignIn.status, 200);

      const okFb = await workerApp.fetch(
        new Request('https://maze.local/api/auth/firebase', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id_token: fbToken }),
        }),
        allowedEnv
      );
      assert.equal(okFb.status, 200);

      const okSession = await workerApp.fetch(
        new Request('https://maze.local/api/session', {
          method: 'GET',
          headers: { Authorization: 'Bearer tok_test_dev_01' },
        }),
        allowedEnv
      );
      assert.equal(okSession.status, 200);

      const okPlanner = await workerApp.fetch(
        new Request('https://maze.local/api/v2/planner/plans', {
          method: 'GET',
          headers: { Authorization: 'Bearer tok_test_dev_01' },
        }),
        allowedEnv
      );
      assert.equal(okPlanner.status, 200);

      const okPf = await workerApp.fetch(
        new Request('https://maze.local/api/v2/personal-finance/workspace', {
          method: 'GET',
          headers: { Authorization: 'Bearer tok_test_dev_01' },
        }),
        allowedEnv
      );
      assert.equal(okPf.status, 200);
    }

    // Exercise reset start in local mode on Worker
    const localOnlyEnv = {
      ...(baseEnv as unknown as Record<string, unknown>),
      ENVIRONMENT: 'local',
      NODE_ENV: 'development',
    } as unknown as Parameters<typeof workerApp.fetch>[1];
    const resetStart = await workerApp.fetch(
      new Request('https://maze.local/api/forgot-password/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'dev1' }),
      }),
      localOnlyEnv
    );
    assert.equal(resetStart.status, 200);
    assert.equal(capturedEmails.length, 1);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('H4.3: Node server (server.ts + HouseholdStore) rejects test_dev_* auth, reset, verification, sessions, and POS sync in production without mutating KV rows, hides hint outside local/test, and succeeds in local/test', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-h4-node-'));
  const prevEnv = {
    HOUSEHOLD_DATA_DIR: process.env.HOUSEHOLD_DATA_DIR,
    MAZE_NO_LISTEN: process.env.MAZE_NO_LISTEN,
    ENVIRONMENT: process.env.ENVIRONMENT,
    NODE_ENV: process.env.NODE_ENV,
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID,
    VERCEL: process.env.VERCEL,
    DEV_ACCOUNTS_PASSWORD: process.env.DEV_ACCOUNTS_PASSWORD,
  };

  const projectId = 'maze-h4-node-test';
  const firebaseHarness = await createFirebaseJwtHarness(projectId);
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('googleapis.com/service_accounts/v1/jwk')) {
      return new Response(JSON.stringify({ keys: [firebaseHarness.jwkEntry] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
      });
    }
    return prevFetch(input, init);
  }) as typeof fetch;

  process.env.HOUSEHOLD_DATA_DIR = tmpDir;
  process.env.MAZE_NO_LISTEN = '1';
  process.env.ENVIRONMENT = 'local';
  process.env.NODE_ENV = 'development';
  process.env.FIREBASE_PROJECT_ID = projectId;
  delete process.env.VERCEL;
  process.env.DEV_ACCOUNTS_PASSWORD = LOCAL_TEST_ACCOUNT_PASSWORD;

  const { HouseholdStore, TOKEN_KEY_PREFIX, USER_RECORD_PREFIX, tokenDigest } = await import(
    '../server/storage.ts'
  );
  const serverMod = await import('../server.ts');
  const nodeApp = serverMod.default;
  const httpServer = http.createServer(nodeApp);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = httpServer.address();
  assert.ok(addr && typeof addr === 'object');
  const port = addr.port;

  try {
    const adminFbToken = await firebaseHarness.signToken({
      sub: 'fb_admin_node',
      email: 'adminnode@example.com',
      email_verified: true,
    });
    const adminRes = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/auth/firebase',
      body: { id_token: adminFbToken, web_cookie: false },
    });
    assert.equal(adminRes.status, 200);
    const adminToken = String(adminRes.json.token);
    assert.equal(adminRes.json.admin, true);

    const launchRes = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/admin/test-accounts',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { action: 'launch' },
    });
    assert.equal(launchRes.status, 200);
    assert.equal('default_password_hint' in launchRes.json, false);

    const devLogin = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/sign-in',
      body: { username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD, web_cookie: false },
    });
    assert.equal(devLogin.status, 200);
    const devToken = String(devLogin.json.token);

    // Vendor password logins are sign-in only, and server.ts has no company-login route,
    // so elevate the session directly to exercise the POS guard.
    await HouseholdStore.create().setTokenScope(devToken, 'full');

    const devPosKeyRes = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/business/pos/key',
      headers: { Authorization: `Bearer ${devToken}` },
      body: {},
    });
    assert.equal(devPosKeyRes.status, 200);
    const devPosKey = String(devPosKeyRes.json.api_key);

    const setEmailLocal = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/set-email',
      body: {
        username: 'dev1',
        password: LOCAL_TEST_ACCOUNT_PASSWORD,
        email: 'dev1-pending@test.maze.local',
      },
    });
    assert.equal(setEmailLocal.status, 200);

    const devFbToken = await firebaseHarness.signToken({
      sub: 'fb_dev1_node',
      email: 'dev1@test.maze.local',
      email_verified: true,
    });
    const devFbLocal = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/auth/firebase',
      body: { id_token: devFbToken, web_cookie: false },
    });
    assert.equal(devFbLocal.status, 200);
    assert.equal(devFbLocal.json.uid, 'test_dev_01');

    const normalFbToken = await firebaseHarness.signToken({
      sub: 'fb_normal_node',
      email: 'normalnode@example.com',
      email_verified: true,
    });
    const normalFbRes = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/auth/firebase',
      body: { id_token: normalFbToken, web_cookie: false },
    });
    assert.equal(normalFbRes.status, 200);
    const normalToken = String(normalFbRes.json.token);

    // Snapshot test_dev_01 user & token KV entries before switching to production
    const inspectStore = HouseholdStore.create();
    const userKvKey = USER_RECORD_PREFIX + 'test_dev_01';
    const tokenKvKey = TOKEN_KEY_PREFIX + tokenDigest(devToken);
    const beforeUserRaw = await inspectStore.kv.get(userKvKey);
    const beforeTokenRaw = await inspectStore.kv.get(tokenKvKey);
    assert.ok(beforeUserRaw);
    assert.ok(beforeTokenRaw);

    // --- Switch Node process to PRODUCTION with no Dev secret configured ---
    delete process.env.DEV_ACCOUNTS_PASSWORD;
    process.env.ENVIRONMENT = 'production';
    process.env.NODE_ENV = 'production';

    for (const password of [LOCAL_TEST_ACCOUNT_PASSWORD, 'wrong-password']) {
      const res = await nodeHttpRequest({
        port,
        method: 'POST',
        path: '/api/sign-in',
        body: { username: 'dev1', password, web_cookie: false },
      });
      assert.equal(res.status, 403);
      assert.equal(res.json.code, 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
    }

    const prodFb = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/auth/firebase',
      body: { id_token: devFbToken, web_cookie: false },
    });
    assert.equal(prodFb.status, 403);
    assert.equal(prodFb.json.code, 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

    for (const [endpoint, body] of [
      ['/api/set-email', { username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD, email: 'x@test.maze.local' }],
      ['/api/resend-code', { username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD }],
      ['/api/verify-email', { username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD, code: '123456' }],
      ['/api/forgot-password/start', { identifier: 'dev1' }],
      ['/api/forgot-password/start', { identifier: 'dev1@test.maze.local' }],
      ['/api/forgot-password/envelope', { identifier: 'dev1', code: '123456' }],
      ['/api/forgot-password/confirm', { identifier: 'dev1', code: '123456', new_password: 'NewPassword123!' }],
    ] as const) {
      const res = await nodeHttpRequest({
        port,
        method: 'POST',
        path: endpoint,
        body,
      });
      assert.equal(res.status, 403, `${endpoint} should reject in production`);
      assert.equal(res.json.code, 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
    }

    const prodSess = await nodeHttpRequest({
      port,
      method: 'GET',
      path: '/api/session',
      headers: { Cookie: `maze_session=${encodeURIComponent(devToken)}` },
    });
    assert.equal(prodSess.status, 403);
    assert.equal(prodSess.json.code, 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
    const setCookie = Array.isArray(prodSess.headers['set-cookie'])
      ? prodSess.headers['set-cookie'].join('; ')
      : String(prodSess.headers['set-cookie'] || '');
    assert.ok(setCookie.includes('Max-Age=0'));

    for (const [method, endpoint, body] of [
      ['GET', '/api/sessions', undefined],
      ['POST', '/api/sync', { changes: [] }],
      ['POST', '/api/change-password', { current_password: LOCAL_TEST_ACCOUNT_PASSWORD, new_password: 'NewPassword123!' }],
      ['POST', '/api/business/staff/verify-pin', { password: LOCAL_TEST_ACCOUNT_PASSWORD }],
    ] as const) {
      const res = await nodeHttpRequest({
        port,
        method,
        path: endpoint,
        headers: { Authorization: `Bearer ${devToken}` },
        ...(body ? { body } : {}),
      });
      assert.equal(res.status, 403, `${method} ${endpoint} should reject dev1 session in production`);
      assert.equal(res.json.code, 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');
    }

    const prodPos = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/business/pos/sync',
      headers: { 'x-store-key': devPosKey },
      body: { events: [{ event_id: 'e1', type: 'sale', sku_code: 'SKU1', qty: 1 }] },
    });
    assert.equal(prodPos.status, 403);
    assert.equal(prodPos.json.code, 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

    // Verify existing KV entries for test_dev_01 and its session token were NOT modified or deleted
    assert.equal(await inspectStore.kv.get(userKvKey), beforeUserRaw);
    assert.equal(await inspectStore.kv.get(tokenKvKey), beforeTokenRaw);

    // Normal user still works in production
    const normalSessProd = await nodeHttpRequest({
      port,
      method: 'GET',
      path: '/api/session',
      headers: { Authorization: `Bearer ${normalToken}` },
    });
    assert.equal(normalSessProd.status, 200);

    // --- Staging / Preview hides default_password_hint ---
    for (const envName of ['staging', 'preview'] as const) {
      process.env.ENVIRONMENT = envName;
      process.env.NODE_ENV = 'production';
      const statusRes = await nodeHttpRequest({
        port,
        method: 'GET',
        path: '/api/admin/test-accounts',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(statusRes.status, 200);
      assert.equal('default_password_hint' in statusRes.json, false);
    }

    // --- Test / Local succeeds ---
    for (const [envName, nodeEnv] of [
      ['test', 'test'],
      ['local', 'development'],
    ] as const) {
      process.env.ENVIRONMENT = envName;
      process.env.NODE_ENV = nodeEnv;
      const statusRes = await nodeHttpRequest({
        port,
        method: 'GET',
        path: '/api/admin/test-accounts',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(statusRes.status, 200);
      assert.equal('default_password_hint' in statusRes.json, false);

      const okSignIn = await nodeHttpRequest({
        port,
        method: 'POST',
        path: '/api/sign-in',
        body: { username: 'dev1', password: LOCAL_TEST_ACCOUNT_PASSWORD, web_cookie: false },
      });
      assert.equal(okSignIn.status, 200);

      const okSess = await nodeHttpRequest({
        port,
        method: 'GET',
        path: '/api/session',
        headers: { Authorization: `Bearer ${devToken}` },
      });
      assert.equal(okSess.status, 200);

      const okResetStart = await nodeHttpRequest({
        port,
        method: 'POST',
        path: '/api/forgot-password/start',
        body: { identifier: envName === 'test' ? 'dev1' : 'dev2' },
      });
      assert.equal(okResetStart.status, 200);

      const okPosSync = await nodeHttpRequest({
        port,
        method: 'POST',
        path: '/api/business/pos/sync',
        headers: { 'x-store-key': devPosKey },
        body: { events: [{ event_id: `h4_${envName}`, type: 'sale', sku_code: 'SKU1', qty: 1 }] },
      });
      assert.equal(okPosSync.status, 200);
    }
  } finally {
    globalThis.fetch = prevFetch;
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    if (prevEnv.HOUSEHOLD_DATA_DIR === undefined) delete process.env.HOUSEHOLD_DATA_DIR;
    else process.env.HOUSEHOLD_DATA_DIR = prevEnv.HOUSEHOLD_DATA_DIR;
    if (prevEnv.MAZE_NO_LISTEN === undefined) delete process.env.MAZE_NO_LISTEN;
    else process.env.MAZE_NO_LISTEN = prevEnv.MAZE_NO_LISTEN;
    if (prevEnv.ENVIRONMENT === undefined) delete process.env.ENVIRONMENT;
    else process.env.ENVIRONMENT = prevEnv.ENVIRONMENT;
    if (prevEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv.NODE_ENV;
    if (prevEnv.FIREBASE_PROJECT_ID === undefined) delete process.env.FIREBASE_PROJECT_ID;
    else process.env.FIREBASE_PROJECT_ID = prevEnv.FIREBASE_PROJECT_ID;
    if (prevEnv.VERCEL === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevEnv.VERCEL;
    if (prevEnv.DEV_ACCOUNTS_PASSWORD === undefined) delete process.env.DEV_ACCOUNTS_PASSWORD;
    else process.env.DEV_ACCOUNTS_PASSWORD = prevEnv.DEV_ACCOUNTS_PASSWORD;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
