import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'migrations');
const MIGRATION_RE = /^(\d{4})_.+\.sql$/;

function main(): void {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.error(`Migrations directory not found: ${MIGRATIONS_DIR}`);
    process.exit(1);
  }

  const sqlFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  const byNumber = new Map<number, string[]>();
  const invalidNames: string[] = [];

  for (const file of sqlFiles) {
    const match = MIGRATION_RE.exec(file);
    if (!match) {
      invalidNames.push(file);
      continue;
    }
    const num = Number.parseInt(match[1], 10);
    const list = byNumber.get(num) ?? [];
    list.push(file);
    byNumber.set(num, list);
  }

  const LEGACY_ALLOWED_DUPLICATES = new Map<number, string>([
    [11, '0011_c2b_pool_and_zreport.sql, 0011_promotions_buffers_connector.sql'],
  ]);

  const duplicates: Array<{ num: number; files: string[] }> = [];
  for (const [num, files] of [...byNumber.entries()].sort((a, b) => a[0] - b[0])) {
    if (files.length > 1) {
      if (LEGACY_ALLOWED_DUPLICATES.get(num) === files.join(', ')) {
        console.warn(
          `Legacy migration number ${String(num).padStart(4, '0')} preserved for D1 compatibility: ${files.join(', ')}`
        );
        continue;
      }
      duplicates.push({ num, files });
    }
  }

  const nums = [...byNumber.keys()].sort((a, b) => a - b);
  const gaps: number[] = [];
  if (nums.length > 0) {
    const start = nums[0] === 0 ? 0 : 1;
    const end = nums[nums.length - 1];
    for (let n = start; n <= end; n += 1) {
      if (!byNumber.has(n)) {
        gaps.push(n);
      }
    }
  }

  if (invalidNames.length > 0) {
    console.error(`Invalid migration filenames: ${invalidNames.join(', ')}`);
  }
  for (const dup of duplicates) {
    const padded = String(dup.num).padStart(4, '0');
    console.error(`Duplicate migration number ${padded}: ${dup.files.join(', ')}`);
  }
  if (gaps.length > 0) {
    console.error(
      `Missing migration numbers (gaps): ${gaps.map((n) => String(n).padStart(4, '0')).join(', ')}`
    );
  }

  if (invalidNames.length > 0 || duplicates.length > 0 || gaps.length > 0) {
    process.exit(1);
  }

  console.log(`Migrations OK: ${sqlFiles.length} sequential files (${String(nums[0]).padStart(4, '0')}..${String(nums[nums.length - 1]).padStart(4, '0')}).`);
}

main();
