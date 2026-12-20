# Role presets: owner input

Source for `src/shared/orgRegistry`. Owner's enterprise role hierarchy (received 20 Dec 2026), plus the owner's instruction on job specifications. Where a line is marked **Proposed**, it is our suggestion and needs the owner's confirmation.

## 1. Structure (flexible, not required)
Reporting levels are a flexible structure, not a requirement that every business employs every level. A single-location business may have only an owner, a supervisor and two employees. A large group may have all levels.

Levels: Owners / Board / Shareholders; Managing Director / Chief Executive; Operations Director; Finance Director / Controller; HR Director / Manager; IT & Systems Administrator; Procurement / Supply Chain Head; Compliance / Quality Head; Business Unit / Vertical Head; Regional Manager; Branch / Site Manager; Department Heads / Supervisors; Operational Staff.

## 2. Core roles (all 21 verticals)
These are reusable building blocks. Maze should not create unrelated permission systems per industry.

| Role | Main responsibilities | Must not automatically be allowed to |
|---|---|---|
| Owner / Director | Business ownership, strategic settings, role assignment, exceptional approvals and financial oversight | Bypass audit records or regulated-professional requirements |
| IT & Systems Administrator | Staff credentials, devices, terminal registration, integrations and technical configuration | View confidential margins, post journals or approve financial transactions by default |
| Accountant / Finance Controller | Ledgers, reconciliation, journals, tax records, financial statements and period close | Operate tills or approve their own payment transactions |
| Procurement Officer | Supplier records, quotations, purchase orders and procurement tracking | Receive the goods they ordered, pay suppliers and match their own invoices |
| Stock / Inventory Controller | Receiving, stock counts, transfers, stock adjustments and inventory valuation where authorised | Approve their own write-offs or see expected stock during blind counts |
| Operations Manager | Operational performance, branch coordination, pricing policy and operational approvals | Change statutory tax configuration or manage sensitive integration credentials |
| Branch / Site Manager | Branch staff, daily operations, branch-level approvals and reports | Access other branches' confidential records without delegation |
| Supervisor / Team Lead | Shift oversight, limited approvals, attendance and frontline exceptions | Change master prices or approve their own transactions |
| Cashier / POS Operator | Checkout, payment collection, receipts and assigned till operations | See full financial reports, change master prices or delete completed receipts |
| Sales Attendant / Frontline Associate | Customer service, product selection, order preparation, quotes and sales assistance | Take payments or issue final tax receipts unless separately authorised |
| Auditor | Read-only access to audit evidence, reports and control records | Create, edit, approve or delete business records |
| Customer Service Officer | Customer enquiries, complaints, order status and support cases | Access payment credentials, cost prices, unrestricted stock or accounting records |

## 3. Vertical role presets (21)
Each vertical adds roles to the core roles. A vertical does not automatically enable every role. Maze recommends the ones relevant to that business's activities.

### 3.1 Shopping (retail shops, supermarkets, minimarts)
- Retail / Store Manager: manage store performance, staffing, promotions and operational targets
- Department Manager: manage assigned departments, product ranges, shelf availability and departmental sales
- Merchandiser: manage product presentation, shelf placement, product information and merchandising tasks
- Receiving Clerk: record deliveries and goods-received notes; cannot approve their own purchase orders
- Loss Prevention Officer: investigate shrinkage, discrepancies, suspicious transactions and incidents; read-only access to relevant evidence
- Price Controller: maintain approved product prices, price lists and promotions within delegated limits

### 3.2 Services (salons, barbers, spas, repair services)
- Service Manager: manage service delivery, capacity, staff and performance
- Receptionist / Booking Officer: manage appointments, customer records, bookings and check-ins
- Service Professional: deliver services, update service progress and record work performed
- Senior Stylist / Senior Technician: perform specialist services, supervise junior professionals and verify completed work
- Workshop / Repair Technician: record diagnostics, parts used, repair progress and job completion
- Commission / Service Coordinator: review service commissions and staff performance; no unrestricted payroll or ledger access

### 3.3 Travelling & Transport (matatus, buses, shuttles, SACCOs, transport operators)
- Fleet Manager: manage vehicles, fleet performance, maintenance and utilisation
- Route / Network Manager: configure routes, stages, schedules and approved fares
- Dispatcher: assign vehicles and drivers, manage departures and track trips
- Stage Supervisor: oversee boarding, stage operations and ticketing exceptions
- Driver: view assigned vehicle, trip, route and dispatch instructions; submit trip reports
- Conductor / Crew Member: validate passenger tickets, record fares and submit trip collections where authorised
- Parcel / Cargo Officer: register parcels, issue consignment records and track delivery
- Fleet Mechanic: record inspections, repairs, parts and vehicle maintenance

### 3.4 Food (restaurants, cafés, fast food, catering)
- Restaurant Manager: manage service, staffing, menus, reservations and restaurant performance
- Head Chef / Kitchen Manager: manage kitchen operations, recipes, production and food preparation standards
- Sous Chef: supervise kitchen sections and approve assigned preparation workflows
- Cook / Kitchen Staff: view recipes and production tickets, record preparation and completion
- Waiter / Service Attendant: manage assigned tables, orders and customer requests
- Barista / Beverage Specialist: manage beverage orders and preparation
- Food Safety / Quality Officer: record hygiene checks, temperatures, inspections and non-conformances
- Kitchen Storekeeper: receive ingredients, manage stock and track wastage

### 3.5 Groceries (fresh produce, butcheries, bakeries, grocery outlets)
- Fresh Produce Manager: manage produce categories, freshness, pricing and stock rotation
- Butchery Manager / Butcher: manage meat inventory, cuts, weights, preparation and wastage
- Bakery Manager / Baker: manage recipes, production batches, ingredient consumption and output
- Deli / Prepared Foods Supervisor: manage prepared-food production, stock and shelf-life
- Cold-chain Controller: monitor cold storage, temperatures and spoilage incidents
- Expiry / Freshness Controller: track expiry, shelf-life, FEFO rotation and write-off requests

### 3.6 Building & Construction (contractors, builders, hardware and construction operators)
- Project Director: oversee project portfolios, budgets, contracts and milestones
- Project Manager: manage project execution, labour, budgets, timelines and deliverables
- Site Manager: control site activity, workers, materials and daily site reporting
- Site Foreman: assign tasks, supervise crews and report progress
- Quantity Surveyor / Cost Controller: manage bills of quantities, valuations, variations and cost reports
- Site Engineer: record technical inspections, drawings, measurements and work verification
- HSE / Safety Officer: conduct safety inspections, incident reporting and compliance checks
- Materials Controller: receive and issue construction materials, track site consumption and transfers
- Plant / Equipment Officer: manage machinery, equipment allocation, service records and utilisation

### 3.7 Electronics (electronics shops, appliance dealers, repair outlets)
- Electronics Department Manager: manage categories, product performance and sales targets
- Technical Sales Consultant: advise customers on specifications, compatibility and product selection
- Serial / IMEI Controller: track unique device identifiers, serial numbers and stock custody
- Warranty / Returns Officer: manage warranty claims, returns, exchanges and supplier RMA records
- Repair Technician: diagnose devices, record repairs, parts and test results
- Installation Technician: record installation assignments, completion and customer sign-off

### 3.8 Clothes & Shoes (apparel and footwear retailers)
- Apparel / Footwear Department Manager: manage categories, sales, stock and departmental performance
- Size & Variant Controller: manage size, colour, style and variant availability
- Fitting / Customer Assistant: assist customers, manage fitting-room workflows and product requests
- Alterations Specialist: record alterations, measurements and completion
- Returns / Exchange Officer: process authorised exchanges and returns with a traceable reason
- Stockroom Assistant: manage size-based stock counts, replenishment and transfers

### 3.9 Fashion (designers, boutiques, tailors and fashion brands)
- Creative / Design Director: approve collections, designs and brand direction
- Fashion Designer: create designs, collection records and product specifications
- Pattern Maker: maintain patterns, measurements and production specifications
- Tailor / Garment Technician: record production stages, alterations and completed garments
- Stylist / Personal Shopper: manage client styling requests, selections and appointments
- Collection / Brand Merchandiser: manage seasonal collections, launches and assortment plans
- Production Manager: schedule garment production, material use, quality checks and delivery

### 3.10 Furniture (furniture retailers, manufacturers and workshops)
- Furniture Department Manager: manage furniture categories, pricing and sales
- Workshop / Production Manager: schedule production, materials and workshop capacity
- Carpenter / Fabricator: record assigned work, material consumption and job completion
- Upholstery Specialist: manage upholstery work, fabric usage and finishing
- Quality Inspector: verify product dimensions, finishing, defects and acceptance
- Delivery / Installation Coordinator: schedule deliveries, assign teams and record customer sign-off

### 3.11 Home Accessories (home décor, household fittings and interior accessories)
- Home Décor Manager: manage product ranges, merchandising and sales
- Interior Consultant: prepare customer selections, product recommendations and quotations
- Visual Merchandiser: manage displays, product placement and showroom presentation
- Category Buyer: source and maintain assigned product categories
- Installation / Fitting Specialist: manage assigned fitting and installation work
- Stock & Fragile Goods Controller: manage stock custody, fragile-item handling and damage reports

### 3.12 Kitchen (kitchenware, cookware and kitchen equipment)
- Kitchenware Department Manager: manage cookware, utensils, appliances and department performance
- Appliance Specialist: advise on specifications, compatibility and product operation
- Kitchen Equipment Technician: diagnose and service equipment where the business offers repairs
- Demonstration / Training Specialist: manage demonstrations, product training and customer instructions
- Warranty & Service Coordinator: track service claims, supplier returns and repair status
- Stock / Parts Controller: track equipment, accessories, spare parts and serialised stock

### 3.13 School (education and school-related operations)
- Head Teacher / Principal: manage institutional operations, staff and academic oversight
- Deputy Head / Academic Coordinator: coordinate academic departments and schedules
- Registrar / Admissions Officer: manage student admission, enrolment and records
- Bursar / Finance Officer: manage fee billing, receipts, balances and financial reporting
- Teacher / Instructor: manage assigned classes, attendance, assessments and learning records
- Librarian: manage library assets, lending and returns
- Procurement / Stores Officer: manage school supplies, textbooks, uniforms and stock
- Transport Coordinator: manage school transport, routes and assigned vehicles

### 3.14 Events & Planners (event companies, venues and event suppliers)
- Events Director: oversee event portfolios, budgets, contracts and client relationships
- Event Planner / Coordinator: manage event plans, schedules, suppliers and deliverables
- Venue Manager: manage venue availability, bookings, capacity and site operations
- Production / Technical Manager: coordinate sound, lighting, staging and technical equipment
- Decor / Design Lead: manage décor concepts, materials and installation plans
- Catering Coordinator: coordinate menus, catering quantities and service schedules
- Logistics Officer: manage equipment, transport, deliveries and setup
- Event Crew: view assigned tasks, schedules and completion requirements

### 3.15 Utilities & Tools (equipment, tools and utility supply businesses)
- Equipment / Tools Manager: manage equipment categories, rentals or sales and utilisation
- Tool Custodian: issue, return and track tools assigned to staff or customers
- Maintenance Technician: record servicing, repairs and inspection results
- Calibration / Inspection Officer: maintain calibration and inspection records where applicable
- Rental Coordinator: manage reservations, deposits, check-outs, returns and damage records
- Safety / Compliance Officer: track inspections, safety records and non-conformances

### 3.16 Real Estate (estate agencies, property managers, landlords and developers)
- Property Director: manage property portfolios, strategy and owner relationships
- Property Manager: manage assigned properties, tenants, occupancy and operating performance
- Lettings / Leasing Agent: manage enquiries, viewings, applications and lease negotiations
- Sales Agent: manage property leads, viewings, offers and sales pipelines
- Tenant Relations Officer: handle tenant requests, complaints and communications
- Rent / Collections Officer: track rent invoices, payments, arrears and collection follow-ups
- Facilities Manager: manage building operations, contractors and maintenance
- Maintenance Technician: receive work orders and record repairs
- Valuer / Surveyor: maintain valuation, inspection and property measurement records, subject to professional requirements
- Development / Project Manager: manage development projects, milestones, budgets and handover

### 3.17 ISPs (internet service providers and telecommunications operators)
- ISP / Network Operations Manager: manage network performance, service availability and operational targets
- Network Engineer: configure and maintain authorised network infrastructure
- NOC Engineer / Operator: monitor network status, outages, incidents and escalations
- Field Technician: manage assigned installations, fault repairs and customer-premises equipment
- Subscriber Provisioning Officer: activate, suspend and modify authorised subscriber services
- Customer Support Agent: manage support tickets, connectivity complaints and follow-ups
- Billing / Collections Officer: manage subscriber invoices, payments and arrears
- Tower / Infrastructure Officer: maintain site, tower, equipment and maintenance records
- Network Security Officer: review authorised security events and network access controls

### 3.18 Energy (solar, electrical, fuel and energy businesses)
- Energy Operations Manager: manage energy operations, installations and service performance
- Electrical Engineer: manage technical designs, inspections and engineering approvals within their authority
- Licensed Electrician: perform authorised electrical work and record certifications where required
- Solar PV Technician: manage solar installations, testing and maintenance within applicable certification limits
- Metering Officer: record meter installations, readings, replacements and inspection results
- Plant / Energy Operator: monitor assigned generation or distribution operations
- Safety / Environmental Officer: manage safety inspections, incidents and environmental records
- Fuel / Energy Stock Controller: track fuel, energy products, stock movements and losses
- Billing / Collections Officer: manage customer billing, usage records and collections

### 3.19 Wholesalers & Distributors (bulk supply, depots and distribution networks)
- Distribution Director: manage the distribution network, territories and commercial performance
- Warehouse Manager: manage warehouse operations, staffing and inventory controls
- Receiving Officer: record inbound stock and goods-received notes
- Picking / Packing Supervisor: allocate orders, supervise picking and verify dispatch
- Route Sales Representative: manage assigned customer accounts, orders and territory activity
- Credit Controller: manage customer credit limits, balances and collection follow-ups
- Logistics / Fleet Manager: manage vehicles, drivers, delivery schedules and transport costs
- Returns / Claims Officer: manage damaged goods, shortages, customer returns and supplier claims
- Depot / Branch Manager: manage a specific distribution centre or depot

### 3.20 Agrovet & Farm (agricultural inputs, veterinary supplies and farm operations)
Licensed roles are required where applicable.
- Agrovet Manager: manage store operations, inventory, staffing and regulatory records
- Licensed Agrovet Dispenser: dispense only products permitted by their professional authorisation and applicable law
- Veterinary Professional: perform authorised animal-health services and professional assessments
- Agronomist: provide agricultural and crop-related advisory services within professional scope
- Farm Operations Manager: manage farm activities, inputs, labour and production records
- Farm Supervisor: coordinate field work, workers, schedules and inputs
- Seeds / Fertiliser Specialist: manage product records, batch information and customer guidance within competence
- Batch / Expiry Controller: manage batch traceability, expiry, storage and recalls
- Animal Feed Specialist: manage feed products, formulations and stock records

### 3.21 Pharmacy & Chemists (retail and institutional pharmacies)
Professional licensing and scope restrictions are required.
- Superintendent Pharmacist: exercise professional oversight, regulatory responsibility and pharmacy practice supervision
- Pharmacist: perform authorised dispensing, prescription review and professional counselling
- Pharmaceutical Technologist: perform only duties permitted by their registration and applicable scope
- Pharmacy Manager: manage commercial and operational activities; professional duties remain restricted to qualified staff
- Dispensary Assistant: support authorised dispensary workflows without independently exercising restricted dispensing authority
- Prescription / Claims Officer: manage authorised prescription records and insurance claims
- Pharmacy Inventory Controller: manage batches, expiry, FEFO, recalls and controlled inventory records
- Cold-chain Officer: record storage temperatures and cold-chain exceptions
- Cashier: handle payment and receipts without dispensing authority

**Rule:** a title alone must never grant a regulated permission. A pharmacy cashier cannot dispense because they also hold another role. A pharmacist's registration, expiry and scope are checked separately from their business role.

## 4. Business sizes (owner's configurations)
Sizes suggest a role structure. They never remove security controls.

| Configuration | Intended business | Default structure |
|---|---|---|
| Essential | Solo operators, kiosks, small shops, salons and small service businesses | 1–3 combined roles |
| Professional | Growing businesses with several employees or departments | 5–9 roles, with compatible combinations |
| Enterprise | Multi-branch businesses, chains, institutions and regulated operators | Full separation of duties and specialist roles |

Small-business role merging is essential. Maze should not force a small business to create ten employee accounts when the owner and two employees run the whole operation.

### 4.1 Essential combinations
- Owner-Operator: Owner + Operations Manager
- Owner-Accountant: Owner + Accountant
- Owner-Manager: Owner + Branch Manager
- Sales & Cashier: Sales Attendant + Cashier
- Stock & Receiving Clerk: Stock Controller + Receiving Clerk, with receiving controls
- Service Professional & Receptionist: Service Professional + Booking Officer
- Driver & Conductor: only where the operating model and applicable transport rules permit it

The system allows these combinations but still applies transaction-level restrictions. An owner who is also a cashier must not be able to erase completed sales or bypass the audit trail.

### 4.2 Professional combinations
- Branch Supervisor: Branch Manager + Supervisor
- Sales Supervisor: Supervisor + Sales Attendant
- Procurement & Operations: Procurement Officer + Operations Manager
- Customer Service & Sales: Customer Service + Sales Attendant
- Storekeeper & Stock Controller: Stock Controller + Receiving Clerk, with approval separation
- Service Manager & Booking Officer: Service Manager + Booking Officer

### 4.3 Enterprise separation (default separate accounts for)
- Purchase-order creation, goods receipt and invoice matching
- Payment collection and financial reconciliation
- Stock write-off requests and write-off approval
- Pharmacy dispensing and payment collection
- Credential administration and financial approvals
- Blind cash close and access to expected cash totals

A business owner may explicitly authorise certain combinations. Maze warns about conflicts and requires a documented exception where the risk is material.

## 5. Merging rules: merging must not merge away security
When roles are merged, Maze combines their permitted actions and preserves every restriction and separation-of-duty rule. A merged role must never silently inherit a permission that bypasses an existing separation-of-duty conflict.

| Combination | Allowed? | Conditions |
|---|---|---|
| Owner + Accountant | Yes | Owner's elevated access remains audited; journal changes remain traceable |
| Owner + Operations Manager | Yes | No bypassing approvals or audit |
| Cashier + Sales Attendant | Yes | Payment and checkout permissions combined |
| Branch Manager + Supervisor | Yes | Approval limits still apply |
| Procurement + Operations Manager | Yes | Cannot receive their own purchase or match their own invoice |
| Cashier + Accountant | Restricted | Must not reconcile their own cash collections |
| Procurement + Supplier Payment | No by default | Independent payment control |
| Stock Controller + Write-off Approver | No | Cannot approve own write-offs |
| Pharmacy Cashier + Pharmacist | No automatic merge | Dispensing requires verified professional authorisation and appropriate separation |
| IT Administrator + Finance Approver | No by default | Credential control and financial authority must remain separate |

## 6. Job specifications (owner's direction, 20 Dec 2026)
Role merging is assigned by the owner during setup. The owner selects several roles for one person, grants their permissions, and gives the person the job title the business uses (for example "Shift Lead" or "Dispenser"). The title is a label only and grants nothing.

Rules, applying to every job specification:
1. **Effective permissions** are the union of the selected roles' permissions, and each role keeps its own restrictions, approval limits, audit requirements and licence requirements. Merging never removes a restriction.
2. **Conflict check:** the duty-conflict check (`conflicts.ts`) runs on the union. A conflicting job specification is refused unless the owner records a documented exception with a reason. **Proposed:** only the owner may record it.
3. **Approval limit** for a merged person is the limit of the held role that carries that approval, for that action only. Nobody approves their own transaction where the workflow requires independent approval.
4. **Licensed permissions** (for example `pharmacy.dispense`, `agrovet.dispense`) need the role and a valid professional credential at the same branch. Merging cannot bypass this.
5. **Business isolation:** job specifications, job titles and custom roles belong to one business (`business_id`). Core roles and vertical presets are a shared, read-only catalogue. A business can select permission keys from the registry, never invent unrestricted ones. Two businesses with the same title or role name are unrelated.
6. **Custom roles** select existing permission keys only (owner's rule 3, section 9).
7. **Changes and revocation:** any create, change or removal of a job specification invalidates existing sessions and tokens for that person, aligned with the signed staff-token model.
8. **Audit:** every job specification change and every exception records the acting owner (or staff identity) and the time.
9. **Enforcement** happens on the server. The UI only hides what the server would refuse.

## 7. Permission groups
Sales (create sales, build quotations, take payments, issue receipts, process returns); Inventory (view stock, receive goods, count stock, transfer, adjust and write off); Procurement (manage suppliers, create purchase orders, approve purchases, match invoices); Finance (view financial reports, reconcile accounts, post journals, manage tax and close periods); People (invite staff, assign roles, manage rosters and revoke access); Devices (register tills, bind terminals, reset authorised PINs and manage devices); Operations (manage bookings, dispatch, production, jobs, routes or projects); Compliance (manage licences, inspections, recalls, safety and statutory records); Reports (view branch, departmental, operational and consolidated reports); Settings (manage prices, promotions, integrations, business rules and subscriptions); Approvals (approve refunds, discounts, purchase orders, expenses and write-offs); Audit (view and export immutable audit evidence).

Every permission is granular. `inventory.read` does not imply `inventory.adjust`, and `finance.read` does not imply `finance.journal_write`.

## 8. Scope of authority
The same role can have different authority depending on where it is assigned:
1. Organisation: the entire corporate group, subject to assigned permissions
2. Legal entity: a particular registered company or subsidiary
3. Business: one business within the organisation
4. Regional: assigned counties, territories or regions
5. Branch / Site: a particular shop, depot, school, property, restaurant or construction site
6. Department: a particular department, such as finance, pharmacy, kitchen or warehouse
7. Terminal / Device: an assigned POS terminal, workstation or operational device

A regional manager does not automatically have authority over every branch. A cashier does not inherit another terminal's access because they work at the same branch.

## 9. Approval limits and financial controls
Thresholds are configurable in KES, with currency-aware equivalents for other markets. These are starting configuration values, not statutory limits.

| Role | Suggested approval authority |
|---|---|
| Cashier | No independent financial approval |
| Supervisor | Up to KSh 20,000 |
| Branch Manager | Up to KSh 200,000 |
| Operations Manager | Up to KSh 1,000,000 |
| Accountant | Up to KSh 50,000 |
| Owner / authorised director | Configurable, including unlimited |

A business can set lower limits, higher limits or different limits per transaction category.

Every approval records: who initiated it; who approved it; amount and currency; reason; the permission and limit used; date, time, branch and device; supporting evidence; and whether it was later reversed.

## 10. Professional credentials
Credentials are separate from role-based access control. A professional record holds: profession; registration or licence number; issuing authority; issue and expiry dates; verification status and evidence; permitted scope of practice; business and branch assignment; suspension or revocation status.

Other verticals use the same system for applicable engineers, electricians, surveyors, safety professionals and other regulated occupations. A job title never proves a qualification.

## 11. Implementation rules (from the owner's document)
1. **Role inheritance:** a branch supervisor inherits appropriate operational permissions from the reporting structure, never the owner's unrestricted financial authority.
2. **Multiple roles:** an employee may hold more than one role, if the resulting permissions pass conflict checks.
3. **Custom roles:** enterprise customers create roles by selecting existing permission keys, never unrestricted privileges.
4. **Temporary delegation:** temporary access has an expiry date, a defined scope and an audit trail.
5. **Immediate revocation:** offboarding and role changes invalidate existing sessions and tokens.
6. **Vertical-aware workspaces:** a pharmacy employee sees pharmacy workflows, a driver sees assigned transport workflows, a chef sees kitchen workflows. Permissions control the underlying actions, not only menu items.
7. **Size presets** suggest structure and never remove fundamental controls.
8. **Auditability:** every privileged action, role change, approval, credential change and sensitive export is attributable to a real authenticated staff identity.
9. **Tenant isolation:** organisation-level roles never grant access to another customer's data because the role has a similar name.
10. **Runtime enforcement:** the Worker and legacy Express gateways apply the same effective permissions.

## 12. Files this extends
`src/shared/orgRegistry/permissions.ts`, `src/shared/orgRegistry/verticals.ts`, `src/shared/orgRegistry/`, `docs/maze/ACCESS_PLAN.md`.

## 13. Open items for the owner
- **Size per role.** The owner's document does not say which roles each size includes for each vertical. Proposed: keep the core roles and section 4 combinations as the defaults, and let the owner choose per vertical.
- **Who may record a conflict exception.** Proposed: owner only.
- **Whether the owner may change a person's merged roles later** from one screen. Proposed: yes, with the same checks.
- **Whether a licensed permission needs a credential at every branch** or only at the branch where it is used. Proposed: the branch where it is used.
