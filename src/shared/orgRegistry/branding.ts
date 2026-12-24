// Company branding: the owner's name, logo, description, up to three colours and business details.
export const MAX_BRAND_COLORS = 3;
export const MAX_LOGO_CHARS = 150_000;
export const DETAIL_KEYS = ['phone', 'email', 'website', 'address', 'hours', 'services'] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];
export const DETAIL_LABELS: Record<DetailKey, string> = {
  phone: 'Phone', email: 'Email', website: 'Website', address: 'Address', hours: 'Opening hours', services: 'Products and services',
};
export interface BrandDetail { key: DetailKey; value: string; public: boolean }
export interface CompanyBranding {
  company_name: string;
  logo: string;
  description: string;
  colors: string[];
  details: Array<{ key: DetailKey; value: string }>;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function isLogoDataUrl(v: unknown): v is string {
  return typeof v === 'string' && v.length <= MAX_LOGO_CHARS && LOGO.test(v);
}

export function parseColors(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { return []; }
  }
  return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string' && HEX.test(c)).slice(0, MAX_BRAND_COLORS) : [];
}

export function parseDetails(raw: unknown): BrandDetail[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(list)) return [];
  const out = new Map<DetailKey, BrandDetail>();
  for (const item of list as Array<Record<string, unknown>>) {
    const key = item?.key as DetailKey;
    const value = typeof item?.value === 'string' ? item.value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) : '';
    if (DETAIL_KEYS.includes(key) && value) out.set(key, { key, value, public: item.public === true });
  }
  return [...out.values()];
}

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The colour, darkened only as far as needed for white text on it (and it on white) to be readable. */
export function readableShade(hex: string): string {
  let rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const toHex = () => `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  while (1.05 / (luminance(toHex()) + 0.05) < 4.5) rgb = rgb.map((n) => Math.floor(n * 0.92));
  return toHex();
}

/** CSS variables for the workspace. Empty when no colour is chosen, so the default theme stays. */
export function brandCssVars(colors: readonly string[]): Record<string, string> {
  const clean = parseColors([...colors]);
  if (!clean.length) return {};
  const [one, two = one, three = two] = clean.map(readableShade);
  return {
    '--brand-1': one, '--brand-2': two, '--brand-3': three,
    '--maze-accent': one, '--maze-accent-ink': '#ffffff',
  };
}
