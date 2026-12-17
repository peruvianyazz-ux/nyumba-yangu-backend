# 04B-34 — Health Index & Model Governance checkpoint

Date: 2026-12-17  
Branch: `tasks-04b-13-fixed-assets-reporting-2026-12-16`  
PR: #21 (draft; do not merge or deploy)

## Scope

- Health Index resource-level TODO routes: snapshots GET/POST, challenges GET/POST/resolve, benchmark consent GET/POST, benchmark GET.
- Model Governance resource-level TODO routes: overview, figure lookup, figures upsert, override create/revert, rules upsert, fallback toggle and backtest run.
- Resource-level route count remains **799/891 verified; 108 TODO** until validation completes.

## Changes made

- Health challenge list now resolves the requested branch scope and filters branch-owned challenges for branch-restricted views.
- Health challenge creation validates an optional snapshot ID against the same business and branch before inserting the challenge.
- Health snapshot, challenge-create and challenge-resolve idempotency keys are now operation- and branch-qualified, preventing a same-key replay from returning a different branch's result.
- Business-wide benchmark consent read/write requires consolidated scope; consent writes use a dedicated scoped idempotency namespace.
- Model Governance overview and business-wide fallback-mode changes require consolidated scope.
- Figure lookup filters override history to the selected branch plus consolidated/global rows.
- Figure upsert requires one branch scope per batch and scopes replay keys by operation and branch.
- Override creation/reversion, rule upsert and backtest idempotency keys are scoped by operation and branch/resource.

## Regression coverage added

- `tests/business-health.test.ts`: same-key snapshot and challenge creation across two branches, foreign-branch snapshot reference denial, branch-filtered challenge lists and same-key challenge resolution across branches.
- `tests/model-governance.test.ts`: same-key figure upserts/overrides/rules/backtests across two branches, mixed-branch figure batch rejection, branch-filtered override history and denial of global fallback changes by branch-scoped staff.

## Validation status

- GitHub Actions validation is pending for the new code and tests.
- Do not mark these 16 routes verified or increase the matrix count until the complete workflow passes.
- Previous stable checkpoint: 04B-33 Equipment Rental, run #940, 698/698 JavaScript/TypeScript tests passed.
- No migrations/schema changes, production data changes, merge or deployment. `main` remains untouched.


## Validation result

Validated on the current branch head by GitHub Actions run #990 (run ID `50036255044`). The complete required workflow passed, including dependency installation, secret scan, dependency audit, migration checks, Firestore rules lint, TypeScript typecheck, JavaScript/TypeScript tests, Python analytics tests, production frontend build, and Cloudflare Worker dry run. This validates the 16 routes in this batch. No merge or deployment was performed.
