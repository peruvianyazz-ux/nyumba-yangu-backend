import { BUSINESS_VERTICALS } from '../businessVerticals.ts';

export interface VerticalPreset {
  /** Exactly the id used by BUSINESS_VERTICALS. */
  id: string;
  /** Roles from the core set that this vertical normally uses (all by default). */
  coreRoles: 'all' | readonly string[];
  /** Extra vertical roles. Empty until the owner's role list for this vertical is supplied (docs/maze/ROLE_PRESETS_INPUT.md). */
  extraRoles: ReadonlyArray<{ id: string; title: string; parent: string; permissions: readonly string[]; licence?: string }>;
  /** Roles that must carry a recorded professional licence. */
  licensedRoles: ReadonlyArray<{ role: string; licence: string }>;
  status: 'core_only' | 'customised';
}

const LICENSED: Record<string, VerticalPreset['licensedRoles']> = {
  'Pharmacy & Chemists': [{ role: 'pharmacist', licence: 'pharmacist' }],
  'Agrovet & Farm': [{ role: 'agrovet_dispenser', licence: 'agrovet' }],
};

export const VERTICAL_PRESETS: readonly VerticalPreset[] = BUSINESS_VERTICALS.map((v) => ({
  id: v.id,
  coreRoles: 'all' as const,
  extraRoles: LICENSED[v.id]
    ? [{ id: LICENSED[v.id][0].role, title: LICENSED[v.id][0].role === 'pharmacist' ? 'Pharmacist' : 'Licensed Agrovet Dispenser', parent: 'branch_manager',
        permissions: ['sales.read', 'sync.read', 'sell.build_quote', ...(v.id === 'Pharmacy & Chemists' ? ['pharmacy.dispense'] : [])],
        licence: LICENSED[v.id][0].licence }]
    : [],
  licensedRoles: LICENSED[v.id] || [],
  status: LICENSED[v.id] ? ('customised' as const) : ('core_only' as const),
}));
