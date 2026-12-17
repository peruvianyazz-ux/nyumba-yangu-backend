# Checkpoint 04B-32 — School & Bookshop ERP

- Date: 2026-12-17
- Branch: `tasks-04b-13-fixed-assets-reporting-2026-12-16`
- Pull request: #21 (draft; not merged)
- Validated source head: `7fd46750b447def7d8a9602731c14583f0ad9928`
- Full CI: GitHub Actions run #897 (`50022615941`) — success
- JavaScript/TypeScript tests: 697 passed, 0 failed
- Python analytics tests: passed
- Production frontend build: passed
- Cloudflare Worker dry run: passed; no deployment performed

## Scope completed

All 14 registered School & Bookshop routes:

1. `GET /api/v2/school-bookshop/bootstrap`
2. `POST /api/v2/school-bookshop/policies`
3. `POST /api/v2/school-bookshop/isbn/import`
4. `POST /api/v2/school-bookshop/isbn/entry`
5. `POST /api/v2/school-bookshop/isbn/:id/obsolescence-writedown`
6. `POST /api/v2/school-bookshop/courses`
7. `POST /api/v2/school-bookshop/stationery`
8. `POST /api/v2/school-bookshop/stationery/:id/adjust`
9. `POST /api/v2/school-bookshop/consignment/batches`
10. `POST /api/v2/school-bookshop/consignment/batches/:id/sale-return`
11. `POST /api/v2/school-bookshop/consignment/settlements`
12. `POST /api/v2/school-bookshop/school-orders`
13. `POST /api/v2/school-bookshop/school-orders/:id/deposit`
14. `POST /api/v2/school-bookshop/school-orders/:id/fulfill`

## Security and integrity changes

- Branch-filtered bootstrap for branch-owned policies, stationery, courses, consignment, school orders, nested child rows and branch list.
- Shared ISBN and vendor SKU catalogue semantics preserved. ISBN import, metadata/stock editing and obsolescence write-down are consolidated-only.
- Branch-qualified stock and order mutations; parent ownership checked before idempotency replay on direct-ID operations.
- Course, order-line, stationery and consignment references validated against their owning business and branch.
- Canonical RBAC permissions and branch-aware permission evaluation.
- Policy, course and stationery ID collision protection.
- Idempotency scoped by branch, operation and target resource; global policy defaults are not seeded by branch-only access.
- No migration/schema changes; no production data changes.

## Regression coverage

`tests/school-bookshop.test.ts` covers branch bootstrap isolation, same-key writes across branches, cross-branch ID and nested-reference rejection, branch-local staff access, shared ISBN write restrictions, resource-specific idempotency, and denial of foreign-branch consignment/order operations without mutating the target records.

## Inventory after checkpoint

- Resource-level: **771/891 verified; 120 TODO remain**.
- Gateway-level: **908/908 protected routes covered**.
- `main` remains untouched. PR #21 remains open as a draft; no merge or deployment.
- Next batch: **04B-33 Equipment Rental ERP (12 routes)**.
