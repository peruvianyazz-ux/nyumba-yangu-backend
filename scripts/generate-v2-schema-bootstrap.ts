import fs from 'node:fs';
import path from 'node:path';

type BootstrapStep =
  | { kind: 'batch'; statements: string[] }
  | { kind: 'alter'; alters: Array<{ table: string; column: string; sql: string }> }
  | { kind: 'vendor_sale_uuids_backfill' }
  | { kind: 'coa_backfill' }
  | { kind: 'forecasts_ensure' }
  | { kind: 'runtime_gap_indexes' }
  | { kind: 'plan_vertical_sku_caps_seed' }
  | { kind: 'jobs_final' };

function splitSqlStatements(sql: string): string[] {
  const stmts: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let inTrigger = false;
  const lines = sql.split(/\r?\n/);
  for (const rawLine of lines) {
    let line = '';
    for (let i = 0; i < rawLine.length; i += 1) {
      const ch = rawLine[i];
      if (!inSingle && !inDouble && ch === '-' && rawLine[i + 1] === '-') {
        break;
      }
      if (ch === "'" && !inDouble) {
        if (inSingle && rawLine[i + 1] === "'") {
          line += "''";
          i += 1;
          continue;
        }
        inSingle = !inSingle;
      } else if (ch === '"' && !inSingle) {
        inDouble = !inDouble;
      }
      line += ch;
    }
    const trimmed = line.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    cur = cur ? `${cur} ${trimmed}` : trimmed;
    if (!inTrigger && /^CREATE\s+TRIGGER\b/i.test(cur)) {
      inTrigger = true;
    }
    if (!inSingle && !inDouble && cur.endsWith(';')) {
      if (inTrigger) {
        if (/\bEND\s*;$/i.test(cur)) {
          stmts.push(cur.slice(0, -1).trim());
          cur = '';
          inTrigger = false;
        }
      } else {
        stmts.push(cur.slice(0, -1).trim());
        cur = '';
      }
    }
  }
  if (cur.trim()) stmts.push(cur.trim());
  return stmts;
}

function isJobsEvolutionStatement(stmt: string): boolean {
  if (/^CREATE TABLE IF NOT EXISTS jobs(?:_v[23456789])?\b/i.test(stmt)) return true;
  if (/^INSERT OR IGNORE INTO jobs_v[23456789]\b/i.test(stmt)) return true;
  if (/^DROP TABLE jobs\b/i.test(stmt)) return true;
  if (/^ALTER TABLE jobs_v[23456789] RENAME TO jobs\b/i.test(stmt)) return true;
  if (/^CREATE INDEX IF NOT EXISTS idx_jobs_/i.test(stmt)) return true;
  return false;
}

function isForecastsEvolutionStatement(stmt: string): boolean {
  if (/^CREATE TABLE IF NOT EXISTS forecasts_v2\b/i.test(stmt)) return true;
  if (/^INSERT OR IGNORE INTO forecasts_v2\b/i.test(stmt)) return true;
  if (/^DROP TABLE forecasts\b/i.test(stmt)) return true;
  if (/^ALTER TABLE forecasts_v2 RENAME TO forecasts\b/i.test(stmt)) return true;
  if (/^CREATE INDEX IF NOT EXISTS idx_forecasts_(?:lookup|entity)\b/i.test(stmt)) return true;
  return false;
}

function isCoaBackfillStatement(stmt: string): boolean {
  return /^UPDATE\s+coa_accounts\b/i.test(stmt);
}

const CORE_BASE_DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS kv_store (k TEXT PRIMARY KEY, v TEXT NOT NULL, expires_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS encrypted_files (file_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, r2_key TEXT NOT NULL, size_bytes INTEGER NOT NULL, mime_type TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS shop_staff (id TEXT PRIMARY KEY, shop_uid TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'cashier', pin_salt TEXT NOT NULL, pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'active', created TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS vendor_states (uid TEXT PRIMARY KEY, payload TEXT NOT NULL, updated TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS vendor_listings (id TEXT PRIMARY KEY, vendor_uid TEXT NOT NULL, vendor_username TEXT NOT NULL, shop_name TEXT NOT NULL, county TEXT NOT NULL, town TEXT NOT NULL, exact_location TEXT NOT NULL, contact_info TEXT, allow_message INTEGER NOT NULL DEFAULT 1, product TEXT NOT NULL, brand TEXT, category TEXT NOT NULL, unit TEXT NOT NULL, price REAL NOT NULL, units_remaining REAL NOT NULL, updated TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS etims_counters (uid TEXT PRIMARY KEY, last_invc_no INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS etims_queue (id TEXT PRIMARY KEY, uid TEXT NOT NULL, receipt_id TEXT NOT NULL, invc_no INTEGER NOT NULL, org_invc_no INTEGER, rcpt_ty_cd TEXT NOT NULL DEFAULT 'S', mode TEXT NOT NULL DEFAULT 'oscu', payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'QUEUED_OFFLINE', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, created TEXT NOT NULL, updated TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS register_shifts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, register_name TEXT NOT NULL DEFAULT 'Counter 1', z_report_seq TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'OPEN', opened_by_id TEXT, opened_by_name TEXT NOT NULL, closed_by_id TEXT, closed_by_name TEXT, verified_by_name TEXT, opened_at TEXT NOT NULL, closed_at TEXT, opening_float_kes REAL NOT NULL DEFAULT 0, expected_cash_kes REAL, declared_cash_kes REAL, cash_variance_kes REAL, denominations_json TEXT, closing_notes TEXT, z_report_snapshot_json TEXT)`,
  `CREATE TABLE IF NOT EXISTS shift_cash_movements (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, shift_id TEXT NOT NULL, movement_type TEXT NOT NULL, amount_kes REAL NOT NULL, reason TEXT NOT NULL, recorded_by_id TEXT, recorded_by_name TEXT NOT NULL, authorized_by TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS pos_audit_events (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, shift_id TEXT, event_type TEXT NOT NULL, sku_id TEXT, sku_name TEXT, qty REAL, original_amount REAL, adjusted_amount REAL, delta_amount REAL, receipt_no TEXT, reason TEXT, staff_id TEXT, staff_name TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS daily_branch_summary (uid TEXT NOT NULL, branch_id TEXT NOT NULL DEFAULT 'main', business_date TEXT NOT NULL, receipt_count INTEGER NOT NULL DEFAULT 0, revenue_kes REAL NOT NULL DEFAULT 0, cost_kes REAL NOT NULL DEFAULT 0, profit_kes REAL NOT NULL DEFAULT 0, cash_kes REAL NOT NULL DEFAULT 0, mpesa_kes REAL NOT NULL DEFAULT 0, card_kes REAL NOT NULL DEFAULT 0, credit_kes REAL NOT NULL DEFAULT 0, tax_kes REAL NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (uid, branch_id, business_date))`,
  `CREATE TABLE IF NOT EXISTS pos_receipt_batches (batch_id TEXT PRIMARY KEY, uid TEXT NOT NULL, branch_id TEXT NOT NULL, business_date TEXT NOT NULL, line_count INTEGER NOT NULL, gross_total_kes REAL NOT NULL, items_gz BLOB NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS vendor_sale_uuids (uid TEXT NOT NULL, sale_uuid TEXT NOT NULL, receipt_id TEXT NOT NULL, receipt_no TEXT, created_at TEXT NOT NULL, PRIMARY KEY (uid, sale_uuid))`,
  `CREATE TABLE IF NOT EXISTS sales_external_refs (tenant_id TEXT NOT NULL, payment_method TEXT NOT NULL, external_ref TEXT NOT NULL, receipt_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, payment_method, external_ref))`,
  `CREATE TABLE IF NOT EXISTS mpesa_c2b_pool (trans_id TEXT PRIMARY KEY, uid TEXT NOT NULL, short_code TEXT NOT NULL, amount REAL NOT NULL, bill_ref TEXT, payer_name TEXT, msisdn TEXT, trans_time TEXT, status TEXT NOT NULL DEFAULT 'UNCLAIMED', claimed_receipt_id TEXT, received_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS coa_accounts (business_id TEXT NOT NULL, account_code TEXT NOT NULL, name TEXT NOT NULL, account_type TEXT NOT NULL, normal_side TEXT NOT NULL, subtype TEXT, vertical_tag TEXT, is_system INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, PRIMARY KEY (business_id, account_code))`,
  `CREATE TABLE IF NOT EXISTS coa_system_roles (business_id TEXT NOT NULL, role_key TEXT NOT NULL, account_code TEXT NOT NULL, verification_status TEXT NOT NULL DEFAULT 'VERIFIED', updated_at TEXT NOT NULL, PRIMARY KEY (business_id, role_key))`,
  `CREATE TABLE IF NOT EXISTS journal_entries (id TEXT PRIMARY KEY, business_id TEXT NOT NULL, entry_date TEXT NOT NULL, period_ym TEXT NOT NULL, source_type TEXT NOT NULL, source_id TEXT, memo TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'KES', fx_rate REAL NOT NULL DEFAULT 1, total_debit_kes REAL NOT NULL, total_credit_kes REAL NOT NULL, created_by TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS journal_lines (id TEXT PRIMARY KEY, journal_id TEXT NOT NULL, business_id TEXT NOT NULL, period_ym TEXT NOT NULL, account_code TEXT NOT NULL, debit_kes REAL NOT NULL DEFAULT 0, credit_kes REAL NOT NULL DEFAULT 0, line_memo TEXT, dimension_tag TEXT)`,
  `CREATE TABLE IF NOT EXISTS account_balances (business_id TEXT NOT NULL, account_code TEXT NOT NULL, period_ym TEXT NOT NULL, debit_total REAL NOT NULL DEFAULT 0, credit_total REAL NOT NULL DEFAULT 0, net_balance REAL NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (business_id, account_code, period_ym))`,
  `CREATE TABLE IF NOT EXISTS accounting_periods (business_id TEXT NOT NULL, period_ym TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SOFT_LOCKED', 'LOCKED')), locked_by TEXT, locked_at TEXT, lock_reason TEXT, fiscal_year INTEGER, soft_closed_by TEXT, soft_closed_at TEXT, closed_by TEXT, closed_at TEXT, closing_journal_id TEXT, checklist_snapshot_json TEXT, opened_next_period_ym TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (business_id, period_ym))`,
  `CREATE TABLE IF NOT EXISTS fixed_assets (id TEXT PRIMARY KEY, business_id TEXT NOT NULL, name TEXT NOT NULL, asset_category TEXT NOT NULL, purchase_date TEXT NOT NULL, cost_kes REAL NOT NULL, salvage_value_kes REAL NOT NULL DEFAULT 0, useful_life_months INTEGER NOT NULL DEFAULT 36, accumulated_dep_kes REAL NOT NULL DEFAULT 0, last_depreciated_ym TEXT, status TEXT NOT NULL DEFAULT 'ACTIVE', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS canonical_media (media_id TEXT PRIMARY KEY, canonical_id TEXT NOT NULL, content_hash TEXT NOT NULL, r2_key TEXT NOT NULL, mime_type TEXT NOT NULL DEFAULT 'image/webp', width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0, size_bytes INTEGER NOT NULL DEFAULT 0, inline_fallback TEXT, uploaded_by TEXT NOT NULL, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS marketplace_orders (id TEXT PRIMARY KEY, order_code TEXT NOT NULL UNIQUE, parent_checkout_id TEXT, business_id TEXT NOT NULL, shop_name TEXT NOT NULL, store_slug TEXT NOT NULL, shopper_hash TEXT NOT NULL, shopper_name TEXT NOT NULL, shopper_phone TEXT NOT NULL, fulfillment_mode TEXT NOT NULL, delivery_address TEXT, payment_method TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'PENDING_VENDOR_DIRECT', vendor_mpesa_ref TEXT, subtotal_kes REAL NOT NULL DEFAULT 0, discount_kes REAL NOT NULL DEFAULT 0, total_kes REAL NOT NULL DEFAULT 0, items_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'NEW', redeemed_sale_id TEXT, kra_rcpt_no TEXT, source_surface TEXT NOT NULL DEFAULT 'shop_subdomain', referral_tag TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS affiliate_attributions (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, code_type TEXT NOT NULL, shopper_hash TEXT NOT NULL, business_id TEXT NOT NULL, shop_name TEXT, sku_id TEXT, sku_name TEXT, promo_id TEXT, promo_title TEXT, discovery_timestamp TEXT NOT NULL, source_surface TEXT NOT NULL, referral_tag TEXT, discount_pct REAL NOT NULL DEFAULT 0, discount_kes REAL NOT NULL DEFAULT 0, order_total_kes REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'CLAIMED', sale_id TEXT, kra_rcpt_no TEXT, commission_rate_pct REAL NOT NULL DEFAULT 0, commission_amount_kes REAL NOT NULL DEFAULT 0, billed_cycle_ym TEXT, billed_invoice_id TEXT, redeemed_at TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS subscription_payments (id TEXT PRIMARY KEY, uid TEXT NOT NULL, username TEXT NOT NULL, shop_name TEXT, business_type TEXT, tier TEXT NOT NULL, billing TEXT NOT NULL, method TEXT NOT NULL, payment_purpose TEXT NOT NULL DEFAULT 'SUBSCRIPTION', amount_kes INTEGER NOT NULL, base_amount_kes INTEGER NOT NULL, discount_pct INTEGER NOT NULL DEFAULT 0, discount_kes INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending', phone TEXT, checkout_request_id TEXT, merchant_request_id TEXT, mpesa_receipt TEXT, reference TEXT, notes TEXT, source_platform TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, paid_at TEXT, marked_paid_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS vendor_subscription_overrides (uid TEXT PRIMARY KEY, username TEXT, shop_name TEXT, business_type TEXT, comp_free_tier TEXT, expires_at TEXT, lifetime_founding INTEGER NOT NULL DEFAULT 0, discount_pct INTEGER NOT NULL DEFAULT 0, reason TEXT, granted_by TEXT, granted_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS business_licenses (uid TEXT PRIMARY KEY, tier_id TEXT NOT NULL, billing TEXT NOT NULL, issued_at_ms INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, grace_days INTEGER NOT NULL DEFAULT 3, license_token TEXT NOT NULL, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS vendor_etims_billing (uid TEXT PRIMARY KEY, etims_enabled INTEGER NOT NULL DEFAULT 0, etims_expires_at TEXT, etims_source TEXT NOT NULL DEFAULT 'disabled', etims_override_reason TEXT, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sync_idempotency (business_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, table_name TEXT NOT NULL, row_key TEXT NOT NULL, status TEXT NOT NULL, result_json TEXT NOT NULL, created_at TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY (business_id, idempotency_key))`,
  `CREATE TABLE IF NOT EXISTS canonical_catalog (id TEXT PRIMARY KEY, name TEXT NOT NULL, canonical_key TEXT NOT NULL, department TEXT NOT NULL, category TEXT NOT NULL, brand TEXT, unit TEXT NOT NULL, specs TEXT, ref_price REAL NOT NULL DEFAULT 0, barcode TEXT, store_hint TEXT, county TEXT, search_text TEXT DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS transport_routes (id TEXT PRIMARY KEY, origin_county TEXT NOT NULL, origin_town TEXT NOT NULL, destination_county TEXT NOT NULL, destination_town TEXT NOT NULL, mode TEXT NOT NULL, operator_hint TEXT, distance_km REAL NOT NULL DEFAULT 0, est_duration_min INTEGER NOT NULL DEFAULT 0, fare_min_kes REAL NOT NULL DEFAULT 0, fare_max_kes REAL NOT NULL DEFAULT 0, fare_typical_kes REAL NOT NULL DEFAULT 0, notes TEXT)`,
  `CREATE TABLE IF NOT EXISTS business_type_configs (business_type TEXT NOT NULL, tier TEXT NOT NULL, max_skus INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (business_type, tier))`,
  `CREATE TABLE IF NOT EXISTS vendor_quota_snapshot (uid TEXT PRIMARY KEY, sku_count INTEGER NOT NULL DEFAULT 0, staff_count INTEGER NOT NULL DEFAULT 0, manager_count INTEGER NOT NULL DEFAULT 0, paid_until TEXT, updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS mpesa_payments (checkout_request_id TEXT PRIMARY KEY, merchant_request_id TEXT, ad_id TEXT NOT NULL, owner_uid TEXT NOT NULL, phone TEXT NOT NULL, amount INTEGER NOT NULL, payment_purpose TEXT NOT NULL DEFAULT 'AD_PROMOTION', status TEXT NOT NULL DEFAULT 'pending', mpesa_receipt TEXT, result_code INTEGER, result_desc TEXT, created TEXT NOT NULL, updated TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, owner_uid TEXT NOT NULL, owner_username TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, county TEXT NOT NULL, venue TEXT NOT NULL, event_date TEXT NOT NULL, event_time TEXT NOT NULL DEFAULT '10:00', entry_fee_kes INTEGER NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '', organizer_name TEXT NOT NULL, is_featured INTEGER NOT NULL DEFAULT 0, mpesa_receipt TEXT, created TEXT NOT NULL, updated TEXT NOT NULL, expires_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS admin_audit_logs (id TEXT PRIMARY KEY, actor_uid TEXT NOT NULL, actor_username TEXT NOT NULL, action TEXT NOT NULL, target_uid TEXT, target_username TEXT, reference TEXT, reason TEXT, amount_kes INTEGER, details TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS failed_stk_logs (id TEXT PRIMARY KEY, checkout_request_id TEXT, owner_uid TEXT NOT NULL, username TEXT, shop_name TEXT, payment_purpose TEXT NOT NULL, phone TEXT NOT NULL, amount_kes INTEGER NOT NULL, result_code INTEGER, error_message TEXT NOT NULL, created_at TEXT NOT NULL)`,
];

const migDir = path.resolve(process.cwd(), 'migrations');
const files = fs
  .readdirSync(migDir)
  .filter((f) => f >= '0020_' && f.endsWith('.sql'))
  .sort();

const steps: BootstrapStep[] = [];

const pushBatchStmt = (sql: string) => {
  const last = steps[steps.length - 1];
  if (last && last.kind === 'batch') {
    last.statements.push(sql);
  } else {
    steps.push({ kind: 'batch', statements: [sql] });
  }
};

const pushAlter = (table: string, column: string, sql: string) => {
  const last = steps[steps.length - 1];
  if (last && last.kind === 'alter') {
    last.alters.push({ table, column, sql });
  } else {
    steps.push({ kind: 'alter', alters: [{ table, column, sql }] });
  }
};

let jobsFinalEmitted = false;
let forecastsEnsureEmitted = false;

for (const file of files) {
  const raw = fs.readFileSync(path.join(migDir, file), 'utf8');
  const stmts = splitSqlStatements(raw);
  for (const stmt of stmts) {
    if (isJobsEvolutionStatement(stmt)) {
      if (file.startsWith('0067_') && !jobsFinalEmitted) {
        steps.push({ kind: 'jobs_final' });
        jobsFinalEmitted = true;
      }
      continue;
    }

    if (file.startsWith('0068_') && isForecastsEvolutionStatement(stmt)) {
      if (!forecastsEnsureEmitted) {
        steps.push({ kind: 'forecasts_ensure' });
        forecastsEnsureEmitted = true;
      }
      continue;
    }

    if (file.startsWith('0028_') && isCoaBackfillStatement(stmt)) {
      steps.push({ kind: 'coa_backfill' });
      continue;
    }

    if (/^UPDATE\s+vendor_sale_uuids\b/i.test(stmt)) {
      steps.push({ kind: 'vendor_sale_uuids_backfill' });
      continue;
    }

    const alterMatch = stmt.match(
      /^ALTER\s+TABLE\s+([a-zA-Z0-9_]+)\s+ADD\s+COLUMN\s+([a-zA-Z0-9_]+)\b/i
    );
    if (alterMatch) {
      pushAlter(alterMatch[1], alterMatch[2], stmt);
      continue;
    }

    if (
      file.startsWith('0086_') &&
      /^CREATE INDEX IF NOT EXISTS (?:idx_users_phone|idx_daily_branch_summary_uid_summary_date|idx_daily_branch_summary_uid_date|idx_vendor_sale_uuids_owner_created|idx_vendor_sale_uuids_uid)\b/i.test(
        stmt
      )
    ) {
      if (steps[steps.length - 1]?.kind !== 'runtime_gap_indexes') {
        steps.push({ kind: 'runtime_gap_indexes' });
      }
      continue;
    }

    if (
      file.startsWith('0084_') &&
      /^INSERT OR IGNORE INTO plan_vertical_sku_caps\b/i.test(stmt) &&
      /\bFROM business_type_configs\b/i.test(stmt)
    ) {
      steps.push({ kind: 'plan_vertical_sku_caps_seed' });
      continue;
    }

    pushBatchStmt(stmt);
  }
}

const outPath = path.resolve(process.cwd(), 'worker/modules/_shared/v2SchemaBootstrap.ts');
const content = `/* eslint-disable */
// AUTO-GENERATED from migrations/0020..0087 by scripts/generate-v2-schema-bootstrap.ts.
// In strict environments (production, staging, preview), ensureV2Schema performs a fast,
// read-only structural verification and fails closed with 503 SCHEMA_MIGRATION_REQUIRED if
// migrations are missing (zero runtime DDL replay).
// In local/test environments only, unmigrated SQLite databases can bootstrap safely once per DB binding.

import type { RuntimeEnvironmentInput } from '../../../src/shared/runtimeEnv.ts';
import type { Env } from '../../index.ts';
import {
  SchemaNotReadyError,
  isStrictSchemaEnvironment,
  verifyV2SchemaReady,
} from './schemaReadiness.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;
type BootstrapStep =
  | { kind: 'batch'; statements: string[] }
  | { kind: 'alter'; alters: Array<{ table: string; column: string; sql: string }> }
  | { kind: 'vendor_sale_uuids_backfill' }
  | { kind: 'coa_backfill' }
  | { kind: 'forecasts_ensure' }
  | { kind: 'runtime_gap_indexes' }
  | { kind: 'plan_vertical_sku_caps_seed' }
  | { kind: 'jobs_final' };

const MAX_D1_BATCH_STATEMENTS = 80;

const CORE_BASE_DDL_STATEMENTS: readonly string[] = ${JSON.stringify(CORE_BASE_DDL_STATEMENTS, null, 2)};

const JOBS_FINAL_CREATE_SQL = \`CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  type TEXT NOT NULL CHECK (
    type IN (
      'etims_submit',
      'notify_email',
      'notify_sms',
      'report_generate',
      'stock_sync',
      'affiliate_reconcile',
      'forecast_ingest',
      'recurring_journal',
      'gl_integrity_check',
      'schedule_release',
      'fixed_asset_depreciation',
      'real_estate_rent_invoicing',
      'analytics_aggregate',
      'model_backtest_monthly',
      'price_alert_eval',
      'price_alert_dispatch',
      'partner_feed_sync',
      'partner_image_sync'
    )
  ),
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'completed', 'failed', 'dead_letter')
  ),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_run_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  last_error TEXT,
  result_json TEXT,
  locked_by TEXT,
  locked_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, type, idempotency_key)
)\`;

const JOBS_V4_CREATE_SQL = \`CREATE TABLE IF NOT EXISTS jobs_v4 (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  type TEXT NOT NULL CHECK (
    type IN (
      'etims_submit',
      'notify_email',
      'notify_sms',
      'report_generate',
      'stock_sync',
      'affiliate_reconcile',
      'forecast_ingest',
      'recurring_journal',
      'gl_integrity_check',
      'schedule_release',
      'fixed_asset_depreciation',
      'real_estate_rent_invoicing',
      'analytics_aggregate',
      'model_backtest_monthly',
      'price_alert_eval',
      'price_alert_dispatch',
      'partner_feed_sync',
      'partner_image_sync'
    )
  ),
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'running', 'completed', 'failed', 'dead_letter')
  ),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_run_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  last_error TEXT,
  result_json TEXT,
  locked_by TEXT,
  locked_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, type, idempotency_key)
)\`;

const JOBS_INDEX_SQLS: readonly string[] = [
  'CREATE INDEX IF NOT EXISTS idx_jobs_due ON jobs (status, next_run_at ASC)',
  'CREATE INDEX IF NOT EXISTS idx_jobs_biz_status ON jobs (business_id, status, updated_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_jobs_status_updated ON jobs (status, updated_at DESC)',
  "CREATE INDEX IF NOT EXISTS idx_jobs_running_lease ON jobs (status, locked_at ASC, attempts, max_attempts, id) WHERE status = 'running'",
];

const V2_BOOTSTRAP_STEPS: readonly BootstrapStep[] = ${JSON.stringify(steps, null, 2)};

const ensuredV2Dbs = new WeakSet<Env['DB']>();
const inflightV2Dbs = new WeakMap<Env['DB'], Promise<void>>();

async function executeD1Batch(db: Env['DB'], sqls: readonly string[]): Promise<void> {
  if (sqls.length === 0) return;
  for (let i = 0; i < sqls.length; i += MAX_D1_BATCH_STATEMENTS) {
    const chunk = sqls.slice(i, i + MAX_D1_BATCH_STATEMENTS);
    const stmts: D1Statement[] = chunk.map((s) => db.prepare(s));
    if (typeof db.batch === 'function') {
      await db.batch(stmts);
    } else {
      for (const stmt of stmts) {
        await stmt.run();
      }
    }
  }
}

async function getTableColumns(
  db: Env['DB'],
  cache: Map<string, Set<string>>,
  tableName: string
): Promise<Set<string>> {
  const cached = cache.get(tableName);
  if (cached) return cached;
  const cols = new Set<string>();
  try {
    const safeName = tableName.replace(/[^a-zA-Z0-9_]/g, '');
    const res = await db.prepare(\`PRAGMA table_info("\${safeName}")\`).all<{ name: string }>();
    for (const row of res.results || []) {
      if (row?.name) cols.add(String(row.name).toLowerCase());
    }
  } catch {
    // Ignore PRAGMA errors on unusual drivers; caller falls back cleanly
  }
  cache.set(tableName, cols);
  return cols;
}

async function ensureJobsFinalTable(db: Env['DB']): Promise<void> {
  const existing = await db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'jobs' LIMIT 1")
    .first<{ sql: string | null }>()
    .catch(() => null);

  if (!existing) {
    await executeD1Batch(db, [JOBS_FINAL_CREATE_SQL, ...JOBS_INDEX_SQLS]);
    return;
  }

  if (existing.sql && existing.sql.includes('partner_image_sync')) {
    await executeD1Batch(db, JOBS_INDEX_SQLS);
    return;
  }

  await executeD1Batch(db, [
    JOBS_V4_CREATE_SQL,
    \`INSERT OR IGNORE INTO jobs_v4 (
      id, business_id, branch_id, type, payload, status, attempts, max_attempts,
      next_run_at, idempotency_key, last_error, result_json, locked_by, locked_at,
      completed_at, created_at, updated_at
    )
    SELECT
      id, business_id, branch_id, type, payload, status, attempts, max_attempts,
      next_run_at, idempotency_key, last_error, result_json, locked_by, locked_at,
      completed_at, created_at, updated_at
    FROM jobs\`,
    'DROP TABLE jobs',
    'ALTER TABLE jobs_v4 RENAME TO jobs',
    ...JOBS_INDEX_SQLS,
  ]);
}

const FORECASTS_FINAL_CREATE_SQL = \`CREATE TABLE IF NOT EXISTS forecasts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  branch_id TEXT NOT NULL DEFAULT 'main',
  entity_type TEXT NOT NULL
    CHECK (entity_type IN ('sku', 'category', 'branch', 'cash_branch', 'business')),
  entity_id TEXT NOT NULL,
  granularity TEXT NOT NULL DEFAULT 'day'
    CHECK (granularity IN ('day', 'week', 'month')),
  horizon INTEGER NOT NULL CHECK (horizon > 0 AND horizon <= 365),
  forecast_date TEXT NOT NULL,
  p10 REAL NOT NULL,
  p50 REAL NOT NULL,
  p90 REAL NOT NULL,
  model_id TEXT NOT NULL,
  model_version TEXT NOT NULL,
  selected_model TEXT,
  backtest_mape REAL,
  backtest_wape REAL,
  stockout_days_corrected INTEGER NOT NULL DEFAULT 0,
  generated_at TEXT NOT NULL,
  CHECK (p10 <= p50 AND p50 <= p90),
  UNIQUE (business_id, branch_id, entity_type, entity_id, granularity, horizon, forecast_date, model_version)
)\`;

const FORECASTS_INDEX_SQLS: readonly string[] = [
  'CREATE INDEX IF NOT EXISTS idx_forecasts_lookup ON forecasts (business_id, branch_id, entity_type, granularity, horizon, generated_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_forecasts_entity ON forecasts (business_id, entity_type, entity_id, granularity, forecast_date DESC)',
];

async function ensureForecastsSchemaSafe(
  db: Env['DB'],
  tableColsCache: Map<string, Set<string>>
): Promise<void> {
  const existing = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'forecasts' LIMIT 1")
    .first<{ name: string }>()
    .catch(() => null);

  if (!existing) {
    await executeD1Batch(db, [FORECASTS_FINAL_CREATE_SQL, ...FORECASTS_INDEX_SQLS]);
    tableColsCache.delete('forecasts');
    return;
  }

  // Non-destructive evolution only: NEVER DROP TABLE forecasts or RENAME forecasts_v2.
  const cols = await getTableColumns(db, tableColsCache, 'forecasts');
  const additiveCols: Array<{ col: string; sql: string }> = [
    {
      col: 'granularity',
      sql: "ALTER TABLE forecasts ADD COLUMN granularity TEXT NOT NULL DEFAULT 'day'",
    },
    { col: 'selected_model', sql: 'ALTER TABLE forecasts ADD COLUMN selected_model TEXT' },
    { col: 'backtest_mape', sql: 'ALTER TABLE forecasts ADD COLUMN backtest_mape REAL' },
    { col: 'backtest_wape', sql: 'ALTER TABLE forecasts ADD COLUMN backtest_wape REAL' },
    {
      col: 'stockout_days_corrected',
      sql: 'ALTER TABLE forecasts ADD COLUMN stockout_days_corrected INTEGER NOT NULL DEFAULT 0',
    },
  ];
  for (const item of additiveCols) {
    if (cols.has(item.col)) continue;
    try {
      await db.prepare(item.sql).run();
      cols.add(item.col);
    } catch {
      cols.add(item.col);
    }
  }
  await executeD1Batch(db, FORECASTS_INDEX_SQLS);
}

async function ensureCoaBackfillSafe(db: Env['DB']): Promise<void> {
  // Only backfill rows whose normal_balance is still NULL (legacy pre-0028 rows).
  // Never overwrite existing tenant COA names, parent_code, level, normal_balance, or system_role.
  const missingRow = await db
    .prepare(
      "SELECT 1 AS needs_backfill FROM coa_accounts WHERE business_id IS NOT NULL AND (normal_balance IS NULL OR TRIM(COALESCE(normal_balance, '')) = '') LIMIT 1"
    )
    .first<{ needs_backfill: number }>()
    .catch(() => null);

  if (!missingRow) {
    return;
  }

  await db
    .prepare(
      \`UPDATE coa_accounts
       SET
         normal_balance = CASE
           WHEN UPPER(COALESCE(normal_side, '')) IN ('DEBIT', 'CREDIT') THEN UPPER(normal_side)
           WHEN UPPER(account_type) IN ('ASSET', 'EXPENSE') THEN 'DEBIT'
           ELSE 'CREDIT'
         END,
         parent_code = COALESCE(
           parent_code,
           CASE
             WHEN account_code IN ('1000', '2000', '3000', '4000', '5000') THEN NULL
             WHEN account_code IN ('1005', '1105', '1200', '1340', '1490') THEN '1000'
             WHEN account_code IN ('1010', '1020', '1030') THEN '1005'
             WHEN account_code IN ('1100', '1150', '1190') THEN '1105'
             WHEN account_code = '1120' THEN '1100'
             WHEN account_code = '1300' THEN '1200'
             WHEN account_code = '1210' THEN '1300'
             WHEN account_code = '1350' THEN '1340'
             WHEN account_code IN ('1500', '1510') THEN '1490'
             WHEN account_code = '1520' THEN '1500'
             WHEN account_code IN ('2005', '2095', '2295') THEN '2000'
             WHEN account_code IN ('2010', '2190', '2990') THEN '2005'
             WHEN account_code IN ('2100', '2200') THEN '2095'
             WHEN account_code IN ('2300', '2400') THEN '2295'
             WHEN account_code = '2310' THEN '2300'
             WHEN account_code = '3005' THEN '3000'
             WHEN account_code IN ('3010', '3020', '3100') THEN '3005'
             WHEN account_code = '4005' THEN '4000'
             WHEN account_code IN ('4010', '4020', '4030', '4100') THEN '4005'
             WHEN account_code = '4015' THEN '4010'
             WHEN account_code = '4025' THEN '4020'
             WHEN account_code = '4035' THEN '4030'
             WHEN account_code IN ('5005', '5205') THEN '5000'
             WHEN account_code IN ('5010', '5105') THEN '5005'
             WHEN account_code = '5015' THEN '5010'
             WHEN account_code = '5106' THEN '5105'
             WHEN account_code IN ('5210', '5220', '5230', '5240', '5250', '5260') THEN '5205'
             WHEN account_code = '5215' THEN '5210'
             WHEN account_code = '5225' THEN '5220'
             WHEN account_code = '5235' THEN '5230'
             ELSE NULL
           END
         ),
         system_role = COALESCE(
           system_role,
           CASE account_code
             WHEN '1010' THEN 'cash'
             WHEN '1020' THEN 'mpesa'
             WHEN '1030' THEN 'bank'
             WHEN '1100' THEN 'receivables'
             WHEN '1120' THEN 'installment_receivables'
             WHEN '1150' THEN 'ecl_allowance'
             WHEN '1190' THEN 'inter_branch_due_from'
             WHEN '1300' THEN 'inventory'
             WHEN '1350' THEN 'vat_input'
             WHEN '1500' THEN 'fixed_assets'
             WHEN '1510' THEN 'accumulated_depreciation'
             WHEN '2010' THEN 'payables'
             WHEN '2100' THEN 'vat_output'
             WHEN '2190' THEN 'inter_branch_due_to'
             WHEN '2200' THEN 'payroll_liability'
             WHEN '2300' THEN 'deferred_revenue'
             WHEN '2310' THEN 'security_deposits'
             WHEN '2400' THEN 'warranty_reserve'
             WHEN '2990' THEN 'suspense'
             WHEN '3010' THEN 'capital'
             WHEN '3020' THEN 'retained_earnings'
             WHEN '3100' THEN 'drawings'
             WHEN '4010' THEN 'sales'
             WHEN '4020' THEN 'service_revenue'
             WHEN '4030' THEN 'sales_returns'
             WHEN '4100' THEN 'fx_gain_loss'
             WHEN '5010' THEN 'cogs'
             WHEN '5105' THEN 'shrinkage'
             WHEN '5210' THEN 'payroll_expense'
             WHEN '5215' THEN 'commission_expense'
             WHEN '5220' THEN 'fleet_expense'
             WHEN '5230' THEN 'operating_expense'
             WHEN '5240' THEN 'depreciation_expense'
             WHEN '5250' THEN 'bad_debt_expense'
             WHEN '5260' THEN 'affiliate_expense'
             ELSE NULL
           END
         )
       WHERE business_id IS NOT NULL AND (normal_balance IS NULL OR TRIM(COALESCE(normal_balance, '')) = '')\`
    )
    .run();
}

async function ensureRuntimeGapIndexesSafe(
  db: Env['DB'],
  tableColsCache: Map<string, Set<string>>
): Promise<void> {
  const userCols = await getTableColumns(db, tableColsCache, 'users');
  if (userCols.size > 0) {
    const missingUserCols: Array<{ col: string; sql: string }> = [
      { col: 'firebase_uid', sql: 'ALTER TABLE users ADD COLUMN firebase_uid TEXT' },
      { col: 'phone_number', sql: 'ALTER TABLE users ADD COLUMN phone_number TEXT' },
      {
        col: 'auth_provider',
        sql: "ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password'",
      },
      {
        col: 'has_local_password',
        sql: 'ALTER TABLE users ADD COLUMN has_local_password INTEGER NOT NULL DEFAULT 1',
      },
    ];
    for (const item of missingUserCols) {
      if (userCols.has(item.col)) continue;
      try {
        await db.prepare(item.sql).run();
        userCols.add(item.col);
      } catch {
        userCols.add(item.col);
      }
    }
    if (userCols.has('phone_number')) {
      await db.prepare('CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone_number)').run();
    }
  }

  const dailyCols = await getTableColumns(db, tableColsCache, 'daily_branch_summary');
  if (dailyCols.has('summary_date')) {
    await db
      .prepare(
        'CREATE INDEX IF NOT EXISTS idx_daily_branch_summary_uid_summary_date ON daily_branch_summary (uid, summary_date DESC)'
      )
      .run();
  } else if (dailyCols.has('business_date')) {
    await db
      .prepare(
        'CREATE INDEX IF NOT EXISTS idx_daily_branch_summary_uid_date ON daily_branch_summary (uid, business_date DESC)'
      )
      .run();
  }

  const uuidCols = await getTableColumns(db, tableColsCache, 'vendor_sale_uuids');
  if (uuidCols.has('owner_uid')) {
    await db
      .prepare(
        'CREATE INDEX IF NOT EXISTS idx_vendor_sale_uuids_owner_created ON vendor_sale_uuids (owner_uid, created_at DESC)'
      )
      .run();
  } else if (uuidCols.has('uid')) {
    await db
      .prepare(
        'CREATE INDEX IF NOT EXISTS idx_vendor_sale_uuids_uid ON vendor_sale_uuids (uid, created_at DESC)'
      )
      .run();
  }
}

async function ensurePlanVerticalSkuCapsSeedSafe(
  db: Env['DB'],
  tableColsCache: Map<string, Set<string>>
): Promise<void> {
  const btcCols = await getTableColumns(db, tableColsCache, 'business_type_configs');
  if (btcCols.has('tier') && btcCols.has('max_skus')) {
    await db
      .prepare(
        \`INSERT OR IGNORE INTO plan_vertical_sku_caps (
          id, plan_code, business_type, max_skus, effective_from, effective_to, active, updated_at
        )
        SELECT
          'pvsc_' || btc.tier || '_' || REPLACE(LOWER(btc.business_type), ' ', '_'),
          btc.tier,
          btc.business_type,
          btc.max_skus,
          '2025-01-01',
          NULL,
          1,
          btc.updated_at
        FROM business_type_configs btc\`
      )
      .run();
    return;
  }

  if (btcCols.has('free_max_skus')) {
    const tierPairs = [
      ['free', 'free_max_skus'],
      ['starter', 'starter_max_skus'],
      ['growth', 'growth_max_skus'],
      ['business', 'business_max_skus'],
      ['enterprise', 'enterprise_max_skus'],
    ] as const;
    for (const [tier, col] of tierPairs) {
      if (!btcCols.has(col)) continue;
      await db
        .prepare(
          \`INSERT OR IGNORE INTO plan_vertical_sku_caps (
            id, plan_code, business_type, max_skus, effective_from, effective_to, active, updated_at
          )
          SELECT
            'pvsc_\${tier}_' || REPLACE(LOWER(btc.business_type), ' ', '_'),
            '\${tier}',
            btc.business_type,
            btc.\${col},
            '2025-01-01',
            NULL,
            1,
            btc.updated_at
          FROM business_type_configs btc\`
        )
        .run();
    }
  }
}

async function runV2BootstrapLocalTest(db: Env['DB']): Promise<void> {
  await executeD1Batch(db, CORE_BASE_DDL_STATEMENTS);

  const tableColsCache = new Map<string, Set<string>>();

  const sessionCols = await getTableColumns(db, tableColsCache, 'sessions');
  if (sessionCols.size > 0 && !sessionCols.has('scope')) {
    try {
      await db.prepare("ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'full' CHECK (scope IN ('full', 'signin'))").run();
      sessionCols.add('scope');
    } catch {
      // A concurrent local/test bootstrap may have added the column.
      sessionCols.add('scope');
    }
  }

  const pre0020UserCols = await getTableColumns(db, tableColsCache, 'users');
  if (pre0020UserCols.size > 0) {
    for (const item of [
      { col: 'firebase_uid', sql: 'ALTER TABLE users ADD COLUMN firebase_uid TEXT' },
      { col: 'phone_number', sql: 'ALTER TABLE users ADD COLUMN phone_number TEXT' },
      {
        col: 'auth_provider',
        sql: "ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'password'",
      },
      {
        col: 'has_local_password',
        sql: 'ALTER TABLE users ADD COLUMN has_local_password INTEGER NOT NULL DEFAULT 1',
      },
    ]) {
      if (pre0020UserCols.has(item.col)) continue;
      try {
        await db.prepare(item.sql).run();
        pre0020UserCols.add(item.col);
      } catch {
        pre0020UserCols.add(item.col);
      }
    }
  }

  for (const step of V2_BOOTSTRAP_STEPS) {
    if (step.kind === 'batch') {
      await executeD1Batch(db, step.statements);
      continue;
    }

    if (step.kind === 'alter') {
      for (const alt of step.alters) {
        const cols = await getTableColumns(db, tableColsCache, alt.table);
        const colKey = alt.column.toLowerCase();
        if (cols.has(colKey)) continue;
        try {
          await db.prepare(alt.sql).run();
          cols.add(colKey);
        } catch {
          // Column may already exist from a concurrent caller or partial migration
          cols.add(colKey);
        }
      }
      continue;
    }

    if (step.kind === 'vendor_sale_uuids_backfill') {
      const cols = await getTableColumns(db, tableColsCache, 'vendor_sale_uuids');
      const ownerCol = cols.has('owner_uid') ? 'owner_uid' : cols.has('uid') ? 'uid' : null;
      if (ownerCol) {
        await db
          .prepare(
            \`UPDATE vendor_sale_uuids SET legal_entity_id = COALESCE(legal_entity_id, 'ent_' || \${ownerCol}), branch_id = COALESCE(NULLIF(branch_id, ''), 'main') WHERE legal_entity_id IS NULL OR branch_id IS NULL\`
          )
          .run();
      }
      continue;
    }

    if (step.kind === 'coa_backfill') {
      await ensureCoaBackfillSafe(db);
      continue;
    }

    if (step.kind === 'forecasts_ensure') {
      await ensureForecastsSchemaSafe(db, tableColsCache);
      continue;
    }

    if (step.kind === 'runtime_gap_indexes') {
      await ensureRuntimeGapIndexesSafe(db, tableColsCache);
      continue;
    }

    if (step.kind === 'plan_vertical_sku_caps_seed') {
      await ensurePlanVerticalSkuCapsSeedSafe(db, tableColsCache);
      continue;
    }

    if (step.kind === 'jobs_final') {
      await ensureJobsFinalTable(db);
    }
  }
}

async function verifyOrBootstrapV2Schema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  const initialCheck = await verifyV2SchemaReady(db);
  if (initialCheck.ready) {
    ensuredV2Dbs.add(db);
    return;
  }

  if (isStrictSchemaEnvironment(env)) {
    throw new SchemaNotReadyError(initialCheck.missing);
  }

  await runV2BootstrapLocalTest(db);

  const postCheck = await verifyV2SchemaReady(db);
  if (!postCheck.ready) {
    throw new SchemaNotReadyError(
      postCheck.missing,
      'Local/test schema bootstrap completed but required v2 schema objects are still missing.'
    );
  }

  ensuredV2Dbs.add(db);
}

export async function ensureV2Schema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  if (ensuredV2Dbs.has(db)) return;
  const pending = inflightV2Dbs.get(db);
  if (pending) {
    await pending;
    return;
  }
  const runPromise = verifyOrBootstrapV2Schema(db, env).finally(() => {
    inflightV2Dbs.delete(db);
  });
  inflightV2Dbs.set(db, runPromise);
  await runPromise;
}
`;

fs.writeFileSync(outPath, content, 'utf8');
console.log('Generated', outPath, 'steps:', steps.length, 'bytes:', Buffer.byteLength(content, 'utf8'));
