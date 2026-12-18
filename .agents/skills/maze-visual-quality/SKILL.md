---
name: maze-visual-quality
description: Create or critique distinctive, polished Maze application interfaces while preserving Maze's established product identity and task-focused layouts.
---

# Maze visual quality and art direction

Invoke for new or substantially revised interface composition, visual hierarchy, dense dashboard readability, image treatment or visual QA. This skill does not authorize broad redesigns.

## Non-negotiable constraints
- `DESIGN.md` is the source of truth for colors, type, spacing, surface idioms, navigation and portal distinctions.
- Keep the Maze interface recognizable. Do not import a reference product's branding, palette, typography, layout wholesale or component language.
- No generic marketing landing-page conventions on operational ERP/POS screens. In particular, do not add hero banners, oversized introductions, decorative gradients, gratuitous card grids or arbitrary section quotas.
- Do not replace working content with invented metrics, fake product claims, fabricated customer logos or decorative placeholder data.
- Existing image assets and licensing/attribution requirements must be respected.

## Composition method
1. Start with the user's task and the screen's information hierarchy, not a trendy visual style.
2. Identify the most important value, decision or action and make it easy to scan.
3. Group related labels, values, units, filters and actions. Keep table figures aligned and numeric data legible.
4. Use spacing, alignment, typography and existing semantic tokens before adding borders, shadows or decoration.
5. Remove redundant visual elements only when doing so does not remove information, affordances or functionality.
6. For photography, preserve the existing image pipeline, aspect ratio, crop behavior and content rights. Never introduce remote image fetching or tracking for visual polish.
7. Compare the changed screen against adjacent Maze screens to preserve visual continuity.

## Review checklist
- Is the primary task obvious without a decorative page introduction?
- Is hierarchy clear at normal zoom and at narrow widths?
- Are headings, values, labels and metadata distinct without relying on tiny type?
- Are dense data and long labels readable and correctly aligned?
- Are controls visibly interactive and in predictable locations?
- Are empty, loading, error, disabled and success states visually coherent?
- Does the result retain the correct portal-specific Maze idiom?
- Does the screen remain useful with real-world long names, amounts and data density?

## References
Use the optional design examples catalogued in `docs/maze/AI_DESIGN_SKILLS.md` as inspiration only. Inspect a reference for one useful principle (hierarchy, density, typography or interaction), then adapt it to Maze. Never copy a complete design system or assume a reference's visual rules fit every Maze portal.

## Validation
Prefer local browser inspection with synthetic data and existing project tooling. Do not run third-party skill scripts, hooks, installers or browser agents automatically. Record viewport sizes and visible defects; do not claim visual validation without inspecting the rendered result.
