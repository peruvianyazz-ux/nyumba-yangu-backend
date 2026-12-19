import { createClient, type Client, type Config } from '@libsql/client';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { classifyRuntimeEnvironment } from '../../src/shared/runtimeEnv.ts';
import { applySqliteMigrations } from './sqliteMigrations.ts';
import {
  MAX_D1_BATCH_STATEMENTS,
  MAX_D1_BOUND_PARAMS,
  TursoD1Adapter,
  TursoD1ValidationError,
  validateAndNormalizeD1Params,
  validateD1Sql,
  type D1DatabaseLike,
  type D1ExecResult,
  type D1PreparedStatementLike,
  type D1QueryResult,
  type D1Result,
  type D1ResultMeta,
  type TursoD1AdapterOptions,
  type TursoQueryLogEntry,
  type TursoQueryTelemetry,
} from './tursoD1Adapter.ts';

export * from './tursoD1Adapter.ts';

export type TestDbProvider = 'sqlite' | 'turso';

export const PROD_D1_DATABASE_ID = '05123ace-cc87-4b64-864a-cb6286bdc55b';
export const PROD_R2_BUCKET_NAME = 'maze-e2ee-vaults';
export const PROD_FIREBASE_PROJECT_ID = 'maze-nyumba-yangu';

const BLOCKED_PRODUCTION_SUBSTRINGS = [
  PROD_D1_DATABASE_ID,
  'maze-db',
  'maze-nyumba-yangu',
  'maze-e2ee-vaults',
  'nyumba-yangu-backend',
  'workers.dev',
  'cloudflare.com',
  'd1.cloudflare',
  'wrangler.d1',
] as const;

const PLACEHOLDER_TOKEN_RE =
  /^(?:changeme|placeholder|example|dummy|your[-_]|<[^>]+>|\$\{\{[^}]+\}\}|x{4,}|\*{4,})$/i;

const REMOTE_TEST_LABEL_RE =
  /(?:^|[._-])(?:test|dev|ci|perf|sandbox)(?:[._-]|$)/i;

const PROD_LABEL_RE = /(?:^|[._-])(?:prod|production|live)(?:[._-]|$)/i;

export type TestDbConfigErrorCode =
  | 'INVALID_TEST_DB_PROVIDER'
  | 'TURSO_ENV_NOT_EXPLICIT'
  | 'TURSO_FORBIDDEN_ENV'
  | 'TURSO_MISSING_URL'
  | 'TURSO_INVALID_URL'
  | 'TURSO_MISSING_AUTH_TOKEN'
  | 'TURSO_INVALID_AUTH_TOKEN'
  | 'TURSO_PROD_TARGET_REJECTED';

export class TestDbConfigError extends Error {
  readonly code: TestDbConfigErrorCode;

  constructor(code: TestDbConfigErrorCode, message: string) {
    super(message);
    this.name = 'TestDbConfigError';
    this.code = code;
  }
}

export interface ValidatedTursoTestConfig {
  provider: 'turso';
  environment: 'test' | 'local';
  url: string;
  authToken: string | null;
  isLoopback: boolean;
}

function readEnvSource(
  env?: Record<string, string | undefined>
): Record<string, string | undefined> {
  if (env) return env;
  if (typeof process !== 'undefined' && process.env) return process.env;
  return {};
}

export function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

export function resolveTestDbProvider(
  env?: Record<string, string | undefined>
): TestDbProvider {
  const source = readEnvSource(env);
  const raw = String(source.MAZE_TEST_DB_PROVIDER ?? '').trim().toLowerCase();
  if (!raw || raw === 'sqlite') {
    return 'sqlite';
  }
  if (raw === 'turso') {
    return 'turso';
  }
  throw new TestDbConfigError(
    'INVALID_TEST_DB_PROVIDER',
    `Unsupported MAZE_TEST_DB_PROVIDER "${raw}". Allowed values: sqlite (default), turso.`
  );
}

export function validateTursoTestConfig(
  env?: Record<string, string | undefined>
): ValidatedTursoTestConfig {
  const source = readEnvSource(env);

  const classified = classifyRuntimeEnvironment({
    ENVIRONMENT: source.ENVIRONMENT,
    NODE_ENV: source.NODE_ENV,
    VERCEL: source.VERCEL,
  });

  if (classified.isProduction || classified.isStagingOrPreview) {
    throw new TestDbConfigError(
      'TURSO_FORBIDDEN_ENV',
      `Turso test provider is forbidden in "${classified.environment}" environment. Only explicit ENVIRONMENT="test" or ENVIRONMENT="local" is permitted.`
    );
  }

  if (
    classified.explicitEnvironment !== 'test' &&
    classified.explicitEnvironment !== 'local'
  ) {
    throw new TestDbConfigError(
      'TURSO_ENV_NOT_EXPLICIT',
      'MAZE_TEST_DB_PROVIDER=turso requires explicit ENVIRONMENT="test" or ENVIRONMENT="local".'
    );
  }

  // Reject any leaked production D1 identifiers in test environment variables.
  for (const key of [
    'D1_DATABASE_ID',
    'CLOUDFLARE_D1_DATABASE_ID',
    'CF_D1_DATABASE_ID',
    'WRANGLER_D1_DATABASE_ID',
    'CLOUDFLARE_ACCOUNT_ID',
  ]) {
    const val = String(source[key] ?? '').trim().toLowerCase();
    if (
      val &&
      (val.includes(PROD_D1_DATABASE_ID) || val === 'maze-db')
    ) {
      throw new TestDbConfigError(
        'TURSO_PROD_TARGET_REJECTED',
        `Production D1 identifier detected in ${key}; refusing to initialize Turso test provider.`
      );
    }
  }

  const rawUrl = String(source.TURSO_TEST_URL ?? '').trim();
  if (!rawUrl) {
    throw new TestDbConfigError(
      'TURSO_MISSING_URL',
      'MAZE_TEST_DB_PROVIDER=turso requires non-empty TURSO_TEST_URL.'
    );
  }

  const lowerUrl = rawUrl.toLowerCase();
  for (const blocked of BLOCKED_PRODUCTION_SUBSTRINGS) {
    if (lowerUrl.includes(blocked)) {
      throw new TestDbConfigError(
        'TURSO_PROD_TARGET_REJECTED',
        `TURSO_TEST_URL references blocked production identifier or endpoint ("${blocked}").`
      );
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new TestDbConfigError(
      'TURSO_INVALID_URL',
      'TURSO_TEST_URL must be a valid URL (e.g. libsql://maze-test-...turso.io or http://127.0.0.1:8080).'
    );
  }

  if (parsed.username || parsed.password) {
    throw new TestDbConfigError(
      'TURSO_INVALID_URL',
      'TURSO_TEST_URL must not contain embedded credentials; pass TURSO_TEST_AUTH_TOKEN separately.'
    );
  }

  const protocol = parsed.protocol.toLowerCase();
  const loopback = isLoopbackHostname(parsed.hostname);
  const allowedSecureProtocols = new Set(['libsql:', 'https:', 'wss:']);
  const allowedLoopbackProtocols = new Set(['libsql:', 'https:', 'wss:', 'http:', 'ws:']);

  if (
    (!loopback && !allowedSecureProtocols.has(protocol)) ||
    (loopback && !allowedLoopbackProtocols.has(protocol))
  ) {
    throw new TestDbConfigError(
      'TURSO_INVALID_URL',
      loopback
        ? `Unsupported TURSO_TEST_URL protocol "${protocol}" for loopback host.`
        : `TURSO_TEST_URL protocol "${protocol}" is rejected for non-loopback hosts (require libsql:, https:, or wss:).`
    );
  }

  if (!parsed.hostname) {
    throw new TestDbConfigError(
      'TURSO_INVALID_URL',
      'TURSO_TEST_URL must specify a valid hostname.'
    );
  }

  const targetIdentity = `${parsed.hostname}${parsed.pathname}`.toLowerCase();
  if (PROD_LABEL_RE.test(parsed.hostname) || PROD_LABEL_RE.test(parsed.pathname)) {
    throw new TestDbConfigError(
      'TURSO_PROD_TARGET_REJECTED',
      'TURSO_TEST_URL appears to target a production database/host (prod/production/live label rejected).'
    );
  }

  if (!loopback && !REMOTE_TEST_LABEL_RE.test(targetIdentity)) {
    throw new TestDbConfigError(
      'TURSO_PROD_TARGET_REJECTED',
      'Remote TURSO_TEST_URL must include an explicit non-production environment label (test, dev, ci, perf, or sandbox).'
    );
  }

  const authToken = String(source.TURSO_TEST_AUTH_TOKEN ?? '').trim();
  // Local loopback sqld commonly runs with authentication disabled. Never
  // relax the token requirement for remote Turso endpoints.
  if (!authToken && !loopback) {
    throw new TestDbConfigError(
      'TURSO_MISSING_AUTH_TOKEN',
      'Remote MAZE_TEST_DB_PROVIDER=turso requires non-empty TURSO_TEST_AUTH_TOKEN; loopback sqld may run without auth.'
    );
  }
  if (
    authToken &&
    (PLACEHOLDER_TOKEN_RE.test(authToken) ||
      authToken.toLowerCase().includes(PROD_D1_DATABASE_ID))
  ) {
    throw new TestDbConfigError(
      'TURSO_INVALID_AUTH_TOKEN',
      'TURSO_TEST_AUTH_TOKEN is a placeholder or references a production identifier.'
    );
  }

  return {
    provider: 'turso',
    environment: classified.explicitEnvironment,
    url: rawUrl,
    authToken: authToken || null,
    isLoopback: loopback,
  };
}

export class SqliteD1Adapter implements D1DatabaseLike {
  private readonly sqlite: DatabaseSync;
  readonly strictMode: boolean;
  readonly maxParamsPerStatement: number;
  readonly maxBatchStatements: number;
  private readonly recordSqlLog: boolean;
  private readonly onQuery?: (entry: TursoQueryLogEntry) => void;
  readonly queryLog: string[] = [];
  private readonly telemetry: TursoQueryTelemetry = {
    queriesExecuted: 0,
    readQueries: 0,
    writeQueries: 0,
    batchesExecuted: 0,
    execCalls: 0,
    rowsReturned: 0,
    rowsWritten: 0,
    selectStarQueries: 0,
    failedOperations: 0,
    totalDurationMs: 0,
    sqlLog: [],
  };

  constructor(sqlite: DatabaseSync, options: TursoD1AdapterOptions = {}) {
    this.sqlite = sqlite;
    this.strictMode = options.strictMode ?? true;
    this.maxParamsPerStatement = options.maxParamsPerStatement ?? MAX_D1_BOUND_PARAMS;
    this.maxBatchStatements = options.maxBatchStatements ?? MAX_D1_BATCH_STATEMENTS;
    this.recordSqlLog = options.recordSqlLog ?? true;
    this.onQuery = options.onQuery;
  }

  prepare(query: string): D1PreparedStatementLike {
    const sql = validateD1Sql(query);
    return this.wrapStatement(sql, []);
  }

  private wrapStatement(sql: string, bound: unknown[]): D1PreparedStatementLike & {
    readonly sql: string;
    readonly bound: unknown[];
  } {
    const self = this;
    return {
      sql,
      bound,
      bind(...values: unknown[]) {
        const validated = validateAndNormalizeD1Params(
          values,
          self.maxParamsPerStatement,
          self.strictMode
        );
        return self.wrapStatement(sql, validated);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const started = performance.now();
        const isWrite = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(sql);
        try {
          const beforeChanges = isWrite ? self.readTotalChanges() : 0;
          const row = self.sqlite.prepare(sql).get(...(bound as never[])) as
            | Record<string, unknown>
            | undefined;
          const afterChanges = isWrite ? self.readTotalChanges() : 0;
          const durationMs = Math.max(0, performance.now() - started);
          const written = Math.max(0, afterChanges - beforeChanges);
          self.record({
            sql,
            via: 'first',
            durationMs,
            rowsReturned: row ? 1 : 0,
            rowsWritten: written,
            isWrite,
            success: true,
          });
          if (!row) return null;
          if (colName !== undefined) return (row[colName] ?? null) as T;
          return { ...row } as T;
        } catch (err) {
          self.telemetry.failedOperations += 1;
          self.record({
            sql,
            via: 'first',
            durationMs: Math.max(0, performance.now() - started),
            rowsReturned: 0,
            rowsWritten: 0,
            isWrite,
            success: false,
          });
          throw err;
        }
      },
      async all<T = Record<string, unknown>>(): Promise<D1QueryResult<T>> {
        const started = performance.now();
        const isWrite = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(sql);
        try {
          const beforeChanges = isWrite ? self.readTotalChanges() : 0;
          const rows = self.sqlite.prepare(sql).all(...(bound as never[])) as Array<
            Record<string, unknown>
          >;
          const afterChanges = isWrite ? self.readTotalChanges() : 0;
          const durationMs = Math.max(0, performance.now() - started);
          const written = Math.max(0, afterChanges - beforeChanges);
          const normalized = rows.map((r) => ({ ...r }) as T);
          self.record({
            sql,
            via: 'all',
            durationMs,
            rowsReturned: normalized.length,
            rowsWritten: written,
            isWrite,
            success: true,
          });
          return {
            success: true,
            results: normalized,
            meta: {
              changes: written,
              last_row_id: isWrite ? self.readLastInsertRowId() : 0,
              duration: durationMs,
              rows_read: normalized.length,
              rows_written: written,
            },
          };
        } catch (err) {
          self.telemetry.failedOperations += 1;
          self.record({
            sql,
            via: 'all',
            durationMs: Math.max(0, performance.now() - started),
            rowsReturned: 0,
            rowsWritten: 0,
            isWrite,
            success: false,
          });
          throw err;
        }
      },
      async run(): Promise<D1Result> {
        const started = performance.now();
        const isWrite = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(sql);
        try {
          const info = self.sqlite.prepare(sql).run(...(bound as never[])) as {
            changes?: number | bigint;
            lastInsertRowid?: number | bigint;
          };
          const durationMs = Math.max(0, performance.now() - started);
          const changes = Number(info?.changes ?? 0);
          const lastRowId = Number(info?.lastInsertRowid ?? 0);
          self.record({
            sql,
            via: 'run',
            durationMs,
            rowsReturned: 0,
            rowsWritten: isWrite ? changes : 0,
            isWrite,
            success: true,
          });
          return {
            success: true,
            results: [],
            meta: {
              changes,
              last_row_id: Number.isFinite(lastRowId) ? lastRowId : 0,
              duration: durationMs,
              rows_read: 0,
              rows_written: isWrite ? changes : 0,
            },
          };
        } catch (err) {
          self.telemetry.failedOperations += 1;
          self.record({
            sql,
            via: 'run',
            durationMs: Math.max(0, performance.now() - started),
            rowsReturned: 0,
            rowsWritten: 0,
            isWrite,
            success: false,
          });
          throw err;
        }
      },
    };
  }

  async batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementLike[]
  ): Promise<Array<D1Result<T>>> {
    if (!Array.isArray(statements)) {
      throw new TursoD1ValidationError(
        'D1_INVALID_BATCH_STATEMENT',
        'batch() requires an array of prepared statements.'
      );
    }
    if (statements.length === 0) return [];
    if (this.strictMode && statements.length > this.maxBatchStatements) {
      throw new TursoD1ValidationError(
        'D1_BATCH_LIMIT_EXCEEDED',
        `Batch contains ${statements.length} statements, exceeding D1 limit of ${this.maxBatchStatements}.`
      );
    }

    const started = performance.now();
    this.telemetry.batchesExecuted += 1;
    const results: Array<D1Result<T>> = [];
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      for (let i = 0; i < statements.length; i += 1) {
        const st = statements[i] as { sql?: unknown; bound?: unknown[] };
        if (!st || typeof st.sql !== 'string' || !Array.isArray(st.bound)) {
          throw new TursoD1ValidationError(
            'D1_INVALID_BATCH_STATEMENT',
            `Batch statement at index ${i} was not created by SqliteD1Adapter.prepare().`
          );
        }
        const stmtStart = performance.now();
        const isSelect = /^\s*(SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(st.sql);
        const hasReturning = /\bRETURNING\b/i.test(st.sql);
        const isWrite = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i.test(st.sql);
        if (isSelect || hasReturning) {
          const beforeChanges = isWrite ? this.readTotalChanges() : 0;
          const rows = this.sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
            Record<string, unknown>
          >;
          const afterChanges = isWrite ? this.readTotalChanges() : 0;
          const written = Math.max(0, afterChanges - beforeChanges);
          const durationMs = Math.max(0, performance.now() - stmtStart);
          this.record({
            sql: st.sql,
            via: 'batch',
            durationMs,
            rowsReturned: rows.length,
            rowsWritten: written,
            isWrite,
            success: true,
          });
          results.push({
            success: true,
            results: rows.map((r) => ({ ...r }) as T),
            meta: {
              changes: written,
              last_row_id: isWrite ? this.readLastInsertRowId() : 0,
              duration: durationMs,
              rows_read: rows.length,
              rows_written: written,
            },
          });
        } else {
          const info = this.sqlite.prepare(st.sql).run(...(st.bound as never[])) as {
            changes?: number | bigint;
            lastInsertRowid?: number | bigint;
          };
          const changes = Number(info?.changes ?? 0);
          const lastRowId = Number(info?.lastInsertRowid ?? 0);
          const durationMs = Math.max(0, performance.now() - stmtStart);
          this.record({
            sql: st.sql,
            via: 'batch',
            durationMs,
            rowsReturned: 0,
            rowsWritten: isWrite ? changes : 0,
            isWrite,
            success: true,
          });
          results.push({
            success: true,
            results: [],
            meta: {
              changes,
              last_row_id: Number.isFinite(lastRowId) ? lastRowId : 0,
              duration: durationMs,
              rows_read: 0,
              rows_written: isWrite ? changes : 0,
            },
          });
        }
      }
      this.sqlite.exec('COMMIT');
      return results;
    } catch (err) {
      this.sqlite.exec('ROLLBACK');
      this.telemetry.failedOperations += 1;
      this.telemetry.totalDurationMs += Math.max(0, performance.now() - started);
      throw err;
    }
  }

  async exec(query: string): Promise<D1ExecResult> {
    const sql = validateD1Sql(query);
    const started = performance.now();
    this.telemetry.execCalls += 1;
    try {
      this.sqlite.exec(sql);
      const durationMs = Math.max(0, performance.now() - started);
      const count = Math.max(
        1,
        sql
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean).length
      );
      this.telemetry.queriesExecuted += count;
      this.telemetry.totalDurationMs += durationMs;
      if (this.recordSqlLog) {
        this.telemetry.sqlLog.push({
          sql: sql.replace(/\\s+/g, ' ').trim(),
          via: 'exec',
          durationMs,
          rowsReturned: 0,
          rowsWritten: 0,
          success: true,
        });
        this.queryLog.push(sql);
      }
      return { count, duration: durationMs };
    } catch (err) {
      this.telemetry.failedOperations += 1;
      this.telemetry.totalDurationMs += Math.max(0, performance.now() - started);
      throw err;
    }
  }

  getTelemetry(): TursoQueryTelemetry {
    return {
      ...this.telemetry,
      sqlLog: [...this.telemetry.sqlLog],
    };
  }

  getQueryLog(): string[] {
    return [...this.queryLog];
  }

  clearQueryLog(): void {
    this.queryLog.length = 0;
    this.telemetry.sqlLog.length = 0;
  }

  resetTelemetry(): void {
    this.telemetry.queriesExecuted = 0;
    this.telemetry.readQueries = 0;
    this.telemetry.writeQueries = 0;
    this.telemetry.batchesExecuted = 0;
    this.telemetry.execCalls = 0;
    this.telemetry.rowsReturned = 0;
    this.telemetry.rowsWritten = 0;
    this.telemetry.selectStarQueries = 0;
    this.telemetry.failedOperations = 0;
    this.telemetry.totalDurationMs = 0;
    this.telemetry.sqlLog.length = 0;
    this.queryLog.length = 0;
  }

  close(): void {
    this.sqlite.close();
  }

  private readTotalChanges(): number {
    const row = this.sqlite.prepare('SELECT total_changes() AS tc').get() as
      | { tc?: number }
      | undefined;
    return Number(row?.tc ?? 0);
  }

  private readLastInsertRowId(): number {
    const row = this.sqlite.prepare('SELECT last_insert_rowid() AS id').get() as
      | { id?: number }
      | undefined;
    return Number(row?.id ?? 0);
  }

  private record(entry: {
    sql: string;
    via: 'first' | 'all' | 'run' | 'batch';
    durationMs: number;
    rowsReturned: number;
    rowsWritten: number;
    isWrite: boolean;
    success: boolean;
  }): void {
    this.telemetry.queriesExecuted += 1;
    if (entry.isWrite) this.telemetry.writeQueries += 1;
    else this.telemetry.readQueries += 1;
    this.telemetry.rowsReturned += entry.rowsReturned;
    this.telemetry.rowsWritten += entry.rowsWritten;
    this.telemetry.totalDurationMs += entry.durationMs;
    if (/\bSELECT\s+(?:[A-Za-z_][A-Za-z0-9_]*\s*\.\s*)?\*(?:\s|,|\bFROM\b|$)/i.test(entry.sql)) {
      this.telemetry.selectStarQueries += 1;
    }
    const logEntry: TursoQueryLogEntry = {
      sql: entry.sql.replace(/\s+/g, ' ').trim(),
      via: entry.via,
      durationMs: entry.durationMs,
      rowsReturned: entry.rowsReturned,
      rowsWritten: entry.rowsWritten,
      success: entry.success,
    };
    if (this.recordSqlLog) {
      this.telemetry.sqlLog.push(logEntry);
      this.queryLog.push(entry.sql);
    }
    this.onQuery?.(logEntry);
  }
}

export function createSqliteD1Adapter(
  sqlite: DatabaseSync,
  options: TursoD1AdapterOptions = {}
): SqliteD1Adapter {
  return new SqliteD1Adapter(sqlite, options);
}

export interface CreateTestD1DatabaseOptions {
  env?: Record<string, string | undefined>;
  applyMigrations?: boolean;
  sqlite?: DatabaseSync;
  tursoClient?: Client;
  tursoClientConfig?: Partial<Config>;
  adapterOptions?: TursoD1AdapterOptions;
}

export interface TestD1DatabaseHandle {
  provider: TestDbProvider;
  db: D1DatabaseLike;
  sqlite?: DatabaseSync;
  tursoConfig?: ValidatedTursoTestConfig;
  getTelemetry: () => TursoQueryTelemetry;
  resetTelemetry: () => void;
  close: () => void;
}

export function createTestD1Database(
  options: CreateTestD1DatabaseOptions = {}
): TestD1DatabaseHandle {
  const provider = resolveTestDbProvider(options.env);
  if (provider === 'sqlite') {
    const sqlite = options.sqlite ?? new DatabaseSync(':memory:');
    if (options.applyMigrations) {
      applySqliteMigrations(sqlite);
    }
    const adapter = new SqliteD1Adapter(sqlite, options.adapterOptions);
    return {
      provider: 'sqlite',
      db: adapter,
      sqlite,
      getTelemetry: () => adapter.getTelemetry(),
      resetTelemetry: () => adapter.resetTelemetry(),
      close: () => {
        if (!options.sqlite) {
          adapter.close();
        }
      },
    };
  }

  const tursoConfig = validateTursoTestConfig(options.env);
  const client =
    options.tursoClient ??
    createClient({
      ...options.tursoClientConfig,
      url: tursoConfig.url,
      ...(tursoConfig.authToken ? { authToken: tursoConfig.authToken } : {}),
    });

  const adapter = new TursoD1Adapter(client, {
    ...options.adapterOptions,
    ownsClient: options.tursoClient ? Boolean(options.adapterOptions?.ownsClient) : true,
  });

  return {
    provider: 'turso',
    db: adapter,
    tursoConfig,
    getTelemetry: () => adapter.getTelemetry(),
    resetTelemetry: () => adapter.resetTelemetry(),
    close: () => adapter.close(),
  };
}

export type { D1DatabaseLike, D1ExecResult, D1PreparedStatementLike, D1QueryResult, D1Result, D1ResultMeta };
export { MAX_D1_BATCH_STATEMENTS, MAX_D1_BOUND_PARAMS, TursoD1ValidationError };
