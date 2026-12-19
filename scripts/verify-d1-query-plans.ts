import fs from 'node:fs';

export const REQUIRED_D1_QUERY_PLAN_INDEXES = [
  'idx_recurring_templates_sched_due',
  'idx_businesses_status_sched',
  'idx_fixed_assets_dep_sched',
  'idx_re_leases_rent_sched',
  'idx_price_alerts_status_updated',
  'idx_partners_sync_sched',
  'idx_jobs_due',
  'idx_jobs_running_lease',
] as const;

export function verifyD1QueryPlanOutput(output: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error('Wrangler D1 query-plan output is not valid JSON.');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('Wrangler D1 query-plan output must be an array of query results.');
  }

  const details = parsed.flatMap((result) => {
    if (!result || typeof result !== 'object' || !Array.isArray((result as { results?: unknown }).results)) {
      return [];
    }
    return (result as { results: Array<Record<string, unknown>> }).results
      .map((row) => String(row.detail ?? ''))
      .filter(Boolean);
  });

  if (details.length === 0) {
    throw new Error('Wrangler D1 query-plan output contained no EXPLAIN QUERY PLAN details.');
  }

  const missing = REQUIRED_D1_QUERY_PLAN_INDEXES.filter(
    (indexName) => !details.some((detail) => detail.includes(indexName))
  );
  if (missing.length) {
    throw new Error(`D1 query-plan regression: expected indexes not selected: ${missing.join(', ')}. Plans: ${details.join(' | ')}`);
  }

  return details;
}

const outputPath = process.argv[2];
if (process.argv[1]?.endsWith('verify-d1-query-plans.ts')) {
  if (!outputPath) throw new Error('Usage: bun scripts/verify-d1-query-plans.ts <wrangler-json-output>');
  const details = verifyD1QueryPlanOutput(fs.readFileSync(outputPath, 'utf8'));
  console.log(`Local D1 query-plan guard passed: ${REQUIRED_D1_QUERY_PLAN_INDEXES.length} required indexes selected across ${details.length} plan rows.`);
}
