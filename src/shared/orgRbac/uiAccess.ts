import type { VerticalQuickAction } from '../types.ts';

/** Permission each business UI surface needs. Hiding is convenience only; the server enforces actions. */
export const UI_PERMISSIONS = {
  summary: 'reports.view',
  market: 'purchases.create',
  sales: 'sales.read',
  purchases: 'purchases.approve',
  inventory: 'inventory.adjust',
  erp: 'reports.view',
  b2bInbox: 'purchases.create',
  staff: 'staff.manage',
  roles: 'staff.manage',
  etims: 'settings.api_credentials',
  mpesa: 'settings.api_credentials',
  card: 'settings.api_credentials',
  pos: 'settings.api_credentials',
  subscription: 'settings.subscription',
  itAdmin: 'devices.read',
} as const;

/** Every permission a quick action needs: the workspace it opens and what it does there. */
export const QUICK_ACTION_PERMISSIONS: Record<VerticalQuickAction['kind'], readonly string[]> = {
  pos_checkout: ['sales.read', 'sales.create'],
  scan_barcode: ['sales.read', 'sales.create'],
  wholesale_bulk_quote: ['sales.read', 'sales.create'],
  quick_sku: ['inventory.adjust'],
  transport_add_route: ['inventory.adjust'],
  event_publish_seats: ['inventory.adjust'],
  wholesale_van_load: ['inventory.adjust'],
  quick_expense: ['purchases.approve', 'purchases.create'],
  transport_dispatch: ['purchases.approve', 'purchases.create'],
  event_setup_cost: ['purchases.approve', 'purchases.create'],
  event_log_tickets: ['sales.read', 'sales.create'],
  hardware_erp_desk: ['reports.view'],
  export_pdf: ['reports.view'],
};

export type UiSurface = keyof typeof UI_PERMISSIONS;

/** Unknown or empty permission data never grants a staff member access. Owners bypass this helper in useCan. */
export function canUse(permissions: readonly string[] | null, key: string): boolean {
  return Array.isArray(permissions) && permissions.includes(key);
}

/** Permission needed to open an ERP module; every module not listed needs reports.view. */
export const ERP_MODULE_VIEW: Partial<Record<string, string>> = {
  receivables: 'sales.read',
  crm_sales: 'sales.read',
  fleet: 'sales.read',
  pharmacy: 'sales.read',
};


export type BusinessWorkspaceTab = 'purchases' | 'inventory' | 'sales' | 'market' | 'b2b_inbox' | 'summary' | 'erp' | 'more' | 'it_admin';

/** Role-specific workspace gate. Navigation filtering is backed by this same content-level decision. */
export function canOpenBusinessTab(
  role: string,
  roleResolved: boolean,
  tab: BusinessWorkspaceTab,
  hasPermission: (key: string) => boolean,
): boolean {
  if (!roleResolved) return false;
  if (role === 'it_admin') return tab === 'it_admin' && hasPermission('devices.read');
  if (tab === 'it_admin') return role === 'owner' && hasPermission('devices.read');
  if (role === 'accountant' || role === 'auditor') {
    return (tab === 'erp' || tab === 'summary') && hasPermission('reports.view');
  }
  if (tab === 'more') return true;
  const required: Partial<Record<BusinessWorkspaceTab, string>> = {
    sales: 'sales.read',
    purchases: 'purchases.approve',
    inventory: 'inventory.adjust',
    market: 'purchases.create',
    b2b_inbox: 'purchases.create',
    summary: 'reports.view',
    erp: 'reports.view',
  };
  const key = required[tab];
  return !key || hasPermission(key);
}
