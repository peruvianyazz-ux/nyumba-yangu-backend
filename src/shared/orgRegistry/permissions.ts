// A-1 registry. Documentation and test data only: nothing here changes runtime authorization.
// `enforced: true` keys are the ones routes check today (CANONICAL_PERMISSION_KEYS plus admin.catalog).
// `enforced: false` keys are planned finer-grained permissions that A-2 onwards will enforce.
export const PERMISSION_AREAS = [
  'sell', 'stock', 'purchase', 'finance', 'people', 'devices', 'reports', 'settings', 'approvals', 'audit',
] as const;
export type PermissionArea = (typeof PERMISSION_AREAS)[number];

export interface PermissionDef {
  key: string;
  area: PermissionArea;
  enforced: boolean;
  description: string;
}

const E = (key: string, area: PermissionArea, description: string): PermissionDef => ({ key, area, enforced: true, description });
const P = (key: string, area: PermissionArea, description: string): PermissionDef => ({ key, area, enforced: false, description });

export const PERMISSION_REGISTRY: readonly PermissionDef[] = [
  // enforced today
  E('sales.create', 'sell', 'Create sales and checkouts'),
  E('sales.read', 'sell', 'View sales'),
  E('sales.void', 'sell', 'Void sales or lines'),
  E('sales.discount', 'sell', 'Apply discounts'),
  E('shifts.manage', 'sell', 'Open, run and close till shifts'),
  E('purchases.create', 'purchase', 'Create purchases, expenses and supplier invoices'),
  E('purchases.approve', 'approvals', 'Approve purchases and approval requests'),
  E('inventory.adjust', 'stock', 'Adjust stock'),
  // Journal entries only. Supplier payment is payables.settle (planned); the runtime split is a route change still to be made.
  E('ledger.post', 'finance', 'Post journal entries to the ledger'),
  E('reports.view', 'reports', 'View reports and registers'),
  E('staff.manage', 'people', 'Manage staff and role assignments'),
  E('branches.manage', 'settings', 'Manage branches, units and business rules'),
  E('sync.read', 'devices', 'Read sync, jobs and device state'),
  E('sync.write', 'devices', 'Push business sync data and enqueue jobs'),
  E('devices.read', 'devices', 'View registered devices and their connection health'),
  E('devices.register', 'devices', 'Register and heartbeat approved business devices'),
  E('devices.revoke', 'devices', 'Revoke a registered device and block future use'),
  E('sync.diagnostics', 'devices', 'View sync queue counts and freshness without job payloads'),
  E('security.monitor', 'audit', 'View staff lockout state and security events'),
  E('integrations.health', 'settings', 'View integration configuration readiness without secrets'),
  E('migration.read', 'settings', 'Read migration status'),
  E('migration.write', 'settings', 'Run migrations and backfills'),
  E('admin.catalog', 'settings', 'Administer the canonical catalogue'),
  // planned, finer grained
  P('sell.price_override', 'sell', 'Override a selling price at the till'),
  P('sell.return', 'sell', 'Process returns and exchanges'),
  P('sell.no_sale', 'sell', 'Open the cash drawer without a sale'),
  P('sell.hold_cart', 'sell', 'Hold and recall carts'),
  P('sell.build_quote', 'sell', 'Build carts, quotes and proforma invoices'),
  P('sell.take_payment', 'sell', 'Accept payment and issue the final receipt'),
  P('pharmacy.dispense', 'sell', 'Dispense regulated medicines (licensed role only)'),
  P('till.open_close', 'sell', 'Open and close the store day and assign floats'),
  P('till.blind_close', 'sell', 'Submit a blind shift close'),
  P('till.cash_drop', 'sell', 'Perform a mid-shift cash drop'),
  E('till.variance_view', 'finance', 'See expected totals and variance only after a blind close is submitted and the shift is locked'),
  E('group.consolidation_manage', 'settings', 'Turn group financial consolidation on or off (owner only)'),
  P('stock.receive_goods', 'stock', 'Receive goods and issue goods-received notes'),
  P('stock.count_blind', 'stock', 'Run blind cycle counts'),
  P('stock.transfer', 'stock', 'Pick, pack and dispatch transfers'),
  P('stock.writeoff_request', 'stock', 'Request a stock write-off'),
  P('stock.writeoff_approve', 'approvals', 'Approve a stock write-off'),
  P('stock.cost_view', 'stock', 'See cost prices and stock valuation'),
  P('purchase.po_create', 'purchase', 'Create and dispatch purchase orders'),
  P('purchase.supplier_pay', 'purchase', 'Deprecated: replaced by payables.settle'),
  P('purchase.invoice_match', 'purchase', 'Match PO, goods-received note and supplier invoice'),
  P('finance.margin_view', 'finance', 'See margins and profit'),
  P('finance.journal_write', 'finance', 'Write accounting journals'),
  P('finance.reconcile', 'finance', 'Reconcile cash, mobile money and bank'),
  P('finance.tax_config', 'finance', 'Change statutory tax configuration'),
  P('finance.period_close', 'finance', 'Close or reopen accounting periods'),
  P('finance.capex_approve', 'approvals', 'Approve capital expenditure and write-offs'),
  P('people.roster', 'people', 'Manage shift rosters'),
  P('people.credential_reset', 'people', 'Reset staff passwords and credentials'),
  P('devices.terminal_register', 'devices', 'Register terminals and bind fiscal units'),
  P('devices.pin_reset', 'devices', 'Reset PINs and device bindings'),
  E('settings.api_credentials', 'settings', 'Manage integration credentials'),
  P('settings.price_master', 'settings', 'Edit master price lists'),
  P('settings.promotions', 'settings', 'Create promotions and bulk discount rules'),
  P('settings.backup_export', 'settings', 'Export system backups'),
  E('settings.subscription', 'settings', 'Manage subscription billing'),
  P('settings.role_assign', 'settings', 'Create or revoke administrative accounts'),
  P('approvals.authorize', 'approvals', 'Authorise one specific action (void, return, discount within cap) with the approver\'s company ID and password; scoped, expiring, both parties recorded'),
  P('people.add_employee', 'people', 'Create an employee record (owner and authorised HR only)'),
  P('people.add_contractor', 'people', 'Create a contractor record'),
  P('people.assign_roles', 'people', 'Assign or change job roles, within the assigner\'s authority'),
  P('people.terminate', 'people', 'Suspend or terminate an employee or contractor, subject to approval rules'),
  P('contracts.manage', 'people', 'Maintain contract records and renewals'),
  P('payables.settle', 'finance', 'Pay or settle a payable (separate from journal entries)'),
  P('customers.manage', 'sell', 'Maintain customer contact details and order history only'),
  P('agrovet.dispense', 'sell', 'Dispense agrovet products under a verified authorisation'),
  P('vet.service', 'sell', 'Perform authorised veterinary services under verified registration'),
  P('compliance.certify', 'audit', 'Issue certifications under a verified licence'),
  P('scope.manage', 'people', 'Manage a staff member\'s branch, department and scope assignments'),
  P('audit.view', 'audit', 'View audit events'),
  P('audit.export', 'audit', 'Export audit evidence'),
];

export const PERMISSION_KEYS: ReadonlySet<string> = new Set(PERMISSION_REGISTRY.map((p) => p.key));
