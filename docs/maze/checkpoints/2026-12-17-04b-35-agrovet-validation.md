# 04B-35 — Agrovet ERP validation checkpoint

Date: 2026-12-17  
Branch: `tasks-04b-13-fixed-assets-reporting-2026-12-16`  
PR: #21 (draft; do not merge or deploy)

## Scope

All 13 Agrovet resource-level TODO routes listed in `docs/maze/authz-routes.md`.

## Authorization review

- Branch-filtered bootstrap and branch-owned reads.
- Branch ownership checks on product, batch, farmer, planting-plan, policy, sales and recall operations.
- Direct-ID and nested-parent ownership checks for batch status, batch write-off, recall notifications and farmer-credit repayment.
- Credit evaluation replay keys remain isolated by business, branch and operation; a shared raw idempotency key across branches does not replay another branch's result.

## Regression coverage

`tests/agrovet.test.ts` exercises branch-local staff and owner authorization, cross-branch direct-ID denial, nested-resource ownership, branch-specific credit evaluation with a shared idempotency key, and verifies that foreign-branch records are not mutated.

## Validation

- GitHub Actions run #990 (run ID `50036255044`) passed the complete required workflow on the code/test head, including TypeScript, JavaScript/TypeScript tests, Python analytics tests, production frontend build and Cloudflare Worker dry run.
- The 13 Agrovet routes were promoted to verified in the route matrix.
- Inventory after this batch: **811/891 verified; 80 TODO remain**.
- No migrations/schema changes, production data changes, merge or deployment. `main` remains untouched.
