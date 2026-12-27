import React, { createContext, useContext } from 'react';

/** Defaults to allowing everything: screens outside the staff workspace (owner, admin, household) are unaffected. */
export const PermissionContext = createContext<(key: string) => boolean>(() => true);

/** Holding none of these means the person only reads: they get no controls that save, run or open a form. */
const ACTION_KEYS = [
  'sales.create', 'sales.void', 'sales.discount', 'purchases.create', 'purchases.approve',
  'inventory.adjust', 'ledger.post', 'shifts.manage', 'staff.manage', 'branches.manage',
];

export function holdsNeed(can: (key: string) => boolean, need: string): boolean {
  // Stored attachments are opened through a sync read; readers keep that.
  if (need !== 'sync.read' && !ACTION_KEYS.some(can)) return false;
  return need.split(' ').every((part) => part.split('|').some(can));
}

/**
 * Renders its children only when the acting person holds every permission in `need`
 * (space separated; `a|b` means either). Hiding only: the server route enforces the action.
 */
export function Allow({ need, children }: { need: string; children: React.ReactNode }) {
  const can = useContext(PermissionContext);
  return holdsNeed(can, need) ? <>{children}</> : null;
}
