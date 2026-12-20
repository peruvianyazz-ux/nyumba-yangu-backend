/**
 * Vertical role presets, transcribed from the owner's hierarchy document (docs/maze/ROLE_PRESETS_INPUT.md).
 *
 * Titles and duties are the owner's wording. Two things the owner's document does NOT give, and which
 * are therefore placeholders to confirm:
 *  - reportsTo: the reporting line. Managers and directors report to 'operations_manager'; other
 *    roles to 'supervisor' or 'branch_manager'. Used only for the hierarchy tree, grants nothing.
 *  - permissions: none. The owner's document says custom roles are built by selecting existing
 *    permission keys, so the owner assigns them. Until then each role has no authority (fails closed).
 *
 * Licence flags are set only where the owner's document says a professional licence, registration or
 * authorisation is required. Items marked "confirm" in the report need the owner's decision.
 *
 * This file has no imports so it can be used by the worker and the client.
 */

export interface VerticalRoleSpec {
  /** Globally unique: `<vertical prefix>.<slug>`. */
  id: string;
  title: string;
  reportsTo: 'operations_manager' | 'supervisor' | 'branch_manager';
  /** The owner's "What they can do" text, verbatim. */
  duties: string;
  /** Professional licence type required before the role grants anything (null = none). */
  licence: string | null;
  /** Permission keys assigned by the owner. Empty until the owner selects them. */
  permissions: readonly string[];
}

type Row = [slug: string, title: string, reportsTo: VerticalRoleSpec['reportsTo'], duties: string, licence?: string];

const OPS = 'operations_manager' as const;
const SUP = 'supervisor' as const;
const BRANCH = 'branch_manager' as const;

const ROWS: Record<string, Row[]> = {
  shop: [
    ['retail_manager', 'Retail / Store Manager', OPS, 'Manage store performance, staffing, promotions and operational targets'],
    ['department_manager', 'Department Manager', OPS, 'Manage assigned departments, product ranges, shelf availability and departmental sales'],
    ['merchandiser', 'Merchandiser', SUP, 'Manage product presentation, shelf placement, product information and merchandising tasks'],
    ['receiving_clerk', 'Receiving Clerk', SUP, 'Record deliveries and goods-received notes; cannot approve their own purchase orders'],
    ['loss_prevention', 'Loss Prevention Officer', BRANCH, 'Investigate shrinkage, discrepancies, suspicious transactions and incidents; read-only access to relevant evidence'],
    ['price_controller', 'Price Controller', OPS, 'Maintain approved product prices, price lists and promotions within delegated limits'],
  ],
  srv: [
    ['service_manager', 'Service Manager', OPS, 'Manage service delivery, capacity, staff and performance'],
    ['receptionist', 'Receptionist / Booking Officer', SUP, 'Manage appointments, customer records, bookings and check-ins'],
    ['service_professional', 'Service Professional', SUP, 'Deliver services, update service progress and record work performed'],
    ['senior_technician', 'Senior Stylist / Senior Technician', SUP, 'Perform specialist services, supervise junior professionals and verify completed work'],
    ['workshop_technician', 'Workshop / Repair Technician', SUP, 'Record diagnostics, parts used, repair progress and job completion'],
    ['commission_coordinator', 'Commission / Service Coordinator', OPS, 'Review service commissions and staff performance; no unrestricted payroll or ledger access'],
  ],
  trn: [
    ['fleet_manager', 'Fleet Manager', OPS, 'Manage vehicles, fleet performance, maintenance and utilisation'],
    ['route_manager', 'Route / Network Manager', OPS, 'Configure routes, stages, schedules and approved fares'],
    ['dispatcher', 'Dispatcher', SUP, 'Assign vehicles and drivers, manage departures and track trips'],
    ['stage_supervisor', 'Stage Supervisor', SUP, 'Oversee boarding, stage operations and ticketing exceptions'],
    ['driver', 'Driver', SUP, 'View assigned vehicle, trip, route and dispatch instructions; submit trip reports'],
    ['conductor', 'Conductor / Crew Member', SUP, 'Validate passenger tickets, record fares and submit trip collections where authorised'],
    ['cargo_officer', 'Parcel / Cargo Officer', SUP, 'Register parcels, issue consignment records and track delivery'],
    ['fleet_mechanic', 'Fleet Mechanic', SUP, 'Record inspections, repairs, parts and vehicle maintenance'],
  ],
  food: [
    ['restaurant_manager', 'Restaurant Manager', OPS, 'Manage service, staffing, menus, reservations and restaurant performance'],
    ['head_chef', 'Head Chef / Kitchen Manager', OPS, 'Manage kitchen operations, recipes, production and food preparation standards'],
    ['sous_chef', 'Sous Chef', SUP, 'Supervise kitchen sections and approve assigned preparation workflows'],
    ['cook', 'Cook / Kitchen Staff', SUP, 'View recipes and production tickets, record preparation and completion'],
    ['waiter', 'Waiter / Service Attendant', SUP, 'Manage assigned tables, orders and customer requests'],
    ['barista', 'Barista / Beverage Specialist', SUP, 'Manage beverage orders and preparation'],
    ['food_safety', 'Food Safety / Quality Officer', BRANCH, 'Record hygiene checks, temperatures, inspections and non-conformances'],
    ['kitchen_storekeeper', 'Kitchen Storekeeper', SUP, 'Receive ingredients, manage stock and track wastage'],
  ],
  gro: [
    ['produce_manager', 'Fresh Produce Manager', OPS, 'Manage produce categories, freshness, pricing and stock rotation'],
    ['butchery_manager', 'Butchery Manager / Butcher', SUP, 'Manage meat inventory, cuts, weights, preparation and wastage'],
    ['bakery_manager', 'Bakery Manager / Baker', SUP, 'Manage recipes, production batches, ingredient consumption and output'],
    ['deli_supervisor', 'Deli / Prepared Foods Supervisor', SUP, 'Manage prepared-food production, stock and shelf-life'],
    ['cold_chain', 'Cold-chain Controller', BRANCH, 'Monitor cold storage, temperatures and spoilage incidents'],
    ['expiry_controller', 'Expiry / Freshness Controller', BRANCH, 'Track expiry, shelf-life, FEFO rotation and write-off requests'],
  ],
  bld: [
    ['project_director', 'Project Director', OPS, 'Oversee project portfolios, budgets, contracts and milestones'],
    ['project_manager', 'Project Manager', OPS, 'Manage project execution, labour, budgets, timelines and deliverables'],
    ['site_manager', 'Site Manager', OPS, 'Control site activity, workers, materials and daily site reporting'],
    ['site_foreman', 'Site Foreman', SUP, 'Assign tasks, supervise crews and report progress'],
    ['quantity_surveyor', 'Quantity Surveyor / Cost Controller', OPS, 'Manage bills of quantities, valuations, variations and cost reports'],
    ['site_engineer', 'Site Engineer', SUP, 'Record technical inspections, drawings, measurements and work verification'],
    ['hse_officer', 'HSE / Safety Officer', OPS, 'Conduct safety inspections, incident reporting and compliance checks'],
    ['materials_controller', 'Materials Controller', SUP, 'Receive and issue construction materials, track site consumption and transfers'],
    ['plant_officer', 'Plant / Equipment Officer', SUP, 'Manage machinery, equipment allocation, service records and utilisation'],
  ],
  tech: [
    ['dept_manager', 'Electronics Department Manager', OPS, 'Manage categories, product performance and sales targets'],
    ['technical_sales', 'Technical Sales Consultant', SUP, 'Advise customers on specifications, compatibility and product selection'],
    ['serial_controller', 'Serial / IMEI Controller', SUP, 'Track unique device identifiers, serial numbers and stock custody'],
    ['warranty_officer', 'Warranty / Returns Officer', BRANCH, 'Manage warranty claims, returns, exchanges and supplier RMA records'],
    ['repair_technician', 'Repair Technician', SUP, 'Diagnose devices, record repairs, parts and test results'],
    ['installation_technician', 'Installation Technician', SUP, 'Record installation assignments, completion and customer sign-off'],
  ],
  cls: [
    ['dept_manager', 'Apparel / Footwear Department Manager', OPS, 'Manage categories, sales, stock and departmental performance'],
    ['size_controller', 'Size & Variant Controller', SUP, 'Manage size, colour, style and variant availability'],
    ['fitting_assistant', 'Fitting / Customer Assistant', SUP, 'Assist customers, manage fitting-room workflows and product requests'],
    ['alterations_specialist', 'Alterations Specialist', SUP, 'Record alterations, measurements and completion'],
    ['returns_officer', 'Returns / Exchange Officer', BRANCH, 'Process authorised exchanges and returns with a traceable reason'],
    ['stockroom_assistant', 'Stockroom Assistant', SUP, 'Manage size-based stock counts, replenishment and transfers'],
  ],
  fsh: [
    ['creative_director', 'Creative / Design Director', OPS, 'Approve collections, designs and brand direction'],
    ['fashion_designer', 'Fashion Designer', SUP, 'Create designs, collection records and product specifications'],
    ['pattern_maker', 'Pattern Maker', SUP, 'Maintain patterns, measurements and production specifications'],
    ['tailor', 'Tailor / Garment Technician', SUP, 'Record production stages, alterations and completed garments'],
    ['stylist', 'Stylist / Personal Shopper', SUP, 'Manage client styling requests, selections and appointments'],
    ['collection_merchandiser', 'Collection / Brand Merchandiser', SUP, 'Manage seasonal collections, launches and assortment plans'],
    ['production_manager', 'Production Manager', OPS, 'Schedule garment production, material use, quality checks and delivery'],
  ],
  fur: [
    ['dept_manager', 'Furniture Department Manager', OPS, 'Manage furniture categories, pricing and sales'],
    ['workshop_manager', 'Workshop / Production Manager', OPS, 'Schedule production, materials and workshop capacity'],
    ['carpenter', 'Carpenter / Fabricator', SUP, 'Record assigned work, material consumption and job completion'],
    ['upholstery_specialist', 'Upholstery Specialist', SUP, 'Manage upholstery work, fabric usage and finishing'],
    ['quality_inspector', 'Quality Inspector', BRANCH, 'Verify product dimensions, finishing, defects and acceptance'],
    ['delivery_coordinator', 'Delivery / Installation Coordinator', SUP, 'Schedule deliveries, assign teams and record customer sign-off'],
  ],
  home: [
    ['decor_manager', 'Home Décor Manager', OPS, 'Manage product ranges, merchandising and sales'],
    ['interior_consultant', 'Interior Consultant', SUP, 'Prepare customer selections, product recommendations and quotations'],
    ['visual_merchandiser', 'Visual Merchandiser', SUP, 'Manage displays, product placement and showroom presentation'],
    ['category_buyer', 'Category Buyer', BRANCH, 'Source and maintain assigned product categories'],
    ['fitting_specialist', 'Installation / Fitting Specialist', SUP, 'Manage assigned fitting and installation work'],
    ['fragile_goods_controller', 'Stock & Fragile Goods Controller', SUP, 'Manage stock custody, fragile-item handling and damage reports'],
  ],
  ktc: [
    ['dept_manager', 'Kitchenware Department Manager', OPS, 'Manage cookware, utensils, appliances and department performance'],
    ['appliance_specialist', 'Appliance Specialist', SUP, 'Advise on specifications, compatibility and product operation'],
    ['equipment_technician', 'Kitchen Equipment Technician', SUP, 'Diagnose and service equipment where the business offers repairs'],
    ['demo_specialist', 'Demonstration / Training Specialist', SUP, 'Manage demonstrations, product training and customer instructions'],
    ['warranty_coordinator', 'Warranty & Service Coordinator', BRANCH, 'Track service claims, supplier returns and repair status'],
    ['parts_controller', 'Stock / Parts Controller', SUP, 'Track equipment, accessories, spare parts and serialised stock'],
  ],
  sch: [
    ['head_teacher', 'Head Teacher / Principal', OPS, 'Manage institutional operations, staff and academic oversight'],
    ['deputy_head', 'Deputy Head / Academic Coordinator', OPS, 'Coordinate academic departments and schedules'],
    ['registrar', 'Registrar / Admissions Officer', BRANCH, 'Manage student admission, enrolment and records'],
    ['bursar', 'Bursar / Finance Officer', BRANCH, 'Manage fee billing, receipts, balances and financial reporting'],
    ['teacher', 'Teacher / Instructor', SUP, 'Manage assigned classes, attendance, assessments and learning records'],
    ['librarian', 'Librarian', SUP, 'Manage library assets, lending and returns'],
    ['stores_officer', 'Procurement / Stores Officer', SUP, 'Manage school supplies, textbooks, uniforms and stock'],
    ['transport_coordinator', 'Transport Coordinator', OPS, 'Manage school transport, routes and assigned vehicles'],
  ],
  evt: [
    ['events_director', 'Events Director', OPS, 'Oversee event portfolios, budgets, contracts and client relationships'],
    ['event_planner', 'Event Planner / Coordinator', OPS, 'Manage event plans, schedules, suppliers and deliverables'],
    ['venue_manager', 'Venue Manager', OPS, 'Manage venue availability, bookings, capacity and site operations'],
    ['production_manager', 'Production / Technical Manager', OPS, 'Coordinate sound, lighting, staging and technical equipment'],
    ['decor_lead', 'Decor / Design Lead', SUP, 'Manage décor concepts, materials and installation plans'],
    ['catering_coordinator', 'Catering Coordinator', SUP, 'Coordinate menus, catering quantities and service schedules'],
    ['logistics_officer', 'Logistics Officer', SUP, 'Manage equipment, transport, deliveries and setup'],
    ['event_crew', 'Event Crew', SUP, 'View assigned tasks, schedules and completion requirements'],
  ],
  util: [
    ['equipment_manager', 'Equipment / Tools Manager', OPS, 'Manage equipment categories, rentals or sales and utilisation'],
    ['tool_custodian', 'Tool Custodian', SUP, 'Issue, return and track tools assigned to staff or customers'],
    ['maintenance_technician', 'Maintenance Technician', SUP, 'Record servicing, repairs and inspection results'],
    ['calibration_officer', 'Calibration / Inspection Officer', BRANCH, 'Maintain calibration and inspection records where applicable'],
    ['rental_coordinator', 'Rental Coordinator', SUP, 'Manage reservations, deposits, check-outs, returns and damage records'],
    ['safety_officer', 'Safety / Compliance Officer', BRANCH, 'Track inspections, safety records and non-conformances'],
  ],
  re: [
    ['property_director', 'Property Director', OPS, 'Manage property portfolios, strategy and owner relationships'],
    ['property_manager', 'Property Manager', OPS, 'Manage assigned properties, tenants, occupancy and operating performance'],
    ['lettings_agent', 'Lettings / Leasing Agent', SUP, 'Manage enquiries, viewings, applications and lease negotiations'],
    ['sales_agent', 'Sales Agent', SUP, 'Manage property leads, viewings, offers and sales pipelines'],
    ['tenant_relations', 'Tenant Relations Officer', SUP, 'Handle tenant requests, complaints and communications'],
    ['rent_collections', 'Rent / Collections Officer', BRANCH, 'Track rent invoices, payments, arrears and collection follow-ups'],
    ['facilities_manager', 'Facilities Manager', OPS, 'Manage building operations, contractors and maintenance'],
    ['maintenance_technician', 'Maintenance Technician', SUP, 'Receive work orders and record repairs'],
    ['valuer', 'Valuer / Surveyor', BRANCH, 'Maintain valuation, inspection and property measurement records, subject to professional requirements'],
    ['development_manager', 'Development / Project Manager', OPS, 'Manage development projects, milestones, budgets and handover'],
  ],
  isp: [
    ['network_ops_manager', 'ISP / Network Operations Manager', OPS, 'Manage network performance, service availability and operational targets'],
    ['network_engineer', 'Network Engineer', SUP, 'Configure and maintain authorised network infrastructure'],
    ['noc_operator', 'NOC Engineer / Operator', SUP, 'Monitor network status, outages, incidents and escalations'],
    ['field_technician', 'Field Technician', SUP, 'Manage assigned installations, fault repairs and customer-premises equipment'],
    ['provisioning_officer', 'Subscriber Provisioning Officer', BRANCH, 'Activate, suspend and modify authorised subscriber services'],
    ['support_agent', 'Customer Support Agent', SUP, 'Manage support tickets, connectivity complaints and follow-ups'],
    ['billing_officer', 'Billing / Collections Officer', BRANCH, 'Manage subscriber invoices, payments and arrears'],
    ['tower_officer', 'Tower / Infrastructure Officer', SUP, 'Maintain site, tower, equipment and maintenance records'],
    ['network_security_officer', 'Network Security Officer', OPS, 'Review authorised security events and network access controls'],
  ],
  nrg: [
    ['energy_ops_manager', 'Energy Operations Manager', OPS, 'Manage energy operations, installations and service performance'],
    ['electrical_engineer', 'Electrical Engineer', OPS, 'Manage technical designs, inspections and engineering approvals within their authority'],
    ['licensed_electrician', 'Licensed Electrician', SUP, 'Perform authorised electrical work and record certifications where required', 'electrical_certification'],
    ['solar_technician', 'Solar PV Technician', SUP, 'Manage solar installations, testing and maintenance within applicable certification limits'],
    ['metering_officer', 'Metering Officer', SUP, 'Record meter installations, readings, replacements and inspection results'],
    ['plant_operator', 'Plant / Energy Operator', SUP, 'Monitor assigned generation or distribution operations'],
    ['energy_safety_officer', 'Safety / Environmental Officer', BRANCH, 'Manage safety inspections, incidents and environmental records'],
    ['fuel_controller', 'Fuel / Energy Stock Controller', SUP, 'Track fuel, energy products, stock movements and losses'],
    ['energy_billing_officer', 'Billing / Collections Officer', BRANCH, 'Manage customer billing, usage records and collections'],
  ],
  whs: [
    ['distribution_director', 'Distribution Director', OPS, 'Manage the distribution network, territories and commercial performance'],
    ['warehouse_manager', 'Warehouse Manager', OPS, 'Manage warehouse operations, staffing and inventory controls'],
    ['receiving_officer', 'Receiving Officer', SUP, 'Record inbound stock and goods-received notes'],
    ['picking_supervisor', 'Picking / Packing Supervisor', SUP, 'Allocate orders, supervise picking and verify dispatch'],
    ['route_sales_rep', 'Route Sales Representative', SUP, 'Manage assigned customer accounts, orders and territory activity'],
    ['credit_controller', 'Credit Controller', BRANCH, 'Manage customer credit limits, balances and collection follow-ups'],
    ['logistics_manager', 'Logistics / Fleet Manager', OPS, 'Manage vehicles, drivers, delivery schedules and transport costs'],
    ['returns_claims_officer', 'Returns / Claims Officer', BRANCH, 'Manage damaged goods, shortages, customer returns and supplier claims'],
    ['depot_manager', 'Depot / Branch Manager', OPS, 'Manage a specific distribution centre or depot'],
  ],
  agv: [
    ['agrovet_manager', 'Agrovet Manager', OPS, 'Manage store operations, inventory, staffing and regulatory records'],
    ['licensed_dispenser', 'Licensed Agrovet Dispenser', BRANCH, 'Dispense only products permitted by their professional authorisation and applicable law', 'agrovet_authorisation'],
    ['veterinary_professional', 'Veterinary Professional', BRANCH, 'Perform authorised animal-health services and professional assessments', 'veterinary_authorisation'],
    ['agronomist', 'Agronomist', BRANCH, 'Provide agricultural and crop-related advisory services within professional scope'],
    ['farm_operations_manager', 'Farm Operations Manager', OPS, 'Manage farm activities, inputs, labour and production records'],
    ['farm_supervisor', 'Farm Supervisor', SUP, 'Coordinate field work, workers, schedules and inputs'],
    ['seeds_fertiliser_specialist', 'Seeds / Fertiliser Specialist', SUP, 'Manage product records, batch information and customer guidance within competence'],
    ['batch_expiry_controller', 'Batch / Expiry Controller', BRANCH, 'Manage batch traceability, expiry, storage and recalls'],
    ['animal_feed_specialist', 'Animal Feed Specialist', SUP, 'Manage feed products, formulations and stock records'],
  ],
  rx: [
    ['superintendent_pharmacist', 'Superintendent Pharmacist', OPS, 'Exercise professional oversight, regulatory responsibility and pharmacy practice supervision', 'pharmacist_registration'],
    ['pharmacist', 'Pharmacist', BRANCH, 'Perform authorised dispensing, prescription review and professional counselling', 'pharmacist_registration'],
    ['pharmaceutical_technologist', 'Pharmaceutical Technologist', SUP, 'Perform only duties permitted by their registration and applicable scope', 'pharmaceutical_technologist_registration'],
    ['pharmacy_manager', 'Pharmacy Manager', OPS, 'Manage commercial and operational activities; professional duties remain restricted to qualified staff'],
    ['dispensary_assistant', 'Dispensary Assistant', SUP, 'Support authorised dispensary workflows without independently exercising restricted dispensing authority'],
    ['prescription_claims_officer', 'Prescription / Claims Officer', BRANCH, 'Manage authorised prescription records and insurance claims'],
    ['pharmacy_inventory_controller', 'Pharmacy Inventory Controller', BRANCH, 'Manage batches, expiry, FEFO, recalls and controlled inventory records'],
    ['cold_chain_officer', 'Cold-chain Officer', SUP, 'Record storage temperatures and cold-chain exceptions'],
    ['pharmacy_cashier', 'Cashier', SUP, 'Handle payment and receipts without dispensing authority'],
  ],
};

/** Vertical id (as in BUSINESS_VERTICALS) to the prefix used in role ids. */
export const VERTICAL_ROLE_PREFIX: Readonly<Record<string, string>> = {
  'Shopping': 'shop',
  'Services': 'srv',
  'Travelling & Transport': 'trn',
  'Food': 'food',
  'Groceries': 'gro',
  'Building & Construction': 'bld',
  'Electronics': 'tech',
  'Clothes & Shoes': 'cls',
  'Fashion': 'fsh',
  'Furniture': 'fur',
  'Home Accessories': 'home',
  'Kitchen': 'ktc',
  'School': 'sch',
  'Events & Planners': 'evt',
  'Utilities & Tools': 'util',
  'Real Estate': 're',
  'ISPs': 'isp',
  'Energy': 'nrg',
  'Wholesalers & Distributors': 'whs',
  'Agrovet & Farm': 'agv',
  'Pharmacy & Chemists': 'rx',
};

function toSpec(prefix: string, row: Row): VerticalRoleSpec {
  const [slug, title, reportsTo, duties, licence] = row;
  return { id: `${prefix}.${slug}`, title, reportsTo, duties, licence: licence ?? null, permissions: [] };
}

/** Role specs for a vertical id; empty for an unknown id. */
export function verticalRoleSpecs(verticalId: string): VerticalRoleSpec[] {
  const prefix = VERTICAL_ROLE_PREFIX[verticalId];
  if (!prefix) return [];
  return (ROWS[prefix] || []).map((row) => toSpec(prefix, row));
}

/** All vertical role specs, in vertical order. */
export const VERTICAL_ROLES: readonly VerticalRoleSpec[] = Object.keys(VERTICAL_ROLE_PREFIX).flatMap((v) => verticalRoleSpecs(v));

/** Licence type a vertical role needs ('none' when not a vertical role or no licence is needed). */
export function verticalRoleQualification(roleId: string): string {
  const role = VERTICAL_ROLES.find((r) => r.id === roleId);
  return role?.licence ?? 'none';
}
