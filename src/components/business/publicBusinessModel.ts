// Pure logic for the public business page (A-3ui). Input is the server's public payload
// (GET /api/v2/business/:slug/public, built by buildPublicProfile).
export interface PublicBusinessPayload {
  slug: string;
  headline?: string;
  tagline?: string;
  about?: string;
  theme?: { accent?: string; surface?: string };
  sections?: string[];
  company_name?: string;
  logo?: string;
  colors?: string[];
  details?: Array<{ key: string; value: string }>;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Sections the payload can actually fill. The public payload carries only headline, tagline,
 * about and theme, so hours, contact, location, announcements and products have NO FIELD yet
 * and never render. Empty sections render nothing.
 */
export function visibleSections(page: PublicBusinessPayload): string[] {
  const listed = Array.isArray(page.sections) ? page.sections : [];
  const hasData: Record<string, boolean> = { about: Boolean(page.about && page.about.trim()) };
  return listed.filter((s) => hasData[s] === true);
}

/** Only well-formed hex colours reach the style attribute. */
export function safeColour(v: unknown): string | undefined {
  return typeof v === 'string' && HEX.test(v) ? v : undefined;
}

export function publicTitle(page: PublicBusinessPayload): string {
  return (page.company_name && page.company_name.trim()) || (page.headline && page.headline.trim()) || page.slug;
}
