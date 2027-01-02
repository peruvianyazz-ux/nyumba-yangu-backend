# Iota — Unified AI Assistant Setup Guide

Iota is Maze's unified, role-aware AI assistant powered by a replaceable AI gateway in the Cloudflare Worker (`worker/modules/iota/`).

## 1. Experiences & Role-Aware Access

Iota adapts to three Maze experiences via the `x-iota-experience` header (validated server-side against the authenticated `maze_session` / Bearer token):

| Experience | Header | Target Users | Tools & Guardrails |
| :--- | :--- | :--- | :--- |
| **Business Copilot** | `business` | Merchants, Managers, Accountants, Cashiers | `get_business_summary`, `get_inventory_levels`, `search_maze_help`, `propose_business_action` (respects `reports.view`, `inventory.view`, `sales.read` RBAC) |
| **Household Assistant** | `household` | Consumers & Household Planners | `get_household_overview`, `search_maze_help`, `propose_household_action` |
| **Platform Admin Copilot** | `platform_admin` | Platform Administrators (`admin = 1`) | `get_platform_system_status`, `search_maze_help`, `propose_admin_action` (403 for non-admins) |

## 2. Database Migration (D1)

Apply migration `0091_iota_ai_assistant.sql` (creates `iota_threads`, `iota_messages`, and `iota_action_proposals` with tenant-isolated indexes):

```bash
# Local development
npm run migrate:local

# Production D1
npx wrangler d1 migrations apply maze-db --remote
```

## 3. Server-Side Secrets & Provider Configuration

All API keys remain strictly server-side in Cloudflare Workers. Never expose `GEMINI_API_KEY` or `OPENAI_API_KEY` to Vite (`VITE_*`).

### Gemini via Google AI Studio (Interactions API — Default)

1. Generate a Google AI Studio API key.
2. Set the secret in Cloudflare Workers:
   ```bash
   npx wrangler secret put GEMINI_API_KEY
   ```
3. Optional environment variables in `wrangler.toml` or `.dev.vars` for local dev:
   - `IOTA_PROVIDER=gemini` (default)
   - `IOTA_GEMINI_MODEL=gemini-2.5-flash` (default)

### Switching Providers Later (e.g. OpenAI)

The provider layer in `worker/modules/iota/provider.ts` uses the `IotaProvider` interface (`generateTurn`). To enable OpenAI or another model later:
1. Implement an `OpenAIProvider` class conforming to `IotaProvider` in `worker/modules/iota/provider.ts`.
2. Set `OPENAI_API_KEY` via `wrangler secret put OPENAI_API_KEY` and `IOTA_PROVIDER=openai`.

## 4. Security & Confirmation Guarantees

- **No direct SQL:** Iota only calls typed, parameter-bound Maze tools (`worker/modules/iota/tools.ts`).
- **Tenant & User Isolation:** Every D1 query filters by `tenant_id` and `user_id` derived from the server-side session.
- **Approval-Gated Actions:** Sensitive actions (stock adjustments, expenses, household plan edits, admin interventions) are created as `pending` rows in `iota_action_proposals` and require explicit `POST /api/v2/iota/actions/:id/confirm` or `reject` by the user.
