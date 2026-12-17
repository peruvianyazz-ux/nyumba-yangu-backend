# Maze authorization checkpoint — 04B-21 Budgets & Capital Projects

Date: 2026-12-17
Repository: `peruvianyazz-ux/nyumba-yangu-backend`
Working branch: `tasks-04b-13-fixed-assets-reporting-2026-12-16`
PR: #21 (draft, open, unmerged; do not merge or deploy)

## Batch scope
10 routes:
- GET /api/v2/budgets/meta
- POST /api/v2/budgets/rules
- GET /api/v2/budgets
- POST /api/v2/budgets
- GET /api/v2/budgets/:id/variance
- POST /api/v2/budgets/:id/commentary
- POST /api/v2/budgets/:id/post-event
- GET /api/v2/capital/projects
- POST /api/v2/capital/projects
- POST /api/v2/capital/projects/:id/approve

## Changes committed
- Branch-scoped budget and capital-project collection reads; consolidated-only budget metadata and global rule mutation.
- Tenant and branch collision checks before idempotency replay for budget and capital-project creates.
- Parent budget/project authorization before replay for commentary, event posting, and capital approval.
- Nested budget-line checks for commentary and event posting.
- Linked-budget tenant/branch validation for capital project creation and approval.
- Branch-mapped legal entity and department ownership checks for budget/project writes.
- Regression suite: `tests/task-04b-21-budgets-capital.test.ts`.
- Route inventory marks 10 additional routes complete: 624/891 marked complete, 267 TODO remaining.

## Validation status
- Latest historical full CI remains run #625 on the earlier 04B-20 commit: 645/645 JS/TS tests, 5/5 Python analytics tests, TypeScript, secret scan, dependency audit, migration check, Firestore rules lint, production frontend build and Worker dry run.
- The GitHub connector currently reports no workflow run or commit status for the 04B-21 head. Therefore this batch is committed but **not yet CI-verified**. Do not treat the route inventory count as a passing test count.
- No schema/migration change, production data change, merge, or deployment.

## Resume instructions
1. Run full CI for the current PR head and resolve any failures before marking 04B-21 verified.
2. Recount the remaining TODO rows from `docs/maze/authz-routes.md`.
3. Continue with the next TODO route family in a new small batch, preserving tenant/branch ownership checks and replay-after-authorization ordering.
