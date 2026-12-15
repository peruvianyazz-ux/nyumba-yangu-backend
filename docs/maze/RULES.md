# Maze build rules (apply to every task)
REPO MAP (do not rediscover)
- Production backend: worker/index.ts (about 16k lines) + worker/modules/<domain>. Second backend: server.ts + server/storage.ts (about 15k lines), also used by api/index.ts. Security fixes must cover both.
- NEVER read those large files whole: grep, then read line ranges.
- Guards: worker/modules/_shared/guards.ts (requireBusiness). Env: src/shared/runtimeEnv.ts, frontendEnv.ts. Passwords: src/shared/passwordHash.ts. Daraja: src/shared/darajaCrypto.ts, platformStk.ts.
- Existing tables include users, sessions, roles, role_permissions, role_assignments, branches, approvals, audit_events, devices. Migrations: migrations/ (latest 0087; next 0088).
- Tests: npm test (node:test via tsx; local in-memory SQLite, no Cloudflare usage). Turso helpers (tests/helpers/testDb.ts) are optional and dev-only; never import them or @libsql from src/ or worker/. Types: npm run lint. Install: bun install --frozen-lockfile.
- WP00-WP02 done. WP03 is implemented; H1-H7 and 04A-1 to 04A-3 are committed. Do not rebuild them.
- WP04 is partly implemented (tests/wp04-auth-tenancy.test.ts). Tasks 04A/04B verify and finish it. Do not rewrite it.
FINISH LINE (every task)
- Before reporting done: npm run lint, run the test file you added, then git status --short. Every imported file must be new or modified in the list. Never reformat package.json or drop "packageManager". Report the changed file list.
EFFICIENCY
- Implement directly. No audits, plans or progress chatter. Open only what you edit or call.
- If something requested already exists, verify and complete it; do not rewrite it.
SECURITY
- Default deny. Identity, role, tenant and branch come from the server-side session, never from client input.
- Never read, print or log secrets or .env values. Synthetic data and mocked providers only.
- Money is integer minor units for new code. Existing REAL money columns: do not convert without approval. Financial writes use the existing accounting engine, balance, and are idempotent and audited.
- Vetted libraries; no custom cryptography.
LIMITS
- Smallest patch. No duplicate auth, ledger, permission or event systems. No unrelated refactor.
- New dependency: only if the task names the need; prefer maintained and Workers-compatible; report name and licence. Otherwise STOP.
- Changes a task explicitly asks for are approved. Migrations are new, additive files with a recovery note.
- No commit, push, deploy, provisioning or remote changes.
STOP AND ASK (finish everything else first)
- destructive migration or data rewrite; risk of losing access to encrypted or existing data; replacing the identity provider or ledger; a fact not in the repo or task (price, tax rate, domain, legal text).
PROVIDERS
- Verify provider and library APIs in official documentation; if you cannot, mark BLOCKED. Never guess.
FINISH
- Add positive and negative tests; run npm run lint and npm test.
- Append to docs/maze/PROGRESS.md: task ID, items done, files, command results, open items. Update as you go.
- Reply in 15 lines or fewer: files, PASS/FAIL/NOT RUN, blockers. Never claim a test you did not run.
