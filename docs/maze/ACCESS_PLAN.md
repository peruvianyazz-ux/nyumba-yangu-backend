# Maze Access, Workspaces and Platform Plan

Status: plan plus the first prompts. Nothing here has been implemented. Migration approved by the owner (one migration, 0088, covering the items below).

## 1. What I verified in the repo (and one correction)
- Correction: the repo has exactly 21 verticals in `BUSINESS_VERTICALS`. Earlier I said it had more. That was wrong.
- RBAC tables exist (migration 0023): `roles`, `role_permissions`, `role_assignments` (scope: organisation, entity, business or branch; subject: user or staff). Staff have `pin_hash` (migrations 0001/0002). Staff tokens are signed `stf1.` tokens with a 12-hour life. Devices table exists (`business_id, device_id, branch_id`).
- Events already have `is_featured` and an `mpesa_receipt` column, so paid priority partly exists. There is no expiry for the paid state and no "promoted" label rules.
- Ads: `ad_campaigns` has statuses (DRAFT, SCHEDULED, ACTIVE, PAUSED, BUDGET_EXHAUSTED, ENDED, ARCHIVED), wallets and pricing rules. I found no 45-minute rule, premium tier, entitlement or version history.
- Not found by keyword search: a role picker at sign-in, or a supervisor-approval record. I did not read every file, so the first prompt re-checks this before building.

## 2. Cloudflare Free vs Paid: what changes
Facts (Cloudflare docs, checked today):
- D1 Free: 100,000 rows written per day and 5 million rows read per day **for the whole account**, not per business. Beyond that, queries fail until 00:00 UTC. 10 databases, 500 MB each, 5 GB total, 50 queries per Worker invocation, 10 ms CPU per request.
- Paid (minimum $5/month): 50 million rows written per month included then $1 per million, 10 GB per database, up to 50,000 databases, 1,000 queries per invocation, 30 days point-in-time recovery (Free: 7).
- Not verified by me: whether Queues and Durable Objects are usable on Free. Check before relying on them.

The complication: **on Free, every business shares one daily write budget. One busy business can use it up and stop every other business.** That is the real noisy-neighbour risk, and queues or scheduling alone cannot remove it on Free.

Options:
| Option | What it means | Cost | Risk |
|---|---|---|---|
| A. Stay Free | Design to use few writes: stateless role sessions, small batches, compact forecast rows, per-request caps in code | $0 | One account-wide daily cap; one tenant can still exhaust it |
| B. Paid now | Same design, daily caps removed; Durable Objects and Queues available for per-business fairness | from $5/month plus usage | Small monthly cost |
| C. Paid plus a dedicated database for big tenants | Enterprise tenants get their own D1 database | usage | Every migration must run on every database; more monitoring work |

Recommendation: build for Option A now (nothing I propose needs Paid), add a usage meter so you see how close you are to the daily write cap, and move to Paid before your first real multi-business traffic or when daily writes pass about 70% of the cap. Keep Option C for the first tenant that proves it needs it. Do not create one database per business or per vertical.

## 3. The business dashboard (what a business credential opens)
- The business credential opens a **mini-website for that business**, and nothing else. It gives no data access. It only allows moving on to sign in to a role.
- Contents: the business name, logo, short description, opening hours, contact and location, the business's own announcements, a help assistant for people who are stuck signing in, and the role sign-in panel.
- The business edits all of this itself (name, logo, colours, description, which sections show, wording). No wording is hardcoded; empty sections simply do not show. Platform text (button labels, errors) comes from the language dictionary (UI-1).
- Public-safe: the page shows only fields the owner marked public. The assistant here answers sign-in and "how do I" questions, and never reveals staff lists, roles or business data.

## 4. Design decisions taken from the pasted recommendations
Adopted:
1. Explicit permissions and scopes, never role names as the security boundary. Roles are bundles of permissions.
2. The selected role is a request, not proof. The server resolves the staff member's assigned roles from their own credential or PIN and refuses any role they are not assigned.
3. A multi-role employee gets the union of permissions, minus explicit separation-of-duty conflicts (for example: raise a purchase order and receive the goods; approve a write-off and make it; IT reset credentials and approve money).
4. Supervisor approvals are action-specific, time-limited, terminal-bound and recorded with both user IDs. Refunds, voids, discounts, cash drops and drawer openings each have their own approval setting.
5. Regulated roles (pharmacist, veterinary professional): a professional licence is a separate record with a number and expiry. Assigning a permission never certifies anyone.
6. Presets live in a separate registry file keyed by the 21 stable vertical IDs. `businessVerticals.ts` is not extended. Presets configure roles, departments, approval limits and workspaces. Three sizes: Essential, Professional, Enterprise. They are starting points, not plan restrictions.
7. Offboarding and role changes revoke sessions straight away.
8. Ads: backend-evaluated entitlement and version history, as listed in section 6. Events: a visibly labelled sponsored slot that is separate from organic ranking.

Adjusted for your Free plan:
- Role sessions stay **stateless signed tokens** (like today's staff token). Signing in then writes nothing to D1. Only sensitive actions (approvals, role changes, ad edits) write audit rows.
- Queue-based workload isolation is a Paid-plan feature. On Free, the equivalent is hard per-request caps in code and chunked jobs.
- Turso stays a test environment only. It must never receive production writes.

## 5. Migration 0089 (one file)

> **Numbering reconciled (21 Dec 2026).** On `main` the latest migration was `0096_session_policy.sql`. The number `0089` is already used by `0089_procurement_supplier_score_index.sql`, and `0091` by `0091_access_workspaces.sql`, so neither number is free for this plan. The role-assignment lifecycle columns and audit table are shipped as `migrations/0097_role_assignment_lifecycle.sql`. The "0089" and "0091" wording elsewhere in this plan refers to the plan's content, not to file numbers. Any next migration takes the next free number after the highest one on `main` at the time.
All `CREATE TABLE IF NOT EXISTS` or `ALTER TABLE ADD COLUMN`. Every new business table has the owner's business id and, where it holds shared ids, a composite key with `business_id`.
- `business_profile_pages`: dashboard content and theme the business controls (public fields flagged).
- `staff_role_assignments_v2` is **not** created. Extend the existing `role_assignments` with department and approval-limit fields instead.
- `org_departments`: departments and reporting lines (parent role or department).
- `approval_grants`: supervisor approvals (action, terminal, expires_at, approver, requester, used_at).
- `professional_licences`: staff id, licence type, number, expiry, verified_by.
- `ad_campaigns` (ALTER): `published_at`, `standard_edit_deadline`, `ad_tier`, `premium_edit_until`, `advertisement_version`, `last_edited_at`. New table `ad_campaign_versions` for history.
- `events` (ALTER): `promotion_status`, `promoted_until`, `promotion_entitlement_id`. Expiry stops paid priority at once.
- `tenant_usage_daily`: rows written and requests per business per day (one upsert per business per day, to stay within the write budget).
I will tell you the exact file before it is applied. Do not set `PROD_MIGRATIONS_RECONCILED`; keep the existing rule that migration 0087 is the last recorded one until 0088 is merged and applied by the normal workflow.

## 6. Work packages and order
Follows the paste's WP numbering, adjusted to your repo.
| Step | Package | Needs migration | Depends on |
|---|---|---|---|
| A1 | Permission registry and matrix document (21 verticals, Essential/Professional/Enterprise), no behaviour change | no | none |
| A2 | Migration 0089 and server role model (roles, bundles, separation-of-duty checks, licences) | yes | A1 |
| A3 | Business dashboard (server fields and public endpoint) plus role sign-in flow and scoped session | yes | A2 |
| A4 | Supervisor approvals and till flows (no manager visit to unlock) | yes | A3 |
| A5 | Role-specific workspaces (navigation per role; replaces UI-4 plan) | no | A3 |
| A6 | Ads: 45-minute standard edit window, premium edit rights, versions | yes | A2 |
| A7 | Events: sponsored placement, labels, expiry | yes | A2 |
| A8 | Tenant fairness: usage meter, per-request caps, chunking | yes | A2 |
| A9 | Security tests: cross-tenant, privilege escalation, session replay, audit | no | all |

The 04B authorization batches and A2 to A4 edit the same gateway files, so run one stream at a time. UI-4 (menu grouping) moves after A5. UI-1, UI-2, UI-3 and UI-10 are unaffected and can run first.

## 7. Prompts

### SHARED RULES (paste at the top of every prompt)
```
RULES (non-negotiable)
1. New branch with the name given. Never commit to main. Do not merge, deploy or touch infrastructure.
2. Do NOT edit package.json, bun.lock, wrangler.toml, any .github/workflows file. Do not add dependencies.
3. Migrations: only the one file named in the task, number 0089, `IF NOT EXISTS` / `ADD COLUMN` only, no drops, no data rewrites. If 0088 already exists on main, stop and report. Never set PROD_MIGRATIONS_RECONCILED. Never add or change any *_KEK_SECRET. Never set REQUIRE_STAFF_TOKEN=true.
4. Never read, print or log secret values. Synthetic data only.
5. Every new query on a business table filters by business_id AND the row id. Add tests that place the SAME id in two businesses and prove a write in one never changes the other.
6. The server decides roles and permissions. Never trust a role, business id or branch sent by the client.
7. Run npm run lint, npm test, npm run build. Paste the real output tails. Anything not run is "NOT RUN".
8. Confirm `grep -c '"packageManager"' package.json` prints 1.
9. Append (never rewrite) an entry to docs/maze/PROGRESS.md and docs/maze/HANDOFF.md.
10. Final report: files changed, behaviour change, commands with real results, anything not done.
```

### A1: Registry and permission matrix (no behaviour change)
Branch: `acc/a1-registry`
```
Create src/shared/orgRegistry/ (new folder; do NOT edit businessVerticals.ts except to import its vertical ids).
1. permissions.ts: a typed list of permission keys grouped by area (sell, stock, purchase, finance, people, devices, reports, settings, approvals, audit). Keep every key that the code base already uses for authorization (grep worker/ for the keys in routePolicies.ts and orgRbac first, and list them in docs/maze/permissions-existing.md).
2. roles.ts: shared core roles (owner, it_admin, accountant, procurement, stock_controller, operations_manager, branch_manager, supervisor, cashier, sales_attendant, auditor, customer_service) each with: id, title, parent role, default scope, permission bundle, explicit restrictions, approval limits, auth policy (password, PIN, step-up), qualification requirement (none or licence type), delegation allowed, audit-required actions.
3. verticals/<id>.ts for each of the 21 vertical ids: extra roles and titles from docs/maze/ROLE_PRESETS_INPUT.md (create this file from the owner's role lists I paste below), industry-specific permission bundles, departments, default workspace per role, and which roles are required to be licensed (pharmacy, agrovet).
4. sizes.ts: Essential, Professional, Enterprise templates (which roles are on by default; merge rules for compatible roles).
5. conflicts.ts: separation-of-duty pairs that can never be combined silently: create PO and receive goods; approve and perform a stock write-off; cash handling and reconciliation; credential reset and financial approval; pharmacist dispensing authority and cashier.
6. docs/maze/permission-matrix.md generated from the registry: role by permission table per vertical.
7. Unit tests: every vertical id has a preset; no role references an unknown permission; no preset combines conflicting duties; every permission key used by routePolicies.ts exists in the registry.
No runtime behaviour, route or UI changes in this task.
[Paste the 21 role lists here]
```

### A2: Migration 0089 and server role model
Branch: `acc/a2-server-roles` (needs A1 merged)
```
Add migrations/0091_access_workspaces.sql exactly as the owner approved in the plan section 5 (read docs/maze/ACCESS_PLAN.md, which you create by copying the plan file). Then:
- Server: resolve a staff member's effective permissions from role_assignments + the registry (union, then subtract separation-of-duty conflicts), scoped by organisation/entity/business/branch. Expose a function used by the existing authorizeRoute gateway so routePolicies keep working unchanged.
- Role changes and offboarding invalidate sessions: add a `credentials_version` check to the staff token so old tokens stop working.
- Professional licences: a record, with expiry; a role flagged "licence required" grants nothing while the licence is missing or expired.
- Tests: tenant isolation with same ids, union and conflict rules, expired licence, revoked token.
Do not change any UI.
```

### A3 to A9
I will write these after A1 and A2 are verified, so they match what is really merged. Their scope is in the table in section 6.
