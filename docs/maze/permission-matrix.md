# Permission matrix (generated)

Generated from `src/shared/orgRegistry`. Do not edit by hand: run the test with `UPDATE_ORG_REGISTRY_DOCS=1`.

Planned keys are not enforced by any route yet. This is a design record, not current behaviour.

## Core roles by permission

| Permission | Area | Enforced | owner | it_admin | accountant | procurement | stock_controller | operations_manager | branch_manager | supervisor | cashier | sales_attendant | auditor | customer_service |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sales.create | sell | yes | x |  |  |  |  |  |  |  | x |  |  |  |
| sales.read | sell | yes | x |  | x |  |  |  | x |  | x | x | x | x |
| sales.void | sell | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| sales.discount | sell | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| shifts.manage | sell | yes | x |  |  |  |  |  | x | x | x |  |  |  |
| purchases.create | purchase | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| purchases.approve | approvals | yes | x |  |  |  |  | x |  |  |  |  |  |  |
| inventory.adjust | stock | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| ledger.post | finance | yes | x |  | x |  |  |  |  |  |  |  |  |  |
| reports.view | reports | yes | x |  | x |  |  | x | x |  |  |  | x |  |
| staff.manage | people | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| branches.manage | settings | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| sync.read | devices | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| sync.write | devices | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| devices.read | devices | yes | x | x |  |  |  |  |  |  |  |  |  |  |
| devices.register | devices | yes | x | x |  |  |  |  |  |  |  |  |  |  |
| devices.revoke | devices | yes | x | x |  |  |  |  |  |  |  |  |  |  |
| sync.diagnostics | devices | yes | x | x |  |  |  |  |  |  |  |  |  |  |
| security.monitor | audit | yes | x | x |  |  |  |  |  |  |  |  |  |  |
| integrations.health | settings | yes | x | x |  |  |  |  |  |  |  |  |  |  |
| migration.read | settings | yes |  |  |  |  |  |  |  |  |  |  |  |  |
| migration.write | settings | yes |  |  |  |  |  |  |  |  |  |  |  |  |
| admin.catalog | settings | yes |  |  |  |  |  |  |  |  |  |  |  |  |
| sell.price_override | sell | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| sell.return | sell | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| sell.no_sale | sell | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| sell.hold_cart | sell | planned | x |  |  |  |  |  |  |  | x | x |  |  |
| sell.build_quote | sell | planned | x |  |  |  |  |  |  |  |  | x |  |  |
| sell.take_payment | sell | planned |  |  |  |  |  |  |  |  | x |  |  |  |
| pharmacy.dispense | sell | planned |  |  |  |  |  |  |  |  |  |  |  |  |
| till.open_close | sell | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| till.blind_close | sell | planned |  |  |  |  |  |  |  |  | x |  |  |  |
| till.cash_drop | sell | planned | x |  |  |  |  |  |  |  | x |  |  |  |
| till.variance_view | finance | yes | x |  | x |  |  |  |  |  |  |  |  |  |
| group.consolidation_manage | settings | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| stock.receive_goods | stock | planned |  |  |  |  | x |  |  |  |  |  |  |  |
| stock.count_blind | stock | planned |  |  |  |  | x |  |  |  |  |  |  |  |
| stock.transfer | stock | planned | x |  |  |  | x |  |  |  |  |  |  |  |
| stock.writeoff_request | stock | planned |  |  |  |  | x |  |  |  |  |  |  |  |
| stock.writeoff_approve | approvals | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| stock.cost_view | stock | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| purchase.po_create | purchase | planned |  |  |  | x |  |  |  |  |  |  |  |  |
| purchase.supplier_pay | purchase | planned |  |  |  |  |  |  |  |  |  |  |  |  |
| purchase.invoice_match | purchase | planned |  |  |  |  |  |  |  |  |  |  |  |  |
| finance.margin_view | finance | planned | x |  | x |  |  |  |  |  |  |  |  |  |
| finance.journal_write | finance | planned | x |  | x |  |  |  |  |  |  |  |  |  |
| finance.reconcile | finance | planned | x |  | x |  |  |  |  |  |  |  |  |  |
| finance.tax_config | finance | planned | x |  | x |  |  |  |  |  |  |  |  |  |
| finance.period_close | finance | planned | x |  | x |  |  |  |  |  |  |  |  |  |
| finance.capex_approve | approvals | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| people.roster | people | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| people.credential_reset | people | planned |  | x |  |  |  |  |  |  |  |  |  |  |
| devices.terminal_register | devices | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| devices.pin_reset | devices | planned |  |  |  |  |  |  |  |  |  |  |  |  |
| settings.api_credentials | settings | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| settings.price_master | settings | planned | x |  |  |  |  | x |  |  |  |  |  |  |
| settings.promotions | settings | planned | x |  |  |  |  | x |  |  |  |  |  |  |
| settings.backup_export | settings | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| settings.subscription | settings | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| settings.role_assign | settings | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| approvals.authorize | approvals | planned | x |  |  |  |  |  | x | x |  |  |  |  |
| people.add_employee | people | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| people.add_contractor | people | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| people.assign_roles | people | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| people.terminate | people | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| contracts.manage | people | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| payables.settle | finance | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| customers.manage | sell | planned |  |  |  |  |  |  |  |  |  |  |  | x |
| agrovet.dispense | sell | planned |  |  |  |  |  |  |  |  |  |  |  |  |
| vet.service | sell | planned |  |  |  |  |  |  |  |  |  |  |  |  |
| compliance.certify | audit | planned |  |  |  |  |  |  |  |  |  |  |  |  |
| scope.manage | people | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| audit.view | audit | planned | x |  |  |  |  |  |  |  |  |  | x |  |
| audit.export | audit | planned | x |  |  |  |  |  |  |  |  |  | x |  |

## Roles

| Role | Parent | Scope | Auth | Approval limit (KES minor) | Restrictions |
|---|---|---|---|---|---|
| owner | - | business | password_plus_step_up | unlimited | no platform administration; cannot bypass audit, separation-of-duty or licensing controls |
| it_admin | owner | business | password_plus_step_up | - | technical provisioning, device registration, staff session revocation, sync queue diagnostics, security monitoring and integration configuration readiness only; no broad sync reads or writes; no finance or employment/role administration |
| accountant | owner | business | password_plus_step_up | 5000000 | journal entries only; supplier payment is payables.settle and is not granted by default; cannot operate a till; cannot approve own transactions |
| procurement | operations_manager | business | password | - | cannot receive goods; cannot pay suppliers; cannot match own invoices; cannot approve own purchase orders |
| stock_controller | branch_manager | branch | password | - | no cost prices; cannot approve own write-offs; blind counts only |
| operations_manager | owner | business | password_plus_step_up | 100000000 | no unrestricted discounts until caps are enforced; cannot change tax configuration; cannot manage API credentials; cannot change closed periods |
| branch_manager | operations_manager | branch | password | 20000000 | own branch only; no unrestricted voids until independent authorisation is enforced; cannot add, activate, assign or terminate employees (request only) |
| supervisor | branch_manager | branch | password | 2000000 | approvals are per action (void, return, discount within cap), scoped to branch and terminal, and limited to 20,000 per action; cannot approve own transactions; cannot see expected cash before a blind close |
| cashier | supervisor | terminal | password | - | checkout workspace only; no voids, discounts or reports; no receipt deletion after payment |
| sales_attendant | supervisor | branch | password | - | cannot accept payment; cannot open a cash drawer; cannot issue final tax receipts |
| auditor | owner | business | password_plus_step_up | - | read only; no writes of any kind |
| customer_service | branch_manager | branch | password | - | contact details and order history only; no payment credentials; no cost prices; no payables or ledger |

## Separation-of-duty pairs

| A | B | Why |
|---|---|---|
| purchase.po_create | stock.receive_goods | Creating a PO and receiving the goods enables phantom purchases. |
| purchase.po_create | purchase.supplier_pay | Ordering and paying the same supplier. |
| purchase.po_create | purchase.invoice_match | Three-way match must be done by a third person. |
| stock.receive_goods | purchase.invoice_match | Three-way match must be done by a third person. |
| stock.writeoff_request | stock.writeoff_approve | Nobody approves their own write-off. |
| sell.take_payment | finance.reconcile | Cash handling and reconciliation must be separate. |
| sell.take_payment | finance.journal_write | Operating a till and writing journals. |
| till.blind_close | till.variance_view | The cashier must not see the expected total before the blind close. |
| devices.pin_reset | finance.capex_approve | Credential reset and financial approval. |
| people.credential_reset | finance.capex_approve | Credential reset and financial approval. |
| devices.pin_reset | finance.journal_write | Credential reset and ledger write access. |
| pharmacy.dispense | sell.take_payment | Dispensing authority and cashier duties stay separate. |
| stock.count_blind | stock.cost_view | Counters must not see valuation or expected quantities of what they count. |

## Business sizes

| Size | Default roles | Allowed merges |
|---|---|---|
| essential | owner, cashier | owner+accountant, owner+operations_manager, cashier+sales_attendant |
| professional | owner, accountant, branch_manager, supervisor, cashier, sales_attendant, stock_controller | branch_manager+supervisor, supervisor+sales_attendant, procurement+operations_manager, customer_service+sales_attendant |
| enterprise | owner, it_admin, accountant, procurement, stock_controller, operations_manager, branch_manager, supervisor, cashier, sales_attendant, auditor, customer_service | customer_service+sales_attendant |

## Verticals

Extra roles are empty until the owner supplies that vertical role list (docs/maze/ROLE_PRESETS_INPUT.md).

| Vertical | Status | Extra roles | Licensed roles |
|---|---|---|---|
| Shopping | customised | shop.retail_manager, shop.department_manager, shop.merchandiser, shop.receiving_clerk, shop.loss_prevention, shop.price_controller | - |
| Services | customised | srv.service_manager, srv.receptionist, srv.service_professional, srv.senior_technician, srv.workshop_technician, srv.commission_coordinator | - |
| Travelling & Transport | customised | trn.fleet_manager, trn.route_manager, trn.dispatcher, trn.stage_supervisor, trn.driver, trn.conductor, trn.cargo_officer, trn.fleet_mechanic | - |
| Food | customised | food.restaurant_manager, food.head_chef, food.sous_chef, food.cook, food.waiter, food.barista, food.food_safety, food.kitchen_storekeeper | - |
| Groceries | customised | gro.produce_manager, gro.butchery_manager, gro.bakery_manager, gro.deli_supervisor, gro.cold_chain, gro.expiry_controller | - |
| Building & Construction | customised | bld.project_director, bld.project_manager, bld.site_manager, bld.site_foreman, bld.quantity_surveyor, bld.site_engineer, bld.hse_officer, bld.materials_controller, bld.plant_officer | - |
| Electronics | customised | tech.dept_manager, tech.technical_sales, tech.serial_controller, tech.warranty_officer, tech.repair_technician, tech.installation_technician | - |
| Clothes & Shoes | customised | cls.dept_manager, cls.size_controller, cls.fitting_assistant, cls.alterations_specialist, cls.returns_officer, cls.stockroom_assistant | - |
| Fashion | customised | fsh.creative_director, fsh.fashion_designer, fsh.pattern_maker, fsh.tailor, fsh.stylist, fsh.collection_merchandiser, fsh.production_manager | - |
| Furniture | customised | fur.dept_manager, fur.workshop_manager, fur.carpenter, fur.upholstery_specialist, fur.quality_inspector, fur.delivery_coordinator | - |
| Home Accessories | customised | home.decor_manager, home.interior_consultant, home.visual_merchandiser, home.category_buyer, home.fitting_specialist, home.fragile_goods_controller | - |
| Kitchen | customised | ktc.dept_manager, ktc.appliance_specialist, ktc.equipment_technician, ktc.demo_specialist, ktc.warranty_coordinator, ktc.parts_controller | - |
| School | customised | sch.head_teacher, sch.deputy_head, sch.registrar, sch.bursar, sch.teacher, sch.librarian, sch.stores_officer, sch.transport_coordinator | - |
| Events & Planners | customised | evt.events_director, evt.event_planner, evt.venue_manager, evt.production_manager, evt.decor_lead, evt.catering_coordinator, evt.logistics_officer, evt.event_crew | - |
| Utilities & Tools | customised | util.equipment_manager, util.tool_custodian, util.maintenance_technician, util.calibration_officer, util.rental_coordinator, util.safety_officer | - |
| Real Estate | customised | re.property_director, re.property_manager, re.lettings_agent, re.sales_agent, re.tenant_relations, re.rent_collections, re.facilities_manager, re.maintenance_technician, re.valuer, re.development_manager | - |
| ISPs | customised | isp.network_ops_manager, isp.network_engineer, isp.noc_operator, isp.field_technician, isp.provisioning_officer, isp.support_agent, isp.billing_officer, isp.tower_officer, isp.network_security_officer | - |
| Energy | customised | nrg.energy_ops_manager, nrg.electrical_engineer, nrg.licensed_electrician, nrg.solar_technician, nrg.metering_officer, nrg.plant_operator, nrg.energy_safety_officer, nrg.fuel_controller, nrg.energy_billing_officer | nrg.licensed_electrician (electrical_certification) |
| Wholesalers & Distributors | customised | whs.distribution_director, whs.warehouse_manager, whs.receiving_officer, whs.picking_supervisor, whs.route_sales_rep, whs.credit_controller, whs.logistics_manager, whs.returns_claims_officer, whs.depot_manager | - |
| Agrovet & Farm | customised | agv.agrovet_manager, agv.licensed_dispenser, agv.veterinary_professional, agv.agronomist, agv.farm_operations_manager, agv.farm_supervisor, agv.seeds_fertiliser_specialist, agv.batch_expiry_controller, agv.animal_feed_specialist | agv.licensed_dispenser (agrovet_authorisation), agv.veterinary_professional (veterinary_authorisation) |
| Pharmacy & Chemists | customised | rx.superintendent_pharmacist, rx.pharmacist, rx.pharmaceutical_technologist, rx.pharmacy_manager, rx.dispensary_assistant, rx.prescription_claims_officer, rx.pharmacy_inventory_controller, rx.cold_chain_officer, rx.pharmacy_cashier | rx.superintendent_pharmacist (pharmacist_registration), rx.pharmacist (pharmacist_registration), rx.pharmaceutical_technologist (pharmaceutical_technologist_registration) |
