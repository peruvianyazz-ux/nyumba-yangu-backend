import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { canUse } from '../shared/orgRbac/uiAccess.ts';

/**
 * can(key) for the staff member acting on this device (keyed by their signed token). With none, the business account
 * (owner) is acting and nothing is hidden.
 */
export function useCan(token: string | null, staffKey: string | null): (key: string) => boolean {
  const [loaded, setLoaded] = useState<{ staffKey: string; permissions: string[] } | null>(null);

  useEffect(() => {
    setLoaded(null);
    if (!token || !staffKey) return;
    let cancelled = false;
    api
      .getMyPermissions(token)
      .then((res) => {
        if (!cancelled) setLoaded({ staffKey, permissions: res.permissions });
      })
      .catch(() => {
        // Unknown: keep the existing behaviour. The server still refuses what is not allowed.
      });
    return () => {
      cancelled = true;
    };
  }, [token, staffKey]);

  // Never apply one member's permissions to the next one on a shared till.
  const permissions = loaded && loaded.staffKey === staffKey ? loaded.permissions : null;
  return useCallback((key: string) => canUse(permissions, key), [permissions]);
}
