import fs from 'node:fs';
import path from 'node:path';

const listPath = process.argv[2];
if (!listPath) {
  throw new Error('Usage: bun scripts/verify-local-d1-migrations.ts <wrangler-list-output>');
}

const migrationsDir = path.resolve(process.cwd(), 'migrations');
const expected = fs
  .readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();
const output = fs.readFileSync(listPath, 'utf8').replace(/\u001b\[[0-9;]*m/g, '');
const statusByName = new Map<string, string>();

for (const line of output.split(/\r?\n/)) {
  const match = line.match(/│\s*(\d{4}_[^│]+\.sql)\s*│\s*(.*?)\s*│/);
  if (match) statusByName.set(match[1].trim(), match[2].trim());
}

const missing = expected.filter((name) => !statusByName.has(name));
const pending = expected.filter((name) => !statusByName.get(name)?.includes('✅'));
const unexpected = [...statusByName.keys()].filter((name) => !expected.includes(name));

if (missing.length || pending.length || unexpected.length || statusByName.size !== expected.length) {
  const details = [
    missing.length ? `Missing from Wrangler ledger: ${missing.join(', ')}` : '',
    pending.length ? `Not marked applied: ${pending.join(', ')}` : '',
    unexpected.length ? `Unexpected ledger entries: ${unexpected.join(', ')}` : '',
  ].filter(Boolean);
  throw new Error(`Local D1 migration ledger verification failed. ${details.join(' | ')}`);
}

console.log(`Local D1 migration ledger verified: ${expected.length}/${expected.length} migrations applied.`);
