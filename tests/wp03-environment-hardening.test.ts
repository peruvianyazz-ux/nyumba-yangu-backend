import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { HouseholdStore } from '../server/storage.ts';
import {
  assertTestAccountProvisioningAllowed,
  assertTestAccountsAllowed,
  classifyRuntimeEnvironment,
  EnvironmentConfigError,
  resolveExplicitSecretFromChain,
  SecuritySecretError,
  TestAccountsDisabledError,
} from '../src/shared/runtimeEnv.ts';
import {
  assertFrontendFirebaseAllowed,
  detectLeakedViteSecrets,
  FrontendEnvError,
  PRODUCTION_FIREBASE_PROJECT_ID,
  PRODUCTION_WORKER_URL,
  resolveFrontendRuntimeConfig,
  SUPPORTED_APP_ENVS,
  validateFrontendBuildEnv,
} from '../src/shared/frontendEnv.ts';
import viteConfig from '../vite.config.ts';
import { encryptDarajaSecrets, decryptDarajaSecrets } from '../src/shared/darajaCrypto.ts';
import { decryptCardSecrets, encryptCardSecrets } from '../src/shared/cardEcr.ts';
import { encryptEtimsCmcKey, decryptEtimsCmcKey } from '../src/shared/etimsCrypto.ts';
import { TEST_ACCOUNT_DEFAULT_PASSWORD } from '../src/shared/testAccounts.ts';
import { validateWranglerConfig } from '../scripts/check-env.ts';
import { evaluateBunAuditJson } from '../scripts/audit-deps.ts';
import { redactSecretMatch, scanTextForSecrets } from '../scripts/scan-secrets.ts';
import {
  buildWranglerSecretListCommand,
  evaluateDeployReadiness,
} from '../scripts/check-deploy-readiness.ts';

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

function seedAccount(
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
       VALUES (?, ?, ?, ?, 'wp03-test', ?, ?)`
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

// ============================================================================
// Requirement A — Environment Identity & Fail-Closed Classification
// ============================================================================

test('A: classifyRuntimeEnvironment matrix handles all valid, unset, unknown, and conflicting pairs', () => {
  assert.equal(classifyRuntimeEnvironment({}).environment, 'unset');
  assert.equal(classifyRuntimeEnvironment({}).isStrictSecrets, false);

  assert.equal(classifyRuntimeEnvironment({ NODE_ENV: 'production' }).environment, 'production');
  assert.equal(classifyRuntimeEnvironment({ NODE_ENV: 'production' }).isStrictSecrets, true);
  assert.equal(classifyRuntimeEnvironment({ NODE_ENV: 'test' }).environment, 'test');
  assert.equal(classifyRuntimeEnvironment({ NODE_ENV: 'development' }).environment, 'local');

  for (const envName of ['staging', 'preview'] as const) {
    for (const nodeEnv of [undefined, 'development', 'production']) {
      const res = classifyRuntimeEnvironment({ ENVIRONMENT: envName, NODE_ENV: nodeEnv });
      assert.equal(res.environment, envName);
      assert.equal(res.isStrictSecrets, true);
      assert.equal(res.isStagingOrPreview, true);
    }
    assert.throws(
      () => classifyRuntimeEnvironment({ ENVIRONMENT: envName, NODE_ENV: 'test' }),
      EnvironmentConfigError
    );
  }

  assert.equal(classifyRuntimeEnvironment({ ENVIRONMENT: 'production' }).environment, 'production');
  assert.equal(
    classifyRuntimeEnvironment({ ENVIRONMENT: 'production', NODE_ENV: 'production' }).environment,
    'production'
  );
  for (const badNodeEnv of ['development', 'test', 'staging']) {
    assert.throws(
      () => classifyRuntimeEnvironment({ ENVIRONMENT: 'production', NODE_ENV: badNodeEnv }),
      EnvironmentConfigError
    );
  }

  assert.equal(classifyRuntimeEnvironment({ ENVIRONMENT: 'local' }).environment, 'local');
  assert.equal(
    classifyRuntimeEnvironment({ ENVIRONMENT: 'local', NODE_ENV: 'development' }).environment,
    'local'
  );
  for (const badNodeEnv of ['production', 'test']) {
    assert.throws(
      () => classifyRuntimeEnvironment({ ENVIRONMENT: 'local', NODE_ENV: badNodeEnv }),
      EnvironmentConfigError
    );
  }

  assert.equal(classifyRuntimeEnvironment({ ENVIRONMENT: 'test' }).environment, 'test');
  assert.equal(
    classifyRuntimeEnvironment({ ENVIRONMENT: 'test', NODE_ENV: 'test' }).environment,
    'test'
  );
  for (const badNodeEnv of ['production', 'development']) {
    assert.throws(
      () => classifyRuntimeEnvironment({ ENVIRONMENT: 'test', NODE_ENV: badNodeEnv }),
      EnvironmentConfigError
    );
  }

  assert.throws(
    () => classifyRuntimeEnvironment({ ENVIRONMENT: 'qa' }),
    EnvironmentConfigError
  );
  assert.throws(
    () => classifyRuntimeEnvironment({ NODE_ENV: 'qa' }),
    EnvironmentConfigError
  );
});

// ============================================================================
// Requirement B — Wrangler Isolation
// ============================================================================

test('B: wrangler.toml preserves production config and isolates staging and preview without resource leaks', () => {
  const realWrangler = fs.readFileSync(path.join(process.cwd(), 'wrangler.toml'), 'utf8');
  assert.deepEqual(validateWranglerConfig(realWrangler), []);

  const leakedD1 = realWrangler.replace(
    '[env.staging.vars]',
    '[[env.staging.d1_databases]]\nbinding = "DB"\ndatabase_id = "05123ace-cc87-4b64-864a-cb6286bdc55b"\n[env.staging.vars]'
  );
  assert.ok(validateWranglerConfig(leakedD1).some((e) => e.includes('staging')));

  const leakedFirebase = realWrangler.replace(
    'ENVIRONMENT = "preview"',
    'ENVIRONMENT = "preview"\nFIREBASE_PROJECT_ID = "maze-nyumba-yangu"'
  );
  assert.ok(validateWranglerConfig(leakedFirebase).some((e) => e.includes('leaks production')));
});

// ============================================================================
// Requirement C — Cryptographic Secret Hardening & Critical eTIMS Exception
// ============================================================================

test('C: strict environments fail closed with 503 MISSING_SECURITY_SECRET and preserve local behavior', async () => {
  assert.equal(
    resolveExplicitSecretFromChain(
      [
        { name: 'CARD_ECR_KEK_SECRET', value: 'test-card-1' },
        { name: 'DARAJA_KEK_SECRET', value: 'test-daraja-1' },
        { name: 'ETIMS_KEK_SECRET', value: 'test-etims-1' },
      ],
      'CARD_ECR_KEK_SECRET',
      { ENVIRONMENT: 'production' }
    ),
    'test-card-1'
  );
  assert.equal(
    resolveExplicitSecretFromChain(
      [
        { name: 'CARD_ECR_KEK_SECRET', value: undefined },
        { name: 'DARAJA_KEK_SECRET', value: 'test-daraja-1' },
        { name: 'ETIMS_KEK_SECRET', value: 'test-etims-1' },
      ],
      'CARD_ECR_KEK_SECRET',
      { ENVIRONMENT: 'production' }
    ),
    'test-daraja-1'
  );
  assert.throws(
    () =>
      resolveExplicitSecretFromChain(
        [{ name: 'DARAJA_KEK_SECRET', value: '' }],
        'DARAJA_KEK_SECRET',
        { ENVIRONMENT: 'production' }
      ),
    (err: unknown) => err instanceof SecuritySecretError && err.status === 503
  );
  assert.equal(
    resolveExplicitSecretFromChain(
      [{ name: 'DARAJA_KEK_SECRET', value: '' }],
      'DARAJA_KEK_SECRET',
      { ENVIRONMENT: 'local' }
    ),
    null
  );

  // Strict crypto refuses missing KEK without generating ephemeral keys
  assert.throws(
    () =>
      encryptDarajaSecrets(
        { consumer_key: 'k', consumer_secret: 's', passkey: 'p' },
        undefined,
        { requireExplicitKek: true }
      ),
    (err: unknown) => err instanceof SecuritySecretError && err.status === 503
  );
  assert.throws(
    () =>
      encryptCardSecrets(
        { api_key: 'k', api_secret: 's' },
        undefined,
        { requireExplicitKek: true }
      ),
    (err: unknown) => err instanceof SecuritySecretError && err.status === 503
  );
  assert.throws(
    () => encryptEtimsCmcKey('cmc-secret', undefined, { requireExplicitKek: true }),
    (err: unknown) => err instanceof SecuritySecretError && err.status === 503
  );

  // Local mode preserves roundtrip encryption/decryption
  const darajaEnc = encryptDarajaSecrets(
    { consumer_key: 'ck', consumer_secret: 'cs', passkey: 'pk' },
    undefined
  );
  const darajaDec = decryptDarajaSecrets(darajaEnc, undefined);
  assert.equal(darajaDec?.consumer_key, 'ck');

  const cardEnc = encryptCardSecrets({ api_key: 'ak', api_secret: 'as' }, undefined);
  const cardDec = decryptCardSecrets(cardEnc, undefined);
  assert.equal(cardDec?.api_key, 'ak');

  const etimsEnc = encryptEtimsCmcKey('cmc', undefined);
  assert.equal(decryptEtimsCmcKey(etimsEnc, undefined), 'cmc');
});

test('C: Worker production/staging fail with 503 MISSING_SECURITY_SECRET across license, storage, and eTIMS exception', async () => {
  const { sqlite, env } = createMigratedWorkerEnv({
    ENVIRONMENT: 'production',
    NODE_ENV: 'production',
  });
  seedAccount(sqlite, { uid: 'vendor_sec_1', username: 'vendorsec1', token: 'tok_sec_1', role: 'vendor' });

  // 1) License refresh without MAZE_LICENSE_SECRET -> 503 MISSING_SECURITY_SECRET (not swallowed!)
  const licResp = await workerApp.fetch(
    new Request('https://maze.local/api/business/license/refresh', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok_sec_1' },
    }),
    env
  );
  assert.equal(licResp.status, 503);
  const licJson = (await licResp.json()) as { code?: string };
  assert.equal(licJson.code, 'MISSING_SECURITY_SECRET');

  const licV2Resp = await workerApp.fetch(
    new Request('https://maze.local/api/v2/entitlements/offline-license/refresh', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_sec_1',
        'Idempotency-Key': 'idem_lic_v2_1',
      },
    }),
    env
  );
  const extractErrCode = (body: unknown): string | undefined => {
    const rec = body as { code?: string; error?: { code?: string } | string } | null;
    if (rec?.error && typeof rec.error === 'object' && rec.error.code) return rec.error.code;
    return rec?.code;
  };

  assert.equal(licV2Resp.status, 503);
  assert.equal(extractErrCode(await licV2Resp.json()), 'MISSING_SECURITY_SECRET');

  // 2) Storage upload without R2_SIGNING_SECRET -> 503 MISSING_SECURITY_SECRET
  const storageResp = await workerApp.fetch(
    new Request('https://maze.local/api/v2/storage/documents', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_sec_1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        filename: 'receipt.txt',
        mime_type: 'text/plain',
        content_base64: Buffer.from('hello').toString('base64'),
      }),
    }),
    env
  );
  assert.equal(storageResp.status, 503);
  assert.equal(extractErrCode(await storageResp.json()), 'MISSING_SECURITY_SECRET');

  // 3) Critical eTIMS exception in worker/modules/etims/routes.ts:
  // Even when DARAJA_KEK_SECRET IS set, loadEtimsConfigForBusiness must read ONLY ETIMS_KEK_SECRET!
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
         business_id, id, branch_id, sku_code, name, category, unit,
         cost_price_minor, sell_price_minor, updated_at
       ) VALUES (?, 'sku_etims_1', 'main', 'SKU01', 'Maize Flour 2kg', 'Groceries', 'pkt', 12000, 15000, ?)`
    )
    .run('vendor_sec_1', nowIso);

  const envWithDarajaOnly = {
    ...env,
    DARAJA_KEK_SECRET: 'test_daraja_only_kek_32_bytes_ok',
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  // When encrypted CMC does NOT exist, preserve disabled/unconfigured behavior (not 503!)
  const etimsUnconfigured = await workerApp.fetch(
    new Request('https://maze.local/api/v2/etims/stock-movements', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_sec_1',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_etims_unconf_1',
      },
      body: JSON.stringify({ sku_id: 'sku_etims_1', sar_ty_cd: '02', qty: 1 }),
    }),
    envWithDarajaOnly
  );
  assert.notEqual(etimsUnconfigured.status, 503);

  // Seed encrypted cmc_key_encrypted in vendor_states.payload
  const cmcEnc = encryptEtimsCmcKey('cmc_live_secret', 'test_real_etims_kek_32_bytes_ok');
  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated)
       VALUES (?, ?, ?)`
    )
    .run(
      'vendor_sec_1',
      JSON.stringify({
        etims_config: {
          mode: 'oscu',
          tin: 'P051234567X',
          bhf_id: '00',
          cmc_key_encrypted: cmcEnc,
        },
      }),
      nowIso
    );

  // With cmc_key_encrypted present and ETIMS_KEK_SECRET missing (despite DARAJA_KEK_SECRET set) -> 503 MISSING_SECURITY_SECRET!
  const etimsMissingSecret = await workerApp.fetch(
    new Request('https://maze.local/api/v2/etims/stock-movements', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_sec_1',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem_etims_missing_1',
      },
      body: JSON.stringify({ sku_id: 'sku_etims_1', sar_ty_cd: '02', qty: 1 }),
    }),
    envWithDarajaOnly
  );
  assert.equal(etimsMissingSecret.status, 503);
  assert.equal(extractErrCode(await etimsMissingSecret.json()), 'MISSING_SECURITY_SECRET');

  // Verify no sys:* key leaked into kv_store
  const kvRows = sqlite.prepare(`SELECT k FROM kv_store WHERE k LIKE 'sys:%'`).all();
  assert.equal(kvRows.length, 0);
});

// ============================================================================
// Requirement D — Test-Account Protection
// ============================================================================

test('D: assertTestAccountsAllowed blocks admin test-account endpoints in production across Worker and HouseholdStore', async () => {
  assert.throws(
    () => assertTestAccountsAllowed({ ENVIRONMENT: 'production' }),
    (err: unknown) => err instanceof TestAccountsDisabledError && err.status === 403
  );
  assert.throws(
    () =>
      assertTestAccountProvisioningAllowed(TEST_ACCOUNT_DEFAULT_PASSWORD, {
        ENVIRONMENT: 'production',
      }),
    (err: unknown) => err instanceof TestAccountsDisabledError && err.status === 403
  );
  assert.doesNotThrow(() => assertTestAccountsAllowed({ ENVIRONMENT: 'local' }));
  assert.doesNotThrow(() => assertTestAccountsAllowed({ ENVIRONMENT: 'test' }));

  const { sqlite, env } = createMigratedWorkerEnv({
    ENVIRONMENT: 'production',
    NODE_ENV: 'production',
  });
  seedAccount(sqlite, { uid: 'admin_1', username: 'admin1', token: 'tok_admin_1', role: 'admin' });

  const getResp = await workerApp.fetch(
    new Request('https://maze.local/api/admin/test-accounts', {
      method: 'GET',
      headers: { Authorization: 'Bearer tok_admin_1' },
    }),
    env
  );
  assert.equal(getResp.status, 403);
  assert.equal(((await getResp.json()) as { code?: string }).code, 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

  const postResp = await workerApp.fetch(
    new Request('https://maze.local/api/admin/test-accounts', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok_admin_1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'provision_all' }),
    }),
    env
  );
  assert.equal(postResp.status, 403);
  assert.equal(((await postResp.json()) as { code?: string }).code, 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION');

  // HouseholdStore direct method guard under production NODE_ENV / ENVIRONMENT
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-hs-prod-'));
  const prevDataDir = process.env.HOUSEHOLD_DATA_DIR;
  const prevEnv = process.env.ENVIRONMENT;
  const prevNodeEnv = process.env.NODE_ENV;
  try {
    process.env.HOUSEHOLD_DATA_DIR = tmpDir;
    process.env.ENVIRONMENT = 'production';
    process.env.NODE_ENV = 'production';
    const store = HouseholdStore.create();
    const fakeAdmin = {
      uid: 'admin_local_1',
      username: 'adminlocal',
      username_lower: 'adminlocal',
      role: 'admin' as const,
      is_admin: true,
      auth_provider: 'password' as const,
      msg_visible: false,
      created_at: new Date().toISOString(),
    };
    await assert.rejects(
      () => store.adminGetTestAccounts(fakeAdmin as never),
      (err: unknown) => err instanceof TestAccountsDisabledError && err.status === 403
    );
    await assert.rejects(
      () => store.adminManageTestAccounts(fakeAdmin as never, 'launch'),
      (err: unknown) => err instanceof TestAccountsDisabledError && err.status === 403
    );
  } finally {
    if (prevDataDir === undefined) delete process.env.HOUSEHOLD_DATA_DIR;
    else process.env.HOUSEHOLD_DATA_DIR = prevDataDir;
    if (prevEnv === undefined) delete process.env.ENVIRONMENT;
    else process.env.ENVIRONMENT = prevEnv;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Requirement E — Frontend Build Isolation & Firebase Guard
// ============================================================================

test('E: frontend builds isolate API endpoints, reject leaked VITE_* secrets, and block prod Firebase fallback', async () => {
  const stagingNative = resolveFrontendRuntimeConfig({
    viteAppEnv: 'staging',
    isNativeShell: true,
  });
  assert.equal(stagingNative.isConfigured, false);
  assert.equal(stagingNative.apiBaseUrl, '');
  assert.equal(stagingNative.errorCode, 'MISSING_FRONTEND_API_BASE_URL');

  const stagingProdApi = resolveFrontendRuntimeConfig({
    viteAppEnv: 'staging',
    viteApiBaseUrl: PRODUCTION_WORKER_URL,
  });
  assert.equal(stagingProdApi.isConfigured, false);
  assert.equal(stagingProdApi.errorCode, 'PROD_API_IN_NON_PROD_ENV');

  const previewValid = resolveFrontendRuntimeConfig({
    viteAppEnv: 'preview',
    viteApiBaseUrl: 'https://preview.maze.example',
    isNativeShell: true,
  });
  assert.equal(previewValid.isConfigured, true);
  assert.equal(previewValid.apiBaseUrl, 'https://preview.maze.example');
  assert.equal(previewValid.allowProductionFirebase, false);

  const prodNative = resolveFrontendRuntimeConfig({
    viteAppEnv: 'production',
    isNativeShell: true,
  });
  assert.equal(prodNative.isConfigured, true);
  assert.equal(prodNative.apiBaseUrl, PRODUCTION_WORKER_URL);
  assert.equal(prodNative.allowProductionFirebase, true);

  assert.throws(
    () => assertFrontendFirebaseAllowed(PRODUCTION_FIREBASE_PROJECT_ID, previewValid),
    FrontendEnvError
  );
  assert.doesNotThrow(() =>
    assertFrontendFirebaseAllowed(PRODUCTION_FIREBASE_PROJECT_ID, prodNative)
  );

  const leaked = detectLeakedViteSecrets({
    VITE_APP_ENV: 'production',
    VITE_DARAJA_KEK_SECRET: 'nope',
    VITE_BREVO_API_KEY: 'nope',
  });
  assert.deepEqual(leaked, ['VITE_BREVO_API_KEY', 'VITE_DARAJA_KEK_SECRET']);

  const buildRes = validateFrontendBuildEnv({
    VITE_APP_ENV: 'staging',
    VITE_MAZE_LICENSE_SECRET: 'leaked',
  });
  assert.equal(buildRes.ok, false);

  // Worker /api/firebase-config blocks production project ID in staging
  const { env } = createMigratedWorkerEnv({
    ENVIRONMENT: 'staging',
    FIREBASE_PROJECT_ID: PRODUCTION_FIREBASE_PROJECT_ID,
    FIREBASE_API_KEY: 'staging_key',
    FIREBASE_AUTH_DOMAIN: 'staging.firebaseapp.com',
  });
  const fbResp = await workerApp.fetch(new Request('https://maze.local/api/firebase-config'), env);
  assert.equal(fbResp.status, 500);
});

// ============================================================================
// Requirement G — Dependency Audit Policy
// ============================================================================

test('G: evaluateBunAuditJson permits only xlsx@0.18.5 GHSA-4r6h-8v6p-xvw6 and GHSA-5pgg-2g8v-p4x9', () => {
  const allowedPayload = JSON.stringify({
    xlsx: [
      {
        id: 1108110,
        url: 'https://github.com/advisories/GHSA-4r6h-8v6p-xvw6',
        title: 'Prototype Pollution in sheetJS',
        severity: 'high',
      },
      {
        id: 1108111,
        url: 'https://github.com/advisories/GHSA-5pgg-2g8v-p4x9',
        title: 'SheetJS ReDoS',
        severity: 'high',
      },
    ],
  });
  const okRes = evaluateBunAuditJson(allowedPayload, '^0.18.5');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.allowedExceptions.length, 2);

  const extraXlsxGhsa = JSON.stringify({
    xlsx: [
      {
        id: 9999999,
        url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
        title: 'New sheetJS flaw',
        severity: 'critical',
      },
    ],
  });
  assert.equal(evaluateBunAuditJson(extraXlsxGhsa, '^0.18.5').ok, false);

  const otherPkg = JSON.stringify({
    express: [
      {
        id: 123,
        url: 'https://github.com/advisories/GHSA-xxxx-yyyy-zzzz',
        title: 'Other vulnerability',
        severity: 'high',
      },
    ],
  });
  assert.equal(evaluateBunAuditJson(otherPkg, '^0.18.5').ok, false);
});

// ============================================================================
// Requirement H — Secret Scanner & Redaction
// ============================================================================

test('H: secret scanner detects hardcoded secrets with redacted output and avoids placeholder false positives', () => {
  const sampleGh = 'ghp_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz123456';
  const samplePem = '-----BEGIN ' + 'RSA PRIVATE KEY-----';
  const findings = scanTextForSecrets(
    'src/leaked.ts',
    `const tok = "${sampleGh}";\nconst pem = "${samplePem}";\n`
  );
  assert.equal(findings.length, 2);
  for (const f of findings) {
    assert.ok(!f.redactedMatch.includes(sampleGh));
    assert.ok(!f.redactedMatch.includes(samplePem));
    assert.ok(f.redactedMatch.includes('****') || f.redactedMatch === '[REDACTED]');
  }
  assert.equal(redactSecretMatch('supersecretvalue1234'), 'supe****1234');

  const safeFindings = scanTextForSecrets(
    '.env.example',
    'DARAJA_KEK_SECRET=\nBREVO_API_KEY=\nMPESA_PASSKEY=PLACEHOLDER\n'
  );
  assert.equal(safeFindings.length, 0);
});

// ============================================================================
// Requirement J — Deployment Readiness Gate
// ============================================================================

test('J: deployment readiness fails closed on unknown targets, unprovisioned staging/preview, and unverified credentials', () => {
  const realWrangler = fs.readFileSync(path.join(process.cwd(), 'wrangler.toml'), 'utf8');

  // Unknown target fails closed
  const invalidTarget = evaluateDeployReadiness({
    target: 'qa',
    tomlText: realWrangler,
    runtimeSecretsVerified: true,
    runtimeSecretNames: [],
  });
  assert.equal(invalidTarget.ready, false);

  // Staging and preview fail closed because D1/Firebase/secrets are unprovisioned
  for (const nonProd of ['staging', 'preview'] as const) {
    const report = evaluateDeployReadiness({
      target: nonProd,
      mode: 'manual',
      tomlText: realWrangler,
      runtimeSecretsVerified: false,
      runtimeSecretNames: null,
    });
    assert.equal(report.ready, false);
    assert.equal(report.dashboardGitFallbackEligible, false);
    assert.ok(report.items.some((i) => i.name === 'D1_BINDING_DB' && i.status === 'MISSING'));
  }

  // Production with all core secrets verified & ready
  const prodReady = evaluateDeployReadiness({
    target: 'production',
    mode: 'manual',
    tomlText: realWrangler,
    runtimeSecretsVerified: true,
    runtimeSecretNames: [
      'DARAJA_KEK_SECRET',
      'CARD_ECR_KEK_SECRET',
      'ETIMS_KEK_SECRET',
      'MAZE_LICENSE_SECRET',
      'R2_SIGNING_SECRET',
    ],
  });
  assert.equal(prodReady.ready, true);

  // Manual production deploy without CLOUDFLARE_API_TOKEN -> UNVERIFIED, ready=false, not dashboard fallback
  const prodManualUnverified = evaluateDeployReadiness({
    target: 'production',
    mode: 'manual',
    tomlText: realWrangler,
    runtimeSecretsVerified: false,
    runtimeSecretNames: null,
  });
  assert.equal(prodManualUnverified.ready, false);
  assert.equal(prodManualUnverified.dashboardGitFallbackEligible, false);
  assert.ok(prodManualUnverified.items.some((i) => i.status === 'UNVERIFIED'));

  // Push-to-main production without CLOUDFLARE_API_TOKEN -> eligible for Dashboard Git Integration
  // only after production D1 migration state has been explicitly reconciled.
  const prodPushFallback = evaluateDeployReadiness({
    target: 'production',
    mode: 'push',
    tomlText: realWrangler,
    runtimeSecretsVerified: false,
    runtimeSecretNames: null,
    prodMigrationsReconciled: true,
  });
  assert.equal(prodPushFallback.ready, false);
  assert.equal(prodPushFallback.dashboardGitFallbackEligible, true);
});

test('H5: toolchain versions, pinned wrangler/capacitor, and local lockfile hygiene', () => {
  const root = process.cwd();
  assert.equal(fs.existsSync(path.join(root, '.node-version')), false);
  // Bun is the repository package manager; CI installs from this committed frozen lockfile.
  assert.equal(fs.existsSync(path.join(root, 'bun.lock')), true);

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    packageManager?: string;
    engines?: Record<string, string>;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.equal(pkg.packageManager, 'bun@1.4.5');
  assert.equal(pkg.engines?.node, '>=22.0.0');
  assert.equal(pkg.devDependencies?.wrangler, '4.173.1');
  assert.equal(pkg.dependencies?.firebase, '^13.5.0');

  for (const [name, script] of Object.entries(pkg.scripts || {})) {
    assert.equal(
      script.includes('npx --yes wrangler@4'),
      false,
      `package.json script "${name}" must not invoke npx --yes wrangler@4`
    );
  }

  for (const target of ['production', 'staging', 'preview'] as const) {
    const cmd = buildWranglerSecretListCommand(target);
    assert.equal(cmd.command, 'npx');
    assert.ok(cmd.args.includes('--no-install'));
    assert.ok(cmd.args.includes('wrangler'));
    assert.equal(cmd.args.includes('--yes'), false);
    assert.equal(cmd.args.includes('wrangler@4'), false);
    if (target === 'production') {
      assert.equal(cmd.args.includes('--env'), false);
    } else {
      assert.ok(cmd.args.includes('--env'));
      assert.ok(cmd.args.includes(target));
    }
  }

  const workflowDir = path.join(root, '.github', 'workflows');
  for (const file of fs.readdirSync(workflowDir)) {
    if (!file.endsWith('.yml')) continue;
    const text = fs.readFileSync(path.join(workflowDir, file), 'utf8');
    assert.equal(text.includes('npx --yes wrangler@4'), false, `${file} must not use npx --yes wrangler@4`);
  }

  const buildApps = fs.readFileSync(path.join(workflowDir, 'build-apps.yml'), 'utf8');
  for (const pinned of [
    '@capacitor/core@8.7.1',
    '@capacitor/cli@8.7.1',
    '@capacitor/android@8.7.1',
    '@capacitor/geolocation@8.2.6',
  ]) {
    assert.ok(buildApps.includes(pinned), `build-apps.yml must pin ${pinned}`);
  }

  const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.ok(gitignore.split(/\r?\n/).some((line) => line.trim() === '.wrangler/'));
});

test('H6: vite build validates VITE_APP_ENV, defaults unset local builds, and rejects missing/invalid strict builds', () => {
  const prevViteAppEnv = process.env.VITE_APP_ENV;
  const prevMazeAppEnv = process.env.MAZE_APP_ENV;
  const prevViteApiBaseUrl = process.env.VITE_API_BASE_URL;
  const prevRequireExplicit = process.env.REQUIRE_EXPLICIT_APP_ENV;

  const restoreEnv = () => {
    if (prevViteAppEnv === undefined) delete process.env.VITE_APP_ENV;
    else process.env.VITE_APP_ENV = prevViteAppEnv;
    if (prevMazeAppEnv === undefined) delete process.env.MAZE_APP_ENV;
    else process.env.MAZE_APP_ENV = prevMazeAppEnv;
    if (prevViteApiBaseUrl === undefined) delete process.env.VITE_API_BASE_URL;
    else process.env.VITE_API_BASE_URL = prevViteApiBaseUrl;
    if (prevRequireExplicit === undefined) delete process.env.REQUIRE_EXPLICIT_APP_ENV;
    else process.env.REQUIRE_EXPLICIT_APP_ENV = prevRequireExplicit;
  };

  try {
    delete process.env.VITE_APP_ENV;
    delete process.env.MAZE_APP_ENV;
    delete process.env.VITE_API_BASE_URL;
    delete process.env.REQUIRE_EXPLICIT_APP_ENV;

    // Unset VITE_APP_ENV safely defaults to local for default builds
    assert.doesNotThrow(() => viteConfig({ command: 'build', mode: 'production' }));

    // Strict mode (REQUIRE_EXPLICIT_APP_ENV=1) rejects missing VITE_APP_ENV
    process.env.REQUIRE_EXPLICIT_APP_ENV = '1';
    assert.throws(
      () => viteConfig({ command: 'build', mode: 'production' }),
      /MISSING_FRONTEND_APP_ENV[\s\S]*VITE_APP_ENV/
    );

    // MAZE_APP_ENV alone does not populate import.meta.env.VITE_APP_ENV, so strict build still fails
    process.env.MAZE_APP_ENV = 'production';
    assert.throws(
      () => viteConfig({ command: 'build', mode: 'production' }),
      /MISSING_FRONTEND_APP_ENV/
    );
    delete process.env.MAZE_APP_ENV;
    delete process.env.REQUIRE_EXPLICIT_APP_ENV;

    // Whitespace VITE_APP_ENV always fails vite build
    process.env.VITE_APP_ENV = '   ';
    assert.throws(
      () => viteConfig({ command: 'build', mode: 'production' }),
      /MISSING_FRONTEND_APP_ENV/
    );
    delete process.env.VITE_APP_ENV;

    // Unsupported VITE_APP_ENV always fails clearly
    process.env.VITE_APP_ENV = 'qa';
    assert.throws(
      () => viteConfig({ command: 'build', mode: 'production' }),
      /INVALID_FRONTEND_APP_ENV/
    );
    delete process.env.VITE_APP_ENV;

    // Dev (serve) and test modes remain unchanged when VITE_APP_ENV is missing
    assert.doesNotThrow(() => viteConfig({ command: 'serve', mode: 'development' }));
    assert.doesNotThrow(() => viteConfig({ command: 'serve', mode: 'test' }));
    assert.doesNotThrow(() => viteConfig({ command: 'build', mode: 'test' }));

    // Every valid VITE_APP_ENV value succeeds for vite build
    for (const validEnv of SUPPORTED_APP_ENVS) {
      process.env.VITE_APP_ENV = validEnv;
      assert.doesNotThrow(
        () => viteConfig({ command: 'build', mode: 'production' }),
        `Expected vite build config to succeed for VITE_APP_ENV=${validEnv}`
      );
    }
  } finally {
    restoreEnv();
  }

  // Real CLI `vite build` fails without VITE_APP_ENV when REQUIRE_EXPLICIT_APP_ENV=1
  const cliEnv: NodeJS.ProcessEnv = { ...process.env, REQUIRE_EXPLICIT_APP_ENV: '1' };
  delete cliEnv.VITE_APP_ENV;
  delete cliEnv.MAZE_APP_ENV;
  const cliRes = spawnSync(
    process.execPath,
    [path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js'), 'build'],
    { encoding: 'utf8', env: cliEnv }
  );
  assert.notEqual(cliRes.status, 0);
  const combinedOutput = `${cliRes.stdout || ''}\n${cliRes.stderr || ''}`;
  assert.match(combinedOutput, /MISSING_FRONTEND_APP_ENV/);
  assert.match(combinedOutput, /VITE_APP_ENV/);

  // Every build wrapper script and CI/packaging workflow sets VITE_APP_ENV
  const root = process.cwd();
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  assert.equal(pkg.scripts?.build, 'vite build');
  for (const scriptName of ['cf:build', 'cf:dry-run', 'cf:deploy'] as const) {
    const script = pkg.scripts?.[scriptName] || '';
    assert.ok(
      script.includes('VITE_APP_ENV='),
      `package.json script "${scriptName}" must set VITE_APP_ENV before running build`
    );
  }

  const workflowDir = path.join(root, '.github', 'workflows');
  for (const wf of [
    'stabilisation-validation.yml',
    'deploy-cloudflare.yml',
    'build-apps.yml',
  ]) {
    const text = fs.readFileSync(path.join(workflowDir, wf), 'utf8');
    assert.ok(text.includes('VITE_APP_ENV:'), `${wf} must set VITE_APP_ENV for build steps`);
  }
});

