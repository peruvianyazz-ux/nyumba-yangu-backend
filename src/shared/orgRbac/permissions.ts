export type OrgScopeType = 'organisation' | 'entity' | 'business' | 'branch';

export type CanonicalRoleCode =
  | 'admin'
  | 'owner'
  | 'manager'
  | 'cashier'
  | 'accountant'
  | 'auditor';

export const CANONICAL_PERMISSION_KEYS = [
  'sales.create',
  'sales.read',
  'sales.void',
  'sales.discount',
  'purchases.create',
  'purchases.approve',
  'inventory.adjust',
  'ledger.post',
  'reports.view',
  'staff.manage',
  'branches.manage',
  'shifts.manage',
  'sync.read',
  'sync.write',
  'devices.read',
  'devices.register',
  'devices.revoke',
  'sync.diagnostics',
  'security.monitor',
  'integrations.health',
  'migration.read',
  'migration.write',
  'settings.api_credentials',
  'settings.subscription',
  'group.consolidation_manage',
] as const;

export type CanonicalPermissionKey = (typeof CANONICAL_PERMISSION_KEYS)[number];

export interface OrganisationRecord {
  id: string;
  owner_uid: string;
  name: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface LegalEntityRecord {
  id: string;
  organisation_id: string;
  business_id: string;
  legal_name: string;
  kra_pin: string | null;
  registration_no: string | null;
  tax_regime: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface BusinessRecord {
  id: string;
  owner_uid: string;
  organisation_id: string;
  legal_entity_id: string;
  business_type: string | null;
  display_name: string;
  default_branch_id: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface BranchRecord {
  business_id: string;
  id: string;
  legal_entity_id: string;
  code: string;
  name: string;
  county: string | null;
  town: string | null;
  address: string | null;
  phone: string | null;
  is_default: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface WarehouseRecord {
  business_id: string;
  id: string;
  branch_id: string;
  code: string;
  name: string;
  is_default: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface DepartmentRecord {
  business_id: string;
  id: string;
  branch_id: string;
  code: string;
  name: string;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface TerminalRecord {
  business_id: string;
  id: string;
  branch_id: string;
  department_id: string | null;
  code: string;
  name: string;
  device_id: string | null;
  etims_scu_id: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  created_at: string;
  updated_at: string;
}

export interface ScopedRoleAssignment {
  id: string;
  business_id: string;
  subject_uid: string;
  subject_type: 'user' | 'staff';
  staff_id: string | null;
  role_id: string;
  scope_type: OrgScopeType;
  scope_id: string;
  active: boolean;
  permissions: string[];
}

export interface PermissionEvaluationContext {
  uid: string;
  business_id: string;
  organisation_id: string;
  legal_entity_id: string;
  role: string;
  is_platform_admin?: boolean;
  branch_ids: string[];
  has_branch_registry?: boolean;
  branch_legal_entity_map?: Record<string, string>;
  assignments?: ScopedRoleAssignment[];
}

export interface PermissionEvaluationResult {
  allowed: boolean;
  normalizedKey: string;
  matchedScope?: OrgScopeType;
  reason?: string;
}

export const OWNER_EXCLUDED_KEYS: readonly string[] = [
  'purchase.po_create',
  'stock.receive_goods',
  'purchase.invoice_match',
  'stock.writeoff_request',
  'sell.take_payment',
  'till.blind_close',
  'people.credential_reset',
  'stock.count_blind',
  // Platform maintenance and Maze billing are not business-owner permissions.
  'migration.read',
  'migration.write',
];

export const CANONICAL_ROLE_PERMISSIONS: Record<CanonicalRoleCode, readonly string[]> = {
  admin: [...CANONICAL_PERMISSION_KEYS, 'admin.*', 'platform.*'],
  // Platform migration access is reserved for platform administrators; the owner retains the business subscription checkout permission.
  owner: CANONICAL_PERMISSION_KEYS.filter((k) => !OWNER_EXCLUDED_KEYS.includes(k)),
  manager: [
    'sales.create',
    'sales.read',
    'sales.void',
    'sales.discount',
    'purchases.create',
    'purchases.approve',
    'inventory.adjust',
    'ledger.post',
    'reports.view',
    // Retain legacy branch operations/profile workflows; structural branch administration is route-gated to owner/HR.
    'branches.manage',
    'shifts.manage',
    'sync.read',
    'sync.write',
    'devices.read',
    'devices.register',
  ],
  cashier: ['sales.create', 'sales.read', 'shifts.manage', 'sync.read', 'sync.write', 'devices.register'],
  accountant: [
    'sales.read',
    'purchases.approve',
    'ledger.post',
    'reports.view',
    'sync.read',
    'devices.read',
  ],
  auditor: ['sales.read', 'reports.view', 'sync.read', 'devices.read'],
};

const PERMISSION_ALIASES: Record<string, string> = {
  'sync:read': 'sync.read',
  'sync:write': 'sync.write',
  'sales:write': 'sales.create',
  'sales:create': 'sales.create',
  'sales:read': 'sales.read',
  'sales:void': 'sales.void',
  'sales:discount': 'sales.discount',
  'purchases:create': 'purchases.create',
  'purchases:approve': 'purchases.approve',
  'inventory:adjust': 'inventory.adjust',
  'ledger:post': 'ledger.post',
  'reports:view': 'reports.view',
  'reports:read': 'reports.view',
  'staff:manage': 'staff.manage',
  'branches:manage': 'branches.manage',
  'shifts:manage': 'shifts.manage',
  'migration:read': 'migration.read',
  'owner:migration:write': 'migration.write',
};

export function normalizePermissionKey(rawKey: string): string {
  const clean = String(rawKey || '').trim().toLowerCase();
  if (!clean) return '';
  if (PERMISSION_ALIASES[clean]) {
    return PERMISSION_ALIASES[clean];
  }
  return clean;
}

function assignmentGrantsKey(grantedKeys: readonly string[], normalizedKey: string): boolean {
  for (const rawGranted of grantedKeys) {
    const granted = normalizePermissionKey(rawGranted);
    if (!granted) continue;
    if (granted === '*' || granted === normalizedKey) {
      return true;
    }
    if (granted.endsWith('.*')) {
      const prefix = granted.slice(0, -1);
      if (normalizedKey.startsWith(prefix) || normalizedKey.startsWith(prefix.replace('.', ':'))) {
        return true;
      }
    }
  }
  return false;
}

function scopeMatchesTarget(
  assignment: ScopedRoleAssignment,
  ctx: PermissionEvaluationContext,
  branchId?: string
): boolean {
  const scopeId = String(assignment.scope_id || '').trim();
  if (!scopeId) return false;

  if (assignment.scope_type === 'organisation') {
    return Boolean(ctx.organisation_id) && scopeId === ctx.organisation_id;
  }

  if (assignment.scope_type === 'entity') {
    const targetEntityId =
      branchId && ctx.branch_legal_entity_map?.[branchId]
        ? ctx.branch_legal_entity_map[branchId]
        : ctx.legal_entity_id;
    return Boolean(targetEntityId) && scopeId === targetEntityId;
  }

  if (assignment.scope_type === 'business') {
    if (scopeId !== ctx.business_id) return false;
    if (
      branchId &&
      (ctx.has_branch_registry ? !ctx.branch_ids.includes(branchId) : ctx.branch_ids.length > 0 && !ctx.branch_ids.includes(branchId))
    ) {
      return false;
    }
    return true;
  }

  if (assignment.scope_type === 'branch') {
    if (!branchId) {
      return false;
    }
    return scopeId === branchId;
  }

  return false;
}

export function evaluatePermission(
  ctx: PermissionEvaluationContext,
  key: string,
  branchId?: string
): PermissionEvaluationResult {
  const normalizedKey = normalizePermissionKey(key);
  if (!normalizedKey) {
    return {
      allowed: false,
      normalizedKey: '',
      reason: 'Missing permission key',
    };
  }

  const cleanBranchId = typeof branchId === 'string' && branchId.trim() ? branchId.trim() : undefined;
  if (
    cleanBranchId &&
    (ctx.has_branch_registry ? !ctx.branch_ids.includes(cleanBranchId) : ctx.branch_ids.length > 0 && !ctx.branch_ids.includes(cleanBranchId))
  ) {
    return {
      allowed: false,
      normalizedKey,
      reason: `Branch '${cleanBranchId}' does not belong to business '${ctx.business_id}'`,
    };
  }

  const isAdminRestricted =
    normalizedKey.startsWith('admin:') ||
    normalizedKey.startsWith('admin.') ||
    normalizedKey.startsWith('platform:') ||
    normalizedKey.startsWith('platform.');

  if (isAdminRestricted) {
    if (ctx.is_platform_admin === true) {
      return { allowed: true, normalizedKey, matchedScope: 'organisation' };
    }
    return {
      allowed: false,
      normalizedKey,
      reason: `Platform admin privileges required for '${key}'`,
    };
  }

  const assignments = Array.isArray(ctx.assignments) ? ctx.assignments : [];
  if (assignments.length === 0) {
    return {
      allowed: false,
      normalizedKey,
      reason: `No active role assignments grant '${key}'`,
    };
  }

  for (const assignment of assignments) {
    if (!assignment.active) continue;
    if (!assignmentGrantsKey(assignment.permissions, normalizedKey)) continue;
    if (scopeMatchesTarget(assignment, ctx, cleanBranchId)) {
      return {
        allowed: true,
        normalizedKey,
        matchedScope: assignment.scope_type,
      };
    }
  }

  return {
    allowed: false,
    normalizedKey,
    reason: cleanBranchId
      ? `Role '${ctx.role}' lacks permission '${key}' on branch '${cleanBranchId}'`
      : `Role '${ctx.role}' lacks permission '${key}'`,
  };
}
