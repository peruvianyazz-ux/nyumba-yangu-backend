import {
  createClient,
  type Client,
  type Config,
  type InStatement,
  type InValue,
  type ResultSet,
  type Row,
} from '@libsql/client';
import { performance } from 'node:perf_hooks';

export const MAX_D1_BOUND_PARAMS = 100;
export const MAX_D1_BATCH_STATEMENTS = 100;

export type D1BindPrimitive = string | number | null | Uint8Array | ArrayBuffer;

export interface D1ResultMeta {
  changes: number;
  last_row_id: number;
  duration: number;
  rows_read: number;
  rows_written: number;
}

export interface D1Result<T = Record<string, unknown>> {
  success: boolean;
  results?: T[];
  meta: D1ResultMeta;
}

export interface D1QueryResult<T = Record<string, unknown>> {
  success: boolean;
  results: T[];
  meta: D1ResultMeta;
}

export interface D1ExecResult {
  count: number;
  duration: number;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1QueryResult<T>>;
  run(): Promise<D1Result>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementLike[]
  ): Promise<Array<D1Result<T>>>;
  exec(query: string): Promise<D1ExecResult>;
}

export type TursoD1ValidationCode =
  | 'D1_INVALID_SQL'
  | 'D1_FORBIDDEN_PRAGMA'
  | 'D1_INVALID_PARAM'
  | 'D1_PARAM_LIMIT_EXCEEDED'
  | 'D1_BATCH_LIMIT_EXCEEDED'
  | 'D1_INVALID_BATCH_STATEMENT';

export class TursoD1ValidationError extends Error {
  readonly code: TursoD1ValidationCode;

  constructor(code: TursoD1ValidationCode, message: string) {
    super(message);
    this.name = 'TursoD1ValidationError';
    this.code = code;
  }
}

export interface TursoQueryLogEntry {
  sql: string;
  via: 'first' | 'all' | 'run' | 'batch' | 'exec';
  durationMs: number;
  rowsReturned: number;
  rowsWritten: number;
  success: boolean;
}

export interface TursoQueryTelemetry {
  queriesExecuted: number;
  readQueries: number;
  writeQueries: number;
  batchesExecuted: number;
  execCalls: number;
  rowsReturned: number;
  rowsWritten: number;
  selectStarQueries: number;
  failedOperations: number;
  totalDurationMs: number;
  sqlLog: TursoQueryLogEntry[];
}

export interface TursoD1AdapterOptions {
  strictMode?: boolean;
  maxParamsPerStatement?: number;
  maxBatchStatements?: number;
  ownsClient?: boolean;
  recordSqlLog?: boolean;
  onQuery?: (entry: TursoQueryLogEntry) => void;
}

const TURSO_STMT_BRAND = Symbol('TursoD1PreparedStatement');

function normalizeSqlForLog(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim();
}

function stripLeadingSqlComments(sql: string): string {
  return sql.replace(/^(?:\s|--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)+/g, '').trim();
}

function stripSqlCommentsAndStrings(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      out += " '' ";
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      out += ' "" ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function isWriteSql(sql: string): boolean {
  const stripped = stripLeadingSqlComments(sql);
  if (/^(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|VACUUM|REINDEX)\b/i.test(stripped)) {
    return true;
  }
  if (/^WITH\b/i.test(stripped)) {
    const cleaned = stripSqlCommentsAndStrings(stripped);
    return /\)\s*(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(cleaned);
  }
  return false;
}

function hasReturningClause(sql: string): boolean {
  const cleaned = stripSqlCommentsAndStrings(sql);
  return /\bRETURNING\b/i.test(cleaned);
}

function isSelectStarSql(sql: string): boolean {
  const cleaned = stripSqlCommentsAndStrings(sql);
  return /\bSELECT\s+(?:DISTINCT\s+)?(?:[A-Za-z_][A-Za-z0-9_]*\s*\.\s*)?\*(?:\s|,|\bFROM\b|$)/i.test(
    cleaned
  );
}

function hasForbiddenPragma(sql: string): boolean {
  const cleaned = stripSqlCommentsAndStrings(sql);
  return /\bPRAGMA\s+(?:[A-Za-z_][A-Za-z0-9_]*\s*\.\s*)?(?:journal_mode|synchronous)\b/i.test(
    cleaned
  );
}

function countSqlStatements(sql: string): number {
  const cleaned = stripSqlCommentsAndStrings(sql);
  const parts = cleaned
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return Math.max(1, parts.length);
}

export function validateD1Sql(sql: unknown): string {
  if (typeof sql !== 'string' || sql.trim().length === 0) {
    throw new TursoD1ValidationError(
      'D1_INVALID_SQL',
      'SQL statement must be a non-empty string.'
    );
  }
  if (hasForbiddenPragma(sql)) {
    throw new TursoD1ValidationError(
      'D1_FORBIDDEN_PRAGMA',
      'PRAGMA journal_mode and PRAGMA synchronous are incompatible with Cloudflare D1 and remote Turso.'
    );
  }
  return sql;
}

export function validateAndNormalizeD1Params(
  values: unknown[],
  maxParams: number = MAX_D1_BOUND_PARAMS,
  strictMode: boolean = true
): InValue[] {
  if (strictMode && values.length > maxParams) {
    throw new TursoD1ValidationError(
      'D1_PARAM_LIMIT_EXCEEDED',
      `Statement bound ${values.length} parameters, exceeding D1 limit of ${maxParams}.`
    );
  }

  const normalized: InValue[] = new Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    const val = values[i];
    if (val === undefined) {
      throw new TursoD1ValidationError(
        'D1_INVALID_PARAM',
        `Bound parameter at index ${i} is undefined; D1 rejects undefined (pass null instead).`
      );
    }
    if (val === null || typeof val === 'string') {
      normalized[i] = val;
      continue;
    }
    if (typeof val === 'number') {
      if (strictMode && !Number.isFinite(val)) {
        throw new TursoD1ValidationError(
          'D1_INVALID_PARAM',
          `Bound numeric parameter at index ${i} must be finite (received ${String(val)}).`
        );
      }
      normalized[i] = val;
      continue;
    }
    if (val instanceof Uint8Array) {
      normalized[i] = new Uint8Array(val);
      continue;
    }
    if (val instanceof ArrayBuffer) {
      normalized[i] = val;
      continue;
    }
    const described =
      val instanceof Date
        ? 'Date'
        : Array.isArray(val)
          ? 'Array'
          : typeof val;
    throw new TursoD1ValidationError(
      'D1_INVALID_PARAM',
      `Bound parameter at index ${i} has unsupported D1 type (${described}). Allowed: string | number | null | Uint8Array | ArrayBuffer.`
    );
  }
  return normalized;
}

function normalizeCellValue(val: unknown): unknown {
  if (typeof val === 'bigint') {
    if (val < BigInt(Number.MIN_SAFE_INTEGER) || val > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new RangeError(
        `SQLite integer ${val.toString()} exceeds JavaScript Number.MAX_SAFE_INTEGER.`
      );
    }
    return Number(val);
  }
  return val;
}

function normalizeRow(row: Row, columns: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (columns.length > 0) {
    for (let i = 0; i < columns.length; i += 1) {
      const col = columns[i];
      const raw = row[i] !== undefined ? row[i] : row[col];
      out[col] = normalizeCellValue(raw);
    }
    return out;
  }
  for (const key of Object.keys(row)) {
    out[key] = normalizeCellValue(row[key]);
  }
  return out;
}

function normalizeRows(rs: ResultSet): Array<Record<string, unknown>> {
  if (!Array.isArray(rs.rows) || rs.rows.length === 0) {
    return [];
  }
  const cols = Array.isArray(rs.columns) ? rs.columns : [];
  return rs.rows.map((row) => normalizeRow(row, cols));
}

function buildD1Meta(
  rs: ResultSet,
  durationMs: number,
  sql: string,
  rowCount: number
): D1ResultMeta {
  const write = isWriteSql(sql);
  const returning = hasReturningClause(sql);
  let changes = Number(rs.rowsAffected ?? 0);
  if (write && returning && changes === 0 && rowCount > 0) {
    // Local libsql sqlite3 driver reports rowsAffected=0 on INSERT/UPDATE/DELETE ... RETURNING.
    changes = rowCount;
  }
  const rawLastId = rs.lastInsertRowid;
  const lastRowId =
    rawLastId !== undefined && rawLastId !== null ? Number(rawLastId) : 0;

  return {
    changes,
    last_row_id: Number.isFinite(lastRowId) ? lastRowId : 0,
    duration: durationMs,
    rows_read: !write || returning ? rowCount : 0,
    rows_written: write ? changes : 0,
  };
}

class TursoPreparedStatement implements D1PreparedStatementLike {
  readonly [TURSO_STMT_BRAND] = true;
  readonly sql: string;
  readonly bound: InValue[];
  private readonly adapter: TursoD1Adapter;

  constructor(adapter: TursoD1Adapter, sql: string, bound: InValue[] = []) {
    this.adapter = adapter;
    this.sql = sql;
    this.bound = bound;
  }

  bind(...values: unknown[]): TursoPreparedStatement {
    const validated = validateAndNormalizeD1Params(
      values,
      this.adapter.maxParamsPerStatement,
      this.adapter.strictMode
    );
    return new TursoPreparedStatement(this.adapter, this.sql, validated);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    return this.adapter._executeFirst<T>(this.sql, this.bound, colName);
  }

  async all<T = Record<string, unknown>>(): Promise<D1QueryResult<T>> {
    return this.adapter._executeAll<T>(this.sql, this.bound);
  }

  async run(): Promise<D1Result> {
    return this.adapter._executeRun(this.sql, this.bound);
  }
}

export class TursoD1Adapter implements D1DatabaseLike {
  private readonly client: Client;
  readonly strictMode: boolean;
  readonly maxParamsPerStatement: number;
  readonly maxBatchStatements: number;
  private readonly ownsClient: boolean;
  private readonly recordSqlLog: boolean;
  private readonly onQuery?: (entry: TursoQueryLogEntry) => void;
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

  constructor(client: Client, options: TursoD1AdapterOptions = {}) {
    if (!client || typeof client.execute !== 'function' || typeof client.batch !== 'function') {
      throw new TypeError('TursoD1Adapter requires a valid @libsql/client Client instance.');
    }
    this.client = client;
    this.strictMode = options.strictMode ?? true;
    this.maxParamsPerStatement = options.maxParamsPerStatement ?? MAX_D1_BOUND_PARAMS;
    this.maxBatchStatements = options.maxBatchStatements ?? MAX_D1_BATCH_STATEMENTS;
    this.ownsClient = options.ownsClient ?? false;
    this.recordSqlLog = options.recordSqlLog ?? true;
    this.onQuery = options.onQuery;
  }

  static fromConfig(config: Config, options: TursoD1AdapterOptions = {}): TursoD1Adapter {
    const client = createClient(config);
    return new TursoD1Adapter(client, { ...options, ownsClient: true });
  }

  prepare(query: string): TursoPreparedStatement {
    const sql = validateD1Sql(query);
    return new TursoPreparedStatement(this, sql, []);
  }

  async _executeFirst<T = Record<string, unknown>>(
    sql: string,
    bound: InValue[],
    colName?: string
  ): Promise<T | null> {
    const started = performance.now();
    const write = isWriteSql(sql);
    let success = false;
    let rowsReturned = 0;
    let rowsWritten = 0;
    try {
      const rs = await this.client.execute({ sql, args: bound });
      const rows = normalizeRows(rs);
      const durationMs = Math.max(0, performance.now() - started);
      const meta = buildD1Meta(rs, durationMs, sql, rows.length);
      rowsReturned = rows.length > 0 ? 1 : 0;
      rowsWritten = meta.rows_written;
      success = true;
      this.recordQuery({
        sql,
        via: 'first',
        durationMs,
        rowsReturned,
        rowsWritten,
        write,
        success: true,
      });
      if (rows.length === 0) return null;
      const firstRow = rows[0];
      if (colName !== undefined) {
        return (firstRow[colName] ?? null) as T;
      }
      return firstRow as T;
    } catch (err) {
      const durationMs = Math.max(0, performance.now() - started);
      if (!success) {
        this.telemetry.failedOperations += 1;
        this.recordQuery({
          sql,
          via: 'first',
          durationMs,
          rowsReturned,
          rowsWritten,
          write,
          success: false,
        });
      }
      throw err;
    }
  }

  async _executeAll<T = Record<string, unknown>>(
    sql: string,
    bound: InValue[]
  ): Promise<D1QueryResult<T>> {
    const started = performance.now();
    const write = isWriteSql(sql);
    let success = false;
    try {
      const rs = await this.client.execute({ sql, args: bound });
      const rows = normalizeRows(rs) as T[];
      const durationMs = Math.max(0, performance.now() - started);
      const meta = buildD1Meta(rs, durationMs, sql, rows.length);
      success = true;
      this.recordQuery({
        sql,
        via: 'all',
        durationMs,
        rowsReturned: rows.length,
        rowsWritten: meta.rows_written,
        write,
        success: true,
      });
      return {
        success: true,
        results: rows,
        meta,
      };
    } catch (err) {
      const durationMs = Math.max(0, performance.now() - started);
      if (!success) {
        this.telemetry.failedOperations += 1;
        this.recordQuery({
          sql,
          via: 'all',
          durationMs,
          rowsReturned: 0,
          rowsWritten: 0,
          write,
          success: false,
        });
      }
      throw err;
    }
  }

  async _executeRun(sql: string, bound: InValue[]): Promise<D1Result> {
    const started = performance.now();
    const write = isWriteSql(sql);
    let success = false;
    try {
      const rs = await this.client.execute({ sql, args: bound });
      const rows = normalizeRows(rs);
      const durationMs = Math.max(0, performance.now() - started);
      const meta = buildD1Meta(rs, durationMs, sql, rows.length);
      success = true;
      this.recordQuery({
        sql,
        via: 'run',
        durationMs,
        rowsReturned: rows.length,
        rowsWritten: meta.rows_written,
        write,
        success: true,
      });
      return {
        success: true,
        results: rows,
        meta,
      };
    } catch (err) {
      const durationMs = Math.max(0, performance.now() - started);
      if (!success) {
        this.telemetry.failedOperations += 1;
        this.recordQuery({
          sql,
          via: 'run',
          durationMs,
          rowsReturned: 0,
          rowsWritten: 0,
          write,
          success: false,
        });
      }
      throw err;
    }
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
    if (statements.length === 0) {
      return [];
    }
    if (this.strictMode && statements.length > this.maxBatchStatements) {
      throw new TursoD1ValidationError(
        'D1_BATCH_LIMIT_EXCEEDED',
        `Batch contains ${statements.length} statements, exceeding D1 limit of ${this.maxBatchStatements}.`
      );
    }

    const prepared: TursoPreparedStatement[] = statements.map((stmt, idx) => {
      if (
        !stmt ||
        typeof stmt !== 'object' ||
        !(TURSO_STMT_BRAND in stmt) ||
        !(stmt instanceof TursoPreparedStatement)
      ) {
        throw new TursoD1ValidationError(
          'D1_INVALID_BATCH_STATEMENT',
          `Batch statement at index ${idx} was not created by TursoD1Adapter.prepare().`
        );
      }
      validateD1Sql(stmt.sql);
      validateAndNormalizeD1Params(
        stmt.bound,
        this.maxParamsPerStatement,
        this.strictMode
      );
      return stmt;
    });

    const mapped: InStatement[] = prepared.map((st) => ({
      sql: st.sql,
      args: st.bound,
    }));

    const started = performance.now();
    this.telemetry.batchesExecuted += 1;
    let success = false;
    try {
      // Atomic write transaction guarantees all-or-nothing rollback on any statement failure.
      const resultSets = await this.client.batch(mapped, 'write');
      const totalDurationMs = Math.max(0, performance.now() - started);
      const perStmtDuration =
        prepared.length > 0 ? totalDurationMs / prepared.length : totalDurationMs;

      const out: Array<D1Result<T>> = resultSets.map((rs, idx) => {
        const stmt = prepared[idx];
        const rows = normalizeRows(rs) as T[];
        const meta = buildD1Meta(rs, perStmtDuration, stmt.sql, rows.length);
        this.recordQuery({
          sql: stmt.sql,
          via: 'batch',
          durationMs: perStmtDuration,
          rowsReturned: rows.length,
          rowsWritten: meta.rows_written,
          write: isWriteSql(stmt.sql),
          success: true,
        });
        return {
          success: true,
          results: rows,
          meta,
        };
      });
      success = true;
      return out;
    } catch (err) {
      const totalDurationMs = Math.max(0, performance.now() - started);
      if (!success) {
        this.telemetry.failedOperations += 1;
        this.telemetry.totalDurationMs += totalDurationMs;
        if (this.recordSqlLog) {
          this.telemetry.sqlLog.push({
            sql: `[BATCH(${prepared.length}) ROLLED BACK] ${prepared.map((s) => normalizeSqlForLog(s.sql)).join(' ; ')}`,
            via: 'batch',
            durationMs: totalDurationMs,
            rowsReturned: 0,
            rowsWritten: 0,
            success: false,
          });
        }
      }
      throw err;
    }
  }

  async exec(query: string): Promise<D1ExecResult> {
    const sql = validateD1Sql(query);
    const started = performance.now();
    this.telemetry.execCalls += 1;
    let success = false;
    try {
      await this.client.executeMultiple(sql);
      const durationMs = Math.max(0, performance.now() - started);
      const count = countSqlStatements(sql);
      success = true;
      this.telemetry.queriesExecuted += count;
      this.telemetry.totalDurationMs += durationMs;
      const entry: TursoQueryLogEntry = {
        sql: normalizeSqlForLog(sql),
        via: 'exec',
        durationMs,
        rowsReturned: 0,
        rowsWritten: 0,
        success: true,
      };
      if (this.recordSqlLog) {
        this.telemetry.sqlLog.push(entry);
      }
      this.onQuery?.(entry);
      return {
        count,
        duration: durationMs,
      };
    } catch (err) {
      const durationMs = Math.max(0, performance.now() - started);
      if (!success) {
        this.telemetry.failedOperations += 1;
        this.telemetry.totalDurationMs += durationMs;
        if (this.recordSqlLog) {
          this.telemetry.sqlLog.push({
            sql: normalizeSqlForLog(sql),
            via: 'exec',
            durationMs,
            rowsReturned: 0,
            rowsWritten: 0,
            success: false,
          });
        }
      }
      throw err;
    }
  }

  getTelemetry(): TursoQueryTelemetry {
    return {
      ...this.telemetry,
      sqlLog: [...this.telemetry.sqlLog],
    };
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
  }

  close(): void {
    if (this.ownsClient && !this.client.closed) {
      this.client.close();
    }
  }

  private recordQuery(opts: {
    sql: string;
    via: 'first' | 'all' | 'run' | 'batch';
    durationMs: number;
    rowsReturned: number;
    rowsWritten: number;
    write: boolean;
    success: boolean;
  }): void {
    this.telemetry.queriesExecuted += 1;
    if (opts.write) {
      this.telemetry.writeQueries += 1;
    } else {
      this.telemetry.readQueries += 1;
    }
    this.telemetry.rowsReturned += opts.rowsReturned;
    this.telemetry.rowsWritten += opts.rowsWritten;
    this.telemetry.totalDurationMs += opts.durationMs;
    if (isSelectStarSql(opts.sql)) {
      this.telemetry.selectStarQueries += 1;
    }
    const entry: TursoQueryLogEntry = {
      sql: normalizeSqlForLog(opts.sql),
      via: opts.via,
      durationMs: opts.durationMs,
      rowsReturned: opts.rowsReturned,
      rowsWritten: opts.rowsWritten,
      success: opts.success,
    };
    if (this.recordSqlLog) {
      this.telemetry.sqlLog.push(entry);
    }
    this.onQuery?.(entry);
  }
}

export function createTursoD1Adapter(
  client: Client,
  options: TursoD1AdapterOptions = {}
): TursoD1Adapter {
  return new TursoD1Adapter(client, options);
}

export function createTursoMemoryD1Adapter(
  options: TursoD1AdapterOptions = {}
): TursoD1Adapter {
  return TursoD1Adapter.fromConfig({ url: ':memory:' }, options);
}
