import { parseColors, parseDetails, type BrandDetail } from '../../shared/orgRegistry/branding.ts';
// Pure logic for the owner's public page editor (A-3ui). Server contract:
// docs/maze/business-dashboard-contract.md (profile-page GET and PUT).
import type { I18nKey } from '../../lib/i18n.ts';

export const PROFILE_SECTION_KEYS = ['about', 'hours', 'contact', 'location', 'announcements', 'products', 'signin'] as const;
export const PROFILE_PUBLIC_FIELDS = ['headline', 'tagline', 'about', 'theme', 'sections', 'company_name', 'logo', 'colors', 'details'] as const;
export type ProfileSectionKey = (typeof PROFILE_SECTION_KEYS)[number];
export type ProfilePublicFieldKey = (typeof PROFILE_PUBLIC_FIELDS)[number];

export const PROFILE_LIMITS = { headline: 80, tagline: 140, about: 1200 } as const;

export interface ProfileEditorState {
  slug: string;
  headline: string;
  tagline: string;
  about: string;
  accent: string;
  surface: string;
  sections: ProfileSectionKey[];
  publicFields: ProfilePublicFieldKey[];
  published: boolean;
  companyName?: string;
  logo?: string;
  colors?: string[];
  details?: BrandDetail[];
}

/** Raw row from GET /api/v2/business/profile-page. JSON columns arrive as strings. */
export interface ProfileRow {
  slug?: string | null;
  headline?: string | null;
  tagline?: string | null;
  about?: string | null;
  theme_json?: string | null;
  sections_json?: string | null;
  public_fields_json?: string | null;
  published?: number | boolean | null;
  company_name?: string | null;
  logo?: string | null;
  colors_json?: string | null;
  details_json?: string | null;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

function parseList<T extends string>(raw: string | null | undefined, allowed: readonly T[]): T[] {
  try {
    const value: unknown = JSON.parse(raw || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((v): v is T => typeof v === 'string' && (allowed as readonly string[]).includes(v));
  } catch {
    return [];
  }
}

function parseTheme(raw: string | null | undefined): { accent: string; surface: string } {
  try {
    const value = JSON.parse(raw || '{}') as { accent?: unknown; surface?: unknown };
    return {
      accent: typeof value.accent === 'string' ? value.accent : '',
      surface: typeof value.surface === 'string' ? value.surface : '',
    };
  } catch {
    return { accent: '', surface: '' };
  }
}

export function toEditorState(row: ProfileRow | null): ProfileEditorState {
  const theme = parseTheme(row?.theme_json);
  return {
    slug: row?.slug || '',
    headline: row?.headline || '',
    tagline: row?.tagline || '',
    about: row?.about || '',
    accent: theme.accent,
    surface: theme.surface,
    sections: parseList(row?.sections_json, PROFILE_SECTION_KEYS),
    publicFields: parseList(row?.public_fields_json, PROFILE_PUBLIC_FIELDS),
    published: row?.published === 1 || row?.published === true,
    companyName: row?.company_name || '',
    logo: row?.logo || '',
    colors: parseColors(row?.colors_json).length ? parseColors(row?.colors_json) : parseColors([theme.accent]),
    details: parseDetails(row?.details_json),
  };
}

export type ProfileValidation =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; messageKey: I18nKey };

/** Turns whatever the owner types (a shop name or a web address) into a valid page link name. */
export function toPageSlug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '')
    .replace(/(\.(co|or|ac|go|ne))?\.(ke|com|org|net)$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** Client-side checks that mirror the server. The server still decides; its message is shown on failure. */
export function toSaveBody(state: ProfileEditorState): ProfileValidation {
  const accent = state.accent.trim();
  const surface = state.surface.trim();
  if ((accent && !HEX.test(accent)) || (surface && !HEX.test(surface))) {
    return { ok: false, messageKey: 'profile.error.colour' };
  }
  const slug = toPageSlug(state.slug);
  if (state.published && !slug) return { ok: false, messageKey: 'profile.error.slug_required' };
  return {
    ok: true,
    body: {
      slug: slug || null,
      headline: state.headline.trim().slice(0, PROFILE_LIMITS.headline),
      tagline: state.tagline.trim().slice(0, PROFILE_LIMITS.tagline),
      about: state.about.trim().slice(0, PROFILE_LIMITS.about),
      theme: { accent: accent || null, surface: surface || null },
      sections: state.sections,
      public_fields: state.publicFields,
      published: state.published,
      company_name: (state.companyName || '').trim(),
      logo: state.logo || '',
      colors: state.colors || [],
      details: state.details || [],
    },
  };
}

export function toggle<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}
