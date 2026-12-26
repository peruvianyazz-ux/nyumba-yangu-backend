export const SUPPORTED_ENVIRONMENTS = [
  'local',
  'test',
  'staging',
  'preview',
  'production',
] as const;

export type RuntimeEnvironment = (typeof SUPPORTED_ENVIRONMENTS)[number];
export type ClassifiedEnvironment = RuntimeEnvironment | 'unset';

export const SUPPORTED_NODE_ENVS = ['development', 'test', 'production'] as const;
export type NodeEnvValue = (typeof SUPPORTED_NODE_ENVS)[number];

export interface RuntimeEnvironmentInput {
  environment?: string | null;
  nodeEnv?: string | null;
  vercel?: string | null;
  ENVIRONMENT?: string | null;
  NODE_ENV?: string | null;
  VERCEL?: string | null;
  devAccountsPassword?: string | null;
  DEV_ACCOUNTS_PASSWORD?: string | null;
}

export interface RuntimeEnvironmentClassification {
  environment: ClassifiedEnvironment;
  explicitEnvironment: RuntimeEnvironment | null;
  nodeEnv: NodeEnvValue | null;
  isProduction: boolean;
  isStagingOrPreview: boolean;
  isStrictSecrets: boolean;
  isLocalOrTest: boolean;
}

export class EnvironmentConfigError extends Error {
  readonly status = 500;
  readonly code = 'INVALID_ENVIRONMENT_CONFIG';

  constructor(message: string) {
    super(message);
    this.name = 'EnvironmentConfigError';
  }
}

export class SecuritySecretError extends Error {
  readonly status = 503;
  readonly code = 'MISSING_SECURITY_SECRET';
  readonly missingSecret: string;

  constructor(missingSecret: string, message?: string) {
    super(
      message ||
        `Required security secret (${missingSecret}) is missing in this environment.`
    );
    this.name = 'SecuritySecretError';
    this.missingSecret = missingSecret;
  }
}

export class TestAccountsDisabledError extends Error {
  readonly status = 403;
  readonly code = 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION';

  constructor(message = 'Development test accounts are disabled in production.') {
    super(message);
    this.name = 'TestAccountsDisabledError';
  }
}

export function isEnvironmentConfigError(err: unknown): err is EnvironmentConfigError {
  return (
    err instanceof EnvironmentConfigError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { code?: unknown }).code === 'INVALID_ENVIRONMENT_CONFIG')
  );
}

export function isSecuritySecretError(err: unknown): err is SecuritySecretError {
  return (
    err instanceof SecuritySecretError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { code?: unknown }).code === 'MISSING_SECURITY_SECRET')
  );
}

export function isTestAccountsDisabledError(err: unknown): err is TestAccountsDisabledError {
  return (
    err instanceof TestAccountsDisabledError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { code?: unknown }).code === 'TEST_ACCOUNTS_DISABLED_IN_PRODUCTION')
  );
}

function readProcessRuntimeInput(): RuntimeEnvironmentInput {
  if (typeof process === 'undefined' || !process.env) {
    return {};
  }
  return {
    environment: process.env.ENVIRONMENT,
    nodeEnv: process.env.NODE_ENV,
    vercel: process.env.VERCEL,
    devAccountsPassword: process.env.DEV_ACCOUNTS_PASSWORD,
  };
}

export function classifyRuntimeEnvironment(
  input?: RuntimeEnvironmentInput
): RuntimeEnvironmentClassification {
  const source = input ?? readProcessRuntimeInput();
  const rawEnvironment = String(source.ENVIRONMENT ?? source.environment ?? '').trim();
  const rawNodeEnv = String(source.NODE_ENV ?? source.nodeEnv ?? '').trim();
  const rawVercel = String(source.VERCEL ?? source.vercel ?? '').trim().toLowerCase();

  let nodeEnv: NodeEnvValue | null = null;
  if (rawNodeEnv) {
    if (!(SUPPORTED_NODE_ENVS as readonly string[]).includes(rawNodeEnv)) {
      throw new EnvironmentConfigError(
        `Invalid NODE_ENV "${rawNodeEnv}". Allowed values: development, test, production.`
      );
    }
    nodeEnv = rawNodeEnv as NodeEnvValue;
  }

  let explicitEnvironment: RuntimeEnvironment | null = null;
  if (rawEnvironment) {
    if (!(SUPPORTED_ENVIRONMENTS as readonly string[]).includes(rawEnvironment)) {
      throw new EnvironmentConfigError(
        `Invalid ENVIRONMENT "${rawEnvironment}". Allowed values: local, test, staging, preview, production.`
      );
    }
    explicitEnvironment = rawEnvironment as RuntimeEnvironment;
  }

  let environment: ClassifiedEnvironment;
  if (explicitEnvironment) {
    switch (explicitEnvironment) {
      case 'staging':
      case 'preview':
        if (nodeEnv !== null && nodeEnv !== 'development' && nodeEnv !== 'production') {
          throw new EnvironmentConfigError(
            `Conflicting ENVIRONMENT="${explicitEnvironment}" and NODE_ENV="${nodeEnv}".`
          );
        }
        break;
      case 'production':
        if (nodeEnv !== null && nodeEnv !== 'production') {
          throw new EnvironmentConfigError(
            `Conflicting ENVIRONMENT="production" and NODE_ENV="${nodeEnv}".`
          );
        }
        break;
      case 'local':
        if (nodeEnv !== null && nodeEnv !== 'development') {
          throw new EnvironmentConfigError(
            `Conflicting ENVIRONMENT="local" and NODE_ENV="${nodeEnv}".`
          );
        }
        break;
      case 'test':
        if (nodeEnv !== null && nodeEnv !== 'test') {
          throw new EnvironmentConfigError(
            `Conflicting ENVIRONMENT="test" and NODE_ENV="${nodeEnv}".`
          );
        }
        break;
    }
    environment = explicitEnvironment;
  } else if (nodeEnv === 'production') {
    environment = 'production';
  } else if (nodeEnv === 'test') {
    environment = 'test';
  } else if (nodeEnv === 'development') {
    environment = 'local';
  } else {
    environment = 'unset';
  }

  const isVercelStrict =
    explicitEnvironment === null && Boolean(rawVercel && rawVercel !== '0' && rawVercel !== 'false');
  const isProduction = environment === 'production';
  const isStagingOrPreview = environment === 'staging' || environment === 'preview';
  const isStrictSecrets = isProduction || isStagingOrPreview || isVercelStrict;
  const isLocalOrTest = !isStrictSecrets;

  return {
    environment,
    explicitEnvironment,
    nodeEnv,
    isProduction,
    isStagingOrPreview,
    isStrictSecrets,
    isLocalOrTest,
  };
}

export function isStrictSecretsEnvironment(input?: RuntimeEnvironmentInput): boolean {
  return classifyRuntimeEnvironment(input).isStrictSecrets;
}

function constantTimeSecretMatch(candidate: string, expected: string): boolean {
  if (!candidate || !expected || candidate.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i += 1) {
    diff |= candidate.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export function assertTestAccountsAllowed(
  input?: RuntimeEnvironmentInput
): RuntimeEnvironmentClassification {
  const source = input ?? readProcessRuntimeInput();
  const classified = classifyRuntimeEnvironment(source);
  const configuredPassword = String(
    source.DEV_ACCOUNTS_PASSWORD ?? source.devAccountsPassword ?? ''
  );
  if (classified.isProduction && configuredPassword.length < 16) {
    throw new TestAccountsDisabledError(
      'Production development accounts are disabled until DEV_ACCOUNTS_PASSWORD is configured with at least 16 characters.'
    );
  }
  return classified;
}

export function assertTestAccountProvisioningAllowed(
  password: string,
  input?: RuntimeEnvironmentInput
): RuntimeEnvironmentClassification {
  const source = input ?? readProcessRuntimeInput();
  const classified = assertTestAccountsAllowed(source);
  const configuredPassword = String(
    source.DEV_ACCOUNTS_PASSWORD ?? source.devAccountsPassword ?? ''
  );
  if (classified.isProduction && !constantTimeSecretMatch(String(password || ''), configuredPassword)) {
    throw new TestAccountsDisabledError(
      'Production development-account provisioning must use the configured DEV_ACCOUNTS_PASSWORD secret.'
    );
  }
  return classified;
}

export function findExplicitSecretInChain(
  chain: ReadonlyArray<{ name: string; value?: string | null }>
): string | null {
  for (const entry of chain) {
    const clean = String(entry.value || '').trim();
    if (clean) return clean;
  }
  return null;
}

export function resolveExplicitSecretFromChain(
  chain: ReadonlyArray<{ name: string; value?: string | null }>,
  missingLabel: string,
  input?: RuntimeEnvironmentInput
): string | null {
  const configured = findExplicitSecretInChain(chain);
  if (configured) return configured;
  if (isStrictSecretsEnvironment(input)) {
    throw new SecuritySecretError(missingLabel);
  }
  return null;
}

export async function resolveSecretWithKvFallback(opts: {
  chain: ReadonlyArray<{ name: string; value?: string | null }>;
  missingLabel: string;
  input?: RuntimeEnvironmentInput;
  readExisting: () => Promise<string | null | undefined>;
  generateAndStore: () => Promise<string>;
}): Promise<string> {
  const configured = findExplicitSecretInChain(opts.chain);
  if (configured) return configured;

  const existing = String((await opts.readExisting()) || '').trim();
  if (existing) return existing;

  if (isStrictSecretsEnvironment(opts.input)) {
    throw new SecuritySecretError(opts.missingLabel);
  }

  return opts.generateAndStore();
}

export function redactSecretValue(value: string): string {
  const clean = String(value || '').trim();
  if (!clean) return '[EMPTY]';
  if (clean.length <= 8) return '[REDACTED]';
  return `${clean.slice(0, 3)}...[REDACTED:${clean.length}]...${clean.slice(-2)}`;
}

export const NATIVE_ALLOWED_ORIGINS = new Set<string>([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'maze://app',
]);

const DISALLOWED_ORIGIN_SCHEMES = new Set([
  'javascript:',
  'data:',
  'blob:',
  'file:',
  'vbscript:',
  'about:',
]);

export function normalizeConfiguredOrigin(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === '*' || trimmed.includes('*') || trimmed.toLowerCase() === 'null') {
    return null;
  }
  const withoutTrailingSlash = trimmed.replace(/\/+$/, '');
  if (!withoutTrailingSlash) return null;

  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'https:' || protocol === 'http:') {
      if (
        parsed.username ||
        parsed.password ||
        parsed.pathname !== '/' ||
        parsed.search ||
        parsed.hash ||
        parsed.origin === 'null'
      ) {
        return null;
      }
      return parsed.origin;
    }
    if (DISALLOWED_ORIGIN_SCHEMES.has(protocol)) {
      return null;
    }
    if (/^[a-z][a-z0-9+.-]*:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i.test(withoutTrailingSlash)) {
      return withoutTrailingSlash.toLowerCase();
    }
  } catch {
    return null;
  }
  return null;
}

export function parseAllowedOrigins(rawList?: string | null): Set<string> {
  const out = new Set<string>();
  const text = String(rawList || '').trim();
  if (!text) return out;
  for (const part of text.split(/[\s,]+/)) {
    const normalized = normalizeConfiguredOrigin(part);
    if (normalized) {
      out.add(normalized);
    }
  }
  return out;
}

export function isLocalhostOriginHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

export function isCorsOriginAllowed(opts: {
  origin: string | null | undefined;
  requestOrigin?: string | null;
  allowedOrigins?: string | null;
  runtimeInput?: RuntimeEnvironmentInput;
}): boolean {
  const origin = opts.origin;
  if (!origin || typeof origin !== 'string') return false;
  if (origin.trim() !== origin || origin.toLowerCase() === 'null' || origin.includes('*')) {
    return false;
  }

  if (NATIVE_ALLOWED_ORIGINS.has(origin)) {
    return true;
  }

  if (origin.endsWith('/')) {
    return false;
  }
  const normalizedIncoming = normalizeConfiguredOrigin(origin);
  if (!normalizedIncoming) {
    return false;
  }

  if (opts.requestOrigin) {
    const normalizedRequestOrigin = normalizeConfiguredOrigin(opts.requestOrigin);
    if (normalizedRequestOrigin && normalizedIncoming === normalizedRequestOrigin) {
      return true;
    }
  }

  const configured = parseAllowedOrigins(opts.allowedOrigins);
  if (configured.has(normalizedIncoming)) {
    return true;
  }

  let isProduction = true;
  try {
    isProduction = classifyRuntimeEnvironment(opts.runtimeInput).isProduction;
  } catch {
    isProduction = true;
  }
  if (!isProduction) {
    try {
      const parsed = new URL(origin);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        isLocalhostOriginHostname(parsed.hostname)
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

