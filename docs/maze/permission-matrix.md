# Permission matrix (generated)

Generated from `src/shared/orgRegistry`. Do not edit by hand: run the test with `UPDATE_ORG_REGISTRY_DOCS=1`.

Planned keys are not enforced by any route yet. This is a design record, not current behaviour.

## Core roles by permission

| Permission | Area | Enforced | owner | it_admin | accountant | procurement | stock_controller | operations_manager | branch_manager | supervisor | cashier | sales_attendant | auditor | customer_service |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sales.create | sell | yes | x |  |  |  |  | x | x |  | x |  |  |  |
| sales.read | sell | yes | x |  | x | x | x | x | x | x | x | x | x | x |
| sales.void | sell | yes | x |  |  |  |  | x | x | x |  |  |  |  |
| sales.discount | sell | yes | x |  |  |  |  | x | x | x |  |  |  |  |
| shifts.manage | sell | yes | x |  |  |  |  | x | x | x | x |  |  |  |
| purchases.create | purchase | yes | x |  |  | x |  |  |  |  |  |  |  |  |
| purchases.approve | approvals | yes | x |  | x |  |  | x |  |  |  |  |  |  |
| inventory.adjust | stock | yes | x |  |  |  | x | x | x |  |  |  |  |  |
| ledger.post | finance | yes | x |  | x |  |  |  |  |  |  |  |  |  |
| reports.view | reports | yes | x |  | x | x |  | x | x |  |  |  | x |  |
| staff.manage | people | yes | x | x |  |  |  | x |  |  |  |  |  |  |
| branches.manage | settings | yes | x |  |  |  |  | x |  |  |  |  |  |  |
| sync.read | devices | yes | x | x | x | x | x | x | x | x | x | x | x | x |
| sync.write | devices | yes | x | x |  |  | x | x | x | x | x |  |  |  |
| migration.read | settings | yes | x |  | x |  |  | x |  |  |  |  | x |  |
| migration.write | settings | yes | x |  |  |  |  |  |  |  |  |  |  |  |
| admin.catalog | settings | yes |  |  |  |  |  |  |  |  |  |  |  |  |
| sell.price_override | sell | planned | x |  |  |  |  |  |  | x |  |  |  |  |
| sell.return | sell | planned | x |  |  |  |  |  |  | x |  |  |  |  |
| sell.no_sale | sell | planned | x |  |  |  |  |  |  | x |  |  |  |  |
| sell.hold_cart | sell | planned | x |  |  |  |  |  |  |  | x | x |  |  |
| sell.build_quote | sell | planned | x |  |  |  |  |  |  |  |  | x |  | x |
| sell.take_payment | sell | planned | x |  |  |  |  |  |  |  | x |  |  |  |
| pharmacy.dispense | sell | planned |  |  |  |  |  |  |  |  |  |  |  |  |
| till.open_close | sell | planned | x |  |  |  |  |  | x |  |  |  |  |  |
| till.blind_close | sell | planned | x |  |  |  |  |  |  |  | x |  |  |  |
| till.cash_drop | sell | planned | x |  |  |  |  |  |  | x |  |  |  |  |
| till.variance_view | finance | planned | x |  | x |  |  |  | x |  |  |  |  |  |
| stock.receive_goods | stock | planned | x |  |  |  | x |  |  |  |  |  |  |  |
| stock.count_blind | stock | planned | x |  |  |  | x |  |  |  |  |  |  |  |
| stock.transfer | stock | planned | x |  |  |  | x |  | x |  |  |  |  |  |
| stock.writeoff_request | stock | planned | x |  |  |  | x |  |  |  |  |  |  |  |
| stock.writeoff_approve | approvals | planned | x |  |  |  |  | x | x |  |  |  |  |  |
| stock.cost_view | stock | planned | x |  | x | x |  | x |  |  |  |  | x |  |
| purchase.po_create | purchase | planned | x |  |  | x |  |  |  |  |  |  |  |  |
| purchase.supplier_pay | purchase | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| purchase.invoice_match | purchase | planned | x |  | x |  |  |  |  |  |  |  |  |  |
| finance.margin_view | finance | planned | x |  | x |  |  |  |  |  |  |  | x |  |
| finance.journal_write | finance | planned | x |  | x |  |  |  |  |  |  |  |  |  |
| finance.reconcile | finance | planned | x |  | x |  |  |  |  |  |  |  |  |  |
| finance.tax_config | finance | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| finance.period_close | finance | planned | x |  | x |  |  |  |  |  |  |  |  |  |
| finance.capex_approve | approvals | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| people.roster | people | planned | x |  |  |  |  | x | x |  |  |  |  |  |
| people.credential_reset | people | planned | x | x |  |  |  |  |  |  |  |  |  |  |
| devices.terminal_register | devices | planned | x | x |  |  |  |  |  |  |  |  |  |  |
| devices.pin_reset | devices | planned | x | x |  |  |  |  |  |  |  |  |  |  |
| settings.api_credentials | settings | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| settings.price_master | settings | planned | x |  |  |  |  | x |  |  |  |  |  |  |
| settings.promotions | settings | planned | x |  |  |  |  | x |  |  |  |  |  |  |
| settings.backup_export | settings | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| settings.subscription | settings | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| settings.role_assign | settings | planned | x |  |  |  |  |  |  |  |  |  |  |  |
| approvals.override_pin | approvals | planned | x |  |  |  |  |  | x | x |  |  |  |  |
| audit.view | audit | planned | x | x | x |  |  | x | x |  |  |  | x |  |
| audit.export | audit | planned | x |  |  |  |  |  |  |  |  |  | x |  |

## Roles

| Role | Parent | Scope | Auth | Approval limit (KES minor) | Restrictions |
|---|---|---|---|---|---|
| owner | - | business | password_plus_step_up | unlimited | - |
| it_admin | owner | business | password_plus_step_up | - | no cost prices; no margins; no ledger writes; no financial approvals |
| accountant | owner | business | password_plus_step_up | 5000000 | cannot operate a till; cannot change selling prices |
| procurement | operations_manager | business | password | - | cannot receive goods; cannot pay suppliers; cannot match invoices |
| stock_controller | branch_manager | branch | password | - | no margins; no financial reports; no cashier totals; cannot approve own write-offs; blind counts only |
| operations_manager | owner | business | password_plus_step_up | 1000000 | cannot change tax configuration; cannot manage API credentials; cannot change closed periods |
| branch_manager | operations_manager | branch | password | 200000 | own branch only; sees other branches only through a transfer request |
| supervisor | branch_manager | branch | pin | 20000 | cannot edit master prices; cannot receive supplier orders; cannot see expected cash before a blind close |
| cashier | supervisor | terminal | pin | - | checkout interface only; no back-office reports; no cost prices; no receipt deletion after payment |
| sales_attendant | supervisor | branch | pin | - | cannot accept payment; cannot open a cash drawer; cannot issue final tax receipts |
| auditor | owner | business | password_plus_step_up | - | read only; no writes of any kind |
| customer_service | branch_manager | branch | pin | - | no payments; no stock or finance access |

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
| Shopping | core_only | - | - |
| Services | core_only | - | - |
| Travelling & Transport | core_only | - | - |
| Food | core_only | - | - |
| Groceries | core_only | - | - |
| Building & Construction | core_only | - | - |
| Electronics | core_only | - | - |
| Clothes & Shoes | core_only | - | - |
| Fashion | core_only | - | - |
| Furniture | core_only | - | - |
| Home Accessories | core_only | - | - |
| Kitchen | core_only | - | - |
| School | core_only | - | - |
| Events & Planners | core_only | - | - |
| Utilities & Tools | core_only | - | - |
| Real Estate | core_only | - | - |
| ISPs | core_only | - | - |
| Energy | core_only | - | - |
| Wholesalers & Distributors | core_only | - | - |
| Agrovet & Farm | customised | agrovet_dispenser | agrovet_dispenser (agrovet) |
| Pharmacy & Chemists | customised | pharmacist | pharmacist (pharmacist) |
