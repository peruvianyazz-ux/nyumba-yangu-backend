# Iota assistant

One assistant for every role, served by the Worker (`worker/modules/iota/`).

| Who | Assistant | Can read (with data access on) | Can prepare |
|---|---|---|---|
| Business owner | Business Copilot, Household Assistant | sales totals, products, low stock; own household month and shopping list | a shopping-list item |
| Staff | Business Copilot | only what their role permits: reports need `reports.view`, products need `sales.read`; cost prices need `reports.view` | nothing |
| Household | Household Assistant | month's purchases, shopping list | a shopping-list item |
| Platform admin | Platform Admin Copilot, Household Assistant | account and listing counts | nothing |

Everyone can ask how to use Maze; answers come from the help articles.

## Switch it on

1. Create a Gemini API key in Google AI Studio.
2. Apply migrations: `npm run migrate:remote` (adds `0123_iota_assistant.sql` and `0124_iota_events.sql`).
3. Store the key as a secret: `npx wrangler secret put GEMINI_API_KEY`
4. Deploy as usual. The Iota button appears once the key is set.

| Setting | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY` (secret) | unset | No key, no Iota. The same secret is used by document scanning. |
| `IOTA_DATA_ACCESS` | unset (off) | `on` lets Iota send account records to the model. |
| `IOTA_MODEL` | `gemini-3.8-flash` | Primary model. |\n| `IOTA_FALLBACK_MODELS` | `gemini-3.5-flash-lite,gemini-3.1-flash-lite` | Ordered, comma-separated Gemini fallback models. Used only for transient failures on the initial model request. |
| `IOTA_DAILY_LIMIT` | `1000` | Messages a day across the whole platform. |
| `IOTA_ENABLED` | unset | `off` hides Iota without removing the key. |\n\nThe primary model is retried up to three total attempts for transient HTTP failures (408, 425, 500, 502, 503, 504), with short bounded backoff and a capped `Retry-After`. On exhaustion, Iota tries each configured fallback once, in order. Fallback is limited to the initial model request; it does not replay a stream or a later tool round. Set `IOTA_FALLBACK_MODELS` to an empty string to disable fallback. Spend-limit estimates continue using the configured primary-model rate as a conservative upper bound.

**Before setting `IOTA_DATA_ACCESS=on`:** enable billing on the Google project. Google's terms for unpaid use allow it to use what is sent to improve its products, with human review, and say not to submit personal or sensitive information. Also tell users in the privacy policy that messages and looked-up records go to Google.

Local run: put `GEMINI_API_KEY=...` in `.dev.vars`, then `npm run migrate:local` and `npm run dev:worker`. `npm run dev` (the Express server) does not serve Iota.

## Safeguards

- The key stays in the Worker. The browser never calls Google.
- The role and account come from the session. The model cannot pass an account, URL or SQL.
- Tools are read-only. A change is only proposed; it runs when its owner presses Confirm, once, within an hour, through the normal route. There are no sales, stock, tax, payroll or payment actions.
- History is stored in D1 per person (staff do not see the owner's chats), and is removed with the account.
- Limits: 8 messages a minute and 80 a day per person, 300 a day per account, plus the platform limit.

## Permissions

Each tool and action declares its assistant and the same permission as the Maze screen that shows that data (`UI_PERMISSIONS`). One rule (`access.ts`) is applied when tools are offered, again when one runs, and again when an action is confirmed. Products and sales carry no branch, so as in the app, the permission in any of the person's branches is enough.

## Limits and cost

| Setting | Default | Meaning |
| --- | --- | --- |
| `IOTA_DAILY_TOKENS` | 200000 | Tokens per account per day (Nairobi) |
| `IOTA_MONTHLY_USD` | 2 | Estimated spend per account per month |
| `IOTA_PLATFORM_MONTHLY_USD` | 50 | Estimated spend for everyone per month |
| `IOTA_PRICE_INPUT_USD` / `IOTA_PRICE_OUTPUT_USD` | 1.5 / 7.5 | Price per million tokens |

Staff share their business's allowance. A limit is checked before each request and between tool rounds, so one request can finish slightly over it. Calls with no reported usage are charged an estimate. Admins set per-account limits in the admin console (Governance, Iota Assistant); zero switches Iota off for that account.

## History

30 chats per person, 100 messages per chat, removed 90 days after the last message. People can delete one chat or all of them.

## Adding an action

Add one entry to `actions.ts`: who may use it, how its arguments are checked, what is shown before confirming, and the ordinary Maze route that carries it out.

## Changing provider

Implement `AiProvider` in one file, add it to `providers.ts` and set `IOTA_PROVIDER`. The panel's notice naming Google Gemini needs updating too.

## Usage log

Each model call and tool run adds one row to `iota_events`: account id, assistant, name, success, short error code, time taken and token counts. No messages, tool arguments or results. Rows older than 90 days are removed by the scheduled job.

A platform admin can read totals at `GET /api/iota/usage?days=7` (up to 90). The admin console shows them.

## Streaming

The chat panel asks for `stream: true`, and the answer arrives as server-sent events (`delta`, then `done` or `error`). Without it, the route returns one JSON reply.

## Adding a provider or a tool

A provider implements `AiProvider` in `provider.ts` (see `gemini.ts`). A tool goes in `tools.ts` with its modes, whether it reads account data, and the permission it needs.

## Not covered

- Never tried against the real Gemini API: tests use a stand-in that follows Google's published request shape.
- Products and sales carry no branch, so a branch-limited role sees business-wide figures for what it may view, as in the app.
- For a row-store business, a product lookup reads every product row.
