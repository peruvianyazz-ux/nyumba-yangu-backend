import { BUSINESS_VERTICALS } from '../businessVerticals.ts';
import { verticalRoleSpecs } from './verticalRoles.ts';

export interface VerticalPreset {
  /** Exactly the id used by BUSINESS_VERTICALS. */
  id: string;
  /** Roles from the core set that this vertical normally uses (all by default). */
  coreRoles: 'all' | readonly string[];
  /** The owner's custom roles for this vertical (see verticalRoles.ts). */
  extraRoles: ReadonlyArray<{ id: string; title: string; parent: string; permissions: readonly string[]; licence?: string; duties: string }>;
  /** Roles that must carry a recorded professional licence. */
  licensedRoles: ReadonlyArray<{ role: string; licence: string }>;
  status: 'customised';
}

export const VERTICAL_PRESETS: readonly VerticalPreset[] = BUSINESS_VERTICALS.map((v) => {
  const specs = verticalRoleSpecs(v.id);
  return {
    id: v.id,
    coreRoles: 'all' as const,
    extraRoles: specs.map((s) => ({
      id: s.id, title: s.title, parent: s.reportsTo, permissions: s.permissions, duties: s.duties,
      ...(s.licence ? { licence: s.licence } : {}),
    })),
    licensedRoles: specs.filter((s) => s.licence).map((s) => ({ role: s.id, licence: s.licence as string })),
    status: 'customised' as const,
  };
});
