# UI access audit: what users see versus what they may use

Status: read-only audit. No UI behaviour was changed by this document. Date: 2026-12-21.
Method: static reading of `src/components/BusinessApp.tsx` (20,747 lines), `src/lib/api.ts`, `worker/modules/_shared/routePolicies.ts` and the legacy routes in `worker/index.ts`; a script mapped every `api.*` call in the business UI to its server route policy. Nothing was run in a browser, so rendered behaviour is NOT VERIFIED.

## Principle
Whatever a user cannot use should not appear in their UI. The server must still refuse it: hiding is convenience, never the control.

## Findings

### F1. UI visibility is role-based and binary, not permission-based
The business UI branches on two flags: `isCashierLocked` (role `cashier`) and `isReadOnlyFinanceRole` (`accountant` or `auditor`). `isCashierLocked` appears about 74 times with the finance flag. Every other role in the registry (store manager, HR manager, stock controller, sales attendant, procurement, branch manager and the 157 vertical roles) falls into the "not cashier" branch and sees the full owner interface, including the Market, Summary and More tabs and every action button. There is no client-side source of effective permissions: no endpoint returns them and no `can(key)` helper exists.

Effect: an HR manager sees stock cost, payment configuration and subscription screens they have no permission to use. A sales attendant sees purchase and finance controls.

### F2. Most business UI calls hit legacy routes with no permission policy
Of 43 distinct `api.*` functions used by the business UI, 42 go to legacy `/api/business/*` routes that have no entry in `routePolicies.ts`; the remaining one is session-level. Only some legacy routes check a permission inside the handler (for example staff credentials require `staff.manage`).

Sensitive legacy routes that check only that the session is a vendor account, not which staff member is acting:
- `POST /api/business/staff/save` (vendor check only)
- `POST /api/business/mpesa/config`, `/api/business/card/config`, `/api/business/etims/config` (vendor check only)
- `POST /api/business/subscription/checkout` (vendor check only)
- `POST /api/business/pos/key` (session only)

A till signed in with the business session and locked to a cashier role is therefore restricted mainly by hidden buttons. Staff identity is sent in `x-staff-id` and `x-staff-role` headers, which the client asserts. `REQUIRE_STAFF_TOKEN` exists to reject header-only identity, but it is not set in any config in this repository; whether it is set in production is NOT VERIFIED.

### F3. Local-first screens cannot be audited from the API map
POS, inventory, purchases and sales are driven by synced local state, not `api.*` calls, so the server cannot enforce per-action permissions there today. Access to them is controlled by the sync endpoints and the UI flags above.

### F4. Features built in this series
- Shift history Expected Cash and Variance columns: now hidden for users who lack till variance access (PR #296). This relies on a 403 from the variance endpoint, so the columns appear briefly as a placeholder first.
- `group.consolidation_manage`, order-code routes: server-enforced; the UI for consolidation does not exist yet, so nothing is shown to anyone.
- Loyalty and credit customer pickers: shown to every non-cashier regardless of customer or loyalty permissions.

## Recommended plan (needs your approval before any code)
1. **Effective permissions endpoint.** Return the caller's effective permission keys for the active business and branch from the existing resolver. No new permission semantics.
2. **`useCan(key)` hook and a tab-to-permission map** replacing `isCashierLocked` checks one tab at a time, starting with Market, Summary and More, then the action buttons inside Sales, Purchases and Inventory.
3. **Server first for sensitive routes.** Add route policies and `requirePermission` checks to the legacy routes listed in F2 (staff save, payment and eTIMS configuration, subscription checkout, POS key) before the matching controls are hidden, so hiding is not the only control.
4. **Decide `REQUIRE_STAFF_TOKEN`.** Confirm whether it is on in production and, if not, plan the till rollout that allows turning it on.
5. **Browser tests** at phone, tablet and desktop widths for each role group, since none exist today.

## Not done
- No rendered or browser verification.
- Vertical-specific consoles (pharmacy, agrovet, restaurant and others) were not individually audited.
- Admin and consumer portals are out of scope.

## Progress
- Step 1 done: `GET /api/v2/business/me/permissions` returns the caller's effective permission keys (optionally for one branch). The UI does not use it yet.
- Step 3 done for six legacy routes (nine handlers), applied whenever a staff identity is presented; a request with no staff identity is the business account holder and passes as before: staff save needs `staff.manage`; M-Pesa, card and eTIMS config and the POS key need `settings.api_credentials`; subscription checkout needs `settings.subscription`. Migration `0102` grants the owner role these keys plus `till.variance_view` and `group.consolidation_manage`, which closes the earlier owner-sync gap once applied.
- Still open: steps 2, 4 and 5; other legacy routes not yet gated (for example `staff/lock-to`, eTIMS device and queue routes, M-Pesa STK and simulate routes, ads and dispatches).
- Note: staff identity on a shared till is still asserted by headers until `REQUIRE_STAFF_TOKEN` is on, so a user holding the business session can name any staff member.
