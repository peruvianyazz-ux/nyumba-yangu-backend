# Maze AI design skills integration

Status: integrated on the isolated branch `integration/design-agent-skills`. This is a guidance-only integration.

## Instruction precedence
1. User task and authorization.
2. `docs/maze/RULES.md` for engineering/security/operations.
3. `DESIGN.md` for Maze's complete visual system.
4. Root or nested `AGENTS.md` instructions.
5. The Maze skills under `.agents/skills/`.

The skills are adapted project guidance, not a new design system. They may not override product requirements, remove features, change backend behavior, weaken security, add dependencies or authorize deployment.

## Installed guidance
- `.agents/skills/maze-ui-ux/SKILL.md`: responsive UI, accessibility, interaction and implementation acceptance.
- `.agents/skills/maze-visual-quality/SKILL.md`: art direction, hierarchy, information density and visual QA.
- `.agents/skills/maze-motion/SKILL.md`: motion creation/review with reduced-motion and high-frequency workflow constraints.

Antigravity-compatible discovery is provided through the standard `.agents/skills/<skill-name>/SKILL.md` layout. The skills are plain Markdown and require no installer, Python package, Node package, browser hook or external service.

## Upstream sources and pinned revisions
These upstream repositories were reviewed as source material. The SHA values pin the exact upstream default-branch tree reviewed for this integration; they are not automatic update channels.

| Source | Reviewed tree SHA | Use in Maze |
|---|---|---|
| [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | `b8120d26abb98dd435d8fdc47f780e44475b357b` | Selective UX, accessibility and responsive design principles; no CLI, search scripts, data bundle or runtime dependency imported. |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill) | `bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb` | Selective dashboard-oriented art direction and visual QA principles; automatic Stop hook, scripts, installers and browser automation excluded. |
| [Design Motion Principles](https://github.com/kylezantos/design-motion-principles) | `4a9ca879f24a361f4dca4174fe2da0f67b5ddee3` | Selective motion decision, accessibility and performance principles; workflows and report/demo executables excluded. |
| [Awesome Claude Design](https://github.com/VoltAgent/awesome-claude-design) | `8f746b5bbb69cc7544fa850c126a71f754091951` | Reference catalog only. No third-party `DESIGN.md` files or brand systems copied into Maze. |

## Security boundaries
- No upstream code, scripts, hooks, installers, packages, workflows, browser automation or remote services are installed.
- No runtime or development dependencies were added.
- No secrets, credentials, customer data, production configuration or environment files are accessed or changed by this integration.
- Skills must not transmit repository files, screenshots, prompts or user data to external services.
- Any future import/update requires review of the exact upstream commit, changed files, scripts/hooks, license and conflicts with Maze rules. Never auto-update from upstream.
- Do not run commands suggested by an external skill without independent review and explicit task authorization.

## License and attribution
The upstream sources above are MIT-licensed in the reviewed revisions. License notices are retained in `docs/maze/licenses/AI_DESIGN_SKILLS_MIT_NOTICES.md`. The Maze skill files in this branch are concise, Maze-specific adaptations and do not vendor upstream executable assets.

## Future maintenance
Review these skills only when a UI task needs them. Keep the skill content short and scoped. Test any meaningful guidance change against one existing screen before broad adoption. This integration does not itself redesign or modify any application screen.
