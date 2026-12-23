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
} as const;

export type UiSurface = keyof typeof UI_PERMISSIONS;

/** Unknown or empty permission data never grants a staff member access. Owners bypass this helper in useCan. */
export function canUse(permissions: readonly string[] | null, key: string): boolean {
  return Array.isArray(permissions) && permissions.includes(key);
}
