# Role decisions and permission-mapping proposal

Status: DECISIONS APPROVED WITH CORRECTIONS (owner, 21 Dec 2026). Section 3 is the approved mapping. Nothing here is active until the keys it uses are enforced on the backend with regression tests (section 4). Runtime authorization is unchanged by this document.

Source: the owner's answers to the role questions (uploaded 21 Dec 2026), and the owner's rules for combined job roles.

## 1. Decisions recorded

### Contracted workers
- Who registers: the owner and HR. Department managers only request. Finance processes payments but cannot change terms without authorisation.
- Every contractor gets a unique contractor ID. Contractors do not become employees and do not get the employee workspace.
- Three access levels: record-only (no login); external contractor workspace (assigned contracts, deliverables, invoices, relevant communication); specialist access (explicit systems or projects, expiry date, audit log).
- Contract fields: identity; professional details (profession, registration number, licensing body, licence expiry, verification status); contract (number, type, service description, department, responsible manager); duration (start, end, renewal terms, notice period); compensation (fixed fee, hourly rate, project fee or retainer, currency); payment (frequency, milestones, due dates, method, bank or M-Pesa details); tax (tax PIN, withholding applicability and treatment, withholding certificates); documentation; governance (created by, approved by, approval date, status, audit history).
- Contract types: fixed-term, retainer, project-based, hourly, consultancy, professional services, temporary or short-term, other or custom.
- Accounting (no double counting): (1) when the service is delivered, recognise the expense and create a payable; (2) when payment falls due, it appears on the Payables screen; (3) when paid, clear the payable against the bank, cash or M-Pesa account; (4) withholding tax is a separate tax liability. The due date never creates a second expense. Must support retainers, instalments, milestones, recurring payments, partial payments and disputed invoices.

### Who manages people
- Owner and HR by default. Department managers and branch managers may request only. IT administrators provision technical access, authentication and account recovery only, and never decide employment positions or business permissions.
- Owner: adds employees and contractors, assigns roles, suspends and terminates.
- HR manager: adds employees and contractors, assigns roles within its authority, suspends and terminates subject to approval rules.
- A manager cannot create or assign a position equal to or above its own; cannot assign permissions outside its own authority; cannot expand its own permissions; cannot grant access to another branch or department outside its scope; HR cannot override owner-level permissions; only the owner grants or changes owner-level authority. These rules are enforced on the backend.

### Branches & Roles and Staff roles & scopes
- "Branches & Roles" is an organisational structure manager: branches (create, edit, activate, suspend), warehouses (and their branch links), departments, business units, reporting structure, role catalogue (read-only view of core and vertical roles), and scope management.
- "Staff roles & scopes" is a separate area, visible only to the owner and authorised HR administrators: assign roles, assign branches and departments, set reporting managers, temporary access, review inherited and effective permissions, revoke or change access, role-assignment history. Other employees see only their own role and relevant organisational information.
- "Staff & PINs" is removed from navigation, with no obsolete links. The underlying employee authentication, credential management and staff-account functions are kept and move to HR and security management.

### Hidden features
- Features an employee cannot use are not shown in navigation, dashboards, search results, menus, shortcuts or contextual actions.
- A blocked direct URL or saved link shows the same not-found page as an unknown page. Blocked attempts are logged internally for security audit, without revealing the permission involved.
- API requests return a non-success response with no protected information in the body.
- The backend enforces authorisation on every request. Hiding is not security.

### Workspaces
- 12 reusable core workspace templates, not 169 separate interfaces. Each vertical-specific role reuses a template and adds its own tools, permissions, terminology and dashboard configuration.
- Core workspace templates (12, approved): owner or executive; operations management; branch management; sales management; procurement; inventory and warehouse (merged); cashier; accountant; customer service; marketing; IT or system administration; auditor. HR is an administrative role with its own definition, not a core job role.
- Priority: landing dashboard, navigation, primary actions, data visibility and operational workflow. A cashier opens into the sales workflow; an accountant into financial operations; a pharmacist into pharmacy operations, subject to licensing and assigned permissions.
- The employee sees only the features they are cleared for. They are not told that other features exist.
- Use the existing design system and DESIGN.md.

### 157 vertical roles
- HR assigns job roles. HR does not invent or redefine permission keys.
- Three separate layers: (1) job role: what the person is employed to do; (2) permission profile: what actions the role may perform, centrally governed and versioned; (3) organisational scope: where the person may perform them (branch, department, permitted operational areas).
- Permission profiles are versioned, so a change to a role never silently changes every holder's access; each change is an auditable migration.
- Regulated and licensed roles: superintendent pharmacist, pharmacist, pharmaceutical technologist (registration and practising status); licensed agrovet dispenser (qualification and authorisation); veterinary professional (where registration is required); licensed electrician (licence or certification). Each has a credential record, verification status, expiry monitoring and suspension controls. An employee does not receive regulated permissions merely because a job title is selected; credentials must be verified, and regulated operations are blocked when authorisation is absent or expired.

### Reporting lines
- A company-wide template that each company configures. Employees can have an administrative manager and, where needed, a separate functional supervisor. Contractors have a designated contract owner and are not placed in the employee hierarchy.

## 2. Combined job roles (owner's rules)

1. An employee can hold several active job roles at once (for example, Branch Manager and Pharmacist).
2. Each role assignment has its own permission profile, branch or department scope, effective date and status.
3. The employee receives the union of permissions from active roles, and each permission applies only within that role's authorised scope.
4. Conflicting duties are blocked. Example: an employee cannot approve their own purchase order, or authorise a transaction they initiated.
5. Regulated permissions depend on each regulated role's own verified credential. Expired or unverified credentials automatically restrict that role's regulated permissions.
6. Additional roles can have start and expiry dates. Expiry is automatic and every change is in the audit history.
7. Removing one role never revokes a permission that another active role grants legitimately.
8. An employee has one administrative reporting manager and, where needed, one separate functional supervisor.

Job titles, permission profiles and organisational scopes stay separate. Combining job roles never combines unrestricted access.

## 3. Approved permission mapping

Key status: "enforced" keys are checked by routes today. "planned" keys are in the registry and take no effect until their backend enforcement and regression tests pass. "new" keys are proposed in section 4 and approved; they are planned until enforced. Default scope is a ceiling; a business may narrow it, never widen it.

Approval limits (KSh, starting values, configurable): Cashier none; Supervisor 20,000 per action; Branch Manager 200,000; Operations Manager 1,000,000; Accountant 50,000; Owner configurable, never platform-level.

### 3.1 Core roles

| Role | Grants (enforced) | Grants (planned or new, effective only after enforcement) | Must not hold | Default scope |
|---|---|---|---|---|
| Owner / Director | sales.create, sales.read, sales.void, sales.discount, shifts.manage, purchases.create, purchases.approve, inventory.adjust, ledger.post, reports.view, staff.manage, branches.manage, sync.read, sync.write, devices.read, devices.register, devices.revoke, sync.diagnostics, security.monitor, integrations.health, people.credential_reset | people.add_employee, people.add_contractor, people.assign_roles, people.terminate, contracts.manage, payables.settle, approvals.authorize, scope.manage, all other planned keys except pharmacy.dispense and regulated keys | seven keys still withheld from the owner bundle: purchase.po_create, stock.receive_goods, purchase.invoice_match, stock.writeoff_request, sell.take_payment, till.blind_close, stock.count_blind; platform administration (admin.catalog, migration.read, migration.write, settings.subscription); bypassing audit, separation-of-duty or licensing controls | business |
| HR Manager (administrative, not a core job role) | staff.manage | people.add_employee, people.add_contractor, people.assign_roles, people.terminate, contracts.manage, scope.manage, people.roster | sales, ledger, till, cost or margin data, payment settlement, owner-level authority | business or branch (set in settings) |
| IT & Systems Administrator | devices.read, devices.register, devices.revoke, sync.diagnostics, security.monitor, integrations.health, people.credential_reset | credential issuance/reissuance, staff-session revocation, active-session device/browser visibility, aggregate sync queue diagnostics, integration configuration readiness (never secret values) | sync.read/write, finance data and writes, payment settlement, purchase approval, staff creation/edit/termination, role or permission assignment | business; owner alone grants the role |
| Accountant / Finance Controller | reports.view, sales.read, ledger.post (journal entries only) | finance.journal_write, finance.reconcile, finance.margin_view, finance.period_close, finance.tax_config, till.variance_view | payables.settle (payment is a separate key, not granted by default), sales.create, shifts.manage, approving own transactions | business |
| Procurement Officer | purchase.po_create (not purchases.create) | purchase.invoice_match is NOT granted (separate matching role) | stock.receive_goods, payables.settle, purchases.approve, purchase.invoice_match | business |
| Stock / Inventory Controller (merged into Inventory & Warehouse workspace; job roles kept distinct) | none enforced | stock.receive_goods, stock.count_blind, stock.transfer, stock.writeoff_request | stock.writeoff_approve, stock.cost_view, purchase.po_create, inventory.adjust | branch |
| Warehouse Manager (wholesale vertical role; same workspace, distinct job role) | none enforced | stock.receive_goods, stock.transfer, stock.count_blind (manage counts, not see expected quantities during blind counts) | stock.writeoff_approve, stock.cost_view | branch |
| Operations Manager | reports.view, purchases.approve (within 1,000,000) | settings.price_master, settings.promotions | sales.discount (unrestricted), finance.tax_config, settings.api_credentials | business |
| Branch / Site Manager | reports.view, sales.read, shifts.manage | approvals.authorize (action-specific, up to 200,000) | sales.void and sales.discount unrestricted; any employee add, activate, role assignment or termination (request only) | branch |
| Supervisor / Team Lead | shifts.manage | approvals.authorize (action-specific, up to 20,000: void, return, discount within cap) | approving own transactions; expected cash before blind close | branch |
| Cashier / POS Operator | sales.create, sales.read | sell.take_payment, till.blind_close, till.cash_drop, sell.hold_cart, shifts.manage (own shift) | sales.void, sales.discount, reports.view, price override, any approval | terminal |
| Sales Attendant / Frontline | sales.read | sell.build_quote, sell.hold_cart | sell.take_payment, till open or close | branch |
| Auditor | audit.view, reports.view | audit.export | create, edit, approve or delete anything | business |
| Customer Service Officer | sales.read | customers.manage (contact details and order history only) | payment credentials, cost prices, payables, ledger, any financial figure beyond the customer's own order status | branch |

Corrections applied from the owner's review:
- Owner excludes platform administration and cannot bypass audit, separation-of-duty or licensing controls.
- ledger.post is journal entries only. Supplier payment is a separate key (payables.settle). Accountant does not get it by default. Runtime still uses ledger.post for supplier payments until the split is enforced; that is a route change and is listed in section 5.
- Procurement gets purchase.po_create only, not purchases.create.
- Operations Manager gets no sales.discount until caps and approval rules are enforced.
- Branch Manager gets no sales.void until the independent authorisation workflow exists.
- Supervisor approvals are action-specific, scoped to the branch and terminal, and limited.
- Customer management does not expose financial information or payment credentials.
- Inventory & Warehouse is one workspace with two distinct job roles and their own permissions.

### 3.2 Regulated roles (credential-gated; a job title alone grants nothing)

| Role | Grants | Credential required | Restriction when absent or expired |
|---|---|---|---|
| Superintendent Pharmacist | pharmacy.dispense (planned), reports.view | pharmacist registration and practising status | all regulated keys off |
| Pharmacist | pharmacy.dispense (planned) | pharmacist registration and practising status | dispensing off |
| Pharmaceutical Technologist | none by default (approved) | pharmaceutical technologist registration and scope of practice | any regulated permission stays off unless the owner adds one within the verified scope |
| Licensed Agrovet Dispenser | agrovet.dispense (new) | agrovet authorisation | dispensing off |
| Veterinary Professional | vet.service (new) | registration where the profession requires it | service records off |
| Licensed Electrician | compliance.certify (new) | electrical licence or certification | certification off |

Every regulated permission also needs the authorised branch. Pharmacy cashier is a core cashier with payment only and never gets pharmacy.dispense.

### 3.3 Employee registration (approved)
- Only the owner and authorised HR can add, activate, assign permissions to, or terminate employees.
- Branch managers can submit requests for approval only.
- IT administrators are limited to technical account provisioning and authentication support.

## 4. Permission keys (approved)

Add to the registry as planned. None takes effect until enforced and tested.

| Key | Area | Meaning |
|---|---|---|
| people.add_employee | people | Create an employee record |
| people.add_contractor | people | Create a contractor record |
| people.assign_roles | people | Assign or change job roles, within the assigner's authority |
| people.terminate | people | Suspend or terminate an employee or contractor, subject to approval rules |
| contracts.manage | people | Maintain contract records and renewals |
| payables.settle | finance | Pay or settle a payable (separate from journal entries) |
| approvals.authorize | approvals | Authorise one specific action with the approver's company ID and password (replaces approvals.override_pin) |
| customers.manage | sell | Maintain customer contact details and order history only |
| agrovet.dispense | sell | Dispense agrovet products under a verified authorisation |
| vet.service | sell | Perform authorised veterinary services under verified registration |
| compliance.certify | compliance | Issue certifications under a verified licence |
| scope.manage | people | Manage a staff member's branch, department and scope assignments |

Renamed: approvals.override_pin becomes approvals.authorize. The PIN wording goes away. Supervisor authorisation uses the supervisor's company ID and password through secure re-authentication, never a PIN, and is tied to the specific action, transaction, terminal, scope and expiry, with both initiator and authoriser recorded.

## 5. What must happen before any mapping is active

1. Enforcement of every key a mapping uses, on the backend, with regression tests. Existing broad keys (purchases.create, sales.discount, sales.void, inventory.adjust) must not bypass the new granular keys.
2. Runtime split of ledger.post: supplier payment moves to payables.settle. This is a route change and needs its own review.
3. Discount caps and approval rules for sales.discount and sales.void.
4. The authorisation workflow for approvals.authorize (action-specific, scoped, expiring, both parties recorded).
5. Credential records, verification, expiry and suspension for regulated roles, gating their keys.
6. Versioned permission profiles with an audit trail.
7. Multiple-role enforcement: independent profiles, scopes, effective dates and statuses per assignment; union only within scope; conflicts, self-approval, privilege escalation and cross-tenant access blocked server-side; removing one role does not remove another role's permissions; temporary assignments expire automatically.
8. Removing "Staff & PINs" from navigation, keeping the underlying functions, moved under HR and security management.

Multiple roles, hidden features, the employee workspaces and contractor accounting are still to be built, in that order.

## 6. Open items from the build (for confirmation)

1. Cashier sync: the approved mapping does not list sync.read or sync.write. They are left out of the cashier bundle. Till offline sync may need them as device plumbing; confirm before this is enforced.
2. devices.pin_reset is not in any bundle (no PINs).
3. settings.subscription is not in the owner's bundle; it is Maze billing, not business authority. Confirm.
4. Branch Manager is narrow under the approved mapping (reports, sales read, shifts, authorise). Confirm this is the intended level before branches are configured.
5. Approval limits are now in minor units (KES x 100): Operations Manager 1,000,000 KES, Branch Manager 200,000 KES, Supervisor 20,000 KES, Accountant 50,000 KES. These were 100 times too small in the earlier registry.


## 7. Status after the assignment-lifecycle change (21 Dec 2026)

- **Duty conflicts apply to the Owner.** The soleAuthority exemption is removed from the permission resolver, the write path and `mergeIsAllowed()`. Business size does not change the rule.
- **Owner bundle revised (21 Dec 2026, approved direction; credential support restored 31 Dec 2026).** The seven withheld permissions remain: purchase.po_create, stock.receive_goods, purchase.invoice_match, stock.writeoff_request, sell.take_payment, till.blind_close, stock.count_blind. Owner credential reset is restored as an enforced technical-support permission shared with HR and IT Admin. Retained executive permissions include stock.writeoff_approve, finance.reconcile, finance.journal_write, till.variance_view, finance.capex_approve, stock.cost_view, and governance/configuration controls. The owner bundle still carries no duty conflicts; no sole-authority exemption was added.
- **Owner merges.** owner + accountant and owner + operations_manager now pass the rule and are restored to the Essential template. owner + cashier is refused.
- **Till variance (implemented).** `till.variance_view` is enforced for the variance endpoint. The close response and synced state withhold expected cash, variance and Z-report figures from the cashier; the authorised variance endpoint records audit events. `tests/blind-till-close.test.ts` covers the submitter response, persisted figures, cashier denial, owner access and cross-business denial.
- **Runtime role catalogue (partially migrated).** Migration `0105_core_job_roles.sql` seeds the additional approved core roles and HR Manager alongside the pre-existing roles, and `tests/role-clearance.test.ts` verifies the assignable catalogue and seeded grants. The legacy generic `manager` role remains for compatibility and is not one of the approved 12 core roles. Planned permission keys still have no effect until backend enforcement and regression tests exist.
- **Legacy manager transition (29 Dec 2026).** The generic legacy `manager` role is retained temporarily for operational compatibility, but employee/role administration and branch-structure administration are removed from its permission bundle. Only the owner and authorised HR may view or change staff role assignments and create branches, warehouses or branch units; branch and operations managers cannot use these administration endpoints. A separate request workflow is outside this change. This restriction applies to both Worker and legacy Node staff routes, and existing employee-administration grants are revoked by migration `0121_legacy_manager_admin_grants.sql`. Legacy managers retain `branches.manage` only for compatibility with operational/profile workflows; structural branch and unit creation is explicitly owner/authorised-HR-only at the organisation routes, and warehouse creation or reassignment is restricted to owner/HR with branch-scope enforcement.
- **Size templates.** Essential includes owner + accountant and owner + operations_manager; both pass the current duty-conflict check. Owner + cashier remains refused because it combines payment handling with reconciliation/journal authority.


## 8. IT Admin technical boundary (31 Dec 2026)

- Implemented permissions: `devices.read`, `devices.register`, `devices.revoke`, `sync.diagnostics`, `security.monitor`, and `integrations.health`. IT Admin can view/register/revoke devices within business scope, inspect aggregate queue counts, view staff/device security events, and see integration configuration readiness.
- IT Admin no longer receives `sync.read` or `sync.write`; it cannot inspect job payloads, enqueue/retry business sync work, or mutate business data.
- The role-specific IT workspace exposes registered device metadata, last-seen/last-sync times, staff lockout counters, session revocation, aggregate sync status, security events and integration configuration presence. Secret values and integration live-connection tests are not exposed.
- Credential reissue and explicit staff-session revocation increment `credentials_version`, immediately invalidating prior staff tokens. Lockout-stage transitions and high-impact IT actions are recorded in the chained business audit log.
- Owner and HR retain employee lifecycle and role assignment authority. IT Admin cannot revoke owner/admin/IT Admin sessions or view owner account sessions.
- Physical device identity remains an app-generated ID plus coarse client metadata, not hardware proof. Queue retries and integration connection tests remain outside this role until separate, auditable permissions/workflows exist.
