# Role presets: owner input

Source for `src/shared/orgRegistry`. Only the retail-chain hierarchy has been supplied so far.

## Supplied: retail chains and shops (core roles)
Owner / MD; IT and Systems Administrator; Chief Accountant / Tax and Compliance Officer; Procurement / Purchasing Officer; Warehouse / Inventory Controller; General / Operations Manager (multi-branch); Branch / Store Manager; Shift Supervisor / Floor Lead; Cashier / POS Operator; Sales Attendant / Floor Associate. Small businesses may set up only the roles they need and merge compatible roles. Maze sees one business entity as one signed-in account (one email or Google identity); in-organisation credentials and PINs are verified and reset by that business's own IT administrator.

Internal fraud controls the hierarchy must preserve: supervisor PIN for voids, discounts and returns with both user ids logged; blind shift close; PO raised, goods received and invoice matched by three different people; master prices locked at operations-manager or owner level; every sale queues an immutable eTIMS signature and cancellations need a supervisor-authorised credit note.

## Still needed: the role list for each of the 21 verticals
Paste each vertical's extra roles and titles here (or send them in chat). Until then every vertical except Pharmacy & Chemists and Agrovet & Farm is `core_only` in the registry.
