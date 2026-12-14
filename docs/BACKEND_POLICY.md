# Maze Backend Policy

1. **Production Backend**: Cloudflare Workers (`worker/index.ts`, `worker/modules/*`) + Cloudflare D1 (`maze-db`, schema in `migrations/`) is the **only** production backend.
2. **Legacy Node Server Frozen**: `server/storage.ts` is **frozen**. Do not add features, tables, state, or business logic to `server/storage.ts` or `server.ts`.
3. **v2 API Routing**: All new backend endpoints live in `worker/modules/<domain>.ts` (registered in `worker/modules/registry.ts`). `server.ts` returns `501` for `/api/v2/*` and directs callers to `npm run dev:worker` (`wrangler dev`).
4. **Separation of Concerns**: Pure domain logic (money, tax, ledger posting, validation) lives in `src/shared/*`; D1/R2/network I/O lives only in `worker/modules/*`.
5. **Local Worker & Migrations**: Use `npm run migrate:local` and `npm run dev:worker` for Worker + local D1 development.
6. **CORS Origin Allowlist (`ALLOWED_ORIGINS`)**: Both Worker (`worker/index.ts`) and transitional Node (`server.ts`) backends restrict credentialed CORS to the listed native-shell origins, the request's own origin, explicit origins in the comma-separated `ALLOWED_ORIGINS` environment variable (wildcards like `*` are ignored), and `localhost`/`127.0.0.1`/`[::1]` outside `production`.

