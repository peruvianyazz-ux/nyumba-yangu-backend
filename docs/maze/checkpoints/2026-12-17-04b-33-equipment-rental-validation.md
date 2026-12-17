# Checkpoint 04B-33 — Equipment Rental ERP (completed)

- Date: 2026-12-17
- Branch: `tasks-04b-13-fixed-assets-reporting-2026-12-16`
- Pull request: #21 (draft; not merged)
- Validated code head: `e8fe155b05a1edb727a730f604ab624cd5a0904f`
- Scope: all 12 registered Equipment Rental routes.
- Implementation: `worker/modules/equipmentRental/routes.ts` now enforces branch-filtered bootstrap, branch-owned direct-ID access, parent/child relationship validation, branch-qualified mutations and branch/operation/resource-scoped idempotency. Branch-only bootstrap and transactional paths do not seed global policy defaults; consolidated bootstrap seeds only missing shared defaults.
- Route policy: all 12 Equipment Rental routes declare branch scope. Handlers use canonical permissions; fixed-asset creation/linking, financial journals and stock-changing consumables require the corresponding ledger/inventory permissions before idempotency replay.
- Resource checks include equipment ID and policy ID collision prevention, fixed-asset business/branch ownership and one-to-one linking, same-branch contract/equipment references, branch-local contract/maintenance/consumables reads and writes, meter-log contract ownership, and maintenance record/equipment immutability.
- Regression test: `tests/equipment-rental.test.ts` covers two-branch bootstrap and policy visibility, same raw idempotency keys across branches, equipment and policy ID collision/reassignment rejection, branch-local staff authorization, foreign-branch fixed-asset/contract/meter/maintenance actions, all five direct contract actions, and maintenance ID cross-branch reuse rejection without mutation.
- Full GitHub Actions run **#940** (`50028406867`) passed on the validated code head: frozen dependency install, environment isolation, secret scan, dependency audit, migration check, Firestore rules lint, TypeScript typecheck, **698/698 JavaScript/TypeScript tests**, Python analytics tests, production frontend build and Cloudflare Worker dry run.
- Route matrix updated: resource-level coverage **783/891 verified; 108 TODO remain**. Gateway coverage remains **908/908 protected routes**.
- No migrations/schema changes, production data changes, merge or deployment. `main` remains untouched; PR #21 remains a draft.
