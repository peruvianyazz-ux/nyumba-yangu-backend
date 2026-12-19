import fs from 'node:fs';
import path from 'node:path';
import type { D1DatabaseLike } from './tursoD1Adapter.ts';

/**
 * Apply the repository's ordered migration files to a fresh Turso/sqld test DB.
 * This intentionally uses the same lexical filename order as Wrangler D1.
 * The caller must provide an isolated, disposable database.
 */
export async function applyTursoMigrations(
  db: D1DatabaseLike,
  migrationsDir = path.resolve(process.cwd(), 'migrations')
): Promise<string[]> {
  if (!fs.existsSync(migrationsDir) || !fs.statSync(migrationsDir).isDirectory()) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  if (files.length === 0) {
    throw new Error(`No SQL migrations found in ${migrationsDir}`);
  }

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await db.exec(sql);
  }

  return files;
}
