import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export const VENDOR_LISTINGS_FTS_COLUMNS = [
  'listing_id',
  'product',
  'brand',
  'specs',
  'shop_name',
  'category',
  'county',
  'town',
] as const;

const VENDOR_LISTINGS_FTS5_RE =
  /CREATE\s+VIRTUAL\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?vendor_listings_fts\s+USING\s+fts5\s*\(([\s\S]*?)\)\s*;/i;

export function supportsSqliteFts5(sqlite: DatabaseSync): boolean {
  try {
    const row = sqlite
      .prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') AS enabled")
      .get() as { enabled?: number } | undefined;
    if (row && typeof row.enabled === 'number') {
      return row.enabled === 1;
    }
  } catch {
    // Fall back to a temporary virtual-table probe if compileoption introspection is unavailable.
  }

  const probeTable = '__maze_fts5_probe';
  try {
    sqlite.exec(`CREATE VIRTUAL TABLE ${probeTable} USING fts5(col); DROP TABLE ${probeTable};`);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such module:\s*fts5/i.test(msg)) {
      return false;
    }
    throw err;
  }
}

export function rewriteVendorListingsFts5ForTest(sql: string): {
  sql: string;
  rewritten: boolean;
} {
  const match = VENDOR_LISTINGS_FTS5_RE.exec(sql);
  if (!match) {
    return { sql, rewritten: false };
  }

  const declaredColumns = match[1]
    .split(',')
    .map((part) => part.trim().split(/\s+/)[0]?.toLowerCase())
    .filter(Boolean);

  const expected = [...VENDOR_LISTINGS_FTS_COLUMNS];
  if (
    declaredColumns.length !== expected.length ||
    declaredColumns.some((col, idx) => col !== expected[idx])
  ) {
    throw new Error(
      `Unexpected vendor_listings_fts FTS5 columns: expected [${expected.join(', ')}], got [${declaredColumns.join(', ')}]`
    );
  }

  const fallbackTableSql = [
    'CREATE TABLE IF NOT EXISTS vendor_listings_fts (',
    ...VENDOR_LISTINGS_FTS_COLUMNS.map(
      (col, idx) =>
        `  ${col} TEXT${idx < VENDOR_LISTINGS_FTS_COLUMNS.length - 1 ? ',' : ''}`
    ),
    ');',
  ].join('\n');

  const rewrittenSql =
    sql.slice(0, match.index) +
    fallbackTableSql +
    sql.slice(match.index + match[0].length);

  return { sql: rewrittenSql, rewritten: true };
}

export interface ApplySqliteMigrationsOptions {
  migrationsDir?: string;
  maxPrefix?: string;
  fts5Supported?: boolean;
}

export function applySqliteMigrations(
  sqlite: DatabaseSync,
  options: ApplySqliteMigrationsOptions = {}
): string[] {
  const migrationsDir =
    options.migrationsDir ?? path.join(process.cwd(), 'migrations');
  const maxPrefix = options.maxPrefix;
  const fts5Supported =
    options.fts5Supported ?? supportsSqliteFts5(sqlite);

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => {
      if (!file.endsWith('.sql')) return false;
      if (maxPrefix !== undefined && file > `${maxPrefix}~`) return false;
      return true;
    })
    .sort();

  for (const file of files) {
    const rawSql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const sqlToRun = fts5Supported
      ? rawSql
      : rewriteVendorListingsFts5ForTest(rawSql).sql;
    sqlite.exec(sqlToRun);
  }

  return files;
}
