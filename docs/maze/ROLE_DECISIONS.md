# Role decisions and permission-mapping proposal

Status: DECISIONS RECORDED; MAPPINGS PROPOSED, NOT ACTIVATED. Nothing in this file changes runtime authorization. Activation needs the owner's approval of the mappings in section 3 and enforcement of every key a mapping uses (section 4).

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
- Core templates as listed in the owner's answers: cashier, accountant, HR, warehouse, owner or executive, operations management, branch management, sales management, procurement, inventory management, customer service, marketing, IT or system administration. That is 13 names, while the answers say 12. To confirm: which one is merged or dropped.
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

## 3. Proposed permission mappings (for approval; not active)

Key status: "enforced" keys are checked by routes today. "planned" keys are in the registry but not enforced, so granting them has no effect until enforcement is built. "new" keys are proposed here and do not exist yet. Scope is the default; the business may narrow it, never widen it beyond the role's own limit.

Approval limits (owner's suggested starting values, KSh): Cashier none; Supervisor 20,000; Branch Manager 200,000; Operations Manager 1,000,000; Accountant 50,000; Owner configurable.

### 3.1 Core roles

| Role | Grants (enforced) | Grants (planned or new) | Must not hold | Default scope |
|---|---|---|---|---|
| Owner / Director | all enforced keys | all planned keys except pharmacy.dispense and regulated keys | any bypass of audit records or regulated requirements | business |
| HR Manager | staff.manage | people.add_employee (new), people.add_contractor (new), people.assign_roles (new), people.terminate (new), contracts.manage (new), people.roster | sales, ledger, till, cost or margin data | business or branch (set in settings) |
| IT & Systems Administrator | sync.read, sync.write | devices.terminal_register, people.credential_reset | cost, margin, journals, payment approval, purchase approval | business |
| Accountant / Finance Controller | reports.view, sales.read, ledger.post | finance.journal_write, finance.reconcile, finance.margin_view, finance.period_close, finance.tax_config, till.variance_view, payables.settle (new) | sales.create, shifts.manage, own-payment approval | business |
| Procurement Officer | purchases.create (see note) | purchase.po_create | stock.receive_goods, purchase.supplier_pay, purchase.invoice_match, purchases.approve | business |
| Stock / Inventory Controller | none enforced | stock.receive_goods, stock.count_blind, stock.transfer, stock.writeoff_request | stock.writeoff_approve, stock.cost_view, purchase.po_create | branch |
| Operations Manager | reports.view, purchases.approve | settings.price_master, settings.promotions, sales.discount (enforced, see note) | finance.tax_config, settings.api_credentials | business |
| Branch / Site Manager | reports.view, sales.read, shifts.manage | sales.void (via authorise, see note), approvals.authorize (new) | people.add_employee (request only), settings.api_credentials | branch |
| Supervisor / Team Lead | shifts.manage | approvals.authorize (new, up to 20,000) | approving own transactions; seeing expected cash before blind close | branch |
| Cashier / POS Operator | sales.create, sales.read | take_payment (sell.take_payment), till.blind_close, till.cash_drop, sell.hold_cart, shifts.manage (own shift) | sales.void, reports.view, price override, approvals | terminal |
| Sales Attendant / Frontline | sales.read | sell.build_quote, sell.hold_cart | sell.take_payment, till open or close | branch |
| Auditor | audit.view, reports.view | audit.export | create, edit, approve or delete anything | business |
| Customer Service Officer | sales.read | customers.manage (new), sell.return (request) | payment credentials, cost prices, accounting | branch |

Notes on the enforced keys:
- purchases.create covers purchases, expenses and supplier invoices together. Procurement needs only purchase orders, so it should not get this key until purchase.po_create is enforced.
- sales.discount is a single key with no cap. A cap must exist before Operations Manager receives it.
- sales.void is enforced but has no approval step. It must not reach a cashier until authorise is enforced.

### 3.2 Regulated roles (activate only with a verified credential)

| Role | Grants | Credential | Restriction when credential missing or expired |
|---|---|---|---|
| Superintendent Pharmacist | pharmacy.dispense (planned), reports.view | pharmacist registration and practising status | all regulated keys off |
| Pharmacist | pharmacy.dispense (planned) | pharmacist registration and practising status | dispensing off; counselling records off |
| Pharmaceutical Technologist | none by default; scope per registration (to confirm) | pharmaceutical technologist registration | dispensing off |
| Licensed Agrovet Dispenser | agrovet.dispense (new) | agrovet authorisation | dispensing off |
| Veterinary Professional | vet.service (new) | registration where the profession requires it | service records off |
| Licensed Electrician | compliance.certify (new) | electrical licence or certification | certification off |

Pharmacy cashier (in the pharmacy vertical) is a core cashier with payment only, and never gets pharmacy.dispense.

## 4. Gaps that block activation

1. Enforcement: planned keys (listed as not enforced in the registry) cannot take effect until they are enforced. A mapping is not active until its keys are enforced on the backend and covered by tests.
2. New keys: people.add_employee, people.add_contractor, people.assign_roles, people.terminate, contracts.manage, payables.settle, approvals.authorize, customers.manage, agrovet.dispense, vet.service, compliance.certify, scope.manage. These need to be added to the registry as planned keys, then enforced.
3. PIN conflict: approvals.override_pin is named for override PINs. The owner's decision is "no PINs". I propose renaming it to approvals.authorize, where a supervisor authorises with their company ID and password. This is a change to an existing key and needs your approval.
4. Credentials: regulated keys need the credential check from section 2 (rule 5). The credential record and verification flow are not built yet.
5. Cap for sales.discount and the approval limits in section 3 are not built yet.
6. Versioned profiles: role-permission changes need a version and an audit migration. Not built.

## 5. What I need from the owner

- Approve or change the mappings in section 3.1 and 3.2.
- Confirm the new key names in section 4, item 2, and the rename in item 3.
- Confirm the Pharmaceutical Technologist scope.
- Confirm which roles may add employees: owner and HR only (as decided), or also branch manager with a request flow.
