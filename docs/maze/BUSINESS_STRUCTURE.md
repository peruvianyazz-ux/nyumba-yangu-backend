# Business structure, ownership and subsidiaries

Status: architecture principles recorded for the foundations. Multi-business and subsidiary
implementation is NOT started. Per the owner's instruction, complete subsidiary registration and
consolidation are deferred; only the foundations below are to be accounted for now.

Foundations implemented (validated, no subsidiary registration yet):
- Business type lock: database trigger (migration 0098) and profile-save guard. A set business type cannot change; an omitted type keeps the stored one.
- Owner-only consolidation setting (migration 0099, routes `GET/POST /api/v2/business/group/consolidation`): default off; requires the enforced `group.consolidation_manage` key (owner bundle) and the account owner (no staff session).
- Vertical roles are assignable only in a business whose type's preset includes them (`ROLE_NOT_FOR_BUSINESS_TYPE`); core roles are unaffected.
- Customer order codes (migration 0100, `/api/v2/business/order-codes`): see the decision below.

## Terms

- **Company**: the legal owner (a person, or a corporate group).
- **Business**: an independently operated Maze workspace with its own identity, staff, data and settings.
- **Business type**: the vertical that determines how a business operates (for example Retail shop,
  Supermarket, Pharmacy, Agrovet, Restaurant, Construction business).

These are related but not the same thing.

## Principles

1. **Business type is permanent.** Each business selects its type at registration. No user, including
   the owner, can change an existing business to another type. A different type requires a separate
   business registration.
2. **One owner, many independent businesses.** Businesses owned by the same company do not share an
   operational environment. Each has its own business identity and type, dashboard and UI, employees
   and HR records, usernames, passwords and authentication, roles and permissions, branches,
   departments and warehouses, products, inventory and configuration, accounting records and financial
   transactions, settings, integrations and subscriptions.
3. **Staff do not cross businesses by default.** An employee of one business does not appear in another
   business's directory and does not gain access to it. Cross-business access requires a separate
   onboarding and authorisation in the other business.
4. **Subsidiary registration (later).** An owner-only action registers another business under the
   same company or group, with its own business type and independent setup.
5. **Consolidation is optional and owner-only (later).** Only the owner may enable or disable group-wide
   financial consolidation. Consolidation is a reporting layer over the businesses' own books. It does
   not merge accounting records, and it must treat intercompany transactions appropriately. The owner
   may also keep reporting completely separate. No employee, HR manager, accountant or other staff
   member may change this setting.
6. **Owner context switching is a secure context change, not a type change.** From either business
   the owner can open the authorised group dashboard and load another business's own workspace and
   permissions. Employees remain restricted to the business they are authorised for.
7. **Roles are per business type.** The 157+ job roles form a global catalogue, not a set every business
   needs. Each business sees and assigns only roles relevant to its selected type. Regulated roles (for
   example pharmacy) also require professional registration and licensing. An employee may hold several
   roles, but those assignments belong to the business where they are registered.

## Foundation implications (to account for now)

- Every business-scoped record carries its `business_id`; no query may rely on the company/owner alone
  to scope data.
- Business type is stored once per business and is not editable through any general settings path.
- Role catalogue lookups are filtered by the business's type.
- Consolidation and subsidiary links, when built, must be owner-only at the server, not only in the UI.
- Role assignments remain business-scoped (already enforced by the assignment lifecycle work).

## Open questions (not decided)

- Whether a subsidiary shares the parent's company-level identity and billing, or has its own
  subscription (the spec lists subscriptions as per business).
- The treatment and elimination rules for intercompany transactions in consolidated reports.
- Customer order codes: implemented as `customer_order_codes` (one row per code, unique per business, 8 characters from an unambiguous alphabet, optional link to a sales order, text `customer_id` because customers are not one table yet). Redeeming retires a code (it cannot be reused); retired codes are packed 100 at a time into one gzip+base64 row in `customer_order_code_archives` (migration 0101) and removed from the live table, and can be read back by month. Consumers keep their mall `ORD-` codes on the device (cart drawer, newest 40). Not yet built: consumer-visible retirement status, because mall shoppers are anonymous and have no server-side code list.
