import React, { createContext, useContext } from 'react';

/** Defaults to allowing everything: screens outside the staff workspace (owner, admin, household) are unaffected. */
export const PermissionContext = createContext<(key: string) => boolean>(() => true);

/**
 * Renders its children only when the acting person holds every permission in `need`
 * (space separated; `a|b` means either). Hiding only: the server route enforces the action.
 */
export function Allow({ need, children }: { need: string; children: React.ReactNode }) {
  const can = useContext(PermissionContext);
  return need.split(' ').every((part) => part.split('|').some(can)) ? <>{children}</> : null;
}
