---
name: maze-motion
description: Design or audit purposeful, accessible motion for Maze interfaces, transitions and micro-interactions without slowing high-frequency business workflows.
---

# Maze motion and interaction

Use only when the task explicitly involves animation, transitions, hover/focus feedback, loading motion, drawers, dialogs, tabs or motion QA. Do not add animation merely because a component can animate.

## Authority and constraints
- Follow `DESIGN.md`, `docs/maze/RULES.md` and the existing component implementation.
- This skill does not authorize a new animation library, runtime dependency, global CSS reset or broad refactor.
- Preserve existing behavior, focus management, navigation, data and permissions.
- Never let motion delay a POS sale, checkout, stock update, ledger action, keyboard command or other frequent operation.

## Decide before animating
1. What state change does motion communicate?
2. How often does the user trigger it?
3. Does it help orientation, continuity or feedback?
4. Can the same result be communicated more clearly without motion?
5. What happens when reduced motion is enabled?

Frequent interactions should be instant or nearly instant. Occasional transitions may use subtle movement when it improves continuity. Expressive motion is exceptional and must fit the surface.

## Implementation rules
- Honor `prefers-reduced-motion: reduce`; provide a meaningful non-animated equivalent.
- Prefer opacity and transform for lightweight transitions. Avoid animating layout dimensions or triggering repeated layout work without a measured reason.
- Do not use perpetual loops, attention-grabbing pulses, parallax, scroll hijacking, spring overshoot or decorative motion in operational screens.
- Keep durations and easing consistent with neighboring components; do not impose one universal duration on every interaction.
- Motion must not obscure content, trap focus, block pointer/touch input or cause layout shifts.
- Ensure enter and exit states both work, including interruption, rapid repeated activation and unmounting.
- Keyboard-triggered actions must not depend on animation completing.
- Keep motion within the existing React/CSS implementation unless a separately approved dependency is essential.

## Audit checklist
- Does motion communicate a real state transition?
- Is it appropriate for interaction frequency and user context?
- Is it disabled or reduced under reduced-motion preferences?
- Does it remain responsive under rapid interaction?
- Does it preserve focus, scroll position and touch behavior?
- Does it avoid layout thrashing and unnecessary compositing?
- Is the result consistent with Maze's existing motion language?

## Validation
Check normal and reduced-motion behavior, keyboard and touch operation, rapid repeated actions and narrow viewport behavior. Use local synthetic data. Report exactly what was exercised; do not claim performance profiling unless measured.
