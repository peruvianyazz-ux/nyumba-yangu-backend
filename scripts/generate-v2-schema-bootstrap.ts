import fs from 'node:fs';
import path from 'node:path';

type BootstrapStep =
  | { kind: 'batch'; statements: string[] }
  | { kind: 'alter'; alters: Array<{ table: string; column: string; sql: string }> }
  | { kind: 'vendor_sale_uuids_backfill' }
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

    pushBatchStmt(stmt);
  }
}

const outPath = path.resolve(process.cwd(), 'worker/modules/_shared/v2SchemaBootstrap.ts');
const content = `/* eslint-disable */
// AUTO-GENERATED from migrations/0020..0066 by scripts/generate-v2-schema-bootstrap.ts.
// Ensures Cloudflare D1 databases missing recent migrations automatically bootstrap
// all ERP, Ledger, and Business v2 tables, columns, indexes, triggers, and seed rules
// idempotently on first worker module request.

import type { Env } from '../../index.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;
type BootstrapStep =
  | { kind: 'batch'; statements: string[] }
  | { kind: 'alter'; alters: Array<{ table: string; column: string; sql: string }> }
  | { kind: 'vendor_sale_uuids_backfill' }
  | { kind: 'jobs_final' };

const V2_SCHEMA_KV_KEY = 'schema:v2_erp_all_v23';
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

async function runV2Bootstrap(db: Env['DB']): Promise<void> {
  try {
    const marker = await db
      .prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
      .bind(V2_SCHEMA_KV_KEY)
      .first<{ v: string }>()
      .catch(() => null);
    if (marker?.v === '1') {
      ensuredV2Dbs.add(db);
      return;
    }
  } catch {
    // kv_store may not exist yet; proceed with bootstrap
  }

  try {
    const [tablesRow, jobsRow, approvalCols, expenseCols, pfTxCols, adWalletTxCols] = await Promise.all([
      db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table' AND name IN ('ar_customers', 'salon_services', 'fleet_vehicles', 'workflow_definitions', 'produce_sourcing_batches', 'approvals', 'hw_contractors', 'warranty_registrations', 'repair_orders', 'fashion_collections', 'linen_fabric_rolls', 'kitchen_set_definitions', 'furniture_custom_orders', 'bookshop_isbn_catalogue', 'bookshop_school_orders', 'erp_events', 'event_qr_tickets', 'rental_equipment', 'rental_contracts', 're_properties', 're_leases', 'isp_plans', 'isp_subscribers', 'energy_solar_quotes', 'energy_payg_plans', 'agrovet_products', 'agrovet_batches', 'pharmacy_medicines', 'pharmacy_batches', 'pharmacy_drug_interactions', 'regulatory_rules', 'daily_sku_branch_summary', 'daily_category_summary', 'daily_cash_summary', 'model_registry', 'forecasts', 'analytics_api_keys', 'model_governance_rules', 'model_governance_profiles', 'analytic_figure_provenance', 'analytic_figure_overrides', 'model_backtest_runs', 'price_intelligence_rules', 'canonical_price_history', 'canonical_product_substitutes', 'price_alerts', 'price_alert_deliveries', 'pf_project_plans', 'pf_project_plan_items', 'pf_project_plan_rules', 'partners', 'partner_rules', 'partner_commission_schedules', 'partner_feed_runs', 'partner_catalog_items', 'partner_clicks', 'partner_conversions', 'partner_reconciliations', 'partner_reconciliation_lines', 'ad_pricing_rules', 'ad_wallets', 'ad_wallet_transactions', 'ad_campaigns', 'ad_dedup_buckets', 'ad_telemetry_events', 'ad_daily_metrics', 'ad_conversions', 'ad_paid_event_promos')"
        )
        .first<{ cnt: number }>()
        .catch(() => null),
      db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'jobs' LIMIT 1")
        .first<{ sql: string | null }>()
        .catch(() => null),
      db
        .prepare('PRAGMA table_info("approvals")')
        .all<{ name: string }>()
        .catch(() => ({ results: [] as Array<{ name: string }> })),
      db
        .prepare('PRAGMA table_info("event_expenses")')
        .all<{ name: string }>()
        .catch(() => ({ results: [] as Array<{ name: string }> })),
      db
        .prepare('PRAGMA table_info("pf_transactions")')
        .all<{ name: string }>()
        .catch(() => ({ results: [] as Array<{ name: string }> })),
      db
        .prepare('PRAGMA table_info("ad_wallet_transactions")')
        .all<{ name: string }>()
        .catch(() => ({ results: [] as Array<{ name: string }> })),
    ]);
    const hasApprovalWf = (approvalCols.results || []).some(
      (c) => String(c.name).toLowerCase() === 'workflow_instance_id'
    );
    const hasExpenseStage = (expenseCols.results || []).some(
      (c) => String(c.name).toLowerCase() === 'expense_stage'
    );
    const hasPfPlanLink = (pfTxCols.results || []).some(
      (c) => String(c.name).toLowerCase() === 'project_plan_id'
    );
    const hasAdWalletCbHash = (adWalletTxCols.results || []).some(
      (c) => String(c.name).toLowerCase() === 'callback_token_hash'
    );
    if (
      Number(tablesRow?.cnt || 0) === 68 &&
      Boolean(jobsRow?.sql && jobsRow.sql.includes('partner_image_sync')) &&
      hasApprovalWf &&
      hasExpenseStage &&
      hasPfPlanLink &&
      hasAdWalletCbHash
    ) {
      await db
        .prepare(
          'INSERT INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL) ON CONFLICT(k) DO UPDATE SET v = excluded.v, expires_at = NULL'
        )
        .bind(V2_SCHEMA_KV_KEY, '1')
        .run()
        .catch(() => {});
      ensuredV2Dbs.add(db);
      return;
    }
  } catch {
    // Proceed with full idempotent bootstrap
  }

  await executeD1Batch(db, CORE_BASE_DDL_STATEMENTS);

  const tableColsCache = new Map<string, Set<string>>();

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
          // Column may already exist from a concurrent isolate or earlier partial migration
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

    if (step.kind === 'jobs_final') {
      await ensureJobsFinalTable(db);
    }
  }

  try {
    await db
      .prepare(
        'INSERT INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL) ON CONFLICT(k) DO UPDATE SET v = excluded.v, expires_at = NULL'
      )
      .bind(V2_SCHEMA_KV_KEY, '1')
      .run();
  } catch {
    // Non-fatal if kv_store write fails
  }

  ensuredV2Dbs.add(db);
}

export async function ensureV2Schema(db: Env['DB']): Promise<void> {
  if (ensuredV2Dbs.has(db)) return;
  const pending = inflightV2Dbs.get(db);
  if (pending) {
    await pending;
    return;
  }
  const runPromise = runV2Bootstrap(db).finally(() => {
    inflightV2Dbs.delete(db);
  });
  inflightV2Dbs.set(db, runPromise);
  await runPromise;
}
`;

fs.writeFileSync(outPath, content, 'utf8');
console.log('Generated', outPath, 'steps:', steps.length, 'bytes:', Buffer.byteLength(content, 'utf8'));
