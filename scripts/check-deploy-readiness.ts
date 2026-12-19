import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PROD_D1_DATABASE_ID,
  PROD_FIREBASE_PROJECT_ID,
  PROD_R2_BUCKET_NAME,
  parseWranglerToml,
} from './check-env.ts';

export const DEPLOY_TARGETS = ['production', 'staging', 'preview'] as const;
export type DeployTarget = (typeof DEPLOY_TARGETS)[number];
export type ReadinessStatus = 'CONFIGURED' | 'MISSING' | 'UNVERIFIED';

export interface ReadinessItem {
  name: string;
  category: 'config' | 'binding' | 'secret_core' | 'secret_conditional';
  status: ReadinessStatus;
  detail: string;
}

export interface DeployReadinessReport {
  target: string;
  mode: 'manual' | 'push';
  ready: boolean;
  dashboardGitFallbackEligible: boolean;
  items: ReadinessItem[];
  blockers: string[];
}

const CORE_WORKER_SECRETS = [
  'DARAJA_KEK_SECRET',
  'CARD_ECR_KEK_SECRET',
  'ETIMS_KEK_SECRET',
  'MAZE_LICENSE_SECRET',
  'R2_SIGNING_SECRET',
] as const;

export interface EvaluateDeployReadinessInput {
  target: string;
  mode?: 'manual' | 'push';
  tomlText: string;
  validationPassed?: boolean;
  runtimeSecretNames?: string[] | null;
  runtimeSecretsVerified?: boolean;
  secretsVerificationDetail?: string;
  prodMigrationsReconciled?: boolean;
}

export function evaluateDeployReadiness(
  input: EvaluateDeployReadinessInput
): DeployReadinessReport {
  const mode = input.mode || 'manual';
  const target = String(input.target || '').trim().toLowerCase();
  const items: ReadinessItem[] = [];
  const blockers: string[] = [];

  if (!(DEPLOY_TARGETS as readonly string[]).includes(target)) {
    blockers.push(
      `Unsupported deployment target "${target || '(empty)'}". Expected one of: ${DEPLOY_TARGETS.join(', ')}.`
    );
    return {
      target,
      mode,
      ready: false,
      dashboardGitFallbackEligible: false,
      items: [
        {
          name: 'TARGET_IDENTITY',
          category: 'config',
          status: 'MISSING',
          detail: `Unknown target "${target}"`,
        },
      ],
      blockers,
    };
  }

  const parsed = parseWranglerToml(input.tomlText);
  const isProd = target === 'production';
  const envCfg = isProd ? null : parsed.envs[target];
  const vars = isProd ? parsed.topVars : envCfg?.vars || {};
  const d1 = isProd ? parsed.topD1 : envCfg?.d1 || [];
  const r2 = isProd ? parsed.topR2 : envCfg?.r2 || [];
  const rawBlock = isProd ? '' : envCfg?.rawBlock || '';

  if (input.validationPassed === false) {
    blockers.push('Upstream CI/validation gate failed.');
  }

  if (!isProd && !envCfg) {
    items.push({
      name: `WRANGLER_ENV_${target.toUpperCase()}`,
      category: 'config',
      status: 'MISSING',
      detail: `Missing [env.${target}] block in wrangler.toml`,
    });
    blockers.push(`wrangler.toml does not define [env.${target}].`);
  } else {
    const envVarOk = vars.ENVIRONMENT === target;
    items.push({
      name: 'ENVIRONMENT',
      category: 'config',
      status: envVarOk ? 'CONFIGURED' : 'MISSING',
      detail: envVarOk
        ? `ENVIRONMENT="${vars.ENVIRONMENT}"`
        : `Expected ENVIRONMENT="${target}"`,
    });
    if (!envVarOk) {
      blockers.push(`Target "${target}" ENVIRONMENT variable mismatch.`);
    }

    const expectedIntegrationMode = isProd ? 'production' : 'sandbox';
    const railsIsolated =
      vars.MPESA_ENV === expectedIntegrationMode &&
      vars.KRA_ETIMS_ENV === expectedIntegrationMode;
    items.push({
      name: 'PAYMENT_ETIMS_SANDBOX_ISOLATION',
      category: 'config',
      status: railsIsolated ? 'CONFIGURED' : 'MISSING',
      detail: `MPESA_ENV=${vars.MPESA_ENV || 'unset'}, KRA_ETIMS_ENV=${vars.KRA_ETIMS_ENV || 'unset'}`,
    });
    if (!railsIsolated) {
      blockers.push(
        `Target "${target}" must set MPESA_ENV and KRA_ETIMS_ENV to "${expectedIntegrationMode}".`
      );
    }
  }

  if (!isProd && envCfg) {
    const prodFirebaseApiKey = parsed.topVars.FIREBASE_API_KEY;
    const leaksProd =
      d1.some((d) => d.database_id === PROD_D1_DATABASE_ID) ||
      r2.some((r) => r.bucket_name === PROD_R2_BUCKET_NAME) ||
      rawBlock.includes(PROD_D1_DATABASE_ID) ||
      rawBlock.includes(PROD_R2_BUCKET_NAME) ||
      rawBlock.includes(PROD_FIREBASE_PROJECT_ID) ||
      Boolean(prodFirebaseApiKey && rawBlock.includes(prodFirebaseApiKey));
    if (leaksProd) {
      items.push({
        name: 'NON_PROD_RESOURCE_ISOLATION',
        category: 'binding',
        status: 'MISSING',
        detail: 'Production D1/R2/Firebase resource reference leaked into non-prod env',
      });
      blockers.push(
        `Target "${target}" references production D1/R2/Firebase resources.`
      );
    } else {
      items.push({
        name: 'NON_PROD_RESOURCE_ISOLATION',
        category: 'binding',
        status: 'CONFIGURED',
        detail: 'No production D1/R2/Firebase bindings leaked',
      });
    }
  }

  const hasDb = d1.some(
    (d) =>
      d.binding === 'DB' &&
      typeof d.database_id === 'string' &&
      d.database_id.trim().length > 0 &&
      !/placeholder|todo|tbd|your-/i.test(d.database_id)
  );
  items.push({
    name: 'D1_BINDING_DB',
    category: 'binding',
    status: hasDb ? 'CONFIGURED' : 'MISSING',
    detail: hasDb
      ? 'Isolated D1 DB binding configured'
      : `Dedicated D1 database_id for "${target}" is not provisioned`,
  });
  if (!hasDb) {
    blockers.push(`Dedicated D1 binding "DB" is missing for "${target}".`);
  }

  const hasFirebaseConfig = Boolean(
    vars.FIREBASE_PROJECT_ID && vars.FIREBASE_API_KEY && vars.FIREBASE_AUTH_DOMAIN
  );
  items.push({
    name: 'FIREBASE_CLIENT_CONFIG',
    category: 'config',
    status: hasFirebaseConfig ? 'CONFIGURED' : 'MISSING',
    detail: hasFirebaseConfig
      ? `FIREBASE_PROJECT_ID=${vars.FIREBASE_PROJECT_ID}`
      : `Dedicated Firebase config vars for "${target}" are not provisioned`,
  });
  if (!hasFirebaseConfig) {
    blockers.push(`Firebase config vars are missing for "${target}".`);
  }

  // SMTP_FROM is ordinary non-secret configuration, never counted as a runtime secret requirement
  if (vars.SMTP_FROM) {
    items.push({
      name: 'SMTP_FROM',
      category: 'config',
      status: 'CONFIGURED',
      detail: 'Ordinary non-secret sender config present',
    });
  }

  const verified = Boolean(input.runtimeSecretsVerified && Array.isArray(input.runtimeSecretNames));
  const secretSet = new Set(input.runtimeSecretNames || []);

  for (const secretName of CORE_WORKER_SECRETS) {
    if (!verified) {
      items.push({
        name: secretName,
        category: 'secret_core',
        status: 'UNVERIFIED',
        detail:
          input.secretsVerificationDetail ||
          'Cloudflare Worker runtime secret state could not be verified (CLOUDFLARE_API_TOKEN unavailable)',
      });
    } else if (secretSet.has(secretName)) {
      items.push({
        name: secretName,
        category: 'secret_core',
        status: 'CONFIGURED',
        detail: 'Present in Cloudflare Worker runtime secret names',
      });
    } else {
      items.push({
        name: secretName,
        category: 'secret_core',
        status: 'MISSING',
        detail: 'Absent from Cloudflare Worker runtime secrets',
      });
      blockers.push(`Required Worker runtime secret "${secretName}" is missing for "${target}".`);
    }
  }

  // Conditional integration secrets — only required when integration is enabled in target vars
  const conditionalRequired: string[] = [];
  if (vars.MPESA_SHORTCODE || vars.MPESA_STORE_SHORTCODE) {
    conditionalRequired.push(
      'MPESA_CONSUMER_KEY',
      'MPESA_CONSUMER_SECRET',
      'MPESA_PASSKEY',
      'MPESA_CALLBACK_URL'
    );
  }
  if (vars.UPSTASH_REDIS_REST_URL) {
    conditionalRequired.push('UPSTASH_REDIS_REST_TOKEN');
  }
  if (vars.KV_REST_API_URL) {
    conditionalRequired.push('KV_REST_API_TOKEN');
  }

  for (const condSecret of conditionalRequired) {
    if (!verified) {
      items.push({
        name: condSecret,
        category: 'secret_conditional',
        status: 'UNVERIFIED',
        detail: 'Integration enabled in vars; Worker runtime secret state unverified',
      });
    } else if (secretSet.has(condSecret)) {
      items.push({
        name: condSecret,
        category: 'secret_conditional',
        status: 'CONFIGURED',
        detail: 'Present in Cloudflare Worker runtime secret names',
      });
    } else {
      items.push({
        name: condSecret,
        category: 'secret_conditional',
        status: 'MISSING',
        detail: 'Required because corresponding integration is configured',
      });
      blockers.push(`Conditional integration secret "${condSecret}" is missing for "${target}".`);
    }
  }

  if (!verified) {
    blockers.push(
      input.secretsVerificationDetail ||
        'Worker runtime secrets could not be verified (UNVERIFIED).'
    );
  }

  const dashboardGitFallbackEligible =
    mode === 'push' &&
    target === 'production' &&
    !verified &&
    blockers.every((b) => b.includes('UNVERIFIED') || b.includes('could not be verified')) &&
    input.prodMigrationsReconciled === true;

  if (mode === 'push' && target === 'production' && !verified && input.prodMigrationsReconciled !== true) {
    blockers.push(
      'Production D1 migration state is not attested as reconciled. Apply pending migrations to maze-db and set PROD_MIGRATIONS_RECONCILED=true before allowing Dashboard Git Integration deployment.'
    );
  }

  return {
    target,
    mode,
    ready: blockers.length === 0,
    dashboardGitFallbackEligible,
    items,
    blockers,
  };
}

export function buildWranglerSecretListCommand(target: DeployTarget): {
  command: string;
  args: string[];
} {
  const args = ['--no-install', 'wrangler', 'secret', 'list', '--format', 'json'];
  if (target !== 'production') {
    args.push('--env', target);
  }
  return { command: 'npx', args };
}

function listWorkerSecretNames(target: DeployTarget): {
  verified: boolean;
  names: string[] | null;
  detail: string;
} {
  const token = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!token) {
    return {
      verified: false,
      names: null,
      detail: 'CLOUDFLARE_API_TOKEN is not set; Worker runtime secrets are UNVERIFIED.',
    };
  }

  const cmd = buildWranglerSecretListCommand(target);
  const proc = spawnSync(cmd.command, cmd.args, {
    encoding: 'utf8',
    env: process.env,
  });

  if (proc.status !== 0) {
    return {
      verified: false,
      names: null,
      detail: `wrangler secret list failed (${(proc.stderr || proc.stdout || '').trim() || `exit=${proc.status}`}).`,
    };
  }

  try {
    const parsed = JSON.parse(proc.stdout || '[]') as Array<{ name?: string }>;
    const names = Array.isArray(parsed)
      ? parsed.map((item) => String(item?.name || '').trim()).filter(Boolean)
      : [];
    return {
      verified: true,
      names,
      detail: `Verified ${names.length} Worker secret name(s) via Wrangler.`,
    };
  } catch (err) {
    return {
      verified: false,
      names: null,
      detail: `Failed to parse wrangler secret list JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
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
  const modeArg = getArgValue('--mode') === 'push' ? 'push' : 'manual';
  const jsonOutput = process.argv.includes('--json');
  const tomlPath = path.join(process.cwd(), 'wrangler.toml');
  const tomlText = fs.existsSync(tomlPath) ? fs.readFileSync(tomlPath, 'utf8') : '';

  const secretCheck = (DEPLOY_TARGETS as readonly string[]).includes(target.toLowerCase())
    ? listWorkerSecretNames(target.toLowerCase() as DeployTarget)
    : { verified: false, names: null, detail: 'Invalid target' };

  const report = evaluateDeployReadiness({
    target,
    mode: modeArg,
    tomlText,
    runtimeSecretNames: secretCheck.names,
    runtimeSecretsVerified: secretCheck.verified,
    secretsVerificationDetail: secretCheck.detail,
    prodMigrationsReconciled:
      String(process.env.PROD_MIGRATIONS_RECONCILED || '').trim().toLowerCase() === 'true',
  });

  if (jsonOutput) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`=== Deployment Readiness Check (target=${report.target}, mode=${report.mode}) ===`);
    for (const item of report.items) {
      console.log(`  [${item.status}] ${item.name} (${item.category}): ${item.detail}`);
    }
    if (report.blockers.length > 0) {
      console.error('Readiness blockers:');
      for (const b of report.blockers) {
        console.error(`  - ${b}`);
      }
    }
    console.log(
      `Readiness verdict: ${report.ready ? 'READY' : report.dashboardGitFallbackEligible ? 'DEFERRED_TO_DASHBOARD_GIT_INTEGRATION' : 'BLOCKED'}`
    );
  }

  if (!report.ready) {
    process.exit(1);
  }
}
