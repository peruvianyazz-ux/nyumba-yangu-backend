import { createClient, type Client, type InStatement, type TransactionMode } from '@libsql/client';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkTursoIsolationAndBoundaries } from '../scripts/check-env.ts';
import { EnvironmentConfigError } from '../src/shared/runtimeEnv.ts';
import type { Env } from '../worker/index.ts';
import {
  createTestD1Database,
  createTursoD1Adapter,
  createTursoMemoryD1Adapter,
  MAX_D1_BATCH_STATEMENTS,
  MAX_D1_BOUND_PARAMS,
  PROD_D1_DATABASE_ID,
  resolveTestDbProvider,
  TestDbConfigError,
  TursoD1Adapter,
  TursoD1ValidationError,
  validateTursoTestConfig,
} from './helpers/testDb.ts';

test('TursoD1Adapter satisfies Worker Env.DB interface and supports prepare/bind/first/all/run', async () => {
  const events: string[] = [];
  const adapter = createTursoMemoryD1Adapter({
    onQuery: (e) => events.push(`${e.via}:${e.sql}`),
  });
  try {
    // Compile-time check that TursoD1Adapter satisfies Worker Env['DB']
    const workerDb: Env['DB'] = adapter;
    assert.ok(workerDb);

    const execRes = await adapter.exec(`
      CREATE TABLE items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        code TEXT NOT NULL UNIQUE,
        qty INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        payload BLOB
      );
    `);
    assert.equal(execRes.count, 1);
    assert.ok(execRes.duration >= 0);

    const blob = new Uint8Array([10, 20, 30, 40]);
    const insertStmt = adapter.prepare(
      'INSERT INTO items (code, qty, note, payload) VALUES (?, ?, ?, ?)'
    );
    // Reusing the same prepared statement with independent .bind() calls must not mutate prior bindings.
    const stmtA = insertStmt.bind('SKU-A', 0, '', blob);
    const stmtB = insertStmt.bind('SKU-B', 5, null, blob.buffer);

    const resA = await stmtA.run();
    assert.equal(resA.success, true);
    assert.equal(resA.meta.changes, 1);
    assert.equal(resA.meta.last_row_id, 1);
    assert.equal(resA.meta.rows_written, 1);
    assert.ok(resA.meta.duration >= 0);

    const resB = await stmtB.run();
    assert.equal(resB.success, true);
    assert.equal(resB.meta.changes, 1);
    assert.equal(resB.meta.last_row_id, 2);

    const firstRow = await adapter
      .prepare('SELECT id, code, qty, note, payload FROM items WHERE code = ?')
      .bind('SKU-A')
      .first<{ id: number; code: string; qty: number; note: string; payload: ArrayBuffer }>();
    assert.ok(firstRow);
    assert.equal(Object.getPrototypeOf(firstRow), Object.prototype);
    assert.equal('length' in firstRow, false);
    assert.equal(firstRow.id, 1);
    assert.equal(firstRow.code, 'SKU-A');
    assert.equal(firstRow.qty, 0);
    assert.equal(firstRow.note, '');
    assert.deepEqual(Array.from(new Uint8Array(firstRow.payload)), [10, 20, 30, 40]);

    // first(colName) preserves falsy numeric/string values (0, '') and returns null when absent
    assert.equal(
      await adapter.prepare('SELECT qty FROM items WHERE code = ?').bind('SKU-A').first<number>('qty'),
      0
    );
    assert.equal(
      await adapter.prepare('SELECT note FROM items WHERE code = ?').bind('SKU-A').first<string>('note'),
      ''
    );
    assert.equal(
      await adapter.prepare('SELECT note FROM items WHERE code = ?').bind('SKU-B').first<string>('note'),
      null
    );
    assert.equal(
      await adapter.prepare('SELECT id FROM items WHERE code = ?').bind('MISSING').first(),
      null
    );

    const allRes = await adapter
      .prepare('SELECT id, code, qty FROM items ORDER BY id ASC')
      .all<{ id: number; code: string; qty: number }>();
    assert.equal(allRes.success, true);
    assert.equal(allRes.results.length, 2);
    assert.deepEqual(
      allRes.results.map((r) => r.code),
      ['SKU-A', 'SKU-B']
    );
    assert.equal(allRes.meta.rows_read, 2);
    assert.equal(allRes.meta.rows_written, 0);
    assert.ok(events.length >= 6);
  } finally {
    adapter.close();
  }
});

test('TursoD1Adapter normalizes bigint columns when intMode is bigint', async () => {
  const client = createClient({ url: ':memory:', intMode: 'bigint' });
  const adapter = createTursoD1Adapter(client, { ownsClient: true });
  try {
    const row = await adapter
      .prepare('SELECT 42 AS answer, 9007199254740991 AS max_safe')
      .first<{ answer: number; max_safe: number }>();
    assert.deepEqual(row, { answer: 42, max_safe: 9007199254740991 });
    assert.equal(typeof row?.answer, 'number');
  } finally {
    adapter.close();
  }
});

test('TursoD1Adapter handles RETURNING in first/all/run/batch with accurate D1 meta', async () => {
  const adapter = createTursoMemoryD1Adapter();
  try {
    await adapter.exec(`
      CREATE TABLE ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ref TEXT NOT NULL UNIQUE,
        amount_minor INTEGER NOT NULL
      );
    `);

    const insRet = await adapter
      .prepare('INSERT INTO ledger (ref, amount_minor) VALUES (?, ?) RETURNING id, ref, amount_minor')
      .bind('JRN-1', 15000)
      .first<{ id: number; ref: string; amount_minor: number }>();
    assert.deepEqual(insRet, { id: 1, ref: 'JRN-1', amount_minor: 15000 });

    const updRet = await adapter
      .prepare('UPDATE ledger SET amount_minor = amount_minor + ? WHERE ref = ? RETURNING id, amount_minor')
      .bind(500, 'JRN-1')
      .all<{ id: number; amount_minor: number }>();
    assert.equal(updRet.success, true);
    assert.deepEqual(updRet.results, [{ id: 1, amount_minor: 15500 }]);
    assert.equal(updRet.meta.changes, 1);
    assert.equal(updRet.meta.rows_written, 1);
    assert.equal(updRet.meta.rows_read, 1);

    const runRet = await adapter
      .prepare('INSERT INTO ledger (ref, amount_minor) VALUES (?, ?) RETURNING id, ref')
      .bind('JRN-2', 2000)
      .run();
    assert.equal(runRet.success, true);
    assert.deepEqual(runRet.results, [{ id: 2, ref: 'JRN-2' }]);
    assert.equal(runRet.meta.changes, 1);
    assert.equal(runRet.meta.rows_written, 1);

    const batchRes = await adapter.batch<{ id: number; ref: string; amount_minor?: number }>([
      adapter
        .prepare('INSERT INTO ledger (ref, amount_minor) VALUES (?, ?) RETURNING id, ref, amount_minor')
        .bind('JRN-3', 3000),
      adapter
        .prepare('DELETE FROM ledger WHERE ref = ? RETURNING id, ref')
        .bind('JRN-2'),
      adapter.prepare('SELECT id, ref FROM ledger ORDER BY id ASC'),
    ]);

    assert.equal(batchRes.length, 3);
    assert.deepEqual(batchRes[0].results, [{ id: 3, ref: 'JRN-3', amount_minor: 3000 }]);
    assert.equal(batchRes[0].meta.changes, 1);
    assert.deepEqual(batchRes[1].results, [{ id: 2, ref: 'JRN-2' }]);
    assert.equal(batchRes[1].meta.changes, 1);
    assert.deepEqual(batchRes[2].results, [
      { id: 1, ref: 'JRN-1' },
      { id: 3, ref: 'JRN-3' },
    ]);
    assert.equal(batchRes[2].meta.rows_written, 0);
    assert.equal(batchRes[2].meta.rows_read, 2);
  } finally {
    adapter.close();
  }
});

test('TursoD1Adapter executes batch() with atomic write mode and rolls back completely on partial failure', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-turso-batch-'));
  const dbPath = path.join(tmpDir, 'atomic.db');
  const rawClient = createClient({ url: `file:${dbPath}` });
  const recordedBatchModes: Array<TransactionMode | undefined> = [];

  const spyClient: Client = {
    protocol: rawClient.protocol,
    get closed() {
      return rawClient.closed;
    },
    execute: ((stmt: InStatement | string, args?: unknown) =>
      typeof stmt === 'string'
        ? rawClient.execute(stmt, args as never)
        : rawClient.execute(stmt)) as Client['execute'],
    batch: async (stmts, mode) => {
      recordedBatchModes.push(mode);
      return rawClient.batch(stmts, mode);
    },
    migrate: (stmts) => rawClient.migrate(stmts),
    transaction: (mode?: TransactionMode) => rawClient.transaction(mode),
    executeMultiple: (sql) => rawClient.executeMultiple(sql),
    sync: () => rawClient.sync(),
    close: () => rawClient.close(),
    reconnect: () => rawClient.reconnect(),
  };

  const adapter = createTursoD1Adapter(spyClient, { ownsClient: true });
  try {
    await adapter.exec(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        balance_minor INTEGER NOT NULL CHECK (balance_minor >= 0)
      );
      INSERT INTO accounts (id, balance_minor) VALUES ('cash', 10000);
      INSERT INTO accounts (id, balance_minor) VALUES ('sales', 0);
    `);

    // Empty batch short-circuits cleanly without error or DB write.
    assert.deepEqual(await adapter.batch([]), []);

    // Valid atomic batch commits both statements using explicit "write" mode.
    const commitRes = await adapter.batch([
      adapter.prepare('UPDATE accounts SET balance_minor = balance_minor - ? WHERE id = ?').bind(2500, 'cash'),
      adapter.prepare('UPDATE accounts SET balance_minor = balance_minor + ? WHERE id = ?').bind(2500, 'sales'),
    ]);
    assert.equal(commitRes.length, 2);
    assert.deepEqual(recordedBatchModes, ['write']);

    // Failing batch (2nd statement violates CHECK constraint) must roll back 1st statement!
    await assert.rejects(() =>
      adapter.batch([
        adapter.prepare('UPDATE accounts SET balance_minor = balance_minor + ? WHERE id = ?').bind(99999, 'sales'),
        adapter.prepare('UPDATE accounts SET balance_minor = balance_minor - ? WHERE id = ?').bind(50000, 'cash'),
      ])
    );

    assert.deepEqual(recordedBatchModes, ['write', 'write']);

    // Verify zero partial mutation leaked after rollback.
    const rows = await adapter
      .prepare('SELECT id, balance_minor FROM accounts ORDER BY id ASC')
      .all<{ id: string; balance_minor: number }>();
    assert.deepEqual(rows.results, [
      { id: 'cash', balance_minor: 7500 },
      { id: 'sales', balance_minor: 2500 },
    ]);
  } finally {
    adapter.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TursoD1Adapter maintains failure isolation across SQL errors, constraint failures, and client faults', async () => {
  const realClient = createClient({ url: ':memory:' });
  let failNextExecute = false;

  const flakyClient: Client = {
    protocol: realClient.protocol,
    get closed() {
      return realClient.closed;
    },
    execute: (async (stmt: InStatement | string, args?: unknown) => {
      if (failNextExecute) {
        failNextExecute = false;
        throw new Error('Simulated transient Hrana transport timeout');
      }
      return typeof stmt === 'string'
        ? realClient.execute(stmt, args as never)
        : realClient.execute(stmt);
    }) as Client['execute'],
    batch: (stmts, mode) => realClient.batch(stmts, mode),
    migrate: (stmts) => realClient.migrate(stmts),
    transaction: (mode?: TransactionMode) => realClient.transaction(mode),
    executeMultiple: (sql) => realClient.executeMultiple(sql),
    sync: () => realClient.sync(),
    close: () => realClient.close(),
    reconnect: () => realClient.reconnect(),
  };

  const adapter = createTursoD1Adapter(flakyClient, { ownsClient: true });
  try {
    await adapter.exec('CREATE TABLE t (id TEXT PRIMARY KEY, val INTEGER NOT NULL);');
    await adapter.prepare('INSERT INTO t (id, val) VALUES (?, ?)').bind('k1', 10).run();

    // 1) Constraint failure in run()
    await assert.rejects(() =>
      adapter.prepare('INSERT INTO t (id, val) VALUES (?, ?)').bind('k1', 20).run()
    );

    // 2) Syntax failure in first() / all()
    await assert.rejects(() => adapter.prepare('SELECT * FROM nonexistent_table').first());
    await assert.rejects(() => adapter.prepare('SELECT * FROM nonexistent_table').all());

    // 3) Transient client transport failure
    failNextExecute = true;
    await assert.rejects(
      () => adapter.prepare('SELECT val FROM t WHERE id = ?').bind('k1').first(),
      /Simulated transient Hrana transport timeout/
    );

    // 4) Subsequent read & batch write succeed cleanly with intact state (no wedged transaction).
    const recovered = await adapter
      .prepare('SELECT val FROM t WHERE id = ?')
      .bind('k1')
      .first<{ val: number }>();
    assert.deepEqual(recovered, { val: 10 });

    await adapter.batch([
      adapter.prepare('INSERT INTO t (id, val) VALUES (?, ?)').bind('k2', 30),
    ]);
    assert.equal(
      await adapter.prepare('SELECT COUNT(*) AS cnt FROM t').first<number>('cnt'),
      2
    );

    const telemetry = adapter.getTelemetry();
    assert.equal(telemetry.failedOperations, 4);
    assert.equal(telemetry.batchesExecuted, 1);
  } finally {
    adapter.close();
  }
});

test('TursoD1Adapter validates bind types, parameter/batch limits, SQL text, and incompatible PRAGMAs', async () => {
  const adapter = createTursoMemoryD1Adapter();
  try {
    await adapter.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT);');
    const stmt = adapter.prepare('INSERT INTO kv (k, v) VALUES (?, ?)');

    // Reject undefined, NaN, Infinity, booleans, bigint, Date, objects
    for (const badVal of [undefined, Number.NaN, Number.POSITIVE_INFINITY, true, 5n, new Date(), { a: 1 }]) {
      assert.throws(
        () => stmt.bind('k', badVal),
        (err: unknown) => err instanceof TursoD1ValidationError && err.code === 'D1_INVALID_PARAM'
      );
    }

    // Reject > 100 bound parameters
    const tooManyArgs = Array.from({ length: MAX_D1_BOUND_PARAMS + 1 }, (_, i) => i);
    const placeholders = tooManyArgs.map(() => '?').join(', ');
    assert.throws(
      () => adapter.prepare(`SELECT ${placeholders}`).bind(...tooManyArgs),
      (err: unknown) =>
        err instanceof TursoD1ValidationError && err.code === 'D1_PARAM_LIMIT_EXCEEDED'
    );

    // Exactly 100 bound parameters succeeds
    const okArgs = Array.from({ length: MAX_D1_BOUND_PARAMS }, () => 1);
    const okRow = await adapter
      .prepare(`SELECT ${okArgs.map(() => '?').join(' + ')} AS total`)
      .bind(...okArgs)
      .first<{ total: number }>();
    assert.deepEqual(okRow, { total: MAX_D1_BOUND_PARAMS });

    // Reject > 100 batch statements
    const overBatch = Array.from({ length: MAX_D1_BATCH_STATEMENTS + 1 }, (_, i) =>
      adapter.prepare('INSERT INTO kv (k, v) VALUES (?, ?)').bind(`k_${i}`, 'v')
    );
    await assert.rejects(
      () => adapter.batch(overBatch),
      (err: unknown) =>
        err instanceof TursoD1ValidationError && err.code === 'D1_BATCH_LIMIT_EXCEEDED'
    );

    // Reject empty SQL and file PRAGMAs
    assert.throws(
      () => adapter.prepare('   '),
      (err: unknown) => err instanceof TursoD1ValidationError && err.code === 'D1_INVALID_SQL'
    );
    for (const badPragma of [
      'PRAGMA journal_mode = WAL;',
      'PRAGMA synchronous = NORMAL;',
    ]) {
      assert.throws(
        () => adapter.prepare(badPragma),
        (err: unknown) =>
          err instanceof TursoD1ValidationError && err.code === 'D1_FORBIDDEN_PRAGMA'
      );
      await assert.rejects(
        () => adapter.exec(badPragma),
        (err: unknown) =>
          err instanceof TursoD1ValidationError && err.code === 'D1_FORBIDDEN_PRAGMA'
      );
    }

    // Reject foreign statement objects in batch()
    await assert.rejects(
      () => adapter.batch([{ sql: 'SELECT 1' } as never]),
      (err: unknown) =>
        err instanceof TursoD1ValidationError && err.code === 'D1_INVALID_BATCH_STATEMENT'
    );
  } finally {
    adapter.close();
  }
});

test('TursoD1Adapter records accurate query telemetry and resetTelemetry()', async () => {
  const adapter = createTursoMemoryD1Adapter();
  try {
    await adapter.exec('CREATE TABLE widgets (id INTEGER PRIMARY KEY, name TEXT);');
    adapter.resetTelemetry();

    await adapter.prepare('INSERT INTO widgets (name) VALUES (?)').bind('alpha').run();
    await adapter.prepare('INSERT INTO widgets (name) VALUES (?)').bind('beta').run();
    await adapter.prepare('SELECT COUNT(*) AS cnt FROM widgets').first();
    await adapter.prepare('SELECT * FROM widgets ORDER BY id ASC').all();
    await adapter.batch([
      adapter.prepare('UPDATE widgets SET name = ? WHERE id = ?').bind('alpha2', 1),
      adapter.prepare('SELECT id, name FROM widgets WHERE id = ?').bind(1),
    ]);

    const t = adapter.getTelemetry();
    assert.equal(t.queriesExecuted, 6);
    assert.equal(t.writeQueries, 3);
    assert.equal(t.readQueries, 3);
    assert.equal(t.batchesExecuted, 1);
    assert.equal(t.rowsWritten, 3);
    assert.equal(t.rowsReturned, 4); // 1 (COUNT) + 2 (all) + 1 (batch select)
    assert.equal(t.selectStarQueries, 1); // COUNT(*) must NOT count as SELECT *
    assert.equal(t.failedOperations, 0);
    assert.ok(t.totalDurationMs >= 0);
    assert.equal(t.sqlLog.length, 6);

    adapter.resetTelemetry();
    const afterReset = adapter.getTelemetry();
    assert.equal(afterReset.queriesExecuted, 0);
    assert.equal(afterReset.sqlLog.length, 0);
  } finally {
    adapter.close();
  }
});

test('Strict provider selection defaults to sqlite and enforces fail-closed Turso validation', () => {
  // Default is sqlite
  assert.equal(resolveTestDbProvider({}), 'sqlite');
  assert.equal(resolveTestDbProvider({ MAZE_TEST_DB_PROVIDER: '' }), 'sqlite');
  assert.equal(resolveTestDbProvider({ MAZE_TEST_DB_PROVIDER: 'sqlite' }), 'sqlite');

  // Unknown provider fails closed
  assert.throws(
    () => resolveTestDbProvider({ MAZE_TEST_DB_PROVIDER: 'postgres' }),
    (err: unknown) => err instanceof TestDbConfigError && err.code === 'INVALID_TEST_DB_PROVIDER'
  );

  // Default createTestD1Database selects sqlite without any Turso env vars
  const defaultHandle = createTestD1Database({ env: {} });
  assert.equal(defaultHandle.provider, 'sqlite');
  defaultHandle.close();

  // Turso rejects unset, implicit, production, staging, preview, and conflicting environments
  for (const badEnv of [
    { MAZE_TEST_DB_PROVIDER: 'turso' },
    { MAZE_TEST_DB_PROVIDER: 'turso', NODE_ENV: 'test' }, // requires explicit ENVIRONMENT
    { MAZE_TEST_DB_PROVIDER: 'turso', ENVIRONMENT: 'production' },
    { MAZE_TEST_DB_PROVIDER: 'turso', ENVIRONMENT: 'staging' },
    { MAZE_TEST_DB_PROVIDER: 'turso', ENVIRONMENT: 'preview' },
  ]) {
    assert.throws(
      () =>
        createTestD1Database({
          env: {
            ...badEnv,
            TURSO_TEST_URL: 'libsql://maze-test-pr.turso.io',
            TURSO_TEST_AUTH_TOKEN: 'test-token-value',
          },
        }),
      TestDbConfigError
    );
  }

  assert.throws(
    () =>
      validateTursoTestConfig({
        ENVIRONMENT: 'test',
        NODE_ENV: 'production',
        TURSO_TEST_URL: 'libsql://maze-test-pr.turso.io',
        TURSO_TEST_AUTH_TOKEN: 'test-token-value',
      }),
    EnvironmentConfigError
  );

  // Reject missing URL or missing/placeholder auth token
  assert.throws(
    () =>
      validateTursoTestConfig({
        ENVIRONMENT: 'test',
        TURSO_TEST_AUTH_TOKEN: 'test-token-value',
      }),
    (err: unknown) => err instanceof TestDbConfigError && err.code === 'TURSO_MISSING_URL'
  );
  assert.throws(
    () =>
      validateTursoTestConfig({
        ENVIRONMENT: 'test',
        TURSO_TEST_URL: 'libsql://maze-test-pr.turso.io',
      }),
    (err: unknown) => err instanceof TestDbConfigError && err.code === 'TURSO_MISSING_AUTH_TOKEN'
  );
  assert.throws(
    () =>
      validateTursoTestConfig({
        ENVIRONMENT: 'test',
        TURSO_TEST_URL: 'libsql://maze-test-pr.turso.io',
        TURSO_TEST_AUTH_TOKEN: 'PLACEHOLDER',
      }),
    (err: unknown) => err instanceof TestDbConfigError && err.code === 'TURSO_INVALID_AUTH_TOKEN'
  );

  // Reject production URLs, D1 database IDs, Cloudflare hosts, embedded credentials, non-loopback http, unlabeled remote URLs
  for (const badUrl of [
    `https://${PROD_D1_DATABASE_ID}.turso.io`,
    'libsql://maze-db.turso.io',
    'https://nyumba-yangu-backend.peruvianyazz.workers.dev',
    'https://api.cloudflare.com/d1/test',
    'libsql://maze-prod-org.turso.io',
    'libsql://maze-custom-org.turso.io', // missing test/dev/ci/perf/sandbox label
    'http://maze-test-remote.turso.io', // plaintext http on non-loopback
    'libsql://user:pass@maze-test-pr.turso.io', // embedded credentials
    'file:/tmp/local.db',
  ]) {
    assert.throws(
      () =>
        validateTursoTestConfig({
          ENVIRONMENT: 'test',
          TURSO_TEST_URL: badUrl,
          TURSO_TEST_AUTH_TOKEN: 'test-token-value',
        }),
      TestDbConfigError,
      `Expected URL "${badUrl}" to be rejected`
    );
  }

  // Reject leaked production D1 ID in environment variables
  assert.throws(
    () =>
      validateTursoTestConfig({
        ENVIRONMENT: 'test',
        D1_DATABASE_ID: PROD_D1_DATABASE_ID,
        TURSO_TEST_URL: 'libsql://maze-test-pr.turso.io',
        TURSO_TEST_AUTH_TOKEN: 'test-token-value',
      }),
    (err: unknown) => err instanceof TestDbConfigError && err.code === 'TURSO_PROD_TARGET_REJECTED'
  );

  // Accept valid isolated remote test URL & local loopback sqld URL (lazy client creation; no remote call made)
  const remoteCfg = validateTursoTestConfig({
    ENVIRONMENT: 'test',
    TURSO_TEST_URL: 'libsql://maze-test-pr-101.turso.io',
    TURSO_TEST_AUTH_TOKEN: 'test-turso-ci-token',
  });
  assert.equal(remoteCfg.provider, 'turso');
  assert.equal(remoteCfg.environment, 'test');
  assert.equal(remoteCfg.isLoopback, false);

  const localHandle = createTestD1Database({
    env: {
      MAZE_TEST_DB_PROVIDER: 'turso',
      ENVIRONMENT: 'local',
      TURSO_TEST_URL: 'http://127.0.0.1:8080',
      TURSO_TEST_AUTH_TOKEN: 'local-sqld-token',
    },
  });
  assert.equal(localHandle.provider, 'turso');
  assert.equal(localHandle.tursoConfig?.isLoopback, true);
  localHandle.close();
});

test('Turso boundary checks: exact devDependency pin and zero Turso imports in src/ or worker/', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  assert.equal(pkg.dependencies?.['@libsql/client'], undefined);
  assert.equal(pkg.dependencies?.['libsql'], undefined);
  assert.match(pkg.devDependencies?.['@libsql/client'] ?? '', /^\d+\.\d+\.\d+$/);

  const repoErrors = checkTursoIsolationAndBoundaries(process.cwd(), {
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  });
  assert.deepEqual(repoErrors, []);

  // Production env with Turso variables set must fail closed
  const prodVarErrors = checkTursoIsolationAndBoundaries(process.cwd(), {
    ENVIRONMENT: 'production',
    TURSO_TEST_URL: 'libsql://maze-test.turso.io',
  });
  assert.ok(prodVarErrors.some((e) => e.includes('TURSO_TEST_URL')));

  // Synthetic workspace with @libsql/client imported in src/ or worker/ must be rejected
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-turso-boundary-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'worker'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'badImport.ts'),
      "import { createClient } from '@libsql/client';\nexport { createClient };\n"
    );
    fs.writeFileSync(
      path.join(tmpDir, 'worker', 'badAdapter.ts'),
      "import { TursoD1Adapter } from '../tests/helpers/tursoD1Adapter.ts';\nexport { TursoD1Adapter };\n"
    );
    const boundaryErrors = checkTursoIsolationAndBoundaries(tmpDir, { ENVIRONMENT: 'test' });
    assert.equal(boundaryErrors.length, 2);
    assert.ok(boundaryErrors.some((e) => e.includes('src/badImport.ts')));
    assert.ok(boundaryErrors.some((e) => e.includes('worker/badAdapter.ts')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TursoD1Adapter supports FTS5 MATCH and CAS conditional updates locally without remote DB', async () => {
  const adapter = createTursoMemoryD1Adapter();
  try {
    await adapter.exec(`
      CREATE VIRTUAL TABLE vendor_listings_fts USING fts5(
        listing_id,
        product,
        brand,
        specs,
        shop_name,
        category,
        county,
        town
      );
      CREATE TABLE jobs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0
      );
    `);

    await adapter.batch([
      adapter
        .prepare(
          `INSERT INTO vendor_listings_fts (listing_id, product, brand, specs, shop_name, category, county, town)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind('lst_1', 'Maize Flour 2kg', 'Jogoo', 'fortified sifted', 'Kilimani Mart', 'Groceries', 'Nairobi', 'Westlands'),
      adapter
        .prepare('INSERT INTO jobs (id, status, attempts) VALUES (?, ?, ?)')
        .bind('job_1', 'pending', 0),
    ]);

    const ftsRows = await adapter
      .prepare('SELECT listing_id, product FROM vendor_listings_fts WHERE vendor_listings_fts MATCH ?')
      .bind('Jogoo')
      .all<{ listing_id: string; product: string }>();
    assert.deepEqual(ftsRows.results, [{ listing_id: 'lst_1', product: 'Maize Flour 2kg' }]);

    // Compare-and-swap claim via RETURNING works cleanly
    const claimed = await adapter
      .prepare(
        `UPDATE jobs SET status = 'running', attempts = attempts + 1
         WHERE id = ? AND status = 'pending'
         RETURNING id, status, attempts`
      )
      .bind('job_1')
      .first<{ id: string; status: string; attempts: number }>();
    assert.deepEqual(claimed, { id: 'job_1', status: 'running', attempts: 1 });

    // Second CAS claim sees 0 changes
    const secondClaim = await adapter
      .prepare(`UPDATE jobs SET status = 'running' WHERE id = ? AND status = 'pending'`)
      .bind('job_1')
      .run();
    assert.equal(secondClaim.meta.changes, 0);
  } finally {
    adapter.close();
  }
});
