import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

interface SqlErrorEntry {
  sql: string;
  message: string;
}

function createStrictRecordingD1Adapter(sqlite: DatabaseSync) {
  const executedSqls: string[] = [];
  const sqlErrors: SqlErrorEntry[] = [];

  const recordSql = (sql: string) => {
    executedSqls.push(sql.replace(/\s+/g, ' ').trim());
  };

  const recordErr = (sql: string, err: unknown) => {
    sqlErrors.push({
      sql: sql.replace(/\s+/g, ' ').trim(),
      message: err instanceof Error ? err.message : String(err),
    });
  };

  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      recordSql(sql);
      try {
        const row = sqlite.prepare(sql).get(...(bound as never[])) as
          | Record<string, unknown>
          | undefined;
        if (!row) return null;
        if (colName) return (row[colName] ?? null) as T;
        return { ...row } as T;
      } catch (err) {
        recordErr(sql, err);
        throw err;
      }
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      recordSql(sql);
      try {
        const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<
          Record<string, unknown>
        >;
        return { results: rows.map((r) => ({ ...r }) as T) };
      } catch (err) {
        recordErr(sql, err);
        throw err;
      }
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      recordSql(sql);
      try {
        const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
        return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
      } catch (err) {
        recordErr(sql, err);
        throw err;
      }
    },
  });

  const db = {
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
          recordSql(st.sql);
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          try {
            if (isSelect || hasReturning) {
              const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
                Record<string, unknown>
              >;
              results.push({ success: true, results: rows.map((r) => ({ ...r })) });
            } else {
              const info = sqlite
                .prepare(st.sql)
                .run(...(st.bound as never[])) as { changes?: number };
              results.push({ success: true, meta: { changes: Number(info?.changes ?? 0) } });
            }
          } catch (err) {
            recordErr(st.sql, err);
            throw err;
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

  return { db, executedSqls, sqlErrors };
}

interface PragmaColInfo {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

function getTableColumns(sqlite: DatabaseSync, table: string): PragmaColInfo[] {
  return sqlite.prepare(`PRAGMA table_info('${table}')`).all() as unknown as PragmaColInfo[];
}

function getTableIndexes(sqlite: DatabaseSync, table: string) {
  const list = sqlite.prepare(`PRAGMA index_list('${table}')`).all() as Array<{
    seq: number;
    name: string;
    unique: number;
    origin: string;
    partial: number;
  }>;
  return list.map((idx) => ({
    name: idx.name,
    unique: idx.unique,
    origin: idx.origin,
    cols: (
      sqlite.prepare(`PRAGMA index_info('${idx.name}')`).all() as Array<{
        seqno: number;
        cid: number;
        name: string;
      }>
    ).map((c) => c.name),
  }));
}

function seedVendorWithSkus(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Mart`,
    county: 'Nairobi',
    town: 'Westlands',
    exact_location: 'Moi Ave',
    business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered',
    branch_ids: ['main', 'westlands'],
  });
  const paidUntil = new Date(Date.now() + 60 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [
      {
        id: `sku_${opts.uid}_1`,
        name: 'Sugar 2kg',
        category: 'Groceries',
        unit: 'pack',
        cost_price: 220,
        sell_price: 300,
        units_remaining: 100,
        reorder_level: 10,
        published: true,
        tax_ty_cd: 'B',
        updated: nowIso,
      },
    ],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
    etims_config: {
      mode: 'disabled',
      tax_regime: 'vat_registered',
      tin: '',
      bhf_id: '00',
      dvc_srl_no: '',
      env: 'sandbox',
      has_cmc_key: false,
      vscu_endpoint_url: 'http://127.0.0.1:8088',
      default_tax_ty_cd: 'B',
      prices_tax_inclusive: true,
      catering_or_levy_pct: 0,
      auto_fiscalize_pos: false,
      last_invc_no: 0,
      last_synced_at: null,
    },
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, vendorProfile, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'm1-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated) VALUES (?, ?, ?)`
    )
    .run(opts.uid, statePayload, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO organisations (id, owner_uid, name, created_at, updated_at)
       VALUES (?, ?, 'M1 Org', ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, 'M1 Ltd', 1, ?, ?)`
    )
    .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, default_branch_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Retail & Wholesale', 'M1 Test Mart', 'main', 'ACTIVE', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `le_${opts.uid}`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `le_${opts.uid}`, nowIso, nowIso);
}

test('M1.1: Applying all migrations to an empty DB yields exact v2SchemaBootstrap layouts, defaults, PKs, indexes, and later-migration columns', () => {
  const sqlite = new DatabaseSync(':memory:');
  const applied = applySqliteMigrations(sqlite);
  assert.ok(applied.includes('0015_pricing_tax_batch_fts.sql'));
  assert.ok(applied.includes('0018_business_type_configs_etims_addon_offline_uuid.sql'));
  assert.ok(applied.includes('0023_org_hierarchy_and_rbac.sql'));
  assert.ok(applied.includes('0026_documents_r2_storage.sql'));
  assert.ok(applied.includes('0086_reconcile_runtime_schema_gaps.sql'));

  // 1. daily_branch_summary
  assert.deepEqual(
    getTableColumns(sqlite, 'daily_branch_summary').map((c) => ({
      name: c.name,
      type: c.type,
      notnull: c.notnull,
      dflt: c.dflt_value,
      pk: c.pk,
    })),
    [
      { name: 'uid', type: 'TEXT', notnull: 1, dflt: null, pk: 1 },
      { name: 'branch_id', type: 'TEXT', notnull: 1, dflt: "'main'", pk: 2 },
      { name: 'business_date', type: 'TEXT', notnull: 1, dflt: null, pk: 3 },
      { name: 'receipt_count', type: 'INTEGER', notnull: 1, dflt: '0', pk: 0 },
      { name: 'revenue_kes', type: 'REAL', notnull: 1, dflt: '0', pk: 0 },
      { name: 'cost_kes', type: 'REAL', notnull: 1, dflt: '0', pk: 0 },
      { name: 'profit_kes', type: 'REAL', notnull: 1, dflt: '0', pk: 0 },
      { name: 'cash_kes', type: 'REAL', notnull: 1, dflt: '0', pk: 0 },
      { name: 'mpesa_kes', type: 'REAL', notnull: 1, dflt: '0', pk: 0 },
      { name: 'card_kes', type: 'REAL', notnull: 1, dflt: '0', pk: 0 },
      { name: 'credit_kes', type: 'REAL', notnull: 1, dflt: '0', pk: 0 },
      { name: 'tax_kes', type: 'REAL', notnull: 1, dflt: '0', pk: 0 },
      { name: 'updated_at', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'legal_entity_id', type: 'TEXT', notnull: 0, dflt: null, pk: 0 },
    ]
  );
  const dailyIdx = getTableIndexes(sqlite, 'daily_branch_summary').find(
    (i) => i.name === 'idx_daily_branch_summary_uid_date'
  );
  assert.ok(dailyIdx);
  assert.deepEqual(dailyIdx.cols, ['uid', 'business_date']);

  // 2. pos_receipt_batches
  assert.deepEqual(
    getTableColumns(sqlite, 'pos_receipt_batches').map((c) => ({
      name: c.name,
      type: c.type,
      notnull: c.notnull,
      dflt: c.dflt_value,
      pk: c.pk,
    })),
    [
      { name: 'batch_id', type: 'TEXT', notnull: 0, dflt: null, pk: 1 },
      { name: 'uid', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'branch_id', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'business_date', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'line_count', type: 'INTEGER', notnull: 1, dflt: null, pk: 0 },
      { name: 'gross_total_kes', type: 'REAL', notnull: 1, dflt: null, pk: 0 },
      { name: 'items_gz', type: 'BLOB', notnull: 1, dflt: null, pk: 0 },
      { name: 'created_at', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'legal_entity_id', type: 'TEXT', notnull: 0, dflt: null, pk: 0 },
      { name: 'r2_key', type: 'TEXT', notnull: 0, dflt: null, pk: 0 },
      { name: 'document_id', type: 'TEXT', notnull: 0, dflt: null, pk: 0 },
    ]
  );
  const batchIdx = getTableIndexes(sqlite, 'pos_receipt_batches').find(
    (i) => i.name === 'idx_pos_receipt_batches_uid_date'
  );
  assert.ok(batchIdx);
  assert.deepEqual(batchIdx.cols, ['uid', 'business_date']);

  // 3. business_licenses
  assert.deepEqual(
    getTableColumns(sqlite, 'business_licenses').map((c) => ({
      name: c.name,
      type: c.type,
      notnull: c.notnull,
      dflt: c.dflt_value,
      pk: c.pk,
    })),
    [
      { name: 'uid', type: 'TEXT', notnull: 0, dflt: null, pk: 1 },
      { name: 'tier_id', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'billing', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'issued_at_ms', type: 'INTEGER', notnull: 1, dflt: null, pk: 0 },
      { name: 'expires_at_ms', type: 'INTEGER', notnull: 1, dflt: null, pk: 0 },
      { name: 'grace_days', type: 'INTEGER', notnull: 1, dflt: '3', pk: 0 },
      { name: 'license_token', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'updated_at', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
    ]
  );

  // 4. vendor_sale_uuids
  assert.deepEqual(
    getTableColumns(sqlite, 'vendor_sale_uuids').map((c) => ({
      name: c.name,
      type: c.type,
      notnull: c.notnull,
      dflt: c.dflt_value,
      pk: c.pk,
    })),
    [
      { name: 'uid', type: 'TEXT', notnull: 1, dflt: null, pk: 1 },
      { name: 'sale_uuid', type: 'TEXT', notnull: 1, dflt: null, pk: 2 },
      { name: 'receipt_id', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'receipt_no', type: 'TEXT', notnull: 0, dflt: null, pk: 0 },
      { name: 'created_at', type: 'TEXT', notnull: 1, dflt: null, pk: 0 },
      { name: 'legal_entity_id', type: 'TEXT', notnull: 0, dflt: null, pk: 0 },
      { name: 'branch_id', type: 'TEXT', notnull: 0, dflt: null, pk: 0 },
    ]
  );
  const uuidIdxs = getTableIndexes(sqlite, 'vendor_sale_uuids');
  assert.deepEqual(
    uuidIdxs.find((i) => i.name === 'idx_vendor_sale_uuids_receipt')?.cols,
    ['uid', 'receipt_id']
  );
  assert.deepEqual(
    uuidIdxs.find((i) => i.name === 'idx_vendor_sale_uuids_uid')?.cols,
    ['uid', 'created_at']
  );
});

test('M1.2: Empty DB migrated with migrations/ runs EVERY Worker INSERT for all 4 tables in production mode with zero DDL and zero SQL errors', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);

  const uid = 'biz_m1_worker';
  const token = 'tok_m1_worker';
  seedVendorWithSkus(sqlite, { uid, username: 'm1_shop', token });

  const recorder = createStrictRecordingD1Adapter(sqlite);
  const env = {
    DB: recorder.db,
    ENVIRONMENT: 'production',
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://maze.local',
    MAZE_LICENSE_SECRET: crypto.randomBytes(32).toString('hex'),
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  // 1. vendor_sale_uuids INSERT (worker/index.ts:8819 via POST /api/business/sales)
  const saleUuid = '11111111-2222-4333-8444-555555555555';
  const saleRes = await workerApp.fetch(
    new Request('https://maze.local/api/business/sales', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        date: '2026-05-12',
        items: [
          {
            sku_id: `sku_${uid}_1`,
            qty: 2,
            unit_price: 300,
            payment_method: 'cash',
            sale_uuid: saleUuid,
          },
        ],
      }),
    }),
    env
  );
  assert.equal(saleRes.status, 200);
  const uuidRows = sqlite
    .prepare('SELECT uid, sale_uuid, receipt_id, receipt_no, created_at FROM vendor_sale_uuids WHERE uid = ?')
    .all(uid) as Array<{ uid: string; sale_uuid: string; receipt_id: string; receipt_no: string | null; created_at: string }>;
  assert.equal(uuidRows.length, 1);
  assert.equal(uuidRows[0].sale_uuid, saleUuid);
  assert.ok(uuidRows[0].receipt_id);
  assert.ok(uuidRows[0].created_at);

  // 2 & 3. pos_receipt_batches INSERT (worker/index.ts:12193) + daily_branch_summary INSERT & ON CONFLICT UPDATE (worker/index.ts:12201)
  const batch1Res = await workerApp.fetch(
    new Request('https://maze.local/api/business/sales/batch', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        batch_id: 'bat_m1_1',
        branch_id: 'main',
        business_date: '2026-05-12',
        lines: [{ s: `sku_${uid}_1`, q: 1, p: 300, m: 'c', r: 'R-M1-1' }],
      }),
    }),
    env
  );
  assert.equal(batch1Res.status, 200);

  const batch2Res = await workerApp.fetch(
    new Request('https://maze.local/api/business/sales/batch', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        batch_id: 'bat_m1_2',
        branch_id: 'main',
        business_date: '2026-05-12',
        lines: [{ s: `sku_${uid}_1`, q: 2, p: 300, m: 'm', r: 'R-M1-2' }],
      }),
    }),
    env
  );
  assert.equal(batch2Res.status, 200);

  const batchRows = sqlite
    .prepare('SELECT batch_id, uid, branch_id, business_date, line_count, gross_total_kes, items_gz, created_at FROM pos_receipt_batches WHERE uid = ? ORDER BY batch_id')
    .all(uid) as Array<{
      batch_id: string;
      uid: string;
      branch_id: string;
      business_date: string;
      line_count: number;
      gross_total_kes: number;
      items_gz: Uint8Array;
      created_at: string;
    }>;
  assert.equal(batchRows.length, 2);
  assert.equal(batchRows[0].batch_id, 'bat_m1_1');
  assert.equal(batchRows[0].gross_total_kes, 300);
  assert.equal(batchRows[1].batch_id, 'bat_m1_2');
  assert.equal(batchRows[1].gross_total_kes, 600);
  assert.ok(batchRows[0].items_gz instanceof Uint8Array && batchRows[0].items_gz.byteLength > 0);

  const summaryRows = sqlite
    .prepare(
      'SELECT uid, branch_id, business_date, receipt_count, revenue_kes, cost_kes, profit_kes, cash_kes, mpesa_kes, card_kes, credit_kes, tax_kes, updated_at FROM daily_branch_summary WHERE uid = ?'
    )
    .all(uid) as Array<Record<string, unknown>>;
  assert.equal(summaryRows.length, 1);
  assert.equal(summaryRows[0].branch_id, 'main');
  assert.equal(summaryRows[0].business_date, '2026-05-12');
  assert.equal(summaryRows[0].receipt_count, 2);
  assert.equal(summaryRows[0].revenue_kes, 900);
  assert.equal(summaryRows[0].cash_kes, 300);
  assert.equal(summaryRows[0].mpesa_kes, 600);

  // 4. business_licenses INSERT via syncSignedBusinessLicense (worker/modules/entitlements/service.ts:915)
  const refreshRes = await workerApp.fetch(
    new Request('https://maze.local/api/business/license/refresh', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ billing: 'monthly' }),
    }),
    env
  );
  assert.equal(refreshRes.status, 200);
  const licRow1 = sqlite
    .prepare('SELECT uid, tier_id, billing, issued_at_ms, expires_at_ms, grace_days, license_token, updated_at FROM business_licenses WHERE uid = ?')
    .get(uid) as Record<string, unknown> | undefined;
  assert.ok(licRow1);
  assert.equal(licRow1.billing, 'monthly');
  assert.ok(typeof licRow1.license_token === 'string' && licRow1.license_token.length > 10);

  // 5 & 6. business_licenses INSERT via issueWorkerSignedLicense (worker/index.ts:3767) and activatePaidSubscriptionEdge (worker/index.ts:3817)
  const freeCheckoutRes = await workerApp.fetch(
    new Request('https://maze.local/api/business/subscription/checkout', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ tier: 'free', billing: 'annual' }),
    }),
    env
  );
  assert.equal(freeCheckoutRes.status, 200);
  const licRow2 = sqlite
    .prepare('SELECT uid, tier_id, billing, issued_at_ms, expires_at_ms, grace_days, license_token, updated_at FROM business_licenses WHERE uid = ?')
    .get(uid) as Record<string, unknown> | undefined;
  assert.ok(licRow2);
  assert.equal(licRow2.tier_id, 'free');
  assert.equal(licRow2.billing, 'annual');

  // Verify every single Worker SQL statement succeeded without relying on .catch(() => undefined)
  assert.deepEqual(recorder.sqlErrors, [], `Worker SQL errors occurred: ${JSON.stringify(recorder.sqlErrors)}`);

  // Verify zero DDL ran during production Worker execution
  const runtimeDdls = recorder.executedSqls.filter((s) => /^(CREATE|DROP|ALTER)\s+/i.test(s));
  assert.deepEqual(runtimeDdls, [], `Unexpected runtime DDL executed: ${runtimeDdls.join(' | ')}`);
});

test('M1.3: Migrated constraints, defaults, and nullable columns reject invalid writes and honor defaults', () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);

  // daily_branch_summary defaults branch_id to 'main' and numeric totals to 0
  sqlite
    .prepare('INSERT INTO daily_branch_summary (uid, business_date, updated_at) VALUES (?, ?, ?)')
    .run('u1', '2026-05-12', '2026-05-12T00:00:00Z');
  const dbsRow = sqlite
    .prepare('SELECT branch_id, receipt_count, revenue_kes, tax_kes FROM daily_branch_summary WHERE uid = ?')
    .get('u1') as { branch_id: string; receipt_count: number; revenue_kes: number; tax_kes: number };
  assert.equal(dbsRow.branch_id, 'main');
  assert.equal(dbsRow.receipt_count, 0);
  assert.equal(dbsRow.revenue_kes, 0);
  assert.equal(dbsRow.tax_kes, 0);

  // Negative: duplicate composite PK (uid, branch_id, business_date) fails
  assert.throws(() =>
    sqlite
      .prepare('INSERT INTO daily_branch_summary (uid, branch_id, business_date, updated_at) VALUES (?, ?, ?, ?)')
      .run('u1', 'main', '2026-05-12', '2026-05-12T00:00:00Z')
  );

  // Negative: pos_receipt_batches requires NOT NULL branch_id (no default)
  assert.throws(() =>
    sqlite
      .prepare(
        'INSERT INTO pos_receipt_batches (batch_id, uid, business_date, line_count, gross_total_kes, items_gz, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run('bat_neg', 'u1', '2026-05-12', 1, 100, Buffer.from([1, 2]), '2026-05-12T00:00:00Z')
  );

  // business_licenses defaults grace_days to 3, rejects missing license_token
  sqlite
    .prepare(
      'INSERT INTO business_licenses (uid, tier_id, billing, issued_at_ms, expires_at_ms, license_token, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run('u1', 'starter', 'monthly', 1000, 2000, 'tok_json', '2026-05-12T00:00:00Z');
  const licDefault = sqlite
    .prepare('SELECT grace_days FROM business_licenses WHERE uid = ?')
    .get('u1') as { grace_days: number };
  assert.equal(licDefault.grace_days, 3);

  assert.throws(() =>
    sqlite
      .prepare(
        'INSERT INTO business_licenses (uid, tier_id, billing, issued_at_ms, expires_at_ms, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run('u2', 'starter', 'monthly', 1000, 2000, '2026-05-12T00:00:00Z')
  );

  // vendor_sale_uuids allows nullable receipt_no, rejects missing uid / duplicate PK, and has no owner_uid column
  sqlite
    .prepare('INSERT INTO vendor_sale_uuids (uid, sale_uuid, receipt_id, receipt_no, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('u1', 'uuid-1', 'rcpt-1', null, '2026-05-12T00:00:00Z');
  const uuidRow = sqlite
    .prepare('SELECT receipt_no FROM vendor_sale_uuids WHERE uid = ? AND sale_uuid = ?')
    .get('u1', 'uuid-1') as { receipt_no: string | null };
  assert.equal(uuidRow.receipt_no, null);

  assert.throws(() =>
    sqlite
      .prepare('INSERT INTO vendor_sale_uuids (uid, sale_uuid, receipt_id, created_at) VALUES (?, ?, ?, ?)')
      .run('u1', 'uuid-1', 'rcpt-2', '2026-05-12T00:00:00Z')
  );
  assert.throws(() =>
    sqlite
      .prepare('INSERT INTO vendor_sale_uuids (owner_uid, sale_uuid, receipt_id, created_at) VALUES (?, ?, ?, ?)')
      .run('u1', 'uuid-2', 'rcpt-2', '2026-05-12T00:00:00Z')
  );
});
