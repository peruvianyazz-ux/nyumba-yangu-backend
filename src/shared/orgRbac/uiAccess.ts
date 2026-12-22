/** Permission each business UI surface needs. Hiding is convenience only; the server enforces actions. */
export const UI_PERMISSIONS = {
  summary: 'reports.view',
  market: 'purchases.create',
  staff: 'staff.manage',
  roles: 'staff.manage',
  etims: 'settings.api_credentials',
  mpesa: 'settings.api_credentials',
  card: 'settings.api_credentials',
  pos: 'settings.api_credentials',
} as const;

export type UiSurface = keyof typeof UI_PERMISSIONS;

/**
 * null means unknown (owner, loading, offline, older backend); an empty list is what a branch-scoped member gets
 * from a business-wide lookup. Both keep the existing role-flag behaviour instead of hiding everything.
 */
export function canUse(permissions: readonly string[] | null, key: string): boolean {
  return !permissions || permissions.length === 0 || permissions.includes(key);
}
