import {
  classifyRuntimeEnvironment,
  type RuntimeEnvironmentInput,
} from '../../../src/shared/runtimeEnv.ts';
import type { Env } from '../../index.ts';

export const REQUIRED_SCHEMA_VERSION = '0086';

export class SchemaNotReadyError extends Error {
  readonly status = 503;
  readonly code = 'SCHEMA_MIGRATION_REQUIRED';
  readonly missingObjects: string[];

  constructor(missingObjects: string[], message?: string) {
    const preview =
      missingObjects.length > 0
        ? ` Missing/outdated schema objects: ${missingObjects.slice(0, 8).join(', ')}${
            missingObjects.length > 8 ? ` (+${missingObjects.length - 8} more)` : ''
          }.`
        : '';
    super(
      message ||
        `Database schema is not ready for migration level ${REQUIRED_SCHEMA_VERSION}.${preview} Apply pending D1 migrations before serving traffic.`
    );
    this.name = 'SchemaNotReadyError';
    this.missingObjects = [...missingObjects];
  }
}

export function isSchemaNotReadyError(err: unknown): err is SchemaNotReadyError {
  return (
    err instanceof SchemaNotReadyError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { code?: unknown }).code === 'SCHEMA_MIGRATION_REQUIRED')
  );
}

/**
 * Strict schema mode applies to production, staging, preview, and NODE_ENV=production.
 * In strict mode, runtime requests and cron runs MUST NOT replay DDL migrations;
 * missing required schema fails explicitly with 503 SCHEMA_MIGRATION_REQUIRED.
 * Local development and automated unit/integration test environments retain
 * safe on-demand local/test bootstrap when starting from unmigrated SQLite files.
 */
export function isStrictSchemaEnvironment(input?: RuntimeEnvironmentInput): boolean {
  const classified = classifyRuntimeEnvironment(input);
  return classified.isStrictSecrets;
}

const V2_SENTINEL_TABLES = [
  'users',
  'sessions',
  'kv_store',
  'vendor_states',
  'vendor_listings',
  'ads',
  'mpesa_payments',
  'subscription_payments',
  'vendor_etims_billing',
  'businesses',
  'branches',
  'coa_accounts',
  'coa_system_roles',
  'journal_entries',
  'journal_lines',
  'account_balances',
  'accounting_periods',
  'ar_customers',
  'ap_suppliers',
  'jobs',
  'forecasts',
  'forecast_calendar_rules',
  'model_registry',
  'analytics_api_keys',
  'inventory_science_rules',
  'inventory_science_snapshots',
  'cash_flow_rules',
  'cash_flow_commitments',
  'cash_flow_snapshots',
  'risk_rules',
  'risk_snapshots',
  'risk_stress_scenarios',
  'simulation_lab_rules',
  'simulation_scenarios',
  'business_digital_twins',
  'fraud_detector_rules',
  'fraud_alerts',
  'fraud_scan_runs',
  'business_health_rules',
  'business_health_snapshots',
  'business_health_challenges',
  'benchmark_consent_settings',
  'benchmark_contributions',
  'pricing_analytics_rules',
  'daily_sku_price_points',
  'sku_bundles',
  'pricing_suggestion_decisions',
  'audit_events',
  'approvals',
  'business_rules',
  'workflow_definitions',
  'salon_services',
  'fleet_vehicles',
  'partners',
  'partner_catalog_items',
  'ad_wallets',
  'ad_wallet_transactions',
  'ad_paid_event_promos',
  'price_alerts',
  'pf_project_plans',
  'event_expenses',
  'pf_transactions',
  'regulatory_rules',
  'compliance_packs',
] as const;

const V2_SENTINEL_COLUMNS: ReadonlyArray<{ table: string; columns: readonly string[] }> = [
  {
    table: 'forecasts',
    columns: [
      'granularity',
      'selected_model',
      'backtest_mape',
      'backtest_wape',
      'stockout_days_corrected',
    ],
  },
  {
    table: 'coa_accounts',
    columns: ['normal_balance', 'parent_code', 'level', 'system_role', 'is_postable', 'updated_at'],
  },
  { table: 'approvals', columns: ['workflow_instance_id'] },
  { table: 'event_expenses', columns: ['expense_stage'] },
  { table: 'pf_transactions', columns: ['project_plan_id'] },
  { table: 'ad_wallet_transactions', columns: ['callback_token_hash'] },
  { table: 'ad_paid_event_promos', columns: ['callback_token_hash'] },
];

const EXTENDED_SENTINEL_TABLES = [
  'users',
  'sessions',
  'kv_store',
  'encrypted_vaults',
  'encrypted_files',
  'shop_staff',
  'vendor_states',
  'vendor_listings',
  'ads',
  'mpesa_payments',
  'events',
  'canonical_catalog',
  'transport_routes',
  'etims_counters',
  'etims_queue',
  'register_shifts',
  'shift_cash_movements',
  'pos_audit_events',
  'platform_config',
  'daily_branch_summary',
  'pos_receipt_batches',
  'business_licenses',
  'subscription_payments',
  'vendor_subscription_overrides',
  'vendor_quota_snapshot',
  'admin_audit_logs',
  'failed_stk_logs',
  'business_type_configs',
  'vendor_sale_uuids',
  'vendor_etims_billing',
  'coa_accounts',
  'coa_system_roles',
  'journal_entries',
  'journal_lines',
  'account_balances',
  'fixed_assets',
  'admin_saas_expenses',
  'canonical_media',
  'marketplace_orders',
  'affiliate_attributions',
  'accounting_periods',
] as const;

const EXTENDED_SENTINEL_COLUMNS: ReadonlyArray<{ table: string; columns: readonly string[] }> = [
  { table: 'users', columns: ['firebase_uid', 'phone_number', 'auth_provider', 'has_local_password'] },
  {
    table: 'vendor_listings',
    columns: [
      'verified_b2b_supplier',
      'promo_price',
      'promo_label',
      'promo_discount_pct',
      'promo_ends_at',
      'has_safety_buffer',
    ],
  },
  {
    table: 'ads',
    columns: [
      'owner_business_type',
      'verified_b2b_supplier',
      'ad_tier',
      'tier_label',
      'duration_days',
      'priority_rank',
      'expires_at',
    ],
  },
  { table: 'vendor_etims_billing', columns: ['etims_override_reason'] },
  { table: 'mpesa_payments', columns: ['callback_token_hash', 'payment_purpose'] },
  { table: 'subscription_payments', columns: ['callback_token_hash', 'payment_purpose'] },
  { table: 'marketplace_orders', columns: ['callback_token_hash'] },
  { table: 'journal_entries', columns: ['total_debit_minor', 'total_credit_minor', 'idempotency_key'] },
];

async function execPreparedAll<T>(stmt: unknown): Promise<{ results?: T[] }> {
  const s = stmt as {
    all?: <R>() => Promise<{ results?: R[] }>;
    bind?: (...args: unknown[]) => { all?: <R>() => Promise<{ results?: R[] }> };
  };
  if (typeof s.all === 'function') {
    return (await s.all<T>()) || { results: [] };
  }
  if (typeof s.bind === 'function') {
    const bound = s.bind();
    if (bound && typeof bound.all === 'function') {
      return (await bound.all<T>()) || { results: [] };
    }
  }
  throw new TypeError('D1 prepared statement does not implement all()');
}

async function execPreparedFirst<T>(stmt: unknown): Promise<T | null> {
  const s = stmt as {
    first?: <R>() => Promise<R | null>;
    bind?: (...args: unknown[]) => { first?: <R>() => Promise<R | null> };
  };
  if (typeof s.first === 'function') {
    return await s.first<T>();
  }
  if (typeof s.bind === 'function') {
    const bound = s.bind();
    if (bound && typeof bound.first === 'function') {
      return await bound.first<T>();
    }
  }
  return null;
}

async function hasSqliteCatalogTables(db: Env['DB']): Promise<boolean> {
  try {
    const row = await execPreparedFirst<{ name: string }>(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' LIMIT 1")
    );
    return Boolean(row?.name);
  } catch {
    return false;
  }
}

async function readExistingTableSet(
  db: Env['DB'],
  tableNames: readonly string[]
): Promise<Set<string>> {
  // sqlite_master has no index, so asking it for names reads every table and index in the database.
  // pragma_table_info looks each name up directly. The scan stays as a fallback where it is unavailable.
  try {
    const probed = await db
      .prepare(
        'SELECT j.value AS name FROM json_each(?) AS j WHERE EXISTS (SELECT 1 FROM pragma_table_info(j.value))'
      )
      .bind(JSON.stringify(tableNames))
      .all<{ name: string }>();
    const found = new Set((probed.results || []).map((row) => String(row?.name || '')).filter(Boolean));
    if (found.size === tableNames.length) return found;
  } catch {
    // fall through
  }
  const placeholders = tableNames.map(() => '?').join(', ');
  const res = await db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${placeholders})`
    )
    .bind(...tableNames)
    .all<{ name: string }>();
  const set = new Set<string>();
  for (const row of res.results || []) {
    if (row?.name) set.add(String(row.name));
  }
  return set;
}

async function readTableColumnsSet(db: Env['DB'], tableName: string): Promise<Set<string>> {
  const safeName = tableName.replace(/[^a-zA-Z0-9_]/g, '');
  const res = await execPreparedAll<{ name: string }>(
    db.prepare(`PRAGMA table_info("${safeName}")`)
  );
  const set = new Set<string>();
  for (const row of res.results || []) {
    if (row?.name) set.add(String(row.name).toLowerCase());
  }
  return set;
}

const JOBS_CONSTRAINT_FLAG = 'schema:jobs_partner_image_sync';

/** Reading a table's definition scans sqlite_master, and a constraint once applied stays, so remember it. */
async function hasJobsImageSyncConstraint(db: Env['DB']): Promise<boolean> {
  try {
    const flag = await execPreparedFirst<{ v: string }>(
      db.prepare(`SELECT v FROM kv_store WHERE k = '${JOBS_CONSTRAINT_FLAG}'`)
    );
    if (flag?.v === '1') return true;
  } catch {
    // kv_store may not exist yet
  }
  const row = await execPreparedFirst<{ sql: string | null }>(
    db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'jobs' LIMIT 1")
  );
  const ready = Boolean(row?.sql?.includes('partner_image_sync'));
  if (ready) {
    try {
      await db.prepare(`INSERT OR REPLACE INTO kv_store (k, v) VALUES ('${JOBS_CONSTRAINT_FLAG}', '1')`).run();
    } catch {
      // only a cache
    }
  }
  return ready;
}

export async function verifyV2SchemaReady(
  db: Env['DB']
): Promise<{ ready: boolean; missing: string[] }> {
  const missing: string[] = [];
  const [presentTables, jobsReady, ...columnSets] = await Promise.all([
    readExistingTableSet(db, V2_SENTINEL_TABLES),
    hasJobsImageSyncConstraint(db),
    ...V2_SENTINEL_COLUMNS.map((spec) => readTableColumnsSet(db, spec.table)),
  ]);

  for (const tbl of V2_SENTINEL_TABLES) {
    if (!presentTables.has(tbl)) {
      missing.push(`table:${tbl}`);
    }
  }

  if (!jobsReady) {
    missing.push('table_constraint:jobs.partner_image_sync');
  }

  V2_SENTINEL_COLUMNS.forEach((spec, idx) => {
    const cols = columnSets[idx];
    for (const col of spec.columns) {
      if (!cols.has(col.toLowerCase())) {
        missing.push(`column:${spec.table}.${col}`);
      }
    }
  });

  return {
    ready: missing.length === 0,
    missing,
  };
}

export async function verifyExtendedSchemaReady(
  db: Env['DB']
): Promise<{ ready: boolean; missing: string[] }> {
  const missing: string[] = [];
  const [presentTables, ...columnSets] = await Promise.all([
    readExistingTableSet(db, EXTENDED_SENTINEL_TABLES),
    ...EXTENDED_SENTINEL_COLUMNS.map((spec) => readTableColumnsSet(db, spec.table)),
  ]);

  for (const tbl of EXTENDED_SENTINEL_TABLES) {
    if (!presentTables.has(tbl)) {
      missing.push(`table:${tbl}`);
    }
  }

  EXTENDED_SENTINEL_COLUMNS.forEach((spec, idx) => {
    const cols = columnSets[idx];
    for (const col of spec.columns) {
      if (!cols.has(col.toLowerCase())) {
        missing.push(`column:${spec.table}.${col}`);
      }
    }
  });

  return {
    ready: missing.length === 0,
    missing,
  };
}

const verifiedModuleSchemas = new WeakMap<Env['DB'], Set<string>>();
const inflightModuleSchemas = new WeakMap<Env['DB'], Map<string, Promise<void>>>();

export async function ensureModuleSchemaReady(
  db: Env['DB'],
  env: RuntimeEnvironmentInput | undefined,
  opts: {
    moduleName: string;
    requiredTables: readonly string[];
    requiredColumns?: ReadonlyArray<{ table: string; columns: readonly string[] }>;
    localBootstrap: (db: Env['DB']) => Promise<void>;
  }
): Promise<void> {
  const cachedSet = verifiedModuleSchemas.get(db);
  if (cachedSet?.has(opts.moduleName)) return;

  let inflightMap = inflightModuleSchemas.get(db);
  if (!inflightMap) {
    inflightMap = new Map<string, Promise<void>>();
    inflightModuleSchemas.set(db, inflightMap);
  }
  const pending = inflightMap.get(opts.moduleName);
  if (pending) {
    await pending;
    return;
  }

  const task = (async () => {
    const verify = async (): Promise<string[]> => {
      const missing: string[] = [];
      const [present, ...colSets] = await Promise.all([
        readExistingTableSet(db, opts.requiredTables),
        ...(opts.requiredColumns || []).map((spec) => readTableColumnsSet(db, spec.table)),
      ]);
      for (const tbl of opts.requiredTables) {
        if (!present.has(tbl)) missing.push(`table:${tbl}`);
      }
      (opts.requiredColumns || []).forEach((spec, idx) => {
        const cols = colSets[idx];
        for (const c of spec.columns) {
          if (!cols.has(c.toLowerCase())) {
            missing.push(`column:${spec.table}.${c}`);
          }
        }
      });
      return missing;
    };

    const initialMissing = await verify();
    if (initialMissing.length === 0) {
      let set = verifiedModuleSchemas.get(db);
      if (!set) {
        set = new Set<string>();
        verifiedModuleSchemas.set(db, set);
      }
      set.add(opts.moduleName);
      return;
    }

    if (isStrictSchemaEnvironment(env)) {
      throw new SchemaNotReadyError(
        initialMissing,
        `Schema for module "${opts.moduleName}" is missing required tables/columns in strict environment. Apply pending D1 migrations.`
      );
    }

    await opts.localBootstrap(db);

    const afterMissing = await verify();
    if (afterMissing.length > 0) {
      // Minimal unit-test in-memory D1 stubs do not emulate sqlite_master or PRAGMA table_info.
      // Strict environments already threw above; real SQLite DBs populate sqlite_master during localBootstrap.
      const hasCatalog = await hasSqliteCatalogTables(db);
      if (hasCatalog) {
        throw new SchemaNotReadyError(
          afterMissing,
          `Local/test schema bootstrap for module "${opts.moduleName}" failed to provision required objects.`
        );
      }
    }

    let set = verifiedModuleSchemas.get(db);
    if (!set) {
      set = new Set<string>();
      verifiedModuleSchemas.set(db, set);
    }
    set.add(opts.moduleName);
  })().finally(() => {
    inflightMap?.delete(opts.moduleName);
  });

  inflightMap.set(opts.moduleName, task);
  await task;
}
