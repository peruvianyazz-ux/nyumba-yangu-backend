import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function verifyLocalD1MigrationLedger(output: string, expected: string[]): number {
  // Wrangler can emit ANSI cursor/color sequences around its table. Strip
  // terminal controls, then identify rows by migration filename and status.
  const clean = output
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '\n');
  // Wrangler's list command reports the fully-applied state with this
  // concise message instead of printing a per-file status table.
  if (/No migrations to apply!?/i.test(clean)) return expected.length;

  const statusByName = new Map<string, 'applied' | 'pending'>();
  for (const line of clean.split(/\n/)) {
    const match = line.match(/\b(\d{4}_[A-Za-z0-9_.-]+\.sql)\b/);
    if (!match) continue;
    if (line.includes('✅') || /\bapplied\b/i.test(line)) {
      statusByName.set(match[1], 'applied');
    } else if (line.includes('🕒') || /\bpending\b/i.test(line)) {
      statusByName.set(match[1], 'pending');
    }
  }

  const expectedSet = new Set(expected);
  const missing = expected.filter((name) => !statusByName.has(name));
  const pending = expected.filter((name) => statusByName.get(name) !== 'applied');
  const unexpected = [...statusByName.keys()].filter((name) => !expectedSet.has(name));

  if (missing.length || pending.length || unexpected.length || statusByName.size !== expected.length) {
    const details = [
      missing.length ? `Missing from Wrangler ledger: ${missing.join(', ')}` : '',
      pending.length ? `Not marked applied: ${pending.join(', ')}` : '',
      unexpected.length ? `Unexpected ledger entries: ${unexpected.join(', ')}` : '',
    ].filter(Boolean);
    throw new Error(`Local D1 migration ledger verification failed. ${details.join(' | ')}`);
  }

  return expected.length;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const listPath = process.argv[2];
  if (!listPath) {
    throw new Error('Usage: bun scripts/verify-local-d1-migrations.ts <wrangler-list-output>');
  }

  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  const expected = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const output = fs.readFileSync(listPath, 'utf8');
  const verified = verifyLocalD1MigrationLedger(output, expected);
  console.log(`Local D1 migration ledger verified: ${verified}/${expected.length} migrations applied.`);
}
