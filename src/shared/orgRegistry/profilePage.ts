import { isLogoDataUrl, parseColors, parseDetails, MAX_BRAND_COLORS, type BrandDetail } from './branding.ts';

// Pure validation for the business public dashboard page (A-3). Nothing here touches the database.
export const PROFILE_PUBLIC_FIELDS = ['headline', 'tagline', 'about', 'theme', 'sections', 'company_name', 'logo', 'colors', 'details'] as const;
export type ProfilePublicField = (typeof PROFILE_PUBLIC_FIELDS)[number];
export const PROFILE_SECTION_KEYS = ['about', 'hours', 'contact', 'location', 'announcements', 'products', 'signin'] as const;
const RESERVED_SLUGS = new Set(['admin', 'api', 'app', 'login', 'maze', 'mall', 'www', 'support', 'public', 'new', 'null', 'undefined']);

export interface ProfilePageInput {
  slug: string | null;
  headline: string;
  tagline: string;
  about: string;
  theme: { accent: string | null; surface: string | null };
  sections: string[];
  publicFields: ProfilePublicField[];
  published: boolean;
  companyName: string;
  logo: string;
  colors: string[];
  details: BrandDetail[];
}

export type ProfileValidation = { ok: true; value: ProfilePageInput } | { ok: false; code: string; message: string };

const HEX = /^#[0-9a-fA-F]{6}$/;
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');

export function normalizeProfileSlug(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s === '' ? null : s;
}

export function validateProfilePage(body: Record<string, unknown>): ProfileValidation {
  const slug = normalizeProfileSlug(body.slug);
  if (slug !== null && (!/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/.test(slug) || RESERVED_SLUGS.has(slug))) {
    return { ok: false, code: 'INVALID_SLUG', message: RESERVED_SLUGS.has(slug) ? 'That page link name is reserved. Choose another.' : 'The page link name needs 3 to 40 letters, numbers or hyphens.' };
  }
  const themeIn = (body.theme && typeof body.theme === 'object' ? body.theme : {}) as Record<string, unknown>;
  const colour = (v: unknown): string | null | 'bad' => (v == null || v === '' ? null : typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : 'bad');
  const accent = colour(themeIn.accent);
  const surface = colour(themeIn.surface);
  if (accent === 'bad' || surface === 'bad') return { ok: false, code: 'INVALID_THEME', message: 'Colours must be #RRGGBB.' };

  const sections = Array.isArray(body.sections) ? body.sections : [];
  if (sections.some((s) => typeof s !== 'string' || !(PROFILE_SECTION_KEYS as readonly string[]).includes(s))) {
    return { ok: false, code: 'INVALID_SECTION', message: 'Unknown section.' };
  }
  const fields = Array.isArray(body.public_fields) ? body.public_fields : [];
  if (fields.some((f) => typeof f !== 'string' || !(PROFILE_PUBLIC_FIELDS as readonly string[]).includes(f))) {
    return { ok: false, code: 'INVALID_PUBLIC_FIELD', message: 'Unknown public field.' };
  }
  const logo = body.logo == null || body.logo === '' ? '' : body.logo;
  if (logo !== '' && !isLogoDataUrl(logo)) return { ok: false, code: 'INVALID_LOGO', message: 'Upload a smaller PNG, JPEG or WebP logo.' };
  const colors = body.colors == null ? [] : body.colors;
  if (!Array.isArray(colors) || colors.length > MAX_BRAND_COLORS || parseColors(colors).length !== colors.length) {
    return { ok: false, code: 'INVALID_COLORS', message: 'Choose at most 3 colours.' };
  }
  return {
    ok: true,
    value: {
      companyName: text(body.company_name, 80),
      logo: logo as string,
      colors: parseColors(colors).map((c) => c.toUpperCase()),
      details: parseDetails(body.details),
      slug,
      headline: text(body.headline, 80),
      tagline: text(body.tagline, 140),
      about: text(body.about, 1200),
      theme: { accent, surface },
      sections: Array.from(new Set(sections as string[])),
      publicFields: Array.from(new Set(fields as ProfilePublicField[])),
      published: body.published === true,
    },
  };
}

/** Builds the public payload: only fields the owner marked public, and only non-empty ones. */
export function buildPublicProfile(row: {
  slug: string; headline: string | null; tagline: string | null; about: string | null;
  theme_json: string; sections_json: string; public_fields_json: string;
  company_name?: string | null; logo?: string | null; colors_json?: string | null; details_json?: string | null;
}): Record<string, unknown> {
  const parse = <T,>(s: string, fallback: T): T => { try { return JSON.parse(s) as T; } catch { return fallback; } };
  const allowed = new Set(parse<string[]>(row.public_fields_json, []).filter((f) => (PROFILE_PUBLIC_FIELDS as readonly string[]).includes(f)));
  const out: Record<string, unknown> = { slug: row.slug };
  for (const f of ['headline', 'tagline', 'about'] as const) {
    const v = (row[f] || '').trim();
    if (allowed.has(f) && v) out[f] = v;
  }
  if (allowed.has('theme')) {
    const t = parse<{ accent?: string | null; surface?: string | null }>(row.theme_json, {});
    const theme: Record<string, string> = {};
    if (t.accent && HEX.test(t.accent)) theme.accent = t.accent;
    if (t.surface && HEX.test(t.surface)) theme.surface = t.surface;
    if (Object.keys(theme).length) out.theme = theme;
  }
  if (allowed.has('sections')) {
    const s = parse<string[]>(row.sections_json, []).filter((k) => (PROFILE_SECTION_KEYS as readonly string[]).includes(k));
    if (s.length) out.sections = s;
  }
  const name = (row.company_name || '').trim();
  if (allowed.has('company_name') && name) out.company_name = name;
  if (allowed.has('logo') && isLogoDataUrl(row.logo)) out.logo = row.logo;
  const colors = allowed.has('colors') ? parseColors(row.colors_json) : [];
  if (colors.length) out.colors = colors;
  const details = allowed.has('details') ? parseDetails(row.details_json).filter((d) => d.public).map(({ key, value }) => ({ key, value })) : [];
  if (details.length) out.details = details;
  return out;
}
