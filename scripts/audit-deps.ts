import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface BunAuditAdvisory {
  id?: number | string;
  url?: string;
  title?: string;
  severity?: string;
  vulnerable_versions?: string;
}

export type BunAuditJsonReport = Record<string, BunAuditAdvisory[]>;

export const ALLOWED_XLSX_PACKAGE = 'xlsx';
export const ALLOWED_XLSX_VERSION_SPEC = '^0.18.5';
export const ALLOWED_XLSX_GHSAS = new Set([
  'GHSA-4r6h-8v6p-xvw6',
  'GHSA-5pgg-2g8v-p4x9',
]);

export function extractGhsaId(advisory: BunAuditAdvisory): string | null {
  const url = String(advisory.url || '');
  const match = url.match(/GHSA-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}/i);
  if (match) return match[0];
  const title = String(advisory.title || '');
  const titleMatch = title.match(/GHSA-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}/i);
  return titleMatch ? titleMatch[0] : null;
}

export interface AuditEvaluationResult {
  ok: boolean;
  allowedExceptions: Array<{ package: string; ghsa: string; severity: string; title: string }>;
  disallowedAdvisories: Array<{
    package: string;
    ghsa: string;
    severity: string;
    title: string;
  }>;
  errors: string[];
}

export function evaluateBunAuditJson(
  rawJsonText: string,
  packageJsonXlsxSpec?: string
): AuditEvaluationResult {
  const allowedExceptions: AuditEvaluationResult['allowedExceptions'] = [];
  const disallowedAdvisories: AuditEvaluationResult['disallowedAdvisories'] = [];
  const errors: string[] = [];

  if (
    packageJsonXlsxSpec !== undefined &&
    packageJsonXlsxSpec !== ALLOWED_XLSX_VERSION_SPEC &&
    packageJsonXlsxSpec !== '0.18.5'
  ) {
    errors.push(
      `Expected package.json xlsx dependency to remain ${ALLOWED_XLSX_VERSION_SPEC} under WP03 exception, found "${packageJsonXlsxSpec}".`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch (err) {
    return {
      ok: false,
      allowedExceptions,
      disallowedAdvisories,
      errors: [
        `Failed to parse bun audit --json output: ${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      allowedExceptions,
      disallowedAdvisories,
      errors: ['Unexpected bun audit --json payload format (expected object keyed by package).'],
    };
  }

  const report = parsed as BunAuditJsonReport;
  for (const [pkgName, advisories] of Object.entries(report)) {
    if (!Array.isArray(advisories)) {
      errors.push(`Unexpected advisory list format for package "${pkgName}".`);
      continue;
    }
    for (const advisory of advisories) {
      const ghsa = extractGhsaId(advisory) || `UNKNOWN(${advisory.id ?? 'n/a'})`;
      const severity = String(advisory.severity || 'unknown');
      const title = String(advisory.title || 'Untitled advisory');

      if (pkgName === ALLOWED_XLSX_PACKAGE && ALLOWED_XLSX_GHSAS.has(ghsa)) {
        allowedExceptions.push({ package: pkgName, ghsa, severity, title });
      } else {
        disallowedAdvisories.push({ package: pkgName, ghsa, severity, title });
      }
    }
  }

  if (disallowedAdvisories.length > 0) {
    errors.push(
      `Found ${disallowedAdvisories.length} disallowed dependency advisory/advisories outside the narrow xlsx@0.18.5 exception.`
    );
  }

  return {
    ok: errors.length === 0,
    allowedExceptions,
    disallowedAdvisories,
    errors,
  };
}

function readPackageJsonXlsxSpec(rootDir: string): string | undefined {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')
    ) as { dependencies?: Record<string, string> };
    return pkg.dependencies?.xlsx;
  } catch {
    return undefined;
  }
}

function isCliEntry(): boolean {
  const entry = process.argv[1];
  return Boolean(entry && import.meta.url === pathToFileURL(path.resolve(entry)).href);
}

if (isCliEntry()) {
  const rootDir = process.cwd();
  const proc = spawnSync('bun', ['audit', '--json'], {
    cwd: rootDir,
    encoding: 'utf8',
  });

  const rawStdout = (proc.stdout || '').trim();
  const rawStderr = (proc.stderr || '').trim();

  if (rawStdout) {
    console.log('=== RAW BUN AUDIT JSON OUTPUT ===');
    console.log(rawStdout);
    console.log('=== END RAW BUN AUDIT JSON OUTPUT ===');
  }
  if (rawStderr) {
    console.error(rawStderr);
  }

  if (!rawStdout) {
    console.error(
      `Dependency audit failed: bun audit --json produced no JSON output (exit=${proc.status ?? 'null'}).`
    );
    process.exit(1);
  }

  const evaluation = evaluateBunAuditJson(
    rawStdout,
    readPackageJsonXlsxSpec(rootDir)
  );

  if (evaluation.allowedExceptions.length > 0) {
    console.log(
      `Documented WP03 audit exception matched (${evaluation.allowedExceptions.length}):`
    );
    for (const item of evaluation.allowedExceptions) {
      console.log(`  - ${item.package} [${item.ghsa}] (${item.severity}): ${item.title}`);
    }
  }

  if (!evaluation.ok) {
    console.error('Dependency audit failed:');
    for (const item of evaluation.disallowedAdvisories) {
      console.error(`  - DISALLOWED ${item.package} [${item.ghsa}] (${item.severity}): ${item.title}`);
    }
    for (const err of evaluation.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log('Dependency audit passed (0 disallowed advisories).');
}
