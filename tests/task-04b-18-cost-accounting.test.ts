import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync('worker/modules/costAccounting/routes.ts', 'utf8');
const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');

function route(path: string): string {
  const marker = `router.`;
  const routeStart = source.lastIndexOf(`'/api/v2/cost-accounting/${path}'`);
  assert.notEqual(routeStart, -1, `missing route ${path}`);
  const start = source.lastIndexOf(marker, routeStart);
  const next = source.indexOf('\n    router.', routeStart);
  return source.slice(start, next < 0 ? source.length : next);
}

function assertBefore(text: string, first: string, second: string, message: string): void {
  const a = text.indexOf(first);
  const b = text.indexOf(second);
  assert.ok(a >= 0, `missing first guard: ${message}`);
  assert.ok(b >= 0, `missing second guard: ${message}`);
  assert.ok(a < b, `guard must precede replay: ${message}`);
}

test('Cost Accounting direct-resource writes validate parent branch before idempotency replay', () => {
  const allocation = route('cost-centres/allocate');
  assertBefore(allocation, "assertResourceBranch(branchId, fromRow.branch_id", "checkIdempotencyReplay", 'source cost centre');
  assertBefore(allocation, "assertResourceBranch(branchId, toRow.branch_id", "checkIdempotencyReplay", 'destination cost centre');

  const jobEntry = route('jobs/:id/entries');
  assertBefore(jobEntry, "'SELECT * FROM cost_jobs WHERE business_id = ? AND id = ? LIMIT 1'", "checkIdempotencyReplay", 'job entry parent lookup');
  assertBefore(jobEntry, "assertResourceBranch(branchId, job.branch_id", "checkIdempotencyReplay", 'job entry branch');

  const abcAllocate = route('abc/allocate');
  assertBefore(abcAllocate, "'SELECT * FROM abc_activity_pools WHERE business_id = ? AND id = ? LIMIT 1'", "checkIdempotencyReplay", 'ABC pool lookup');
  assertBefore(abcAllocate, "assertResourceBranch(branchId, poolRow.branch_id", "checkIdempotencyReplay", 'ABC pool branch');

  const variance = route('standard-costs/variances');
  assertBefore(variance, "'SELECT * FROM standard_cost_cards WHERE business_id = ? AND id = ? LIMIT 1'", "checkIdempotencyReplay", 'standard cost card lookup');
  assertBefore(variance, "assertResourceBranch(branchId, cardRow.branch_id", "checkIdempotencyReplay", 'standard cost card branch');
  assertBefore(variance, "assertResourceBranch(branchId, jobRow.branch_id", "checkIdempotencyReplay", 'variance job branch');
});

test('Cost Accounting branch-owned parent references are checked on create and update', () => {
  const costCentres = route('cost-centres');
  assert.match(costCentres, /SELECT branch_id FROM departments WHERE business_id = \? AND id = \?/);
  assert.match(costCentres, /assertResourceBranch\(branchId, department\.branch_id, 'Department'\)/);
  assert.match(costCentres, /assertResourceBranch\(branchId, existingCentre\.branch_id, 'Existing cost centre'\)/);

  const jobs = route('jobs');
  assert.match(jobs, /SELECT branch_id FROM cost_centres WHERE business_id = \? AND id = \?/);
  assert.match(jobs, /assertResourceBranch\(branchId, costCentre\.branch_id, 'Cost centre'\)/);

  const pools = route('abc/pools');
  assert.match(pools, /assertResourceBranch\(branchId, costCentre\.branch_id, 'Cost centre'\)/);

  const cards = route('standard-costs/cards');
  assert.match(cards, /assertResourceBranch\(branchId, costCentre\.branch_id, 'Cost centre'\)/);
});

test('Cost Accounting route policies retain gateway authorization for all 17 routes', () => {
  const paths = [
    'GET /api/v2/cost-accounting/meta',
    'POST /api/v2/cost-accounting/rules',
    'POST /api/v2/cost-accounting/cost-centres',
    'POST /api/v2/cost-accounting/cost-centres/allocate',
    'GET /api/v2/cost-accounting/profitability',
    'GET /api/v2/cost-accounting/jobs',
    'POST /api/v2/cost-accounting/jobs',
    'POST /api/v2/cost-accounting/jobs/:id/entries',
    'GET /api/v2/cost-accounting/abc',
    'POST /api/v2/cost-accounting/abc/pools',
    'POST /api/v2/cost-accounting/abc/allocate',
    'GET /api/v2/cost-accounting/standard-costs',
    'POST /api/v2/cost-accounting/standard-costs/cards',
    'POST /api/v2/cost-accounting/standard-costs/variances',
    'GET /api/v2/cost-accounting/transfer-pricing',
    'POST /api/v2/cost-accounting/transfer-pricing/policies',
    'POST /api/v2/cost-accounting/transfer-pricing/post',
  ];
  for (const path of paths) assert.ok(policies.includes(`"${path}"`), `missing gateway policy: ${path}`);
  assert.match(source, /function assertResourceBranch\([\s\S]*?throw new GuardError\(403, 'FORBIDDEN'/);
});

test('Cost Accounting branch-owned read endpoints do not return other branches data', () => {
  const jobs = route('jobs');
  assert.ok(source.includes("cost_jobs WHERE business_id = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}"));
  assert.ok(source.includes("AND job_id = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}"));
  assert.ok(source.includes("abc_activity_pools\\n            WHERE business_id = ? AND period_ym = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}"));
  assert.ok(source.includes("abc_allocations\\n            WHERE business_id = ? AND period_ym = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}"));
  assert.ok(source.includes("standard_cost_cards\\n            WHERE business_id = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}"));
  assert.ok(source.includes("standard_cost_variances\\n            WHERE business_id = ? AND period_ym = ?${branchScope === '__consolidated__' ? '' : ' AND branch_id = ?'}"));
  assert.ok(source.includes("AND (from_branch_id = ? OR to_branch_id = ?)"));
  assert.match(source, /Profitability reporting requires business, entity, or organisation scope/);
  assert.match(source, /Cost accounting metadata requires business, entity, or organisation scope/);
  assert.match(jobs, /resolveConsolidatedOrBranchScope\\(ctx, url\\.searchParams\\.get\\('branch_id'\\)\\)/);
});
