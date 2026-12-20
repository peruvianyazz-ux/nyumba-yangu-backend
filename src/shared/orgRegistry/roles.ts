export type AuthPolicy = 'password' | 'pin' | 'password_plus_step_up';
export type DefaultScope = 'business' | 'branch' | 'terminal' | 'entity';

export interface CoreRole {
  id: string;
  title: string;
  parent: string | null;
  scope: DefaultScope;
  /** Closest role in today's CanonicalRoleCode, for the migration to the finer model. */
  legacyRole: 'admin' | 'owner' | 'manager' | 'cashier' | 'accountant' | 'auditor';
  permissions: readonly string[];
  restrictions: readonly string[];
  /** Largest amount (KES minor units) the role may approve alone; null = not an approver, 'unlimited' for the owner. */
  approvalLimitMinor: number | 'unlimited' | null;
  auth: AuthPolicy;
  /** Licence the holder must have recorded (verticals add more), or 'none'. */
  qualification: 'none' | string;
  delegationAllowed: boolean;
  /** Sole authority roles are exempt from separation-of-duty checks. */
  soleAuthority?: boolean;
  auditRequired: readonly string[];
  /** Scopes the business may choose when assigning this role; defaults to [scope]. */
  allowedScopes?: readonly DefaultScope[];
}

const ALL_FINE = [
  'sell.price_override', 'sell.return', 'sell.no_sale', 'sell.hold_cart', 'sell.build_quote', 'sell.take_payment',
  'till.open_close', 'till.blind_close', 'till.cash_drop', 'till.variance_view', 'stock.receive_goods', 'stock.count_blind',
  'stock.transfer', 'stock.writeoff_request', 'stock.writeoff_approve', 'stock.cost_view', 'purchase.po_create',
  'purchase.supplier_pay', 'purchase.invoice_match', 'finance.margin_view', 'finance.journal_write', 'finance.reconcile',
  'finance.tax_config', 'finance.period_close', 'finance.capex_approve', 'people.roster', 'people.credential_reset',
  'devices.terminal_register', 'devices.pin_reset', 'settings.api_credentials', 'settings.price_master', 'settings.promotions',
  'settings.backup_export', 'settings.subscription', 'settings.role_assign', 'approvals.override_pin', 'audit.view', 'audit.export',
];

export const CORE_ROLES: readonly CoreRole[] = [
  { id: 'owner', title: 'Owner / Director', parent: null, scope: 'business', legacyRole: 'owner',
    permissions: ['sales.create', 'sales.read', 'sales.void', 'sales.discount', 'shifts.manage', 'purchases.create', 'purchases.approve',
      'inventory.adjust', 'ledger.post', 'reports.view', 'staff.manage', 'branches.manage', 'sync.read', 'sync.write', 'migration.read',
      'migration.write', ...ALL_FINE],
    restrictions: [], approvalLimitMinor: 'unlimited', auth: 'password_plus_step_up', qualification: 'none', delegationAllowed: true,
    soleAuthority: true, auditRequired: ['settings.role_assign', 'settings.backup_export', 'finance.capex_approve'] },
  { id: 'it_admin', title: 'IT & Systems Administrator', parent: 'owner', scope: 'business', legacyRole: 'manager',
    permissions: ['sync.read', 'sync.write', 'staff.manage', 'devices.terminal_register', 'devices.pin_reset', 'people.credential_reset', 'audit.view'],
    restrictions: ['no cost prices', 'no margins', 'no ledger writes', 'no financial approvals'], approvalLimitMinor: null,
    auth: 'password_plus_step_up', qualification: 'none', delegationAllowed: false,
    auditRequired: ['devices.pin_reset', 'people.credential_reset', 'devices.terminal_register'] },
  { id: 'accountant', title: 'Accountant / Finance Controller', parent: 'owner', scope: 'business', legacyRole: 'accountant',
    permissions: ['sales.read', 'reports.view', 'ledger.post', 'purchases.approve', 'sync.read', 'migration.read', 'finance.journal_write',
      'finance.reconcile', 'finance.margin_view', 'finance.period_close', 'stock.cost_view', 'till.variance_view', 'purchase.invoice_match', 'audit.view'],
    restrictions: ['cannot operate a till', 'cannot change selling prices'], approvalLimitMinor: 5_000_000,
    auth: 'password_plus_step_up', qualification: 'none', delegationAllowed: false,
    auditRequired: ['finance.period_close', 'finance.journal_write'] },
  { id: 'procurement', title: 'Procurement Officer', parent: 'operations_manager', scope: 'business', legacyRole: 'manager',
    permissions: ['purchases.create', 'reports.view', 'sales.read', 'purchase.po_create', 'stock.cost_view', 'sync.read'],
    restrictions: ['cannot receive goods', 'cannot pay suppliers', 'cannot match invoices'], approvalLimitMinor: null,
    auth: 'password', qualification: 'none', delegationAllowed: false, auditRequired: ['purchase.po_create'] },
  { id: 'stock_controller', title: 'Stock / Inventory Controller', parent: 'branch_manager', scope: 'branch', legacyRole: 'manager',
    permissions: ['inventory.adjust', 'sales.read', 'sync.read', 'sync.write', 'stock.receive_goods', 'stock.count_blind', 'stock.transfer', 'stock.writeoff_request'],
    restrictions: ['no margins', 'no financial reports', 'no cashier totals', 'cannot approve own write-offs', 'blind counts only'],
    approvalLimitMinor: null, auth: 'password', qualification: 'none', delegationAllowed: false,
    auditRequired: ['stock.receive_goods', 'stock.writeoff_request'] },
  { id: 'operations_manager', title: 'Operations Manager', parent: 'owner', scope: 'business', legacyRole: 'manager',
    permissions: ['sales.create', 'sales.read', 'sales.void', 'sales.discount', 'purchases.approve', 'inventory.adjust', 'reports.view', 'staff.manage',
      'branches.manage', 'shifts.manage', 'sync.read', 'sync.write', 'migration.read', 'settings.price_master', 'settings.promotions',
      'stock.writeoff_approve', 'stock.cost_view', 'people.roster', 'audit.view'],
    restrictions: ['cannot change tax configuration', 'cannot manage API credentials', 'cannot change closed periods'],
    approvalLimitMinor: 1_000_000, auth: 'password_plus_step_up', qualification: 'none', delegationAllowed: true,
    auditRequired: ['settings.price_master', 'stock.writeoff_approve'] },
  { id: 'branch_manager', title: 'Branch / Site Manager', parent: 'operations_manager', scope: 'branch', legacyRole: 'manager',
    permissions: ['sales.create', 'sales.read', 'sales.void', 'sales.discount', 'shifts.manage', 'inventory.adjust', 'reports.view', 'sync.read',
      'sync.write', 'till.open_close', 'till.variance_view', 'stock.writeoff_approve', 'stock.transfer', 'people.roster', 'approvals.override_pin', 'audit.view'],
    restrictions: ['own branch only', 'sees other branches only through a transfer request'], approvalLimitMinor: 200_000,
    auth: 'password', qualification: 'none', delegationAllowed: true,
    auditRequired: ['till.open_close', 'stock.writeoff_approve'] },
  { id: 'supervisor', title: 'Supervisor / Team Lead', parent: 'branch_manager', scope: 'branch', legacyRole: 'manager',
    permissions: ['sales.read', 'sales.void', 'sales.discount', 'shifts.manage', 'sync.read', 'sync.write', 'sell.return', 'sell.no_sale',
      'sell.price_override', 'till.cash_drop', 'approvals.override_pin'],
    restrictions: ['cannot edit master prices', 'cannot receive supplier orders', 'cannot see expected cash before a blind close'],
    approvalLimitMinor: 20_000, auth: 'pin', qualification: 'none', delegationAllowed: false,
    auditRequired: ['approvals.override_pin', 'sell.return', 'sell.no_sale', 'sell.price_override'] },
  { id: 'cashier', title: 'Cashier / POS Operator', parent: 'supervisor', scope: 'terminal', legacyRole: 'cashier',
    permissions: ['sales.create', 'sales.read', 'shifts.manage', 'sync.read', 'sync.write', 'sell.hold_cart', 'sell.take_payment', 'till.blind_close'],
    restrictions: ['checkout interface only', 'no back-office reports', 'no cost prices', 'no receipt deletion after payment'],
    approvalLimitMinor: null, auth: 'pin', qualification: 'none', delegationAllowed: false, auditRequired: ['till.blind_close', 'sell.take_payment'] },
  { id: 'sales_attendant', title: 'Sales Attendant / Frontline Associate', parent: 'supervisor', scope: 'branch', legacyRole: 'cashier',
    permissions: ['sales.read', 'sync.read', 'sell.build_quote', 'sell.hold_cart'],
    restrictions: ['cannot accept payment', 'cannot open a cash drawer', 'cannot issue final tax receipts'], approvalLimitMinor: null,
    auth: 'pin', qualification: 'none', delegationAllowed: false, auditRequired: [] },
  { id: 'auditor', title: 'Auditor', parent: 'owner', scope: 'business', legacyRole: 'auditor',
    permissions: ['sales.read', 'reports.view', 'sync.read', 'migration.read', 'audit.view', 'audit.export', 'stock.cost_view', 'finance.margin_view'],
    restrictions: ['read only', 'no writes of any kind'], approvalLimitMinor: null, auth: 'password_plus_step_up',
    qualification: 'none', delegationAllowed: false, auditRequired: ['audit.export'] },
  { id: 'customer_service', title: 'Customer Service Officer', parent: 'branch_manager', scope: 'branch', legacyRole: 'cashier',
    permissions: ['sales.read', 'sync.read', 'sell.build_quote'],
    restrictions: ['no payments', 'no stock or finance access'], approvalLimitMinor: null, auth: 'pin', qualification: 'none',
    delegationAllowed: false, auditRequired: [] },
  { id: 'hr_manager', title: 'HR Director / Manager', parent: 'owner', scope: 'business', legacyRole: 'manager',
    allowedScopes: ['business', 'branch'],
    permissions: ['staff.manage', 'people.roster', 'reports.view', 'sync.read'],
    restrictions: ['no till or sales access', 'no cost prices or margins', 'no ledger writes', 'no credential resets (IT issues credentials)',
      'no financial approvals', 'branch scope sees only the assigned branch'],
    approvalLimitMinor: null, auth: 'password', qualification: 'none', delegationAllowed: false,
    auditRequired: ['staff.manage'] },
];

export const CORE_ROLE_IDS: ReadonlySet<string> = new Set(CORE_ROLES.map((r) => r.id));
