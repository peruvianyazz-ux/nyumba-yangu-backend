import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { canUse } from '../shared/orgRbac/uiAccess.ts';

type LoadedPermissions = {
  actorKey: string;
  permissions: string[];
};

/**
 * Resolve the acting staff member's effective permissions.
 * Owners bypass UI hiding. Staff fail closed while loading, offline, on an invalid token,
 * or when the server returns no permissions.
 */
export function useCan(
  token: string | null,
  staffToken: string | null,
  isStaffActor = Boolean(staffToken)
): (key: string) => boolean {
  const actorKey = `${token || ''}: ${staffToken || ''}`;
  const [loaded, setLoaded] = useState<LoadedPermissions | null>(null);

  useEffect(() => {
    setLoaded(null);
    if (!isStaffActor || !token || !staffToken) return;

    let cancelled = false;
    api
      .getMyPermissions(token, undefined, staffToken)
      .then((res) => {
        if (!cancelled && Array.isArray(res.permissions)) {
          setLoaded({ actorKey, permissions: res.permissions });
        }
      })
      .catch(() => {
        // Deliberately remain closed for staff. The server remains the enforcement boundary.
      });

    return () => {
      cancelled = true;
    };
  }, [actorKey, isStaffActor, staffToken, token]);

  const permissions =
    isStaffActor && loaded?.actorKey === actorKey ? loaded.permissions : null;

  return useCallback(
    (key: string) => (isStaffActor ? canUse(permissions, key) : true),
    [isStaffActor, permissions]
  );
}
