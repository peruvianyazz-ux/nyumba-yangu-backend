import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { canUse } from '../shared/orgRbac/uiAccess.ts';

type LoadedPermissions = {
  actorKey: string;
  permissions: string[];
};

/**
 * Last known permissions for this sign-in, so a till that goes offline keeps its buttons.
 * A UI hint only: the server checks every action. The key is a hash, never the tokens.
 */
const cacheKey = (actorKey: string) => {
  let hash = 5381;
  for (let i = 0; i < actorKey.length; i += 1) hash = ((hash << 5) + hash + actorKey.charCodeAt(i)) | 0;
  return `maze_perms_${hash >>> 0}`;
};

function readCached(actorKey: string): LoadedPermissions | null {
  try {
    const list: unknown = JSON.parse(sessionStorage.getItem(cacheKey(actorKey)) || 'null');
    return Array.isArray(list) ? { actorKey, permissions: list.map(String) } : null;
  } catch {
    return null;
  }
}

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
    setLoaded(readCached(actorKey));

    let cancelled = false;
    api
      .getMyPermissions(token, undefined, staffToken)
      .then((res) => {
        if (!cancelled && Array.isArray(res.permissions)) {
          setLoaded({ actorKey, permissions: res.permissions });
          try {
            sessionStorage.setItem(cacheKey(actorKey), JSON.stringify(res.permissions));
          } catch {
            // storage unavailable: permissions are simply fetched again next time
          }
        }
      })
      .catch((err: { status?: number }) => {
        // Refused: drop what was cached. Offline or server trouble: keep it.
        if (!cancelled && (err?.status === 401 || err?.status === 403)) {
          setLoaded(null);
          sessionStorage.removeItem(cacheKey(actorKey));
        }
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
