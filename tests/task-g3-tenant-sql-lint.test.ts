import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

/**
 * G-3 tenant SQL lint.
 *
 * Every SELECT / UPDATE / DELETE in worker code that touches a table with a `business_id`
 * column must mention `business_id` after its first WHERE. This is what a mutation test
 * showed was missing: removing `business_id = ?` from a query used to pass the whole suite.
 *
 * A statement that is intentionally not tenant-scoped must be listed in ALLOWED with a reason.
 */

type Allowed = { file: string; contains: string; reason: string };
const ALLOWED: Allowed[] = [
  {
    file: 'worker/modules/taxonomy/brandRoutes.ts',
    contains: "brand_verification_requests WHERE request_id = ? AND status = 'PENDING'",
    reason: 'Platform-admin brand review reads one request from any business.',
  },
  {
    file: 'worker/modules/taxonomy/brandRoutes.ts',
    contains: "brand_verification_requests WHERE status = 'PENDING' ORDER BY created_at",
    reason: 'Platform-admin review queue spans businesses and returns only the proposed name.',
  },
  {
    file: 'worker/modules/taxonomy/productRoutes.ts',
    contains: 'SELECT DISTINCT b.department_id, d.display_name AS department',
    reason: 'Public Mall filters span every seller and return only standard category names and listed brands.',
  },
];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

function scopedTables(): Set<string> {
  const db = new DatabaseSync(':memory:');
  applySqliteMigrations(db);
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  const out = new Set<string>();
  for (const { name } of tables) {
    const cols = db.prepare(`PRAGMA table_info(${name})`).all() as Array<{ name: string }>;
    if (cols.some((c) => c.name === 'business_id')) out.add(name);
  }
  return out;
}

const STRING_RE = /`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g;
const STMT_RE = /^\s*(SELECT|UPDATE|DELETE)\b/i;

export function findViolations(root = 'worker'): Array<{ file: string; line: number; sql: string }> {
  const scoped = scopedTables();
  const bad: Array<{ file: string; line: number; sql: string }> = [];
  for (const file of walk(root)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(STRING_RE)) {
      const raw = m[0].slice(1, -1);
      if (!STMT_RE.test(raw)) continue;
      const sql = raw.replace(/\s+/g, ' ').trim();
      const tables = new Set<string>();
      for (const t of sql.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+([a-z_][a-z0-9_]*)/gi)) {
        if (scoped.has(t[1].toLowerCase())) tables.add(t[1].toLowerCase());
      }
      if (tables.size === 0) continue;
      const whereAt = sql.search(/\bWHERE\b/i);
      const after = whereAt >= 0 ? sql.slice(whereAt) : '';
      if (/\bbusiness_id\b/i.test(after)) continue;
      const line = src.slice(0, m.index).split('\n').length;
      const rel = relative('.', file);
      if (ALLOWED.some((a) => rel.endsWith(a.file) && sql.includes(a.contains))) continue;
      bad.push({ file: rel, line, sql: sql.slice(0, 160) });
    }
  }
  return bad;
}

const BASELINE_PATH = 'tests/fixtures/g3-tenant-sql-baseline.json';
// The baseline may only shrink. Raising this number needs a reviewed edit of this file.
const MAX_BASELINE = 143;

function keyOf(v: { file: string; sql: string }): string {
  return `${v.file} | ${v.sql}`;
}

test('G-3: no NEW tenant-scoped SELECT/UPDATE/DELETE lacks a business_id filter after WHERE', () => {
  const found = findViolations().map(keyOf).sort();
  if (process.env.UPDATE_G3_BASELINE === '1') {
    writeFileSync(BASELINE_PATH, JSON.stringify(found, null, 2) + '\n');
    return;
  }
  const baseline: string[] = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
  assert.ok(
    baseline.length <= MAX_BASELINE,
    `Baseline grew to ${baseline.length} (max ${MAX_BASELINE}). Fix the query instead of baselining it.`
  );
  const known = new Set(baseline);
  const fresh = found.filter((k) => !known.has(k));
  assert.deepEqual(
    fresh,
    [],
    'These statements touch a tenant table without business_id after WHERE. Add the filter. (Do not regenerate the baseline to make this pass.)'
  );
  const stale = baseline.filter((k) => !found.includes(k));
  assert.deepEqual(
    stale,
    [],
    'These baseline entries no longer violate (good). Remove them: UPDATE_G3_BASELINE=1 npx tsx --test tests/task-g3-tenant-sql-lint.test.ts, and lower MAX_BASELINE.'
  );
});

test('G-3 lint self-check: the audit mutation form is detected as a violation', () => {
  const sample = 'SELECT id, business_id FROM procurement_rules WHERE (? IS NOT NULL) ORDER BY id';
  const whereAt = sample.search(/\bWHERE\b/i);
  assert.equal(/\bbusiness_id\b/i.test(sample.slice(whereAt)), false);
  assert.ok(scopedTables().has('procurement_rules'));
});
