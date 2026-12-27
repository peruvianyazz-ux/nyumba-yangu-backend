# F-07 Runbook — Merchant Payment Webhook Token Hygiene

**Finding (audit F-06 in the 2026-12-24 report, tracked as F-07 in the remediation plan):**
merchant payment webhook tokens rode in URL paths (`/api/mpesa/shop-callback/:token`,
`/api/mpesa/c2b/:token`, `/api/card/ecr-callback/:token`) with hashed kv lifetimes of
**5 years**. URL paths leak into access logs, proxies, browser history and error trackers
far more readily than headers; a leaked token lets an attacker submit forged transaction
notifications to the ingestion surface.

**Remediation delivered:**

1. **Token TTL reduced from 5 years to 90 days** (all rails, Worker + Node runtimes).
   The mapping is refreshed automatically on legitimate merchant activity (config saves,
   STK pushes, card charges, marketplace order STK), so idle tokens die and active
   merchants never notice.
2. **Rotation endpoint** `POST /api/business/webhooks/rotate` (session-authenticated,
   owner-only, `settings.api_credentials` permission on the Worker):
   - body `{ rail: 'daraja' | 'card_ecr' }` (defaults to `daraja`)
   - generates a fresh 32-hex token, updates the stored config, and returns the new
     token + the new callback URLs + `previous_token_grace_seconds`
   - in **token mode** the previous token keeps authenticating URLs for a **48-hour
     grace window**, so provider callbacks registered with the old URL are not broken
     mid-transition (STK push flows pick the new CallbackURL on the next push; C2B
     URLs must be re-registered during the window)
   - in **HMAC mode** rotation immediately invalidates all previous signatures
     (the token *is* the signing key) — there is no grace by design
3. **HMAC mode (`auth_mode: 'hmac'`)** for merchant-controlled senders — the token
   leaves the URL entirely:
   - the callback URL carries only a **non-secret handle** (16 hex chars) in the path
   - the sender must attach headers:
     - `x-maze-timestamp: <unix seconds>`
     - `x-maze-signature: v1=<hex(HMAC-SHA256(token, `${timestamp}.${rawBody}`))>`
   - signature is verified over the exact raw request bytes with a ±5-minute
     freshness window and constant-time comparison. The timestamp bounds the replay
     window; it does not make duplicate delivery inside those five minutes impossible,
     so callback processing must remain idempotent.
   - unsigned requests to a handle URL are rejected with `401 Invalid webhook signature`;
     the secret token no longer authenticates any URL in this mode
   - opt-in hardening in token mode: if a request carries signature headers they must
     be valid, otherwise the request is rejected
4. **Log hygiene:** the Worker captures the request body as text exactly once and never
   logs callback URLs; the Node server stores `rawBody` only for signature verification.
   No code path prints `request.url` for callback routes. Operators should additionally
   confirm edge/access-log pipelines exclude query strings for these paths (the
   per-transaction `cb_token` still rides in the URL for provider compatibility).

**Compatibility matrix:**

| Caller | Mode | Behavior after this change |
| --- | --- | --- |
| Safaricom Daraja STK / C2B callbacks | `token` (default) | unchanged URL shape; TTL 90d; rotation available |
| Card ECR cloud provider callbacks | `token` (default) | unchanged URL shape; TTL 90d; rotation available |
| Merchant's own middleware / integrator | `hmac` (opt-in) | handle URL + mandatory HMAC headers |
| Direct Daraja STK push / card ecr-push while in `hmac` mode | — | blocked with a clear 400 `webhook_hmac_mode_incompatible` (providers cannot sign; switch back to `token` or rotate) |

**Example — signing a webhook request (merchant side):**

```ts
import { buildWebhookSignatureHeaders } from './src/shared/webhookAuth.ts';

const rawBody = JSON.stringify(payload);
const headers = await buildWebhookSignatureHeaders(webhookToken, rawBody);
await fetch(callbackUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: rawBody,
});
```

**Example — rotating after suspected leakage (merchant side):**

```bash
curl -X POST https://<host>/api/business/webhooks/rotate \
  -H 'Authorization: Bearer <session-token>' \
  -H 'Content-Type: application/json' \
  -d '{"rail":"daraja"}'
# -> { ok: true, rail, config: { webhook_token, callback_url, ... }, previous_token_grace_seconds: 172800 }
```

Re-register the returned `callback_url` / `c2b_confirmation_url` with the provider during
the grace window; the previous token then expires permanently.

**Verification:** `tests/webhook-auth.test.ts` covers the signature roundtrip, tamper and
replay rejection, 90-day TTL, rotation grace lifecycle (works within, dead after), HMAC
handle mode on both rails across both runtimes, and the provider-mode gates.
