# Maze Authorization Model

## 1. Who Can Be Who (Principals & Roles)
Authorization strictly separates **platform privileges**, **tenant business roles**, **consumer/household sessions**, and **machine API keys**. Every identity is derived server-side from verified session/token state (`sessions`, `users`, `shop_staff`, `role_assignments`, `businesses`, `organisations`).

| Principal | DB / Token Source | Scope & Capabilities | Forbidden Crossovers |
| --- | --- | --- | --- |
| **Public / Unauthenticated** | None (or HMAC/webhook signature) | Only explicitly declared `public` routes (e.g., `/api/v2/health`, catalog public lookups, signed callbacks). | Denied by default (`401`/`403`) on all protected routes. |
| **Consumer (`consumer`)** | `users.role = 'consumer'` (`admin = 0`) | Consumer marketplace, vault, personal finance (`pf_*`), planner (`pf_household_members` roles: `owner\|admin\|editor\|contributor\|viewer`). | Denied (`403`) on all business tenant and platform admin routes. |
| **Platform Admin** | `users.admin = 1` (verified via `requirePlatformAdmin`) | Platform-wide ops (`admin.*`): job failures, entitlements plans/grace/suspend/refund, canonical catalog curation, eTIMS rejection admin, platform price rules. | Denied (`403`) on tenant business routes unless also holding a separate `role = 'vendor'` business account; cannot present `x-staff-*` headers (`403`). |
| **Business Owner (`owner`)** | `users.role = 'vendor'`, active `businesses` & `organisations` | Full tenant capabilities (`*` / `owner` permissions) inside their own `business_id` (`user.uid`) and org/legal-entity/branches. | Denied (`403`) on platform admin routes and other businesses (`business_id !== ctx.business_id`). Cannot escalate to platform `admin`. |
| **Business Staff (`manager`, `cashier`, `accountant`, `auditor`)** | Verified `shop_staff` (`active=1`, `status='active'`) + `role_assignments` (`active=1`) + `x-staff-token` (`stf1.*`) | Tenant permissions from `role_permissions` (or `src/shared/orgRbac/permissions.ts`), constrained to assigned `scope_type`/`scope_id` (`organisation \| business \| entity \| branch`). | Denied (`403`) outside assigned permission, business, or branch; `__consolidated__`/`*` blocked for cashiers & branch-only actors; header role spoofing (`x-staff-role`) rejected with `ROLE_ESCALATION_DENIED`. |
| **Analytics API Key (`mza_*`)** | Hashed key in `analytics_api_keys` (`status='active'`, non-expired) | Scoped strictly to `analytics:read` or `analytics:ingest` for its bound `business_id` (or `*` for platform keys). | Denied outside declared analytics scope/endpoints. |

## 2. Where Authorization Is Checked
- **Single Module Entry Point (`authorizeRoute` in `worker/modules/_shared/guards.ts`)**: Called unconditionally by `ModuleRouter.handle` (`worker/modules/registry.ts`) for every `/api/v2/*` (and mounted `/api/vault/*`, `/api/media/*`) route using inline policy or `ROUTE_AUTH_POLICIES` (`worker/modules/_shared/routePolicies.ts`).
  - **Default deny**: Missing policy throws `403 AUTHZ_POLICY_MISSING`; `business` / `business_or_platform_admin` policies without `permission` or `permissionsAny` throw `403 AUTHZ_PERMISSION_REQUIRED`.
  - **Checks enforced in one path**: authenticated session (`requireSessionIdentity`) -> platform vs tenant separation (`requirePlatformAdmin` / `requireBusiness`) -> active business & organisation status -> active staff token/membership & role check -> tenant isolation (`resolveTenantBusinessId`) -> branch scope (`resolveTenantBranchId` / `resolveConsolidatedOrBranchScope`) -> RBAC permission (`evaluatePermission`).
- **RBAC & Repository Helpers**: `src/shared/orgRbac/permissions.ts` (`evaluatePermission` checks permission + branch/entity/business/org scope); `requirePermission` & `TenantRepository` (`worker/modules/_shared/guards.ts`); `resolvePlatformTargetBusinessId` restricted exclusively to `requirePlatformAdmin` routes.
- **Revocation & Stale Membership**: Inactive/revoked/suspended `businesses` or `organisations`, inactive `shop_staff` (`active != 1` or `status != 'active'`), deleted `shop_staff` with lingering `role_assignments`, revoked `role_assignments` (`active != 1`), and inactive `pf_household_members` fail immediately with `403 BUSINESS_INACTIVE` or `MEMBERSHIP_REVOKED`.
- **Legacy Parity Surfaces**: `worker/index.ts` and `server.ts` business routes enforce `requireSession` / `requireAuth`, `user.role === 'vendor'`, and `resolveStaffActorForBusiness` / `assertNotReadOnlyStaffNode` with matching `x-staff-token` verification (`worker/modules/_shared/staffToken.ts`).

## 3. Known Gaps
- `REQUIRE_STAFF_TOKEN` defaults unset for staged till compatibility; header-only `x-staff-id` remains accepted until live till verification enables `REQUIRE_STAFF_TOKEN=true`.
- Staff currently unlock via owner session + staff PIN (`x-staff-token`); standalone staff-only login without an owner session is deferred to WP04B.
- Legacy endpoints in `worker/index.ts` and `server.ts` outside `ModuleRouter` still enforce per-route guards (`requireSession`, `user.role === 'vendor'`, `resolveStaffActorForBusiness`) rather than `ModuleRouter` + `ROUTE_AUTH_POLICIES`.
- Personal finance & planner collaboration (`worker/modules/personalFinance`, `worker/modules/planner`) authorize via `pf_household_members` (`session` policy) rather than business RBAC.
