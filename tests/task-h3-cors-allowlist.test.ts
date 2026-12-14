import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp, { isAllowedCorsOrigin } from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

const NATIVE_ORIGINS = [
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'maze://app',
] as const;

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

function assertNoCorsHeaders(headers: Headers | http.IncomingHttpHeaders): void {
  if (headers instanceof Headers) {
    assert.equal(headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(headers.get('Access-Control-Allow-Credentials'), null);
    assert.equal(headers.get('Access-Control-Allow-Methods'), null);
    assert.equal(headers.get('Access-Control-Allow-Headers'), null);
  } else {
    assert.equal(headers['access-control-allow-origin'], undefined);
    assert.equal(headers['access-control-allow-credentials'], undefined);
    assert.equal(headers['access-control-allow-methods'], undefined);
    assert.equal(headers['access-control-allow-headers'], undefined);
  }
}

function assertAllowedCorsHeaders(
  headers: Headers | http.IncomingHttpHeaders,
  expectedOrigin: string
): void {
  if (headers instanceof Headers) {
    assert.equal(headers.get('Access-Control-Allow-Origin'), expectedOrigin);
    assert.equal(headers.get('Access-Control-Allow-Credentials'), 'true');
    assert.equal(headers.get('Vary'), 'Origin');
  } else {
    assert.equal(headers['access-control-allow-origin'], expectedOrigin);
    assert.equal(headers['access-control-allow-credentials'], 'true');
    assert.equal(headers['vary'], 'Origin');
  }
}

async function nodeHttpRequest(opts: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: opts.port,
        method: opts.method || 'GET',
        path: opts.path,
        headers: opts.headers || {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}

test('H3.1: Worker rejects unknown https origins, null, wildcards, and localhost in production while allowing native, own, configured, and non-prod localhost origins', async () => {
  const { env: nonProdEnv } = createWorkerEnv({
    ENVIRONMENT: 'local',
    ALLOWED_ORIGINS: 'https://portal.example, https://shop.example/',
  });
  const { env: prodEnv } = createWorkerEnv({
    ENVIRONMENT: 'production',
    ALLOWED_ORIGINS: 'https://portal.example,https://shop.example',
  });
  const { env: wildcardEnv } = createWorkerEnv({
    ENVIRONMENT: 'production',
    ALLOWED_ORIGINS: '*',
  });

  // Unknown https origins get NO CORS headers on GET and OPTIONS (non-prod & prod)
  for (const unknownOrigin of [
    'https://attacker.example',
    'https://portal.example.attacker.org',
    'https://localhost.attacker.example',
    'http://portal.example',
    'https://portal.example:8443',
    'null',
    '*',
  ]) {
    for (const method of ['GET', 'OPTIONS'] as const) {
      const resNonProd = await workerApp.fetch(
        new Request('https://worker.example/api/ping', {
          method,
          headers: { Origin: unknownOrigin },
        }),
        nonProdEnv
      );
      assert.equal(resNonProd.status, method === 'OPTIONS' ? 204 : 200);
      assertNoCorsHeaders(resNonProd.headers);

      const resProd = await workerApp.fetch(
        new Request('https://worker.example/api/ping', {
          method,
          headers: { Origin: unknownOrigin },
        }),
        prodEnv
      );
      assert.equal(resProd.status, method === 'OPTIONS' ? 204 : 200);
      assertNoCorsHeaders(resProd.headers);
    }
  }

  // Wildcard ALLOWED_ORIGINS='*' must never allow arbitrary origins
  const wildcardRes = await workerApp.fetch(
    new Request('https://worker.example/api/ping', {
      method: 'GET',
      headers: { Origin: 'https://random.example' },
    }),
    wildcardEnv
  );
  assert.equal(wildcardRes.status, 200);
  assertNoCorsHeaders(wildcardRes.headers);

  // All listed native-shell origins work in production and non-production
  for (const nativeOrigin of NATIVE_ORIGINS) {
    const res = await workerApp.fetch(
      new Request('https://worker.example/api/ping', {
        method: 'OPTIONS',
        headers: { Origin: nativeOrigin },
      }),
      prodEnv
    );
    assert.equal(res.status, 204);
    assertAllowedCorsHeaders(res.headers, nativeOrigin);
  }

  // Request's own origin works in production
  const ownOriginRes = await workerApp.fetch(
    new Request('https://worker.example/api/ping', {
      method: 'GET',
      headers: { Origin: 'https://worker.example' },
    }),
    prodEnv
  );
  assert.equal(ownOriginRes.status, 200);
  assertAllowedCorsHeaders(ownOriginRes.headers, 'https://worker.example');

  // Configured ALLOWED_ORIGINS work in production (trailing slash normalized)
  for (const configuredOrigin of ['https://portal.example', 'https://shop.example']) {
    const res = await workerApp.fetch(
      new Request('https://worker.example/api/ping', {
        method: 'GET',
        headers: { Origin: configuredOrigin },
      }),
      prodEnv
    );
    assert.equal(res.status, 200);
    assertAllowedCorsHeaders(res.headers, configuredOrigin);
  }

  // Localhost dev origins work outside production, but are rejected in production
  for (const localOrigin of [
    'http://localhost:5173',
    'http://127.0.0.1:3000',
    'https://localhost:8443',
    'http://[::1]:3000',
  ]) {
    const resLocal = await workerApp.fetch(
      new Request('https://worker.example/api/ping', {
        method: 'GET',
        headers: { Origin: localOrigin },
      }),
      nonProdEnv
    );
    assert.equal(resLocal.status, 200);
    assertAllowedCorsHeaders(resLocal.headers, localOrigin);

    const resProd = await workerApp.fetch(
      new Request('https://worker.example/api/ping', {
        method: 'GET',
        headers: { Origin: localOrigin },
      }),
      prodEnv
    );
    assert.equal(resProd.status, 200);
    assertNoCorsHeaders(resProd.headers);
  }

  // Direct unit check on isAllowedCorsOrigin
  assert.equal(
    isAllowedCorsOrigin(
      'https://unknown.example',
      new Request('https://worker.example/api/ping'),
      prodEnv
    ),
    false
  );
  assert.equal(
    isAllowedCorsOrigin(
      'https://portal.example',
      new Request('https://worker.example/api/ping'),
      prodEnv
    ),
    true
  );
});

test('H3.2: Worker preserves SameSite cookie and CSRF check', async () => {
  const { env } = createWorkerEnv({
    ENVIRONMENT: 'production',
    ALLOWED_ORIGINS: 'https://portal.example',
  });

  // Cross-site cookie-authenticated POST without X-Requested-With or matching Origin -> 403 CSRF
  const csrfBlocked = await workerApp.fetch(
    new Request('https://worker.example/api/sign-out', {
      method: 'POST',
      headers: {
        Origin: 'https://portal.example',
        Host: 'worker.example',
        Cookie: 'maze_session=dummy_cookie_token',
      },
    }),
    env
  );
  assert.equal(csrfBlocked.status, 403);

  // Same-origin HTTPS sign-out preserves SameSite=Lax; Secure cookie clearing
  const sameOriginSignOut = await workerApp.fetch(
    new Request('https://worker.example/api/sign-out', {
      method: 'POST',
      headers: {
        Origin: 'https://worker.example',
        Host: 'worker.example',
        Cookie: 'maze_session=dummy_cookie_token',
      },
    }),
    env
  );
  assert.equal(sameOriginSignOut.status, 200);
  const setCookie = sameOriginSignOut.headers.get('Set-Cookie') || '';
  assert.ok(setCookie.includes('SameSite=Lax'), `Expected SameSite=Lax in Set-Cookie, got: ${setCookie}`);
  assert.ok(setCookie.includes('Secure'), `Expected Secure in Set-Cookie, got: ${setCookie}`);
});

test('H3.3: Node server (server.ts) rejects unknown https origins, enforces localhost-only-outside-production, allows native/own/ALLOWED_ORIGINS, and preserves SameSite cookie + CSRF check', async () => {
  const prevEnv = {
    MAZE_NO_LISTEN: process.env.MAZE_NO_LISTEN,
    ENVIRONMENT: process.env.ENVIRONMENT,
    NODE_ENV: process.env.NODE_ENV,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
  };

  process.env.MAZE_NO_LISTEN = '1';
  const serverMod = await import('../server.ts');
  const nodeApp = serverMod.default;
  const isAllowedNodeCorsOrigin = serverMod.isAllowedNodeCorsOrigin;

  const httpServer = http.createServer(nodeApp);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = httpServer.address();
  assert.ok(addr && typeof addr === 'object');
  const port = addr.port;

  try {
    // 1. Outside production: localhost allowed, configured ALLOWED_ORIGINS allowed, unknown https blocked
    process.env.ENVIRONMENT = 'local';
    delete process.env.NODE_ENV;
    process.env.ALLOWED_ORIGINS = 'https://portal.example, https://shop.example/';

    for (const unknownOrigin of [
      'https://attacker.example',
      'https://portal.example.attacker.org',
      'http://portal.example',
      'null',
      '*',
    ]) {
      for (const method of ['GET', 'OPTIONS'] as const) {
        const res = await nodeHttpRequest({
          port,
          method,
          path: '/api/ping',
          headers: {
            Host: 'api.example.internal',
            'X-Forwarded-Proto': 'https',
            Origin: unknownOrigin,
          },
        });
        assert.equal(res.status, method === 'OPTIONS' ? 204 : 200);
        assertNoCorsHeaders(res.headers);
      }
    }

    for (const localOrigin of ['http://localhost:5173', 'http://127.0.0.1:3000', 'https://localhost:8443']) {
      const res = await nodeHttpRequest({
        port,
        method: 'GET',
        path: '/api/ping',
        headers: {
          Host: 'api.example.internal',
          'X-Forwarded-Proto': 'https',
          Origin: localOrigin,
        },
      });
      assert.equal(res.status, 200);
      assertAllowedCorsHeaders(res.headers, localOrigin);
    }

    // 2. Production: native, request's own origin, and ALLOWED_ORIGINS work; unknown https & non-native localhost blocked
    process.env.ENVIRONMENT = 'production';
    process.env.NODE_ENV = 'production';
    process.env.ALLOWED_ORIGINS = 'https://portal.example,https://shop.example';

    for (const nativeOrigin of NATIVE_ORIGINS) {
      const res = await nodeHttpRequest({
        port,
        method: 'OPTIONS',
        path: '/api/ping',
        headers: {
          Host: 'backend.example',
          'X-Forwarded-Proto': 'https',
          Origin: nativeOrigin,
        },
      });
      assert.equal(res.status, 204);
      assertAllowedCorsHeaders(res.headers, nativeOrigin);
    }

    // Request's own origin (https via X-Forwarded-Proto + Host)
    const ownHttpsRes = await nodeHttpRequest({
      port,
      method: 'GET',
      path: '/api/ping',
      headers: {
        Host: 'backend.example',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://backend.example',
      },
    });
    assert.equal(ownHttpsRes.status, 200);
    assertAllowedCorsHeaders(ownHttpsRes.headers, 'https://backend.example');

    // Configured ALLOWED_ORIGINS
    for (const configuredOrigin of ['https://portal.example', 'https://shop.example']) {
      const res = await nodeHttpRequest({
        port,
        method: 'GET',
        path: '/api/ping',
        headers: {
          Host: 'backend.example',
          'X-Forwarded-Proto': 'https',
          Origin: configuredOrigin,
        },
      });
      assert.equal(res.status, 200);
      assertAllowedCorsHeaders(res.headers, configuredOrigin);
    }

    // Localhost dev origins rejected in production when not matching request's own origin
    for (const localOrigin of ['http://localhost:5173', 'http://127.0.0.1:3000', 'https://localhost:8443']) {
      const res = await nodeHttpRequest({
        port,
        method: 'GET',
        path: '/api/ping',
        headers: {
          Host: 'backend.example',
          'X-Forwarded-Proto': 'https',
          Origin: localOrigin,
        },
      });
      assert.equal(res.status, 200);
      assertNoCorsHeaders(res.headers);
    }

    // Wildcard ALLOWED_ORIGINS='*' must not permit unknown origins
    process.env.ALLOWED_ORIGINS = '*';
    const wildcardRes = await nodeHttpRequest({
      port,
      method: 'GET',
      path: '/api/ping',
      headers: {
        Host: 'backend.example',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://random.example',
      },
    });
    assert.equal(wildcardRes.status, 200);
    assertNoCorsHeaders(wildcardRes.headers);

    // Direct function check on isAllowedNodeCorsOrigin
    assert.equal(
      isAllowedNodeCorsOrigin('https://unknown.example', undefined, {
        ENVIRONMENT: 'production',
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://portal.example',
      }),
      false
    );
    assert.equal(
      isAllowedNodeCorsOrigin('https://portal.example', undefined, {
        ENVIRONMENT: 'production',
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://portal.example',
      }),
      true
    );

    // 3. SameSite cookie + CSRF check preserved on server.ts
    process.env.ALLOWED_ORIGINS = 'https://portal.example';
    const csrfBlocked = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/sign-out',
      headers: {
        Host: 'backend.example',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://portal.example',
        Cookie: 'maze_session=dummy_cookie_token',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(csrfBlocked.status, 403);

    const sameOriginSignOut = await nodeHttpRequest({
      port,
      method: 'POST',
      path: '/api/sign-out',
      headers: {
        Host: 'backend.example',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://backend.example',
        Cookie: 'maze_session=dummy_cookie_token',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(sameOriginSignOut.status, 200);
    const setCookieHeader = sameOriginSignOut.headers['set-cookie'];
    const setCookieJoined = Array.isArray(setCookieHeader)
      ? setCookieHeader.join('; ')
      : String(setCookieHeader || '');
    assert.ok(
      setCookieJoined.includes('SameSite=None'),
      `Expected SameSite=None on HTTPS server.ts cookie, got: ${setCookieJoined}`
    );
    assert.ok(setCookieJoined.includes('Secure'), `Expected Secure in Set-Cookie, got: ${setCookieJoined}`);
  } finally {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    for (const key of ['MAZE_NO_LISTEN', 'ENVIRONMENT', 'NODE_ENV', 'ALLOWED_ORIGINS'] as const) {
      if (prevEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prevEnv[key];
      }
    }
  }
});
