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
| `IOTA_MODEL` | `gemini-3.8-flash` | Any model the Interactions API accepts. |
| `IOTA_DAILY_LIMIT` | `1000` | Messages a day across the whole platform. |
| `IOTA_ENABLED` | unset | `off` hides Iota without removing the key. |

**Before setting `IOTA_DATA_ACCESS=on`:** enable billing on the Google project. Google's terms for unpaid use allow it to use what is sent to improve its products, with human review, and say not to submit personal or sensitive information. Also tell users in the privacy policy that messages and looked-up records go to Google.

Local run: put `GEMINI_API_KEY=...` in `.dev.vars`, then `npm run migrate:local` and `npm run dev:worker`. `npm run dev` (the Express server) does not serve Iota.

## Safeguards

- The key stays in the Worker. The browser never calls Google.
- The role and account come from the session. The model cannot pass an account, URL or SQL.
- Tools are read-only. A change is only proposed; it runs when its owner presses Confirm, once, within an hour, through the normal route. There are no sales, stock, tax, payroll or payment actions.
- History is stored in D1 per person (staff do not see the owner's chats), and is removed with the account.
- Limits: 8 messages a minute and 80 a day per person, 300 a day per account, plus the platform limit.

## Usage log

Each model call and tool run adds one row to `iota_events`: account id, assistant, name, success, short error code, time taken and token counts. No messages, tool arguments or results. Rows older than 90 days are removed by the scheduled job.

A platform admin can read totals at `GET /api/iota/usage?days=7` (up to 90). There is no screen for it yet.

## Streaming

The chat panel asks for `stream: true`, and the answer arrives as server-sent events (`delta`, then `done` or `error`). Without it, the route returns one JSON reply.

## Adding a provider or a tool

A provider implements `AiProvider` in `provider.ts` (see `gemini.ts`). A tool goes in `tools.ts` with its modes, whether it reads account data, and the permission it needs.

## Not covered

- Never tried against the real Gemini API: tests use a stand-in that follows Google's published request shape.
- Products and sales carry no branch, so a branch-limited role sees business-wide figures for what it may view, as in the app.
- For a row-store business, a product lookup reads every product row.
