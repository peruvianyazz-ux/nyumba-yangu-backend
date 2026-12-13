import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { classifyRuntimeEnvironment } from '../src/shared/runtimeEnv.ts';
import { validateFrontendBuildEnv } from '../src/shared/frontendEnv.ts';

export const PROD_D1_DATABASE_ID = '05123ace-cc87-4b64-864a-cb6286bdc55b';
export const PROD_R2_BUCKET_NAME = 'maze-e2ee-vaults';
export const PROD_FIREBASE_PROJECT_ID = 'maze-nyumba-yangu';

export interface ParsedWranglerToml {
  topName?: string;
  topVars: Record<string, string>;
  topD1: Array<{ binding?: string; database_name?: string; database_id?: string }>;
  topR2: Array<{ binding?: string; bucket_name?: string }>;
  topCrons: string[];
  envs: Record<
    string,
    {
      name?: string;
      vars: Record<string, string>;
      d1: Array<{ binding?: string; database_name?: string; database_id?: string }>;
      r2: Array<{ binding?: string; bucket_name?: string }>;
      crons?: string[];
      rawBlock: string;
    }
  >;
}

function stripTomlComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inDouble) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '#' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseTomlStringArray(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return [];
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((part) => parseTomlScalar(part))
    .filter((item) => item.length > 0);
}

export function parseWranglerToml(tomlText: string): ParsedWranglerToml {
  const result: ParsedWranglerToml = {
    topVars: {},
    topD1: [],
    topR2: [],
    topCrons: [],
    envs: {},
  };

  let currentSection = 'root';
  let currentEnv: string | null = null;
  let currentItem: Record<string, string> | null = null;

  const ensureEnv = (envName: string) => {
    if (!result.envs[envName]) {
      result.envs[envName] = {
        vars: {},
        d1: [],
        r2: [],
        rawBlock: '',
      };
    }
    return result.envs[envName];
  };

  for (const rawLine of tomlText.split(/\r?\n/)) {
    const clean = stripTomlComment(rawLine).trim();
    if (!clean) continue;

    if (clean.startsWith('[[' ) && clean.endsWith(']]')) {
      const tableName = clean.slice(2, -2).trim();
      currentSection = tableName;
      currentItem = {};
      if (tableName === 'd1_databases') {
        currentEnv = null;
        result.topD1.push(currentItem);
      } else if (tableName === 'r2_buckets') {
        currentEnv = null;
        result.topR2.push(currentItem);
      } else {
        const envD1Match = tableName.match(/^env\.([A-Za-z0-9_-]+)\.d1_databases$/);
        const envR2Match = tableName.match(/^env\.([A-Za-z0-9_-]+)\.r2_buckets$/);
        if (envD1Match) {
          currentEnv = envD1Match[1];
          ensureEnv(currentEnv).d1.push(currentItem);
        } else if (envR2Match) {
          currentEnv = envR2Match[1];
          ensureEnv(currentEnv).r2.push(currentItem);
        }
      }
      if (currentEnv) {
        ensureEnv(currentEnv).rawBlock += `${clean}\n`;
      }
      continue;
    }

    if (clean.startsWith('[') && clean.endsWith(']')) {
      const sectionName = clean.slice(1, -1).trim();
      currentSection = sectionName;
      currentItem = null;
      const envMatch = sectionName.match(/^env\.([A-Za-z0-9_-]+)(?:\.(.+))?$/);
      if (envMatch) {
        currentEnv = envMatch[1];
        const envObj = ensureEnv(currentEnv);
        envObj.rawBlock += `${clean}\n`;
      } else {
        currentEnv = null;
      }
      continue;
    }

    if (currentEnv) {
      ensureEnv(currentEnv).rawBlock += `${clean}\n`;
    }

    const eqIdx = clean.indexOf('=');
    if (eqIdx === -1) continue;
    const key = clean.slice(0, eqIdx).trim();
    const rawVal = clean.slice(eqIdx + 1).trim();

    if (currentItem) {
      currentItem[key] = parseTomlScalar(rawVal);
      continue;
    }

    if (currentSection === 'root' && key === 'name') {
      result.topName = parseTomlScalar(rawVal);
    } else if (currentSection === 'vars') {
      result.topVars[key] = parseTomlScalar(rawVal);
    } else if (currentSection === 'triggers' && key === 'crons') {
      result.topCrons = parseTomlStringArray(rawVal);
    } else if (currentEnv) {
      const envObj = ensureEnv(currentEnv);
      if (currentSection === `env.${currentEnv}` && key === 'name') {
        envObj.name = parseTomlScalar(rawVal);
      } else if (currentSection === `env.${currentEnv}.vars`) {
        envObj.vars[key] = parseTomlScalar(rawVal);
      } else if (currentSection === `env.${currentEnv}.triggers` && key === 'crons') {
        envObj.crons = parseTomlStringArray(rawVal);
      }
    }
  }

  return result;
}

export function validateWranglerConfig(tomlText: string): string[] {
  const errors: string[] = [];
  const parsed = parseWranglerToml(tomlText);

  if (parsed.topVars.ENVIRONMENT !== 'production') {
    errors.push('wrangler.toml [vars] must set ENVIRONMENT = "production".');
  }
  if (parsed.topVars.MPESA_ENV !== 'production') {
    errors.push('wrangler.toml [vars] must set MPESA_ENV = "production".');
  }
  if (parsed.topVars.KRA_ETIMS_ENV !== 'production') {
    errors.push('wrangler.toml [vars] must set KRA_ETIMS_ENV = "production".');
  }
  if (!parsed.topD1.some((d) => d.binding === 'DB' && d.database_id)) {
    errors.push('wrangler.toml top-level production config must retain D1 binding "DB".');
  }

  for (const envName of ['staging', 'preview'] as const) {
    const envCfg = parsed.envs[envName];
    if (!envCfg) {
      errors.push(`wrangler.toml is missing isolated [env.${envName}] configuration.`);
      continue;
    }
    if (!envCfg.name || envCfg.name === parsed.topName) {
      errors.push(`[env.${envName}] must define a unique isolated Worker name.`);
    }
    if (envCfg.vars.ENVIRONMENT !== envName) {
      errors.push(`[env.${envName}.vars] must set ENVIRONMENT = "${envName}".`);
    }
    if (envCfg.vars.MPESA_ENV !== 'sandbox') {
      errors.push(`[env.${envName}.vars] must set MPESA_ENV = "sandbox".`);
    }
    if (envCfg.vars.KRA_ETIMS_ENV !== 'sandbox') {
      errors.push(`[env.${envName}.vars] must set KRA_ETIMS_ENV = "sandbox".`);
    }
    if (!Array.isArray(envCfg.crons) || envCfg.crons.length > 0) {
      errors.push(`[env.${envName}.triggers] must explicitly configure crons = [].`);
    }
    if (envCfg.d1.some((d) => d.database_id === PROD_D1_DATABASE_ID)) {
      errors.push(`[env.${envName}] must NOT reference production D1 database ID.`);
    }
    if (envCfg.r2.some((r) => r.bucket_name === PROD_R2_BUCKET_NAME)) {
      errors.push(`[env.${envName}] must NOT reference production R2 bucket.`);
    }
    const prodFirebaseApiKey = parsed.topVars.FIREBASE_API_KEY;
    if (
      envCfg.rawBlock.includes(PROD_D1_DATABASE_ID) ||
      envCfg.rawBlock.includes(PROD_R2_BUCKET_NAME) ||
      envCfg.rawBlock.includes(PROD_FIREBASE_PROJECT_ID) ||
      (prodFirebaseApiKey && envCfg.rawBlock.includes(prodFirebaseApiKey))
    ) {
      errors.push(
        `[env.${envName}] leaks production D1/R2/Firebase identifiers into a non-production environment.`
      );
    }
  }

  return errors;
}

export function runEnvironmentChecks(opts: {
  rootDir?: string;
  env?: Record<string, string | undefined>;
  requireFrontendEnv?: boolean;
} = {}): { ok: boolean; errors: string[]; runtimeEnvironment: string } {
  const rootDir = opts.rootDir || process.cwd();
  const env = opts.env || process.env;
  const errors: string[] = [];

  let runtimeEnvironment = 'unset';
  try {
    const classified = classifyRuntimeEnvironment(env);
    runtimeEnvironment = classified.environment;
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  const wranglerPath = path.join(rootDir, 'wrangler.toml');
  if (!fs.existsSync(wranglerPath)) {
    errors.push(`Missing wrangler.toml at ${wranglerPath}`);
  } else {
    const tomlText = fs.readFileSync(wranglerPath, 'utf8');
    errors.push(...validateWranglerConfig(tomlText));
  }

  const frontendCheck = validateFrontendBuildEnv(env, {
    requireAppEnv: opts.requireFrontendEnv,
  });
  if (!frontendCheck.ok) {
    errors.push(...frontendCheck.errors);
  }

  return {
    ok: errors.length === 0,
    errors,
    runtimeEnvironment,
  };
}

function isCliEntry(): boolean {
  const entry = process.argv[1];
  return Boolean(entry && import.meta.url === pathToFileURL(path.resolve(entry)).href);
}

if (isCliEntry()) {
  const requireFrontendEnv = process.argv.includes('--require-frontend-env');
  const result = runEnvironmentChecks({ requireFrontendEnv });
  if (!result.ok) {
    console.error('Environment check failed:');
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `Environment check passed (runtime=${result.runtimeEnvironment}, wrangler=isolated, frontend=clean).`
  );
}
