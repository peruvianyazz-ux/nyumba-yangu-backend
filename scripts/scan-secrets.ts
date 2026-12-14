import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface SecretFinding {
  file: string;
  line: number;
  ruleId: string;
  description: string;
  redactedMatch: string;
}

export interface SecretScanResult {
  ok: boolean;
  scannedFiles: number;
  findings: SecretFinding[];
}

interface SecretRule {
  id: string;
  description: string;
  pattern: RegExp;
  allowLine?: (line: string, relFile: string) => boolean;
  extractMatch?: (match: RegExpExecArray) => string;
  skipMatchedValue?: (matchedText: string) => boolean;
}

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.git',
  '.wrangler',
  '.maze-local-kv',
  'android',
  'ios',
  'release-desktop',
  '__pycache__',
  '.pytest_cache',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.toml',
  '.yaml',
  '.yml',
  '.md',
  '.txt',
  '.sql',
  '.sh',
  '.py',
  '.rules',
  '.html',
  '.css',
]);

// Known public Firebase Web API client identifier in wrangler.toml & firebase-applet-config.json
const PUBLIC_FIREBASE_WEB_CLIENT_FILES = new Set([
  'wrangler.toml',
  'firebase-applet-config.json',
]);

const PLACEHOLDER_VALUE_RE =
  /^(?:changeme|placeholder|example|dummy|sample|test[-_]?placeholder|your[-_]|<[^>]+>|\$\{\{[^}]+\}\}|x{4,}|\*{4,})$/i;

const SHELL_VAR_OR_SECRET_EXPR_RE =
  /^(?:\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|\$\{\{\s*secrets\.[A-Za-z0-9_]+\s*\}\})$/;

function isPlaceholderOrVarRef(rawVal: string): boolean {
  const trimmed = rawVal.trim().replace(/^pass:/i, '');
  return (
    PLACEHOLDER_VALUE_RE.test(trimmed) ||
    /^your[-_][a-z0-9_-]+$/i.test(trimmed) ||
    SHELL_VAR_OR_SECRET_EXPR_RE.test(trimmed)
  );
}

export function redactSecretMatch(raw: string): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= 8) {
    return '[REDACTED]';
  }
  return `${clean.slice(0, 4)}****${clean.slice(-4)}`;
}

function isIgnoredEnvFile(relPath: string): boolean {
  const base = path.posix.basename(relPath);
  if (base === '.env.example') return false;
  if (base === '.dev.vars' || base.startsWith('.env')) {
    return true;
  }
  return false;
}

function isSafePlaceholderLine(line: string): boolean {
  return (
    /PLACEHOLDER|YOUR_[A-Z0-9_]+|<[A-Z0-9_]+>|process\.env\.|import\.meta\.env\.|\$\{\{\s*secrets\./i.test(
      line
    )
  );
}

const SECRET_RULES: SecretRule[] = [
  {
    id: 'PRIVATE_KEY_PEM',
    description: 'Embedded private key PEM header',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g,
    allowLine: (line, relFile) =>
      relFile.startsWith('tests/') && /synthetic|fixture|test/i.test(line),
  },
  {
    id: 'AWS_ACCESS_KEY',
    description: 'AWS Access Key ID',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    id: 'STRIPE_SECRET_KEY',
    description: 'Stripe secret/restricted API key',
    pattern: /\b(?:sk_live|rk_live)_[A-Za-z0-9]{16,}\b/g,
  },
  {
    id: 'GITHUB_TOKEN',
    description: 'GitHub personal access or OAuth token',
    pattern: /\b(?:ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  },
  {
    id: 'SLACK_TOKEN',
    description: 'Slack API token',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  },
  {
    id: 'RESEND_API_KEY',
    description: 'Resend API key',
    pattern: /\bre_[A-Za-z0-9_]{24,}\b/g,
  },
  {
    id: 'BREVO_API_KEY',
    description: 'Brevo API key',
    pattern: /\bxkeysib-[A-Za-z0-9-]{24,}\b/g,
  },
  {
    id: 'GOOGLE_API_KEY',
    description: 'Google API key outside Firebase public web config',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    allowLine: (line, relFile) => {
      if (PUBLIC_FIREBASE_WEB_CLIENT_FILES.has(relFile)) {
        return /FIREBASE_API_KEY|"apiKey"/.test(line);
      }
      return false;
    },
  },
  {
    id: 'DB_URL_WITH_CREDENTIALS',
    description: 'Connection URL with embedded username/password',
    pattern: /\b(?:postgres|postgresql|mysql|mongodb|redis|rediss|amqps?):\/\/[^/\s:@'"]+:[^/\s@'"]+@[^\s'"]+/gi,
    allowLine: (line) => isSafePlaceholderLine(line),
  },
  {
    id: 'HARDCODED_SECRET_ASSIGNMENT',
    description: 'Hardcoded secret/KEK/HMAC/password assignment',
    pattern:
      /\b(DARAJA_KEK_SECRET|CARD_ECR_KEK_SECRET|ETIMS_KEK_SECRET|MAZE_LICENSE_SECRET|R2_SIGNING_SECRET|BREVO_API_KEY|RESEND_API_KEY|MPESA_CONSUMER_SECRET|MPESA_PASSKEY|SMTP_PASSWORD|CLOUDFLARE_API_TOKEN|UPSTASH_REDIS_REST_TOKEN|KV_REST_API_TOKEN|FIREBASE_PRIVATE_KEY|WEBHOOK_SIGNING_SECRET|JWT_SECRET)\s*[:=]\s*(['"])([^'"\r\n]{8,})\2/g,
    allowLine: (line, relFile) => {
      if (isSafePlaceholderLine(line)) return true;
      const m = line.match(/[:=]\s*(['"])([^'"\r\n]+)\1/);
      if (m) {
        const val = m[2].trim();
        if (PLACEHOLDER_VALUE_RE.test(val)) return true;
        if (
          (relFile.startsWith('tests/') || relFile.endsWith('.test.ts')) &&
          /^test[-_]/i.test(val)
        ) {
          return true;
        }
      }
      return false;
    },
  },
  {
    id: 'KEYTOOL_INLINE_PASSWORD',
    description: 'Inline keytool/jarsigner password flag (-storepass/-keypass)',
    pattern:
      /(?:^|[\s"'`])--?(?:src|dest)?(?:storepass|keypass)(?:\s+|=)(?:(\$\{\{[^}\r\n]+\}\})|"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s'"`\\;]+))/gi,
    extractMatch: (match) => match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[0],
    skipMatchedValue: (matchedText) => isPlaceholderOrVarRef(matchedText),
  },
  {
    id: 'APKSIGNER_INLINE_PASSWORD',
    description: 'Inline apksigner password flag (--ks-pass/--key-pass)',
    pattern:
      /(?:^|[\s"'`])--(?:ks-pass|key-pass)(?:\s+|=)(?!["']?(?:env:|file:|stdin(?:[\s"'`]|$)))(?:"(?:pass:)?([^"\r\n]+)"|'(?:pass:)?([^'\r\n]+)'|pass:(?:(\$\{\{[^}\r\n]+\}\})|"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s'"`\\;]+))|(?!pass:)(?:(\$\{\{[^}\r\n]+\}\})|([^\s'"`\\;]+)))/gi,
    extractMatch: (match) =>
      match[1] ??
      match[2] ??
      match[3] ??
      match[4] ??
      match[5] ??
      match[6] ??
      match[7] ??
      match[8] ??
      match[0],
    skipMatchedValue: (matchedText) => isPlaceholderOrVarRef(matchedText),
  },
];

function collectFilesToScan(rootDir: string): string[] {
  const out: string[] = [];

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).split(path.sep).join('/');

      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;

      if (isIgnoredEnvFile(rel)) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (
        TEXT_EXTENSIONS.has(ext) ||
        entry.name === '.env.example' ||
        entry.name === '.gitignore'
      ) {
        out.push(rel);
      }
    }
  };

  walk(rootDir);
  return out.sort();
}

export function scanTextForSecrets(
  relFile: string,
  content: string
): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.length > 4000) continue;

    for (const rule of SECRET_RULES) {
      if (rule.allowLine && rule.allowLine(line, relFile)) {
        continue;
      }
      const re = new RegExp(rule.pattern.source, rule.pattern.flags);
      let match: RegExpExecArray | null;
      while ((match = re.exec(line)) !== null) {
        const matchedText = rule.extractMatch ? rule.extractMatch(match) : match[3] || match[0];
        if (PLACEHOLDER_VALUE_RE.test(matchedText)) continue;
        if (rule.skipMatchedValue && rule.skipMatchedValue(matchedText)) continue;
        findings.push({
          file: relFile,
          line: i + 1,
          ruleId: rule.id,
          description: rule.description,
          redactedMatch: redactSecretMatch(matchedText),
        });
      }
    }
  }

  return findings;
}

export function scanRepositoryForSecrets(opts: {
  rootDir?: string;
  files?: string[];
} = {}): SecretScanResult {
  const rootDir = opts.rootDir || process.cwd();
  const files = opts.files || collectFilesToScan(rootDir);
  const findings: SecretFinding[] = [];

  for (const rel of files) {
    const full = path.resolve(rootDir, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    const content = fs.readFileSync(full, 'utf8');
    findings.push(...scanTextForSecrets(rel, content));
  }

  return {
    ok: findings.length === 0,
    scannedFiles: files.length,
    findings,
  };
}

function isCliEntry(): boolean {
  const entry = process.argv[1];
  return Boolean(entry && import.meta.url === pathToFileURL(path.resolve(entry)).href);
}

if (isCliEntry()) {
  const result = scanRepositoryForSecrets();
  if (!result.ok) {
    console.error(
      `Secret scan failed: detected ${result.findings.length} potential secret(s) across ${result.scannedFiles} files:`
    );
    for (const finding of result.findings) {
      console.error(
        `  - ${finding.file}:${finding.line} [${finding.ruleId}] ${finding.description} (match=${finding.redactedMatch})`
      );
    }
    process.exit(1);
  }
  console.log(
    `Secret scan passed (${result.scannedFiles} files scanned, 0 hardcoded secrets detected).`
  );
}
