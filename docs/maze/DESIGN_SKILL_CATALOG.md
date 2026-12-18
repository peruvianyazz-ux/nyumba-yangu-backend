# Design skill catalogue and usage map

This catalogue describes the complete set of imported agent skills and the design domains they cover. Read the skill's own `SKILL.md` for its full workflow and load its references on demand.

## Taste Skill family

### `.agents/skills/taste-skill/SKILL.md`
Use for original art direction, distinctive composition, visual storytelling, layout selection, design critique, responsive recomposition, visual asset direction, dashboard craft and local visual quality checks.

Reference domains include:
- Architecture and page structure: architecture, layouts, layout-v4, sections, sections-library, story, scenes, scene, moments, compose and frameworks.
- Visual composition and surfaces: backgrounds, cards, grounds, craft, expressive treatments, effects-creative, effects-objects, effects-usage and drawing.
- Type and graphics: type-elements, icons, diagrams and picture-idea.
- Image direction: photos, scenes and visual-grounding references.
- Product interaction and motion: interactions, motion, performance and kit.
- Copy and language: copy, copy-moves, copy-registers, copy-tells and copy-voice.
- Systems and reference retrieval: system, library, studio, tools and gate.
- Structured catalogs: blocks, directions, generic, ideas, moves, norms, palettes, patterns, sites, stories, studied-moves, styles and type.
- Quality: craft checklist and the full linked craft guidance.

### `.agents/skills/taste-copywriting/SKILL.md`
Use for product voice, clear and credible copy, concise labels, hierarchy in text, calls to action, and avoiding generic or inflated interface language.

### Taste subskills
- `brand-mark`: marks and identity symbols.
- `character`: character design and drawing.
- `data-picture`: communicating data visually.
- `illustrate`: illustration direction and construction.
- `image-direction`: visual direction for imagery.
- `index`: choosing and navigating the relevant subskill.
- `mascot`: mascot design.
- `objects`: product/object representation.
- `operations`: operational interface and workflow-oriented design.
- `photographic`: photography and photo treatment.
- `print`: print-oriented composition.
- `signal`: visual signaling and information emphasis.
- `space`: spatial composition.
- `type`: typography.
- `workspace`: workspace and tool-interface composition.

## UI/UX Pro Max family

- `ui-ux-pro-max`: product-type reasoning, UI patterns, accessibility, responsive behavior, color, typography, iconography, charts, motion and stack-specific recommendations. Its catalogs are stored alongside the skill.
- `brand`: brand strategy, visual identity, brand voice, asset organization, logo usage, palette management, typography, approval and consistency.
- `design-system`: token architecture, primitive/semantic/component tokens, component specifications, state/variant definitions and design-system construction.
- `design`: logo and icon design, visual identity, creative image prompts, banners, slides and design deliverable workflows.
- `ui-styling`: UI implementation styling guidance, component theming, responsive styling and accessibility references. Its Tailwind/shadcn examples are not a mandate for Maze to adopt those technologies or components.
- `banner-design`: banner dimensions, formats and art direction.
- `slides`: presentation structure, slide strategy, layouts, typography and copywriting.

### UI/UX Pro Max structured data
The local data includes product/interface categories, style taxonomy, color systems, typography/font metadata, icons, landing-page patterns, chart patterns, motion recommendations, React performance rules, UX guidelines, design reasoning and stack-specific references. Stack data is reference-only; Maze implementation must target its actual React/TypeScript conventions.

## Motion skill family

### `.agents/skills/design-motion-principles/SKILL.md`
Two modes:
- **Create:** design and implement purposeful motion for components and transitions.
- **Audit:** inspect existing motion, identify defects and produce actionable recommendations.

Supporting references:
- Motion cookbook and creation gotchas.
- Audit checklist and anti-checklist.
- Emil Kowalski: restraint, interaction frequency and speed.
- Jakub Krehel: production polish and subtle refinement.
- Jhey Tompkins: expressive CSS and playful experimentation.
- Accessibility: reduced motion and vestibular safety.
- Performance: compositing, layout thrash and GPU-conscious animation.
- Output/report templates and visual demo shell.

Use context-sensitive judgement. High-frequency ERP/POS operations prioritize speed, low interruption and clarity; decorative motion must never delay task completion.

## Existing Maze-specific skills
- `maze-ui-ux`: Maze-aware interface implementation and responsive behavior.
- `maze-visual-quality`: art direction and visual quality review.
- `maze-motion`: Maze-aware motion constraints and review.

These are the integration layer: they resolve conflicts in favor of Maze's existing system and workflows.

## Awesome Claude Design reference collection
`docs/maze/design-skill-sources/awesome-claude-design-README.md` indexes 68 design references. Treat these as comparative inspiration only. Do not copy proprietary logos, fonts, brand identity or complete competitor screens into Maze.
