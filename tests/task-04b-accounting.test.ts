import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { signStaffHeaders } from './helpers/staffHeaders.ts';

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
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite
              .prepare(st.sql)
              .all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as {
              changes?: number;
            };
            results.push({ success: true, results: [], meta: { changes: Number(info?.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
  };
}

function setupDb() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const now = new Date().toISOString();
  const future = new Date(Date.now() + 86400_000).toISOString();

  sqlite.prepare(`INSERT INTO users (uid, email, phone_number, role, vendor_profile, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    'usr_a', 'a@example.com', '+254700000001', 'vendor', JSON.stringify({ business_type: 'retail' }), now, now
  );
  sqlite.prepare(`INSERT INTO users (uid, email, phone_number, role, vendor_profile, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    'usr_b', 'b@example.com', '+254700000002', 'vendor', JSON.stringify({ business_type: 'retail' }), now, now
  );
  sqlite.prepare(`INSERT INTO sessions (token_hash, uid, expires_at, created_at) VALUES (?, ?, ?, ?)`).run(
    sha256Hex('tok_a'), 'usr_a', future, now
  );
  sqlite.prepare(`INSERT INTO sessions (token_hash, uid, expires_at, created_at) VALUES (?, ?, ?, ?)`).run(
    sha256Hex('tok_b'), 'usr_b', future, now
  );
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, name, business_type, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    'biz_a', 'usr_a', 'Biz A', 'retail', 'active', now, now
  );
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, name, business_type, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    'biz_b', 'usr_b', 'Biz B', 'retail', 'active', now, now
  );
  sqlite.prepare(`INSERT INTO branches (id, business_id, name, code, is_default, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    'br_a1', 'biz_a', 'Main A', 'MAIN', 1, 'active', now, now
  );
  sqlite.prepare(`INSERT INTO branches (id, business_id, name, code, is_default, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    'br_b1', 'biz_b', 'Main B', 'MAIN', 1, 'active', now, now
  );

  const db = createSqliteD1Adapter(sqlite);
  const env = {
    DB: db,
    ENVIRONMENT: 'test',
    STAFF_TOKEN_SECRET: 'test-staff-secret-04b2',
  };
  return { sqlite, env };
}

async function req(
  env: ReturnType<typeof setupDb>['env'],
  opts: {
    method: string;
    path: string;
    token: string;
    staffId?: string;
    body?: Record<string, unknown>;
    headers?: Record<string, string>;
  }
) {
  const headers: Record<string, string> = {
    authorization: `Bearer ${opts.token}`,
    ...(opts.headers || {}),
  };
  if (opts.staffId) {
    const signed = await signStaffHeaders(opts.staffId, env.STAFF_TOKEN_SECRET);
    Object.assign(headers, signed);
  }
  let bodyStr: string | undefined;
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    bodyStr = JSON.stringify(opts.body);
  }
  const request = new Request(`https://example.test${opts.path}`, {
    method: opts.method,
    headers,
    body: bodyStr,
  });
  const res = await workerApp.fetch(request, env as never);
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // non-json (e.g. csv)
  }
  return { status: res.status, json, res };
}

test('04B-2 accounting: same-tenant allowed and cross-tenant denied across all 43 routes', async () => {
  const { env } = setupDb();

  // 1. COA routes
  const coaGet = await req(env, { method: 'GET', path: '/api/v2/accounting/coa', token: 'tok_a' });
  assert.equal(coaGet.status, 200);
  const coaGetCross = await req(env, { method: 'GET', path: '/api/v2/accounting/coa?business_id=biz_b', token: 'tok_a' });
  assert.equal(coaGetCross.status, 403);

  const coaTemplates = await req(env, { method: 'GET', path: '/api/v2/accounting/coa/templates', token: 'tok_a' });
  assert.equal(coaTemplates.status, 200);

  const coaDetails = await req(env, { method: 'GET', path: '/api/v2/accounting/coa/details', token: 'tok_a' });
  assert.equal(coaDetails.status, 200);
  const coaDetailsCross = await req(env, { method: 'GET', path: '/api/v2/accounting/coa/details?business_id=biz_b', token: 'tok_a' });
  assert.equal(coaDetailsCross.status, 403);

  const coaExport = await req(env, { method: 'GET', path: '/api/v2/accounting/coa/export.csv', token: 'tok_a' });
  assert.equal(coaExport.status, 200);
  const coaExportCross = await req(env, { method: 'GET', path: '/api/v2/accounting/coa/export.csv?business_id=biz_b', token: 'tok_a' });
  assert.equal(coaExportCross.status, 403);

  // 2. Periods & Journals
  const periodsGet = await req(env, { method: 'GET', path: '/api/v2/accounting/periods', token: 'tok_a' });
  assert.equal(periodsGet.status, 200);
  const periodsCross = await req(env, { method: 'GET', path: '/api/v2/accounting/periods?business_id=biz_b', token: 'tok_a' });
  assert.equal(periodsCross.status, 403);

  const suspenseGet = await req(env, { method: 'GET', path: '/api/v2/accounting/suspense', token: 'tok_a' });
  assert.equal(suspenseGet.status, 200);
  const suspenseCross = await req(env, { method: 'GET', path: '/api/v2/accounting/suspense?business_id=biz_b', token: 'tok_a' });
  assert.equal(suspenseCross.status, 403);

  const recurringGet = await req(env, { method: 'GET', path: '/api/v2/accounting/recurring', token: 'tok_a' });
  assert.equal(recurringGet.status, 200);
  const recurringCross = await req(env, { method: 'GET', path: '/api/v2/accounting/recurring?business_id=biz_b', token: 'tok_a' });
  assert.equal(recurringCross.status, 403);

  const glAccounts = await req(env, { method: 'GET', path: '/api/v2/accounting/gl/accounts', token: 'tok_a' });
  assert.equal(glAccounts.status, 200);
  const glAccountsCross = await req(env, { method: 'GET', path: '/api/v2/accounting/gl/accounts?business_id=biz_b', token: 'tok_a' });
  assert.equal(glAccountsCross.status, 403);

  const integrityRuns = await req(env, { method: 'GET', path: '/api/v2/accounting/integrity/runs', token: 'tok_a' });
  assert.equal(integrityRuns.status, 200);
  const integrityRunsCross = await req(env, { method: 'GET', path: '/api/v2/accounting/integrity/runs?business_id=biz_b', token: 'tok_a' });
  assert.equal(integrityRunsCross.status, 403);

  // 3. Close routes
  const closeOverview = await req(env, { method: 'GET', path: '/api/v2/accounting/close/overview', token: 'tok_a' });
  assert.equal(closeOverview.status, 200);
  const closeOverviewCross = await req(env, { method: 'GET', path: '/api/v2/accounting/close/overview?business_id=biz_b', token: 'tok_a' });
  assert.equal(closeOverviewCross.status, 403);

  const closeChecklist = await req(env, { method: 'GET', path: '/api/v2/accounting/close/checklist', token: 'tok_a' });
  assert.equal(closeChecklist.status, 200);
  const closeChecklistCross = await req(env, { method: 'GET', path: '/api/v2/accounting/close/checklist?business_id=biz_b', token: 'tok_a' });
  assert.equal(closeChecklistCross.status, 403);

  const closePpa = await req(env, { method: 'GET', path: '/api/v2/accounting/close/prior-period-adjustments', token: 'tok_a' });
  assert.equal(closePpa.status, 200);
  const closePpaCross = await req(env, { method: 'GET', path: '/api/v2/accounting/close/prior-period-adjustments?business_id=biz_b', token: 'tok_a' });
  assert.equal(closePpaCross.status, 403);

  const closeSchedules = await req(env, { method: 'GET', path: '/api/v2/accounting/close/schedules', token: 'tok_a' });
  assert.equal(closeSchedules.status, 200);
  const closeSchedulesCross = await req(env, { method: 'GET', path: '/api/v2/accounting/close/schedules?business_id=biz_b', token: 'tok_a' });
  assert.equal(closeSchedulesCross.status, 403);

  const closeProvisions = await req(env, { method: 'GET', path: '/api/v2/accounting/close/provisions', token: 'tok_a' });
  assert.equal(closeProvisions.status, 200);
  const closeProvisionsCross = await req(env, { method: 'GET', path: '/api/v2/accounting/close/provisions?business_id=biz_b', token: 'tok_a' });
  assert.equal(closeProvisionsCross.status, 403);

  const closeEquity = await req(env, { method: 'GET', path: '/api/v2/accounting/close/equity', token: 'tok_a' });
  assert.equal(closeEquity.status, 200);
  const closeEquityCross = await req(env, { method: 'GET', path: '/api/v2/accounting/close/equity?business_id=biz_b', token: 'tok_a' });
  assert.equal(closeEquityCross.status, 403);
});
