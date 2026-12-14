export const SUPPORTED_APP_ENVS = [
  'local',
  'test',
  'staging',
  'preview',
  'production',
] as const;

export type FrontendAppEnv = (typeof SUPPORTED_APP_ENVS)[number];

export const PRODUCTION_WORKER_URL = 'https://nyumba-yangu-backend.peruvianyazz.workers.dev';
export const PRODUCTION_FIREBASE_PROJECT_ID = 'maze-nyumba-yangu';

const FORBIDDEN_VITE_KEY_PATTERNS: RegExp[] = [
  /SECRET/i,
  /KEK/i,
  /PRIVATE_KEY/i,
  /PASSWORD/i,
  /PASSKEY/i,
  /HMAC/i,
  /SIGNING_KEY/i,
  /BREVO_API_KEY/i,
  /RESEND_API_KEY/i,
  /UPSTASH_REDIS_REST_TOKEN/i,
  /KV_REST_API_TOKEN/i,
  /CLOUDFLARE_API_TOKEN/i,
  /CONSUMER_SECRET/i,
  /CLIENT_SECRET/i,
  /ACCESS_TOKEN/i,
  /AUTH_TOKEN/i,
  /WEBHOOK_TOKEN/i,
  /SMTP_USER/i,
];

export class FrontendEnvError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = 'FrontendEnvError';
    this.code = code;
    this.status = status;
  }
}

export function normalizeAllowedApiBaseUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !isLocalHttp) {
      return null;
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function isProductionWorkerUrl(rawUrl: string): boolean {
  const normalized = normalizeAllowedApiBaseUrl(rawUrl);
  if (!normalized) return false;
  try {
    return new URL(normalized).origin === new URL(PRODUCTION_WORKER_URL).origin;
  } catch {
    return false;
  }
}

export function detectLeakedViteSecrets(
  env: Record<string, string | undefined>
): string[] {
  const leaked: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('VITE_')) continue;
    if (value === undefined || String(value).trim() === '') continue;
    const isSensitive = FORBIDDEN_VITE_KEY_PATTERNS.some((re) => re.test(key));
    if (isSensitive) {
      leaked.push(key);
    }
  }
  return leaked.sort();
}

export interface FrontendRuntimeConfigInput {
  viteAppEnv?: string;
  viteApiBaseUrl?: string;
  customOverrideUrl?: string;
  isDev?: boolean;
  isTest?: boolean;
  isNativeShell?: boolean;
  currentOrigin?: string;
}

export interface FrontendRuntimeConfig {
  appEnv: FrontendAppEnv | 'unset';
  apiBaseUrl: string;
  allowProductionFirebase: boolean;
  isExplicitlyConfigured: boolean;
  isConfigured: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

export function resolveFrontendRuntimeConfig(
  input: FrontendRuntimeConfigInput
): FrontendRuntimeConfig {
  const rawAppEnv = String(input.viteAppEnv || '')
    .trim()
    .toLowerCase();

  let appEnv: FrontendAppEnv | 'unset' = 'unset';
  let isExplicitlyConfigured = false;

  if (rawAppEnv) {
    if (!(SUPPORTED_APP_ENVS as readonly string[]).includes(rawAppEnv)) {
      return {
        appEnv: 'unset',
        apiBaseUrl: '',
        allowProductionFirebase: false,
        isExplicitlyConfigured: false,
        isConfigured: false,
        errorCode: 'INVALID_FRONTEND_APP_ENV',
        errorMessage: `Unsupported VITE_APP_ENV "${rawAppEnv}". Expected one of: ${SUPPORTED_APP_ENVS.join(', ')}.`,
      };
    }
    appEnv = rawAppEnv as FrontendAppEnv;
    isExplicitlyConfigured = true;
  } else if (input.isTest) {
    appEnv = 'test';
  } else if (input.isDev) {
    appEnv = 'local';
  }

  const rawEnvBase = String(input.viteApiBaseUrl || '').trim();
  const validEnvBase = rawEnvBase ? normalizeAllowedApiBaseUrl(rawEnvBase) : null;
  if (rawEnvBase && !validEnvBase) {
    return {
      appEnv,
      apiBaseUrl: '',
      allowProductionFirebase: appEnv === 'production',
      isExplicitlyConfigured,
      isConfigured: false,
      errorCode: 'INVALID_FRONTEND_API_BASE_URL',
      errorMessage:
        'VITE_API_BASE_URL must use https:// (or http://localhost / http://127.0.0.1 for local testing).',
    };
  }

  const rawOverride = String(input.customOverrideUrl || '').trim();
  const validOverride = rawOverride ? normalizeAllowedApiBaseUrl(rawOverride) : null;
  if (rawOverride && !validOverride) {
    return {
      appEnv,
      apiBaseUrl: '',
      allowProductionFirebase: appEnv === 'production',
      isExplicitlyConfigured,
      isConfigured: false,
      errorCode: 'INVALID_FRONTEND_API_BASE_URL',
      errorMessage:
        'Custom server URL must use https:// (or http://localhost / http://127.0.0.1 for local testing).',
    };
  }

  const candidateBase = validOverride || validEnvBase || '';
  const isProd = appEnv === 'production';

  if (!isProd) {
    if (candidateBase && isProductionWorkerUrl(candidateBase)) {
      return {
        appEnv,
        apiBaseUrl: '',
        allowProductionFirebase: false,
        isExplicitlyConfigured,
        isConfigured: false,
        errorCode: 'PROD_API_IN_NON_PROD_ENV',
        errorMessage: `Non-production frontend environment ("${appEnv}") must not target the production Worker URL (${PRODUCTION_WORKER_URL}).`,
      };
    }
    if (input.currentOrigin && isProductionWorkerUrl(input.currentOrigin)) {
      return {
        appEnv,
        apiBaseUrl: '',
        allowProductionFirebase: false,
        isExplicitlyConfigured,
        isConfigured: false,
        errorCode: 'PROD_ORIGIN_IN_NON_PROD_ENV',
        errorMessage: `Non-production frontend build ("${appEnv}") cannot run against the production Worker origin.`,
      };
    }
  }

  if (candidateBase) {
    return {
      appEnv,
      apiBaseUrl: candidateBase,
      allowProductionFirebase: isProd,
      isExplicitlyConfigured,
      isConfigured: true,
      errorCode: null,
      errorMessage: null,
    };
  }

  if (input.isNativeShell) {
    if (isProd) {
      return {
        appEnv,
        apiBaseUrl: PRODUCTION_WORKER_URL,
        allowProductionFirebase: true,
        isExplicitlyConfigured,
        isConfigured: true,
        errorCode: null,
        errorMessage: null,
      };
    }
    if (appEnv === 'unset') {
      return {
        appEnv,
        apiBaseUrl: '',
        allowProductionFirebase: false,
        isExplicitlyConfigured: false,
        isConfigured: false,
        errorCode: 'MISSING_FRONTEND_APP_ENV',
        errorMessage:
          'Native shell build is missing explicit VITE_APP_ENV and VITE_API_BASE_URL configuration.',
      };
    }
    return {
      appEnv,
      apiBaseUrl: '',
      allowProductionFirebase: false,
      isExplicitlyConfigured,
      isConfigured: false,
      errorCode: 'MISSING_FRONTEND_API_BASE_URL',
      errorMessage: `Native shell "${appEnv}" build requires an explicit VITE_API_BASE_URL (no production Worker fallback allowed).`,
    };
  }

  return {
    appEnv,
    apiBaseUrl: '',
    allowProductionFirebase: isProd,
    isExplicitlyConfigured,
    isConfigured: true,
    errorCode: null,
    errorMessage: null,
  };
}

export function assertFrontendFirebaseAllowed(
  projectId: string,
  config: Pick<FrontendRuntimeConfig, 'appEnv' | 'allowProductionFirebase'>
): void {
  const normalizedProjectId = String(projectId || '').trim();
  if (
    normalizedProjectId === PRODUCTION_FIREBASE_PROJECT_ID &&
    !config.allowProductionFirebase
  ) {
    throw new FrontendEnvError(
      'PROD_FIREBASE_IN_NON_PROD_ENV',
      `Non-production frontend environment ("${config.appEnv}") cannot use the production Firebase project "${PRODUCTION_FIREBASE_PROJECT_ID}".`
    );
  }
}

export function validateFrontendBuildEnv(
  env: Record<string, string | undefined>,
  opts: {
    requireAppEnv?: boolean;
    isNativeShell?: boolean;
    isDev?: boolean;
    isTest?: boolean;
  } = {}
): {
  ok: boolean;
  errors: string[];
  config: FrontendRuntimeConfig;
} {
  const errors: string[] = [];
  const leaked = detectLeakedViteSecrets(env);
  if (leaked.length > 0) {
    errors.push(
      `Forbidden secret-bearing VITE_* environment variable(s) detected: ${leaked.join(', ')}. Backend secrets must never be exposed in frontend bundles.`
    );
  }

  const config = resolveFrontendRuntimeConfig({
    viteAppEnv: env.VITE_APP_ENV ?? env.MAZE_APP_ENV,
    viteApiBaseUrl: env.VITE_API_BASE_URL,
    isNativeShell: opts.isNativeShell,
    isDev: opts.isDev,
    isTest: opts.isTest,
  });

  if (!config.isConfigured && config.errorMessage) {
    errors.push(`${config.errorCode}: ${config.errorMessage}`);
  }
  if (opts.requireAppEnv && config.appEnv === 'unset') {
    errors.push(
      'MISSING_FRONTEND_APP_ENV: VITE_APP_ENV must be explicitly set (local, test, staging, preview, or production), e.g. VITE_APP_ENV=production npm run build.'
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    config,
  };
}
