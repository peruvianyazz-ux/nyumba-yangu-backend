# Authorization model

## Trust boundaries
- The authenticated server-side session is the source of user identity and platform-admin status.
- A business context is bound to the authenticated user's verified business record. Client-supplied `business_id`, `x-staff-role`, and other staff headers never grant tenant identity or privileges.
- Platform administration is a separate authorization domain. Platform-admin routes require a verified platform-admin session and reject all `x-staff-*` headers. A platform admin does not inherit tenant business permissions or impersonate a business through ordinary business routes.

## Business and staff authorization
- Business routes require an existing business record. Explicit non-`ACTIVE` statuses are denied; a missing legacy status is treated as `ACTIVE` for backward compatibility.
- Staff identity must resolve to an existing `shop_staff` row for the authenticated business, with active status. An active `role_assignments` row cannot resurrect a deleted staff record.
- Effective staff role and permissions are read from server-side staff and RBAC records. A client-supplied `x-staff-role` must not create an identity, select a more privileged role, or override the database role; mismatches fail with `403 ROLE_ESCALATION_DENIED`.
- Revoked or deleted memberships fail closed. Branch access is restricted to active branches and the verified assignment scope.
- Tenant business IDs are resolved from the authenticated business context. A requested ID for another tenant is rejected; only designated platform-admin flows may resolve an explicit target business.

## Route enforcement
- Every registered `/api/v2/*` route has a declared policy in `worker/modules/_shared/routePolicies.ts`.
- `authorizeRoute` is the single route authorization entry point. Missing policy and missing business permission fail closed.
- Policy kinds remain distinct: `public`, `session`, `business`, and `platform_admin`.

## Security tests
The route authorization suite verifies route-policy coverage, anonymous/expired sessions, permission and branch scope, cross-tenant denial, separation of platform and business roles, forged staff-role rejection, deleted staff membership rejection, inactive business rejection, and successful authorized access.
