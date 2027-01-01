# Business dashboard and sign-in contract

Written before any dashboard or sign-in screen is built (prompt A-3b). Screens (A-3ui, A-4ui, A-5) must use only what is listed here. If a screen needs something not listed, stop and add it here first.

## Sessions

| Step | Request | Result |
|---|---|---|
| Business sign-in | `POST /api/sign-in` with `{"dashboard_only": true}` | Creates a sign-in-only session (`sessions.scope = 'signin'`, 12 hours). |
| Session state | `GET /api/session` | Returns the session. `signin_only: true` means only sign-in-only endpoints are allowed. |
| Upgrade | `POST /api/business/staff/verify-pin` (success) | Upgrades the session to `full`. |

Routes that hold data refuse a sign-in-only session with `403 SIGNIN_REQUIRED` ("Sign in with your role to continue."). While `signin_only` is true the screen shows only the sign-in panel and the public page.

## Sign-in options (new in A-3b)

`GET /api/business/staff/signin-options`

- Allowed in a sign-in-only session.
- Response: `{ "staff": [ { "id": string, "name": string, "roles": string[] } ] }`
- Lists only active staff of the signed-in business, at most 100, ordered by name.
- Never returns PIN salt or hash, contact details or any other business.
- A request without a session returns `401`.

## Licence gate (A-3b, off by default)

- Code: `src/shared/orgRegistry/licenceGate.ts`, called from the staff path of `authorizeBusinessContext` in `worker/modules/_shared/guards.ts`.
- Switch: `LICENCE_GATE_ENABLED` (a constant in code, not an environment variable). It is `false`. Turning it on is a reviewed code change, not a production setting.
- Rule: a role whose licence (`qualification`) is missing, expired or suspended is removed for that person. Other roles they hold are kept. The gate never grants a permission.
- Licences are read only from the person's own business (`professional_licences`, scoped by `business_id`).
- Fail closed: if the licence read fails, licensed roles are removed. The gate never falls back to the role's default permissions for a removed role.
- Not yet covered: vertical roles that need a licence (for example pharmacist, agrovet dispenser) are not in the core role registry. They must be added with a `qualification` in A-1 before the gate has any effect.

## Named staff sign-in

`POST /api/business/staff/verify-pin`

Request body fields (verified in `worker/index.ts`):
- `staff_id` (string): picks a named person. Omit for the legacy staff PIN path.
- `pin` (string).
- `requested_role` (string, optional): must be one of the person's roles.
- `password` (string, optional): the owner password path. Not for approvals (see A-4).

Responses:
- `200`: `{ ok, staff_token, staff_token_expires_at, role, roles, unlocked_owner, staff }`.
- `401` `Invalid staff ID or PIN`: unknown, inactive and wrong PIN all return the same message, at the same cost.
- `403` `That role is not assigned to you.`: `requested_role` is not held.
- `429`: too many wrong PINs. Limits apply per staff id and per device (`STAFF_PIN_DEVICE_ATTEMPT_LIMIT = 6`). One person's wrong PINs lock only that person, never the whole till.

Screen rule: show one generic message for `401`. Never say whether the ID exists or the PIN is wrong.

## Public business page

`GET /api/v2/business/:slug/public`

Returns the public profile built by `buildPublicProfile` (`src/shared/orgRegistry/profilePage.ts`): `slug`, `headline`, `tagline`, `about`, `theme`, `sections`. Only sections listed in `sections` are shown. Empty sections render nothing.

## Owner profile editor

- `GET /api/v2/business/profile-page`
- `PUT /api/v2/business/profile-page`

Both require `staff.manage`. Editable fields: `slug`, `headline` (max 80), `tagline` (max 140), `about` (max 1200), `theme.accent`, `theme.surface`, `sections` (from `about`, `hours`, `contact`, `location`, `announcements`, `products`, `signin`), `published`. Validation errors come back as `{ code, message }` and are shown inline.

## Not yet in place (do not build screens that depend on these)

- Licence gate turned on for live routes (`LICENCE_GATE_ENABLED`, see the licence gate section). It ships `false`. No core role declares a licence yet, so turning it on changes nothing until the vertical presets (A-1) add licensed roles.
- Permissions on screens come from the server responses above, not from `resolveEffectivePermissions` directly.
- Role-specific default workspaces (A-5) depend on this contract plus the navigation map.

## Update: staff sign-in uses company ID and password (signup finish)
- Device sign-in: `POST /api/sign-in` with `dashboard_only: true` creates a sign-in-only session (`signin_only: true`). The business login screen offers this as "Staff sign-in on this device".
- Staff sign-in: `POST /api/business/staff/company-login` with `{ company_id, password }` (signin-only session allowed). Returns `staff_token`, `role`, `roles`, `staff`. Errors: 401 generic (wrong ID or password), 423 paused, 429 cooldown, 403 contract ended. The session becomes full on success.
- Counter lock: cashier, accountant and auditor are restored to their counter view from `sessionStorage` (this tab only).
- IT administrator issues a Company ID and a one-time setup code (valid for 24 hours): `POST /api/business/staff/credentials` with `{ staff_id }`. The employee enters both on the sign-in screen and chooses their own password; the administrator never receives or sees that password.
- PINs are no longer used for staff sign-in. The verify-pin route stays until the till test (O-4) passes.
