// PINs are removed from authentication (owner decision, 20 Dec 2026). Sign-in is company ID and password.
export type AuthPolicy = 'password' | 'password_plus_step_up';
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
  auditRequired: readonly string[];
  /** Scopes the business may choose when assigning this role; defaults to [scope]. */
  allowedScopes?: readonly DefaultScope[];
}

/**
 * The 12 core job roles. Bundles follow docs/maze/ROLE_DECISIONS.md section 3.1 as approved (21 Dec 2026).
 * Keys listed here are "enforced" (checked today) or "planned" (no effect until enforced and tested).
 * Authority comes only from these lists; titles grant nothing.
 */
export const CORE_ROLES: readonly CoreRole[] = [
  { id: 'owner', title: 'Owner / Director', parent: null, scope: 'business', legacyRole: 'owner',
    permissions: ['sales.create', 'sales.read', 'sales.void', 'sales.discount', 'shifts.manage', 'purchases.create', 'purchases.approve',
      'inventory.adjust', 'ledger.post', 'reports.view', 'staff.manage', 'branches.manage', 'sync.read', 'sync.write',
      'people.add_employee', 'people.add_contractor', 'people.assign_roles', 'people.terminate', 'contracts.manage', 'payables.settle',
      'approvals.authorize', 'scope.manage', 'people.roster', 'devices.read', 'devices.register', 'devices.revoke', 'sync.diagnostics', 'security.monitor', 'integrations.health', 'devices.terminal_register',
      'settings.subscription', 'settings.api_credentials', 'settings.price_master', 'settings.promotions', 'settings.backup_export', 'settings.role_assign',
      'sell.price_override', 'sell.return', 'sell.no_sale', 'sell.hold_cart', 'sell.build_quote',
      'till.open_close', 'till.cash_drop', 'till.variance_view',
      'stock.transfer', 'stock.writeoff_approve', 'stock.cost_view', 'group.consolidation_manage',
      'finance.margin_view', 'finance.journal_write', 'finance.reconcile', 'finance.tax_config', 'finance.period_close', 'finance.capex_approve',
      'audit.view', 'audit.export'],
    restrictions: ['no platform administration', 'cannot bypass audit, separation-of-duty or licensing controls'], approvalLimitMinor: 'unlimited',
    auth: 'password_plus_step_up', qualification: 'none', delegationAllowed: true,
    auditRequired: ['settings.role_assign', 'settings.backup_export', 'finance.capex_approve'] },
  { id: 'it_admin', title: 'IT & Systems Administrator', parent: 'owner', scope: 'business', legacyRole: 'manager',
    permissions: ['devices.read', 'devices.register', 'devices.revoke', 'sync.diagnostics', 'security.monitor', 'integrations.health', 'people.credential_reset'],
    restrictions: ['technical provisioning, device registration, staff session revocation, sync queue diagnostics, security monitoring and integration configuration readiness only', 'no broad sync reads or writes', 'no finance or employment/role administration'], approvalLimitMinor: null,
    auth: 'password_plus_step_up', qualification: 'none', delegationAllowed: false,
    auditRequired: ['people.credential_reset', 'devices.register', 'devices.revoke'] },
  { id: 'accountant', title: 'Accountant / Finance Controller', parent: 'owner', scope: 'business', legacyRole: 'accountant',
    permissions: ['reports.view', 'sales.read', 'ledger.post', 'finance.journal_write', 'finance.reconcile', 'finance.margin_view',
      'finance.period_close', 'finance.tax_config', 'till.variance_view'],
    restrictions: ['journal entries only; supplier payment is payables.settle and is not granted by default', 'cannot operate a till', 'cannot approve own transactions'],
    approvalLimitMinor: 5_000_000, auth: 'password_plus_step_up', qualification: 'none', delegationAllowed: false,
    auditRequired: ['finance.period_close', 'finance.journal_write'] },
  { id: 'procurement', title: 'Procurement Officer', parent: 'operations_manager', scope: 'business', legacyRole: 'manager',
    permissions: ['purchase.po_create'],
    restrictions: ['cannot receive goods', 'cannot pay suppliers', 'cannot match own invoices', 'cannot approve own purchase orders'], approvalLimitMinor: null,
    auth: 'password', qualification: 'none', delegationAllowed: false, auditRequired: ['purchase.po_create'] },
  { id: 'stock_controller', title: 'Stock / Inventory Controller', parent: 'branch_manager', scope: 'branch', legacyRole: 'manager',
    permissions: ['stock.receive_goods', 'stock.count_blind', 'stock.transfer', 'stock.writeoff_request'],
    restrictions: ['no cost prices', 'cannot approve own write-offs', 'blind counts only'],
    approvalLimitMinor: null, auth: 'password', qualification: 'none', delegationAllowed: false,
    auditRequired: ['stock.receive_goods', 'stock.writeoff_request'] },
  { id: 'operations_manager', title: 'Operations Manager', parent: 'owner', scope: 'business', legacyRole: 'manager',
    permissions: ['reports.view', 'purchases.approve', 'settings.price_master', 'settings.promotions'],
    restrictions: ['no unrestricted discounts until caps are enforced', 'cannot change tax configuration', 'cannot manage API credentials', 'cannot change closed periods'],
    approvalLimitMinor: 100_000_000, auth: 'password_plus_step_up', qualification: 'none', delegationAllowed: true,
    auditRequired: ['settings.price_master', 'purchases.approve'] },
  { id: 'branch_manager', title: 'Branch / Site Manager', parent: 'operations_manager', scope: 'branch', legacyRole: 'manager',
    permissions: ['reports.view', 'sales.read', 'shifts.manage', 'approvals.authorize'],
    restrictions: ['own branch only', 'no unrestricted voids until independent authorisation is enforced', 'cannot add, activate, assign or terminate employees (request only)'],
    approvalLimitMinor: 20_000_000, auth: 'password', qualification: 'none', delegationAllowed: true,
    auditRequired: ['approvals.authorize'] },
  { id: 'supervisor', title: 'Supervisor / Team Lead', parent: 'branch_manager', scope: 'branch', legacyRole: 'manager',
    permissions: ['shifts.manage', 'approvals.authorize'],
    restrictions: ['approvals are per action (void, return, discount within cap), scoped to branch and terminal, and limited to 20,000 per action',
      'cannot approve own transactions', 'cannot see expected cash before a blind close'],
    approvalLimitMinor: 2_000_000, auth: 'password', qualification: 'none', delegationAllowed: false,
    auditRequired: ['approvals.authorize'] },
  { id: 'cashier', title: 'Cashier / POS Operator', parent: 'supervisor', scope: 'terminal', legacyRole: 'cashier',
    permissions: ['sales.create', 'sales.read', 'sell.take_payment', 'till.blind_close', 'till.cash_drop', 'sell.hold_cart', 'shifts.manage'],
    restrictions: ['checkout workspace only', 'no voids, discounts or reports', 'no receipt deletion after payment'],
    approvalLimitMinor: null, auth: 'password', qualification: 'none', delegationAllowed: false, auditRequired: ['till.blind_close', 'sell.take_payment'] },
  { id: 'sales_attendant', title: 'Sales Attendant / Frontline Associate', parent: 'supervisor', scope: 'branch', legacyRole: 'cashier',
    permissions: ['sales.read', 'sell.build_quote', 'sell.hold_cart'],
    restrictions: ['cannot accept payment', 'cannot open a cash drawer', 'cannot issue final tax receipts'], approvalLimitMinor: null,
    auth: 'password', qualification: 'none', delegationAllowed: false, auditRequired: [] },
  { id: 'auditor', title: 'Auditor', parent: 'owner', scope: 'business', legacyRole: 'auditor',
    permissions: ['audit.view', 'audit.export', 'reports.view', 'sales.read'],
    restrictions: ['read only', 'no writes of any kind'], approvalLimitMinor: null, auth: 'password_plus_step_up',
    qualification: 'none', delegationAllowed: false, auditRequired: ['audit.export'] },
  { id: 'customer_service', title: 'Customer Service Officer', parent: 'branch_manager', scope: 'branch', legacyRole: 'cashier',
    permissions: ['sales.read', 'customers.manage'],
    restrictions: ['contact details and order history only', 'no payment credentials', 'no cost prices', 'no payables or ledger'],
    approvalLimitMinor: null, auth: 'password', qualification: 'none', delegationAllowed: false, auditRequired: [] },
];

/**
 * Administrative role, defined separately from the 12 core job roles (owner decision, 21 Dec 2026).
 * It is assigned to employees like a job role, but it is not part of the canonical 12.
 */
export const ADMIN_ROLES: readonly CoreRole[] = [
  { id: 'hr_manager', title: 'HR Director / Manager', parent: 'owner', scope: 'business', legacyRole: 'manager',
    allowedScopes: ['business', 'branch'],
    permissions: ['staff.manage', 'people.roster', 'people.add_employee', 'people.add_contractor', 'people.assign_roles', 'people.terminate',
      'contracts.manage', 'scope.manage', 'people.credential_reset'],
    restrictions: ['no till or sales access', 'no cost prices or margins', 'no ledger writes', 'no payment settlement',
      'may issue company IDs and passwords (owner decision, 31 Dec 2026)', 'cannot grant owner-level authority', 'branch scope sees only the assigned branch'],
    approvalLimitMinor: null, auth: 'password', qualification: 'none', delegationAllowed: false,
    auditRequired: ['staff.manage', 'people.assign_roles', 'people.terminate'] },
];

export const CORE_ROLE_IDS: ReadonlySet<string> = new Set(CORE_ROLES.map((r) => r.id));
