import assert from 'node:assert/strict';
import test from 'node:test';
import { REQUIRED_D1_QUERY_PLAN_INDEXES, verifyD1QueryPlanOutput } from '../scripts/verify-d1-query-plans.ts';

test('local D1 query-plan verifier accepts all required indexes', () => {
  const output = JSON.stringify(REQUIRED_D1_QUERY_PLAN_INDEXES.map((detail) => ({
    success: true,
    results: [{ id: 1, parent: 0, notused: 0, detail: `SEARCH t USING INDEX ${detail}` }],
  })));
  assert.equal(verifyD1QueryPlanOutput(output).length, REQUIRED_D1_QUERY_PLAN_INDEXES.length);
});

test('local D1 query-plan verifier rejects a missing hot-path index', () => {
  const output = JSON.stringify(REQUIRED_D1_QUERY_PLAN_INDEXES.slice(1).map((detail) => ({
    success: true,
    results: [{ id: 1, parent: 0, notused: 0, detail: `SEARCH t USING INDEX ${detail}` }],
  })));
  assert.throws(
    () => verifyD1QueryPlanOutput(output),
    /idx_recurring_templates_sched_due/
  );
});

test('local D1 query-plan verifier rejects malformed or empty output', () => {
  assert.throws(() => verifyD1QueryPlanOutput('not-json'), /not valid JSON/);
  assert.throws(() => verifyD1QueryPlanOutput('[]'), /no EXPLAIN QUERY PLAN details/);
});
