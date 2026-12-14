import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROD_D1_DATABASE_ID, parseWranglerToml } from './check-env.ts';

export const DEPLOY_MIGRATION_TARGETS = ['production', 'staging', 'preview'] as const;
export type MigrationDeployTarget = (typeof DEPLOY_MIGRATION_TARGETS)[number];

export interface ResolvedMigrationTarget {
  ok: boolean;
  target: string;
  databaseName: string | null;
  databaseId: string | null;
  wranglerEnvFlag: string;
  blockers: string[];
}

export interface MigrationPlanEvaluation {
  ok: boolean;
  shouldApply: boolean;
  pendingMigrations: string[];
  wranglerListArgs: string[];
  wranglerApplyArgs: string[];
  blockers: string[];
}

const RECONCILED_BASELINE_PREFIX = '0085_';
const DESTRUCTIVE_HISTORICAL_MIGRATIONS = new Set<string>([
  '0068_analytics_forecast_granularity.sql',
]);

export function resolveD1MigrationTarget(
  rawTarget: string,
  tomlText: string
): ResolvedMigrationTarget {
  const target = String(rawTarget || '').trim().toLowerCase();
  const blockers: string[] = [];

  if (!(DEPLOY_MIGRATION_TARGETS as readonly string[]).includes(target)) {
    blockers.push(
      `Unsupported deployment target "${target || '(empty)'}". Expected one of: ${DEPLOY_MIGRATION_TARGETS.join(', ')}.`
    );
    return {
      ok: false,
      target,
      databaseName: null,
      databaseId: null,
      wranglerEnvFlag: '',
      blockers,
    };
  }

  const parsed = parseWranglerToml(tomlText);
  const isProd = target === 'production';

  if (isProd) {
    const prodDb = parsed.topD1.find((d) => d.binding === 'DB');
    const dbName = String(prodDb?.database_name || '').trim() || null;
    const dbId = String(prodDb?.database_id || '').trim() || null;
    if (!dbName || !dbId) {
      blockers.push('Production top-level D1 binding "DB" (database_name and database_id) is missing in wrangler.toml.');
    } else if (dbId !== PROD_D1_DATABASE_ID) {
      blockers.push(
        `Production D1 database_id (${dbId}) does not match expected PROD_D1_DATABASE_ID (${PROD_D1_DATABASE_ID}).`
      );
    }
    return {
      ok: blockers.length === 0,
      target,
      databaseName: dbName,
      databaseId: dbId,
      wranglerEnvFlag: '--env=',
      blockers,
    };
  }

  const envCfg = parsed.envs[target];
  if (!envCfg) {
    blockers.push(`wrangler.toml does not define [env.${target}].`);
    return {
      ok: false,
      target,
      databaseName: null,
      databaseId: null,
      wranglerEnvFlag: `--env=${target}`,
      blockers,
    };
  }

  const dbBinding = envCfg.d1.find((d) => d.binding === 'DB');
  const dbName = String(dbBinding?.database_name || '').trim() || null;
  const dbId = String(dbBinding?.database_id || '').trim() || null;

  if (
    envCfg.d1.some((d) => d.database_id === PROD_D1_DATABASE_ID || d.database_name === 'maze-db') ||
    envCfg.rawBlock.includes(PROD_D1_DATABASE_ID)
  ) {
    blockers.push(
      `Non-production target "${target}" references production D1 database (${PROD_D1_DATABASE_ID} / maze-db).`
    );
  }

  if (!dbName || !dbId || /placeholder|todo|tbd|your-/i.test(dbId)) {
    blockers.push(
      `Dedicated non-production D1 binding "DB" is not provisioned for "${target}". Refusing to run migrations.`
    );
  }

  return {
    ok: blockers.length === 0,
    target,
    databaseName: dbName,
    databaseId: dbId,
    wranglerEnvFlag: `--env=${target}`,
    blockers,
  };
}

export function listLocalMigrationFiles(
  migrationsDir = path.resolve(process.cwd(), 'migrations')
): string[] {
  if (!fs.existsSync(migrationsDir)) return [];
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
}

export function parseWranglerMigrationsList(rawOutput: string): string[] {
  const trimmed = String(rawOutput || '').trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { migrations?: unknown }).migrations)
          ? (parsed as { migrations: unknown[] }).migrations
          : [];
      const names = arr
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string') {
            return (item as { name: string }).name.trim();
          }
          return '';
        })
        .filter((n) => /^\d{4}_.+\.sql$/.test(n));
      if (names.length > 0) return [...new Set(names)].sort();
    } catch {
      // Fall back to line regex parsing
    }
  }

  const matches = trimmed.match(/\b\d{4}_[A-Za-z0-9_.-]+\.sql\b/g) || [];
  return [...new Set(matches)].sort();
}

export function evaluateMigrationDeploymentPlan(opts: {
  target: string;
  tomlText: string;
  pendingMigrations: string[];
  prodLedgerReconciled?: boolean;
}): MigrationPlanEvaluation {
  const targetConfig = resolveD1MigrationTarget(opts.target, opts.tomlText);
  const blockers = [...targetConfig.blockers];
  const pending = [...opts.pendingMigrations].sort();

  const dbName = targetConfig.databaseName || 'UNCONFIGURED_DB';
  const envArgs =
    targetConfig.target === 'production'
      ? ['--env=']
      : ['--env', targetConfig.target];

  const wranglerListArgs = [
    '--no-install',
    'wrangler',
    'd1',
    'migrations',
    'list',
    dbName,
    '--remote',
    ...envArgs,
  ];
  const wranglerApplyArgs = [
    '--no-install',
    'wrangler',
    'd1',
    'migrations',
    'apply',
    dbName,
    '--remote',
    ...envArgs,
  ];

  if (!targetConfig.ok) {
    return {
      ok: false,
      shouldApply: false,
      pendingMigrations: pending,
      wranglerListArgs,
      wranglerApplyArgs,
      blockers,
    };
  }

  if (targetConfig.target === 'production' && pending.length > 0) {
    const destructivePending = pending.filter((f) => DESTRUCTIVE_HISTORICAL_MIGRATIONS.has(f));
    if (destructivePending.length > 0) {
      blockers.push(
        `Refusing to apply historical destructive migration(s) [${destructivePending.join(', ')}] to production D1. Reconcile d1_migrations ledger on maze-db before running migrations.`
      );
    }

    const preBaselinePending = pending.filter((f) => f <= `${RECONCILED_BASELINE_PREFIX}~`);
    if (!opts.prodLedgerReconciled && preBaselinePending.length > 0) {
      blockers.push(
        `Production D1 ledger (d1_migrations) appears unreconciled (${preBaselinePending.length} pre-0086 migration(s) reported pending, starting with ${preBaselinePending[0]}). Verify 'wrangler d1 migrations list maze-db --remote', reconcile existing runtime-bootstrapped tables/columns, and set PROD_MIGRATIONS_RECONCILED=true before enabling automated production migration apply.`
      );
    }
  }

  return {
    ok: blockers.length === 0,
    shouldApply: blockers.length === 0 && pending.length > 0,
    pendingMigrations: pending,
    wranglerListArgs,
    wranglerApplyArgs,
    blockers,
  };
}

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function isCliEntry(): boolean {
  const entry = process.argv[1];
  return Boolean(entry && import.meta.url === pathToFileURL(path.resolve(entry)).href);
}

if (isCliEntry()) {
  const target = getArgValue('--target') || 'production';
  const dryCheck = process.argv.includes('--dry-check');
  const applyMode = process.argv.includes('--apply');
  const tomlPath = path.resolve(process.cwd(), 'wrangler.toml');
  const tomlText = fs.existsSync(tomlPath) ? fs.readFileSync(tomlPath, 'utf8') : '';

  const resolved = resolveD1MigrationTarget(target, tomlText);
  if (!resolved.ok) {
    console.error(`[check-migrations-deploy] Target "${target}" blocked:`);
    for (const b of resolved.blockers) console.error(`  - ${b}`);
    process.exit(1);
  }

  const localMigrations = listLocalMigrationFiles();
  if (localMigrations.length === 0) {
    console.error('[check-migrations-deploy] No SQL migrations found in migrations/.');
    process.exit(1);
  }

  if (dryCheck || !applyMode) {
    console.log(
      `[check-migrations-deploy] Dry check OK: target=${resolved.target}, db=${resolved.databaseName}, local_migrations=${localMigrations.length}.`
    );
    process.exit(0);
  }

  const token = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!token) {
    console.error(
      '[check-migrations-deploy] CLOUDFLARE_API_TOKEN is required when --apply is set.'
    );
    process.exit(1);
  }

  const envArgs = resolved.target === 'production' ? ['--env='] : ['--env', resolved.target];
  const listProc = spawnSync(
    'npx',
    [
      '--no-install',
      'wrangler',
      'd1',
      'migrations',
      'list',
      resolved.databaseName!,
      '--remote',
      ...envArgs,
    ],
    { encoding: 'utf8', env: process.env }
  );

  if (listProc.status !== 0) {
    console.error(
      `[check-migrations-deploy] Failed to inspect remote migrations for ${resolved.databaseName}: ${(listProc.stderr || listProc.stdout || '').trim()}`
    );
    process.exit(1);
  }

  const pending = parseWranglerMigrationsList(listProc.stdout || '');
  const plan = evaluateMigrationDeploymentPlan({
    target: resolved.target,
    tomlText,
    pendingMigrations: pending,
    prodLedgerReconciled:
      String(process.env.PROD_MIGRATIONS_RECONCILED || '').trim().toLowerCase() === 'true',
  });

  if (!plan.ok) {
    console.error(`[check-migrations-deploy] Migration apply blocked for target=${resolved.target}:`);
    for (const b of plan.blockers) console.error(`  - ${b}`);
    process.exit(1);
  }

  if (!plan.shouldApply) {
    console.log(
      `[check-migrations-deploy] Remote D1 (${resolved.databaseName}) is already up to date (0 pending migrations).`
    );
    process.exit(0);
  }

  console.log(
    `[check-migrations-deploy] Applying ${plan.pendingMigrations.length} pending migration(s) to ${resolved.databaseName} (${resolved.target})...`
  );
  const applyProc = spawnSync('npx', plan.wranglerApplyArgs, {
    stdio: 'inherit',
    env: process.env,
  });

  if (applyProc.status !== 0) {
    console.error(
      `[check-migrations-deploy] D1 migration apply failed (exit=${applyProc.status}). Blocking Worker deployment.`
    );
    process.exit(1);
  }

  console.log(
    `[check-migrations-deploy] Applied pending migrations cleanly to ${resolved.databaseName}.`
  );
}
