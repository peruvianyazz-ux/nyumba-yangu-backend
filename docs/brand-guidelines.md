# Maze® Brand Guidelines

> Brand reference for content, identity and asset use. The platform-wide implementation authority remains `DESIGN.md`; this guide summarizes the brand rules and must stay aligned with it.

## Brand identity

- **Primary name:** Maze®
- **Consumer product descriptor:** Nyumba Yangu
- **Marketplace name:** Maze Mall
- **Marketplace tagline:** “Shop smarter. Live better.”
- **Business product name:** Maze® Business (or the active vertical's configured `appTitle`).
- **Brand mark:** Use the approved Maze mark from `/icon.png` (and the corresponding approved PWA icon assets). Do not redraw, approximate, stretch, recolor, crop, or substitute a generic shopping icon for the brand mark.
- **Wordmark:** Set “Maze” in the product's existing Plus Jakarta Sans typography, preserving the registered mark where the established lockup uses it.
- Keep the mark, product name and applicable descriptor/tagline together wherever the header has room. At narrow widths, reduce surrounding gaps before hiding or wrapping the brand lockup.

## Voice and messaging

- Clear, practical, confident and helpful.
- Lead with the user's task or value; avoid inflated claims, filler and generic AI marketing language.
- Use concise English by default and Kiswahili when the user selects it.
- Keep established copy such as “Shop smarter. Live better.” exact.
- Do not invent ratings, discounts, availability, customer endorsements, or product claims.

## Color and visual identity

Follow the surface-specific color system in `DESIGN.md` and the semantic tokens in `src/styles/tokens.css`.

### Consumer / Maze Mall

- Canvas: `#F8F8F8` light / `#000000` dark.
- Cards: `#FFFFFF` light / `#0A0A0A` dark.
- Secondary surfaces: `#F0F0F2` light / `#141414` dark.
- Primary ink: `#141414` light / `#FFFFFF` dark.
- Muted text: `#7A7A7E` light / `#B4B4BA` dark.
- Hairline borders: `#E5E5E7` light / `#2C2C2E` dark.
- Promotion tags: `#FFE4E6` background with `#BE123C` text in light mode; use the dark twin defined in `DESIGN.md`.
- Keep product photography on a neutral media surface; use the existing image pipeline and preserve image rights.

### Maze Business

- Preserve the Actuarial Flat Merchant visual idiom.
- Use the active vertical's configured theme and existing business semantic colors.
- Merchant forest green `#0F5132` and business emerald `#2EAB48` retain their established action/status roles.
- Use flat, information-dense operational surfaces; prioritize alignment, legible numbers and clear action hierarchy.

### Messenger and system surfaces

- Preserve the Neutral Black Messenger palette and the portal-specific tokens in `DESIGN.md`.
- Do not blend consumer storefront, merchant ERP and messenger palettes into one generic theme.

## Typography and layout

- Use Plus Jakarta Sans for interface copy and headings; IBM Plex Mono for codes and tabular identifiers.
- Use the established fluid type scale in `DESIGN.md` and semantic typography tokens.
- Keep SKU codes, prices, quantities, percentages, margins and financial figures tabular.
- Prefer concise labels and one-line navigation labels. Prevent mid-word wrapping; use responsive spacing or progressive disclosure instead of squeezing text.
- Preserve the 4px/8px spacing rhythm, established card radii and portal-specific density.
- Avoid unnecessary banners, oversized introductions, decorative gradients, gratuitous card grids and horizontal scrolling. Any user-requested promotional feature must remain a compact, task-relevant placement and must not replace operational content.

## Logo and asset handling

- Use only approved Maze brand assets already in the repository.
- Current app mark: `public/icon.png`; related PWA variants are in `public/icons/`, `public/favicon.png`, `public/apple-touch-icon.png` and the corresponding Business icon files.
- Preserve the official aspect ratio and clear space. Use `object-fit: contain` for a mark where cropping could remove its silhouette.
- Never generate a substitute mark or use a store/vendor icon as the platform logo.
- Category illustrations should be category-specific pictorial assets (for example, a laptop for Electronics), not vendor logos and not a generic dropdown glyph. Use existing configured vertical assets or approved local illustrations; do not invent claims or fetch remote tracking imagery.

## Surface finish and motion

- Keep surfaces restrained and functional.
- Glass effects are limited to appropriate controls/overlays. For pitch-black primary controls, a barely visible specular rim, subtle inset highlight and restrained shadow are permitted; the control must remain clearly black with readable white text.
- Do not use loud glow, neon outlines, strong blur, decorative gradients or large floating-glass panels.
- Respect reduced-motion and reduced-transparency preferences. Focus indicators must remain visible.

## Accessibility and quality

- Normal text contrast: at least 4.5:1; large text and meaningful non-text controls: at least 3:1 where applicable.
- Touch targets: at least 44×44pt (iOS) / 48×48dp (Android) for primary mobile controls; maintain at least 8px separation between adjacent targets.
- All icon-only controls need accessible names and exposed expanded/selected states where applicable.
- Support keyboard operation, visible focus, screen-reader order, safe areas and browser back/forward behavior.
- Test light and dark modes independently at narrow phone, large phone, tablet and desktop widths.

## Governance

1. User-approved requirements take precedence, provided they do not break security, accessibility, existing product behavior or architecture.
2. `DESIGN.md` is the authoritative source for full platform visual rules and portal distinctions.
3. `src/styles/tokens.css` is the semantic token implementation; update tokens deliberately and verify both themes.
4. Imported skills and external design references are advisory. They must never override Maze's identity, workflows or constraints.
5. Review every brand or token change against adjacent Maze screens before merging.
